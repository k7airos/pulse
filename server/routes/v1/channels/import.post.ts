import { z } from 'zod'
import { requireAuth } from '../../../utils/auth/apiKey'
import { resolveWriteScope } from '../../../utils/auth/scope'
import { parseWith, readJsonBody } from '../../../utils/http'
import { EXTERNAL_CHANNELS, SOURCE_KEY_MAX, ingestChannelData, parseChannelCsv } from '../../../utils/store/channels'
import { isValidDay } from '../../../utils/tz'

const jsonRecordSchema = z.object({
  day: z.string().refine(isValidDay, 'day must be a valid YYYY-MM-DD calendar date'),
  lagDays: z.number().int().min(0).max(30).optional(),
  metrics: z.record(z.string(), z.unknown()),
  dimensions: z.record(z.string(), z.unknown()).optional(),
})

const bodySchema = z.object({
  websiteId: z.string().trim().max(64).nullable().optional(),
  channel: z.enum(EXTERNAL_CHANNELS),
  sourceKey: z.string().trim().min(1).max(SOURCE_KEY_MAX).optional(),
  lagDays: z.number().int().min(0).max(30).optional(),
  format: z.enum(['json', 'csv']),
  data: z.union([z.string().min(1), z.array(jsonRecordSchema).min(1).max(1000)]),
})

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'admin')
  const body = parseWith(bodySchema, await readJsonBody(event, 1024 * 1024))
  const scopeId = await resolveWriteScope(auth, body.websiteId)

  const records = body.format === 'csv'
    ? parseChannelCsv(typeof body.data === 'string' ? body.data : (() => { throw createError({ statusCode: 400, statusMessage: 'csv format requires string data' }) })())
    : (Array.isArray(body.data) ? body.data : (() => { throw createError({ statusCode: 400, statusMessage: 'json format requires array data' }) })())

  return ingestChannelData({
    scopeId,
    channel: body.channel,
    sourceKey: body.sourceKey,
    mode: 'daily',
    lagDays: body.lagDays,
    records,
  })
})
