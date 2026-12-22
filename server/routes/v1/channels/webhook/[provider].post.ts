import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { requireAuth, resolveWebsiteById } from '../../../../utils/auth/apiKey'
import { GLOBAL_SCOPE, parseOptionalScopeId, resolveWriteScope } from '../../../../utils/auth/scope'
import { decryptWebhookSecret } from '../../../../utils/auth/webhookSecret'
import { clientIp, parseOptionalStringParam, parseWith, readRawBodyBytes } from '../../../../utils/http'
import { rateLimit, rateLimitPeek } from '../../../../utils/rateLimit'
import { EXTERNAL_CHANNELS, SOURCE_KEY_MAX, findWebhookConnector, ingestChannelData } from '../../../../utils/store/channels'
import type { ExternalChannel } from '../../../../utils/store/channels'
import { isValidDay } from '../../../../utils/tz'

const daySchema = z.string().refine(isValidDay, 'day must be a valid YYYY-MM-DD calendar date')

const recordSchema = z.object({
  day: daySchema,
  lagDays: z.number().int().min(0).max(30).optional(),
  metrics: z.record(z.string(), z.unknown()),
  dimensions: z.record(z.string(), z.unknown()).optional(),
})

const snapshotSchema = z.object({
  snapshotAt: z.number().finite().optional(),
  status: z.string().trim().min(1).max(64).optional(),
  summary: z.record(z.string(), z.unknown()).optional(),
  items: z.array(z.unknown()).max(1000).optional(),
})

const payloadSchema = z.object({
  websiteId: z.string().trim().max(64).nullable().optional(),
  sourceKey: z.string().trim().min(1).max(SOURCE_KEY_MAX).optional(),
  mode: z.enum(['daily', 'snapshot']).optional(),
  day: daySchema.optional(),
  lagDays: z.number().int().min(0).max(30).optional(),
  metrics: z.record(z.string(), z.unknown()).optional(),
  dimensions: z.record(z.string(), z.unknown()).optional(),
  records: z.array(recordSchema).min(1).max(1000).optional(),
  snapshot: snapshotSchema.optional(),
})

const utf8Fatal = new TextDecoder('utf-8', { fatal: true })

export default defineEventHandler(async (event) => {
  const providerRaw = (getRouterParam(event, 'provider') || '').trim()
  if (!EXTERNAL_CHANNELS.includes(providerRaw as ExternalChannel))
    throw createError({ statusCode: 400, statusMessage: `Unknown channel provider: ${providerRaw}` })
  const provider = providerRaw as ExternalChannel

  const rawBuf = await readRawBodyBytes(event, 512 * 1024)
  let rawObj: Record<string, unknown> | null = null
  try {
    const parsed = JSON.parse(utf8Fatal.decode(rawBuf))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      rawObj = parsed as Record<string, unknown>
  }
  catch {
    rawObj = null
  }

  const q = getQuery(event)
  const queryWebsiteId = parseOptionalScopeId(q.websiteId)
  const querySourceKey = parseOptionalStringParam(q.sourceKey, 'sourceKey')
  const peekWebsiteId = typeof rawObj?.websiteId === 'string' && rawObj.websiteId.trim() ? rawObj.websiteId.trim() : null
  const peekSourceKey = typeof rawObj?.sourceKey === 'string' && rawObj.sourceKey.trim() ? rawObj.sourceKey.trim() : undefined

  const pulseSig = getRequestHeader(event, 'x-pulse-signature')
  const hubSig = getRequestHeader(event, 'x-hub-signature-256')
  const sigHeader = pulseSig !== undefined ? pulseSig : hubSig
  let scopeId: string
  let sourceKey = querySourceKey || peekSourceKey

  if (sigHeader !== undefined) {
    const ip = clientIp(event)
    const failKey = `authfail:${ip}`
    if (!rateLimitPeek(failKey))
      throw createError({ statusCode: 429, statusMessage: 'Too many failed attempts' })

    const rawSiteId = queryWebsiteId || peekWebsiteId || ''
    if (rawSiteId && rawSiteId !== GLOBAL_SCOPE) {
      const site = await resolveWebsiteById(rawSiteId)
      if (!site) {
        rateLimit(failKey, 30, 60_000)
        throw createError({ statusCode: 401, statusMessage: 'Invalid webhook signature' })
      }
      scopeId = site.id
    }
    else {
      scopeId = GLOBAL_SCOPE
    }

    const conn = findWebhookConnector(scopeId, provider, sourceKey)
    if (!conn || !conn.webhookSecretEnc) {
      rateLimit(failKey, 30, 60_000)
      throw createError({ statusCode: 401, statusMessage: 'Invalid webhook signature' })
    }

    const hex = sigHeader.trim().replace(/^sha256=/i, '')
    if (!/^[0-9a-f]{64}$/i.test(hex)) {
      rateLimit(failKey, 30, 60_000)
      throw createError({ statusCode: 401, statusMessage: 'Invalid webhook signature' })
    }

    const secret = decryptWebhookSecret(conn.webhookSecretEnc)
    const expected = createHmac('sha256', secret).update(rawBuf).digest()
    const actual = Buffer.from(hex, 'hex')
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      rateLimit(failKey, 30, 60_000)
      throw createError({ statusCode: 401, statusMessage: 'Invalid webhook signature' })
    }
    sourceKey = sourceKey || conn.sourceKey
  }
  else {
    const auth = await requireAuth(event, 'collect')
    scopeId = await resolveWriteScope(auth, queryWebsiteId ?? peekWebsiteId)
  }

  if (!rawObj)
    throw createError({ statusCode: 400, statusMessage: 'Invalid JSON body' })
  const body = parseWith(payloadSchema, rawObj)

  const mode = body.mode || (body.snapshot ? 'snapshot' : 'daily')
  if (mode === 'snapshot') {
    if (!body.snapshot)
      throw createError({ statusCode: 400, statusMessage: 'snapshot payload required for snapshot mode' })
    return ingestChannelData({
      scopeId,
      channel: provider,
      sourceKey,
      mode: 'snapshot',
      snapshot: body.snapshot,
    })
  }

  const records = body.records || (body.day && body.metrics
    ? [{ day: body.day, lagDays: body.lagDays, metrics: body.metrics, dimensions: body.dimensions }]
    : null)
  if (!records)
    throw createError({ statusCode: 400, statusMessage: 'Provide records[] or day + metrics' })

  return ingestChannelData({
    scopeId,
    channel: provider,
    sourceKey,
    mode: 'daily',
    lagDays: body.lagDays,
    records,
  })
})
