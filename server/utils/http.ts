import type { H3Event } from 'h3'
import { posix } from 'node:path'
import type { ZodType } from 'zod'

/**
 * Canonicalize the request pathname so encoded characters (`%63`), duplicate slashes (`//`),
 * or dot segments (`..`) cannot bypass middleware path checks.
 */
export function canonicalPath(event: H3Event): string {
  const raw = getRequestURL(event).pathname || '/'
  let decoded = raw
  try {
    decoded = decodeURIComponent(raw)
  }
  catch { /* keep raw if malformed percent-encoding */ }
  const normalized = posix.normalize(decoded.replace(/\/+/g, '/'))
  return normalized.startsWith('/') ? normalized : `/${normalized}`
}

/**
 * Client IP used for rate limiting.
 *
 * X-Forwarded-For is client-controlled, so it is only consulted when the
 * operator states a trusted reverse proxy sits in front (PULSE_TRUST_PROXY=1).
 * Then we take the *last* hop (the one our proxy appended), never the first.
 */
export function clientIp(event: H3Event): string {
  if (process.env.PULSE_TRUST_PROXY === '1' || process.env.PULSE_TRUST_PROXY === 'true') {
    const xff = getRequestHeader(event, 'x-forwarded-for')
    if (xff) {
      const last = xff.split(',').map(s => s.trim()).filter(Boolean).pop()
      if (last)
        return last
    }
    const real = getRequestHeader(event, 'x-real-ip')?.trim()
    if (real)
      return real
  }
  return event.node.req.socket?.remoteAddress || 'unknown'
}

const utf8Fatal = new TextDecoder('utf-8', { fatal: true })

function parseJsonBuffer(buf: Buffer): unknown {
  try {
    const text = utf8Fatal.decode(buf)
    return JSON.parse(text)
  }
  catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid JSON body' })
  }
}

const MAX_OVERSIZED_DRAIN_BYTES = 16 * 1024 * 1024
const OVERSIZED_DRAIN_TIMEOUT_MS = 500

function drainOversizedOnFinish(
  req: NonNullable<H3Event['node']>['req'],
  res: NonNullable<H3Event['node']>['res'] | undefined,
) {
  if (!req || typeof req.on !== 'function')
    return

  // Reviewer Minor #4: keep a no-op error listener on `req` until `close`
  // so client resets or subsequent `req.destroy()` never raise unhandled errors.
  const noopErr = () => {}
  req.on('error', noopErr)
  if (typeof req.once === 'function')
    req.once('close', () => req.off('error', noopErr))

  if (!res || typeof res.once !== 'function')
    return

  res.once('finish', () => {
    if (req.destroyed || req.readableEnded)
      return

    let drained = 0
    let timer: ReturnType<typeof setTimeout> | undefined

    const finishDrain = () => {
      if (timer) {
        clearTimeout(timer)
        timer = undefined
      }
      req.off('data', onDrain)
      req.off('end', finishDrain)
      req.off('close', finishDrain)
      if (typeof req.destroy === 'function' && !req.destroyed && !req.readableEnded)
        req.destroy()
    }

    const onDrain = (chunk: Buffer | Uint8Array | string) => {
      drained += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length
      if (drained > MAX_OVERSIZED_DRAIN_BYTES)
        finishDrain()
    }

    req.on('data', onDrain)
    req.once('end', finishDrain)
    req.once('close', finishDrain)
    timer = setTimeout(finishDrain, OVERSIZED_DRAIN_TIMEOUT_MS)
    timer.unref?.()

    if (typeof req.resume === 'function')
      req.resume()
  })
}

/** Read raw request body bytes with a hard streaming size cap. */
export async function readRawBodyBytes(event: H3Event, maxBytes: number): Promise<Buffer> {
  const declaredRaw = getRequestHeader(event, 'content-length')
  if (declaredRaw !== undefined) {
    const declared = Number(declaredRaw)
    if (Number.isFinite(declared) && declared > maxBytes) {
      drainOversizedOnFinish(event.node?.req, event.node?.res)
      throw createError({ statusCode: 413, statusMessage: 'Payload too large' })
    }
  }

  // Pre-populated H3 body (e.g. certain test/mock environments)
  const preloaded = (event as { _requestBody?: unknown })._requestBody
  if (preloaded !== undefined) {
    if (Buffer.isBuffer(preloaded) || preloaded instanceof Uint8Array) {
      const buf = Buffer.from(preloaded)
      if (buf.byteLength > maxBytes)
        throw createError({ statusCode: 413, statusMessage: 'Payload too large' })
      if (buf.byteLength === 0)
        throw createError({ statusCode: 400, statusMessage: 'Empty body' })
      return buf
    }
    if (typeof preloaded === 'string') {
      const buf = Buffer.from(preloaded, 'utf8')
      if (buf.byteLength > maxBytes)
        throw createError({ statusCode: 413, statusMessage: 'Payload too large' })
      if (buf.byteLength === 0)
        throw createError({ statusCode: 400, statusMessage: 'Empty body' })
      return buf
    }
    if (typeof preloaded === 'object' && preloaded !== null) {
      const buf = Buffer.from(JSON.stringify(preloaded), 'utf8')
      if (buf.byteLength > maxBytes)
        throw createError({ statusCode: 413, statusMessage: 'Payload too large' })
      return buf
    }
  }

  const req = event.node?.req
  if (req && typeof req.on === 'function') {
    if (req.readableEnded && req.readableLength === 0)
      throw createError({ statusCode: 400, statusMessage: 'Empty body' })

    const buf = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = []
      let total = 0
      let settled = false

      const cleanup = () => {
        req.off('data', onData)
        req.off('end', onEnd)
        req.off('error', onError)
        req.off('close', onClose)
      }

      const fail = (err: unknown) => {
        if (settled)
          return
        settled = true
        cleanup()
        reject(err)
      }

      const onData = (chunk: Buffer | Uint8Array | string) => {
        if (settled)
          return
        const b = typeof chunk === 'string'
          ? Buffer.from(chunk, 'utf8')
          : Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        total += b.length
        if (total > maxBytes) {
          settled = true
          chunks.length = 0
          if (typeof req.pause === 'function')
            req.pause()
          drainOversizedOnFinish(req, event.node?.res)
          cleanup()
          reject(createError({ statusCode: 413, statusMessage: 'Payload too large' }))
          return
        }
        chunks.push(b)
      }

      const onEnd = () => {
        if (settled)
          return
        settled = true
        cleanup()
        resolve(Buffer.concat(chunks, total))
      }

      const onError = (err: unknown) => {
        fail(createError({ statusCode: 400, statusMessage: 'Invalid request body', cause: err }))
      }

      const onClose = () => {
        if (settled)
          return
        if (req.readableEnded) {
          onEnd()
        }
        else {
          fail(createError({ statusCode: 400, statusMessage: 'Empty body' }))
        }
      }

      req.on('data', onData)
      req.on('end', onEnd)
      req.on('error', onError)
      req.on('close', onClose)
    })

    if (!buf.length)
      throw createError({ statusCode: 400, statusMessage: 'Empty body' })
    return buf
  }

  // Fallback for Web Request ReadableStream if event.node.req is absent
  const webBody = (event as { web?: { request?: { body?: ReadableStream<Uint8Array> | null } } }).web?.request?.body
  if (webBody) {
    const reader = webBody.getReader()
    const chunks: Buffer[] = []
    let total = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done)
          break
        if (value) {
          total += value.byteLength
          if (total > maxBytes) {
            await reader.cancel().catch(() => {})
            throw createError({ statusCode: 413, statusMessage: 'Payload too large' })
          }
          chunks.push(Buffer.from(value))
        }
      }
    }
    finally {
      reader.releaseLock()
    }
    if (!total)
      throw createError({ statusCode: 400, statusMessage: 'Empty body' })
    return Buffer.concat(chunks, total)
  }

  throw createError({ statusCode: 400, statusMessage: 'Empty body' })
}

/** Read a JSON body with a hard streaming size cap. Accepts text/plain JSON (sendBeacon). */
export async function readJsonBody(event: H3Event, maxBytes: number): Promise<unknown> {
  const preloaded = (event as { _requestBody?: unknown })._requestBody
  if (
    preloaded !== undefined
    && typeof preloaded === 'object'
    && preloaded !== null
    && !Buffer.isBuffer(preloaded)
    && !(preloaded instanceof Uint8Array)
  ) {
    const bytes = Buffer.byteLength(JSON.stringify(preloaded), 'utf8')
    if (bytes > maxBytes)
      throw createError({ statusCode: 413, statusMessage: 'Payload too large' })
    return preloaded
  }

  return parseJsonBuffer(await readRawBodyBytes(event, maxBytes))
}

/** Validate with zod and turn failures into 400 (never a 500 with a stack). */
export function parseWith<T>(schema: ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data)
  if (!r.success) {
    const first = r.error.issues[0]
    const where = first?.path.length ? ` (${first.path.join('.')})` : ''
    throw createError({ statusCode: 400, statusMessage: `Invalid request${where}: ${first?.message || 'bad input'}` })
  }
  return r.data
}

/** Parse an optional scalar string query parameter; throws 400 on repeated/array params or non-strings. */
export function parseOptionalStringParam(raw: unknown, field: string): string | undefined {
  if (raw === undefined || raw === null)
    return undefined
  if (typeof raw !== 'string')
    throw createError({ statusCode: 400, statusMessage: `${field} query parameter must be a single string` })
  const trimmed = raw.trim()
  return trimmed || undefined
}

/** Clamp a query value to an integer range; non-numeric falls back to `def`; throws 400 on repeated/array params. */
export function intParam(raw: unknown, def: number, min: number, max: number): number {
  if (Array.isArray(raw))
    throw createError({ statusCode: 400, statusMessage: 'Repeated numeric query parameter is not allowed' })
  const n = typeof raw === 'string' || typeof raw === 'number' ? Number(raw) : Number.NaN
  if (!Number.isFinite(n))
    return def
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

const DAY_MS = 24 * 60 * 60 * 1000
export const MAX_RANGE_DAYS = 366

/** Validated [startAt, endAt] in ms; default last 7 days; range capped. */
export function rangeParams(q: Record<string, unknown>, defaultDays = 7) {
  const now = Date.now()
  const endAt = intParam(q.endAt, now, 0, now + DAY_MS)
  let startAt = intParam(q.startAt, endAt - defaultDays * DAY_MS, 0, endAt)
  if (endAt - startAt > MAX_RANGE_DAYS * DAY_MS)
    startAt = endAt - MAX_RANGE_DAYS * DAY_MS
  return { startAt, endAt }
}

/** Escape LIKE wildcards so user input is matched literally (use with ESCAPE '\'). */
export function escapeLike(s: string) {
  return s.replace(/[\\%_]/g, m => `\\${m}`)
}
