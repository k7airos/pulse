import { spawn, type ChildProcess } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const PROJECT_ROOT = resolve(import.meta.dirname, '../..')

function stripAnsi(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input.replace(/\u001b\[[0-9;]*m/g, '')
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms))
}

async function getFreePort(): Promise<number> {
  return await new Promise<number>((resolvePort, rejectPort) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', rejectPort)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close((err) => {
        if (err)
          rejectPort(err)
        else
          resolvePort(port)
      })
    })
  })
}

export interface StartServerOptions {
  env?: Record<string, string | undefined>
  target?: 'auto' | 'output' | 'dev'
  timeoutMs?: number
}

export interface PulseServer {
  baseUrl: string
  dataDir: string
  bootstrapKey: string
  attached: boolean
  logs: () => string
  client: () => PulseClient
  adminClient: () => PulseClient
  stop: () => Promise<void>
}

export async function waitForHealth(baseUrl: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let lastErr: unknown = null
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/v1/health`)
      if (res.status === 200) {
        const body = await res.json() as { ok?: boolean }
        if (body?.ok === true)
          return
      }
      lastErr = new Error(`Health returned ${res.status}`)
    }
    catch (err) {
      lastErr = err
    }
    await sleep(80)
  }
  throw new Error(`Pulse server failed to become healthy within ${timeoutMs}ms: ${String(lastErr)}`)
}

export async function startPulseServer(opts: StartServerOptions = {}): Promise<PulseServer> {
  const customEnv = opts.env ?? {}
  const hasCustomEnv = Object.keys(customEnv).length > 0
  const externalUrl = process.env.PULSE_E2E_BASE_URL?.trim()

  if (externalUrl && !hasCustomEnv) {
    const baseUrl = externalUrl.replace(/\/+$/, '')
    await waitForHealth(baseUrl, opts.timeoutMs ?? 15_000)
    const bootstrapKey = process.env.PULSE_E2E_BOOTSTRAP_KEY?.trim() || ''
    return {
      baseUrl,
      dataDir: process.env.PULSE_E2E_DATA_DIR?.trim() || '',
      bootstrapKey,
      attached: true,
      logs: () => '[attached external server]',
      client: () => new PulseClient(baseUrl),
      adminClient: () => new PulseClient(baseUrl, bootstrapKey ? { apiKey: bootstrapKey } : undefined),
      stop: async () => {},
    }
  }

  const tmpBase = process.env.PULSE_E2E_TMP_ROOT?.trim() || tmpdir()
  const dataDir = mkdtempSync(join(tmpBase, 'pulse-e2e-'))
  const outputEntry = resolve(PROJECT_ROOT, '.output/server/index.mjs')
  const requestedTarget = opts.target ?? (process.env.PULSE_E2E_TARGET === 'dev' ? 'dev' : 'auto')
  const useOutput = requestedTarget === 'output' || (requestedTarget === 'auto' && existsSync(outputEntry))

  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const [k, v] of Object.entries(customEnv)) {
    if (v === undefined)
      delete env[k]
    else
      env[k] = v
  }
  env.PULSE_DATA_DIR = dataDir
  env.HOST = '127.0.0.1'
  env.NITRO_HOST = '127.0.0.1'

  let cmd: string
  let args: string[]
  let knownBaseUrl: string | null = null

  if (useOutput) {
    if (!existsSync(outputEntry)) {
      rmSync(dataDir, { recursive: true, force: true })
      throw new Error(`Expected built Nitro entry at ${outputEntry}; run pnpm build or use target: 'dev'.`)
    }
    env.NODE_ENV = env.NODE_ENV || 'production'
    env.PORT = '0'
    env.NITRO_PORT = '0'
    cmd = process.execPath
    args = [outputEntry]
  }
  else {
    const port = await getFreePort()
    env.PORT = String(port)
    env.NITRO_PORT = String(port)
    knownBaseUrl = `http://127.0.0.1:${port}`
    const nuxiBin = resolve(PROJECT_ROOT, 'node_modules/.bin/nuxi')
    if (existsSync(nuxiBin)) {
      cmd = nuxiBin
      args = ['dev', '--port', String(port), '--host', '127.0.0.1']
    }
    else {
      cmd = 'pnpm'
      args = ['exec', 'nuxi', 'dev', '--port', String(port), '--host', '127.0.0.1']
    }
  }

  const chunks: string[] = []
  let child: ChildProcess | null = spawn(cmd, args, {
    cwd: PROJECT_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let exited = false
  let exitCode: number | null = null
  let exitSignal: NodeJS.Signals | null = null
  let parsedUrl: string | null = knownBaseUrl

  const onChunk = (buf: Buffer) => {
    const text = stripAnsi(buf.toString('utf8'))
    chunks.push(text)
    if (!parsedUrl) {
      const m = text.match(/Listening on (https?:\/\/[^\s]+)/)
      if (m?.[1])
        parsedUrl = m[1].replace(/\/+$/, '')
    }
  }

  child.stdout?.on('data', onChunk)
  child.stderr?.on('data', onChunk)
  child.once('exit', (code, signal) => {
    exited = true
    exitCode = code
    exitSignal = signal
  })

  const stop = async () => {
    if (child && !exited) {
      const proc = child
      const exitPromise = new Promise<void>((resolveExit) => {
        proc.once('exit', () => resolveExit())
      })
      proc.kill('SIGTERM')
      const timer = setTimeout(() => {
        if (!exited)
          proc.kill('SIGKILL')
      }, 5_000)
      await Promise.race([exitPromise, sleep(7_500)])
      clearTimeout(timer)
    }
    child = null
    rmSync(dataDir, { recursive: true, force: true })
  }

  const timeoutMs = opts.timeoutMs ?? (useOutput ? 15_000 : 45_000)
  const deadline = Date.now() + timeoutMs

  try {
    while (!parsedUrl && Date.now() < deadline) {
      if (exited)
        throw new Error(`Pulse server exited prematurely (code=${exitCode}, signal=${exitSignal}):\n${chunks.join('')}`)
      await sleep(40)
    }
    if (!parsedUrl)
      throw new Error(`Timed out waiting for Listening URL from Pulse server:\n${chunks.join('')}`)

    await waitForHealth(parsedUrl, Math.max(2_000, deadline - Date.now()))

    const keyFile = join(dataDir, 'BOOTSTRAP_ADMIN_KEY.txt')
    const bootstrapKey = existsSync(keyFile)
      ? readFileSync(keyFile, 'utf8').trim()
      : (customEnv.PULSE_BOOTSTRAP_ADMIN_KEY?.trim() || '')

    return {
      baseUrl: parsedUrl,
      dataDir,
      bootstrapKey,
      attached: false,
      logs: () => chunks.join(''),
      client: () => new PulseClient(parsedUrl!),
      adminClient: () => new PulseClient(parsedUrl!, bootstrapKey ? { apiKey: bootstrapKey } : undefined),
      stop,
    }
  }
  catch (err) {
    await stop()
    throw err
  }
}

export interface RequestOpts {
  body?: unknown
  rawBody?: string | Buffer | Uint8Array
  headers?: Record<string, string>
  omitCsrf?: boolean
  csrfOverride?: string
  omitCookies?: boolean
  omitApiKey?: boolean
  origin?: string
  referer?: string
  contentType?: string
}

export interface PulseResponse<T = unknown> {
  status: number
  headers: Headers
  rawSetCookies: string[]
  text: string
  data: T
}

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])

export class PulseClient {
  readonly baseUrl: string
  readonly cookies = new Map<string, string>()
  csrfToken: string | null = null
  apiKey: string | null
  bearerToken: string | null

  constructor(baseUrl: string, initialAuth?: { apiKey?: string; bearerToken?: string }) {
    this.baseUrl = baseUrl.replace(/\/+$/, '')
    this.apiKey = initialAuth?.apiKey ?? null
    this.bearerToken = initialAuth?.bearerToken ?? null
  }

  setApiKey(key: string | null): this {
    this.apiKey = key
    return this
  }

  setBearerToken(token: string | null): this {
    this.bearerToken = token
    return this
  }

  setCsrfToken(token: string | null): this {
    this.csrfToken = token
    return this
  }

  getCookie(name: string): string | undefined {
    return this.cookies.get(name)
  }

  cookieHeader(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ')
  }

  clearCookies(): this {
    this.cookies.clear()
    this.csrfToken = null
    return this
  }

  cloneAnonymous(): PulseClient {
    return new PulseClient(this.baseUrl)
  }

  private applySetCookies(setCookies: string[]): void {
    for (const raw of setCookies) {
      const firstPart = raw.split(';')[0] ?? ''
      const eqIdx = firstPart.indexOf('=')
      if (eqIdx <= 0)
        continue
      const name = firstPart.slice(0, eqIdx).trim()
      const value = firstPart.slice(eqIdx + 1).trim()
      const lower = raw.toLowerCase()
      if (!value || lower.includes('max-age=0'))
        this.cookies.delete(name)
      else
        this.cookies.set(name, value)
    }
  }

  async request<T = any>(method: string, path: string, opts: RequestOpts = {}): Promise<PulseResponse<T>> {
    const upperMethod = method.toUpperCase()
    const url = path.startsWith('http') ? path : `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`
    const headers: Record<string, string> = {}

    if (opts.headers) {
      for (const [k, v] of Object.entries(opts.headers)) {
        headers[k] = v
      }
    }

    const lowerKeys = new Set(Object.keys(headers).map(k => k.toLowerCase()))
    const hasExplicitKeyHeader = lowerKeys.has('x-api-key') || lowerKeys.has('authorization')

    if (!opts.omitApiKey && !hasExplicitKeyHeader) {
      if (this.apiKey)
        headers['x-api-key'] = this.apiKey
      else if (this.bearerToken)
        headers['authorization'] = `Bearer ${this.bearerToken}`
    }

    if (!opts.omitCookies && this.cookies.size > 0 && !lowerKeys.has('cookie')) {
      headers['cookie'] = this.cookieHeader()
    }

    if (opts.origin !== undefined && !lowerKeys.has('origin'))
      headers['origin'] = opts.origin
    if (opts.referer !== undefined && !lowerKeys.has('referer'))
      headers['referer'] = opts.referer

    const sendingCookies = !opts.omitCookies && this.cookies.size > 0
    if (MUTATING_METHODS.has(upperMethod) && sendingCookies && !hasExplicitKeyHeader && !this.apiKey && !this.bearerToken) {
      if (!opts.omitCsrf && !lowerKeys.has('x-csrf-token')) {
        const token = opts.csrfOverride !== undefined ? opts.csrfOverride : this.csrfToken
        if (token !== null)
          headers['x-csrf-token'] = token
      }
    }

    let payload: string | Uint8Array | undefined
    if (opts.rawBody !== undefined) {
      payload = typeof opts.rawBody === 'string' ? opts.rawBody : new Uint8Array(opts.rawBody)
      if (!lowerKeys.has('content-type'))
        headers['content-type'] = opts.contentType || 'application/json'
    }
    else if (opts.body !== undefined) {
      payload = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)
      if (!lowerKeys.has('content-type'))
        headers['content-type'] = opts.contentType || 'application/json'
    }

    const res = await fetch(url, {
      method: upperMethod,
      headers,
      body: payload as BodyInit | undefined,
      redirect: 'manual',
    })

    const rawSetCookies = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : []
    this.applySetCookies(rawSetCookies)

    const text = await res.text()
    let data: unknown = null
    if (text) {
      try {
        data = JSON.parse(text)
      }
      catch {
        data = text
      }
    }

    if (
      res.ok
      && data
      && typeof data === 'object'
      && (path.includes('/v1/auth/setup') || path.includes('/v1/auth/login') || path.includes('/v1/auth/me'))
    ) {
      const maybeToken = (data as Record<string, unknown>).csrfToken
      if (typeof maybeToken === 'string' && maybeToken)
        this.csrfToken = maybeToken
    }

    if (res.ok && path.includes('/v1/auth/logout')) {
      this.csrfToken = null
    }

    return {
      status: res.status,
      headers: res.headers,
      rawSetCookies,
      text,
      data: data as T,
    }
  }

  get<T = any>(path: string, opts?: RequestOpts) {
    return this.request<T>('GET', path, opts)
  }

  post<T = any>(path: string, body?: unknown, opts: RequestOpts = {}) {
    return this.request<T>('POST', path, body === undefined ? opts : { ...opts, body })
  }

  patch<T = any>(path: string, body?: unknown, opts: RequestOpts = {}) {
    return this.request<T>('PATCH', path, body === undefined ? opts : { ...opts, body })
  }

  put<T = any>(path: string, body?: unknown, opts: RequestOpts = {}) {
    return this.request<T>('PUT', path, body === undefined ? opts : { ...opts, body })
  }

  delete<T = any>(path: string, opts?: RequestOpts) {
    return this.request<T>('DELETE', path, opts)
  }

  options<T = any>(path: string, opts?: RequestOpts) {
    return this.request<T>('OPTIONS', path, opts)
  }

  async setup(payload: { username: string; email?: string; password: string; bootstrapKey?: string }) {
    return await this.post('/v1/auth/setup', payload)
  }

  async login(payload: { identifier: string; password: string; rememberMe?: boolean }) {
    return await this.post('/v1/auth/login', payload)
  }

  async logout() {
    return await this.post('/v1/auth/logout', {})
  }

  async me() {
    return await this.get('/v1/auth/me')
  }

  /**
   * Streams raw chunks over Node `http.request` using `Transfer-Encoding: chunked`
   * (no `Content-Length`) to verify early streaming 413 abort without OOM.
   */
  async postChunked(
    path: string,
    chunks: Array<string | Buffer>,
    extraHeaders: Record<string, string> = {},
  ): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string; data: any }> {
    const target = new URL(path.startsWith('/') ? path : `/${path}`, this.baseUrl)
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'transfer-encoding': 'chunked',
      ...extraHeaders,
    }
    const lower = new Set(Object.keys(headers).map(k => k.toLowerCase()))
    if (this.cookies.size > 0 && !lower.has('cookie'))
      headers['cookie'] = this.cookieHeader()
    if (this.csrfToken && !lower.has('x-csrf-token') && !lower.has('x-api-key') && !lower.has('authorization'))
      headers['x-csrf-token'] = this.csrfToken

    return await new Promise((resolveReq, rejectReq) => {
      let settled = false
      const req = http.request(
        {
          hostname: target.hostname,
          port: Number(target.port),
          path: target.pathname + target.search,
          method: 'POST',
          headers,
        },
        (res) => {
          const resChunks: Buffer[] = []
          res.on('data', d => resChunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)))
          res.on('end', () => {
            if (settled)
              return
            settled = true
            const text = Buffer.concat(resChunks).toString('utf8')
            let data: unknown = text
            try {
              data = text ? JSON.parse(text) : null
            }
            catch {
              data = text
            }
            resolveReq({
              status: res.statusCode ?? 0,
              headers: res.headers,
              text,
              data,
            })
          })
        },
      )

      req.on('error', (err) => {
        if (settled)
          return
        // If server intentionally destroyed the socket right after sending 413, wait briefly for response or reject
        setTimeout(() => {
          if (!settled) {
            settled = true
            rejectReq(err)
          }
        }, 50)
      })

      ;(async () => {
        for (const chunk of chunks) {
          if (req.destroyed || settled)
            break
          req.write(chunk)
          await sleep(5)
        }
        if (!req.destroyed)
          req.end()
      })().catch(() => {})
    })
  }
}

export function hmacSha256(secret: string, body: string | Buffer): string {
  return createHmac('sha256', secret).update(body).digest('hex')
}

export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id?: string | number | null
  result?: any
  error?: { code: number; message: string; data?: any }
}

export class McpE2eClient {
  private nextId = 1
  private sessionId: string | null = null
  private mode: 'http' | 'stdio'
  private baseUrl?: string
  private headers: Record<string, string>
  private proc?: ChildProcess
  private stdoutBuf = ''
  private pending = new Map<number, { resolve: (v: JsonRpcResponse) => void; reject: (e: Error) => void }>()

  private constructor(mode: 'http' | 'stdio', opts: { baseUrl?: string; headers?: Record<string, string>; proc?: ChildProcess }) {
    this.mode = mode
    this.baseUrl = opts.baseUrl
    this.headers = opts.headers ?? {}
    this.proc = opts.proc
  }

  static connectHttp(baseUrl: string, auth?: { apiKey?: string; bearerToken?: string; cookie?: string; csrfToken?: string }): McpE2eClient {
    const headers: Record<string, string> = {}
    if (auth?.apiKey)
      headers['x-api-key'] = auth.apiKey
    if (auth?.bearerToken)
      headers['authorization'] = `Bearer ${auth.bearerToken}`
    if (auth?.cookie)
      headers['cookie'] = auth.cookie
    if (auth?.csrfToken)
      headers['x-csrf-token'] = auth.csrfToken
    return new McpE2eClient('http', { baseUrl: baseUrl.replace(/\/+$/, ''), headers })
  }

  static async connectStdio(opts: { dataDir: string; apiKey?: string; adminFlag?: boolean }): Promise<McpE2eClient> {
    const stdioScript = resolve(PROJECT_ROOT, 'server/mcp/stdio.ts')
    const tsxBin = resolve(PROJECT_ROOT, 'node_modules/.bin/tsx')
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PULSE_DATA_DIR: opts.dataDir,
    }
    if (opts.apiKey)
      env.PULSE_MCP_API_KEY = opts.apiKey
    else
      delete env.PULSE_MCP_API_KEY

    const scriptArgs = opts.adminFlag ? ['--admin'] : []
    const cmd = existsSync(tsxBin) ? tsxBin : process.execPath
    const args = existsSync(tsxBin)
      ? [stdioScript, ...scriptArgs]
      : ['--experimental-strip-types', stdioScript, ...scriptArgs]

    const proc = spawn(cmd, args, {
      cwd: PROJECT_ROOT,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    const client = new McpE2eClient('stdio', { proc })
    proc.stdout?.on('data', (chunk: Buffer) => {
      client.handleStdioData(chunk.toString('utf8'))
    })
    proc.once('exit', (code) => {
      for (const [, p] of client.pending)
        p.reject(new Error(`MCP stdio exited unexpectedly with code ${code}`))
      client.pending.clear()
    })
    return client
  }

  private handleStdioData(text: string): void {
    this.stdoutBuf += text
    const lines = this.stdoutBuf.split(/\r?\n/)
    this.stdoutBuf = lines.pop() ?? ''
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed)
        continue
      try {
        const msg = JSON.parse(trimmed) as JsonRpcResponse
        if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
          const waiter = this.pending.get(msg.id)!
          this.pending.delete(msg.id)
          waiter.resolve(msg)
        }
      }
      catch {
        // Ignore non-JSON log lines on stdout if any
      }
    }
  }

  async rawHttpPost(body: string | object, extraHeaders: Record<string, string> = {}): Promise<{ status: number; headers: Headers; text: string; messages: JsonRpcResponse[] }> {
    if (this.mode !== 'http' || !this.baseUrl)
      throw new Error('rawHttpPost requires http mode')

    const reqHeaders: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...this.headers,
      ...extraHeaders,
    }
    if (this.sessionId && !reqHeaders['mcp-session-id'])
      reqHeaders['mcp-session-id'] = this.sessionId

    const res = await fetch(`${this.baseUrl}/v1/mcp`, {
      method: 'POST',
      headers: reqHeaders,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })

    const sid = res.headers.get('mcp-session-id')
    if (sid)
      this.sessionId = sid

    const text = await res.text()
    const ct = res.headers.get('content-type') || ''
    const messages: JsonRpcResponse[] = []

    if (ct.includes('text/event-stream')) {
      for (const block of text.split(/\r?\n\r?\n/)) {
        const dataLines = block
          .split(/\r?\n/)
          .filter(l => l.startsWith('data:'))
          .map(l => l.slice(5).trim())
        if (!dataLines.length)
          continue
        const joined = dataLines.join('\n')
        try {
          messages.push(JSON.parse(joined) as JsonRpcResponse)
        }
        catch {
          // ignore non-json SSE comments/pings
        }
      }
    }
    else if (text.trim()) {
      try {
        const parsed = JSON.parse(text)
        if (Array.isArray(parsed))
          messages.push(...parsed)
        else
          messages.push(parsed as JsonRpcResponse)
      }
      catch {
        // leave messages empty on non-JSON error
      }
    }

    return { status: res.status, headers: res.headers, text, messages }
  }

  async rpc(method: string, params?: Record<string, unknown>): Promise<JsonRpcResponse> {
    const id = this.nextId++
    const payload = { jsonrpc: '2.0' as const, id, method, ...(params !== undefined ? { params } : {}) }

    if (this.mode === 'http') {
      const res = await this.rawHttpPost(payload)
      if (res.status >= 400) {
        const errMsg = res.messages[0]?.error?.message || res.text || `HTTP ${res.status}`
        throw new Error(`MCP HTTP ${res.status}: ${errMsg}`)
      }
      const match = res.messages.find(m => m.id === id) ?? res.messages[0]
      if (!match)
        throw new Error(`MCP HTTP returned empty JSON-RPC response: ${res.text}`)
      return match
    }

    if (!this.proc || !this.proc.stdin)
      throw new Error('MCP stdio process is not running')

    return await new Promise<JsonRpcResponse>((resolveRpc, rejectRpc) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rejectRpc(new Error(`MCP stdio timeout waiting for ${method} (id=${id})`))
      }, 15_000)

      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer)
          resolveRpc(v)
        },
        reject: (e) => {
          clearTimeout(timer)
          rejectRpc(e)
        },
      })

      this.proc!.stdin!.write(`${JSON.stringify(payload)}\n`)
    })
  }

  async notify(method: string, params?: Record<string, unknown>): Promise<void> {
    const payload = { jsonrpc: '2.0' as const, method, ...(params !== undefined ? { params } : {}) }
    if (this.mode === 'http') {
      await this.rawHttpPost(payload)
    }
    else if (this.proc?.stdin) {
      this.proc.stdin.write(`${JSON.stringify(payload)}\n`)
    }
  }

  async initialize(): Promise<JsonRpcResponse> {
    const res = await this.rpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'pulse-e2e', version: '1.0.0' },
    })
    if (!res.error)
      await this.notify('notifications/initialized', {})
    return res
  }

  async listTools(): Promise<Array<{ name: string; description?: string; inputSchema?: any }>> {
    const res = await this.rpc('tools/list', {})
    if (res.error)
      throw new Error(`tools/list error ${res.error.code}: ${res.error.message}`)
    return (res.result?.tools ?? []) as Array<{ name: string; description?: string; inputSchema?: any }>
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<{ isError?: boolean; content: Array<{ type: string; text?: string }>; parsed?: any; rpcError?: { code: number; message: string } }> {
    const res = await this.rpc('tools/call', { name, arguments: args })
    if (res.error) {
      return {
        isError: true,
        content: [{ type: 'text', text: res.error.message }],
        rpcError: res.error,
      }
    }
    const content = (res.result?.content ?? []) as Array<{ type: string; text?: string }>
    let parsed: unknown = undefined
    const firstText = content.find(c => c.type === 'text' && typeof c.text === 'string')?.text
    if (firstText) {
      try {
        parsed = JSON.parse(firstText)
      }
      catch {
        parsed = firstText
      }
    }
    return {
      isError: Boolean(res.result?.isError),
      content,
      parsed,
    }
  }

  async close(): Promise<void> {
    if (this.mode === 'http' && this.baseUrl && this.sessionId) {
      await fetch(`${this.baseUrl}/v1/mcp`, {
        method: 'DELETE',
        headers: { ...this.headers, 'mcp-session-id': this.sessionId },
      }).catch(() => {})
      this.sessionId = null
    }
    if (this.mode === 'stdio' && this.proc) {
      const p = this.proc
      this.proc = undefined
      p.stdin?.end()
      if (!p.killed)
        p.kill('SIGTERM')
    }
  }
}

export class BrowserE2eHelper {
  static async fetchHtmlWithHeaders(
    baseUrl: string,
    path: string,
    opts: { cookie?: string; headers?: Record<string, string> } = {},
  ): Promise<{ status: number; headers: Headers; html: string }> {
    const url = `${baseUrl.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`
    const headers: Record<string, string> = { ...opts.headers }
    if (opts.cookie)
      headers.cookie = opts.cookie
    const res = await fetch(url, { headers, redirect: 'manual' })
    const html = await res.text()
    return { status: res.status, headers: res.headers, html }
  }

  static resolveChromiumExecutable(): string | undefined {
    const candidates: string[] = []
    const envExec = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim()
    if (envExec)
      candidates.push(envExec)

    const cacheRoots = [
      process.env.PLAYWRIGHT_BROWSERS_PATH?.trim(),
      join(homedir(), 'Library/Caches/ms-playwright'),
      join(homedir(), '.cache/ms-playwright'),
    ].filter((v): v is string => Boolean(v) && v !== '0')

    for (const root of cacheRoots) {
      if (!existsSync(root))
        continue
      try {
        const entries = readdirSync(root).sort().reverse()
        for (const entry of entries) {
          if (entry.startsWith('chromium_headless_shell-')) {
            candidates.push(
              join(root, entry, 'chrome-headless-shell-mac-arm64/chrome-headless-shell'),
              join(root, entry, 'chrome-headless-shell-mac-x64/chrome-headless-shell'),
              join(root, entry, 'chrome-linux/headless_shell'),
              join(root, entry, 'chrome-headless-shell-linux64/chrome-headless-shell'),
            )
          }
          else if (entry.startsWith('chromium-')) {
            candidates.push(
              join(root, entry, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
              join(root, entry, 'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
              join(root, entry, 'chrome-linux/chrome'),
            )
          }
        }
      }
      catch {
        // Ignore unreadable cache dirs
      }
    }

    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
    )

    for (const p of candidates) {
      if (existsSync(p))
        return p
    }
    return undefined
  }

  static async launchBrowser(): Promise<any> {
    const pwModuleName = 'playwright'
    const pwCoreModuleName = 'playwright-core'
    let pw: any = null
    try {
      pw = await import(/* @vite-ignore */ pwModuleName)
    }
    catch {
      try {
        pw = await import(/* @vite-ignore */ pwCoreModuleName)
      }
      catch (err) {
        throw new Error(
          `Playwright is required for browser UI tests but neither "playwright" nor "playwright-core" is installed: ${String(err)}`,
        )
      }
    }

    const chromium = pw.chromium ?? pw.default?.chromium
    if (!chromium)
      throw new Error('Playwright module loaded without chromium launcher')

    let executablePath: string | undefined
    try {
      const def = typeof chromium.executablePath === 'function' ? chromium.executablePath() : ''
      if (def && existsSync(def))
        executablePath = def
    }
    catch {
      // Fall back to explicit cache/Chrome resolution
    }
    if (!executablePath)
      executablePath = BrowserE2eHelper.resolveChromiumExecutable()

    if (!executablePath)
      throw new Error('No Chromium executable found for Playwright (checked PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, ms-playwright cache, and Google Chrome)')

    return await chromium.launch({
      headless: true,
      executablePath,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    })
  }
}
