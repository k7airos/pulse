import { z } from 'zod'
import { requireAuth } from '../../../utils/auth/apiKey'
import { resolveWriteScope } from '../../../utils/auth/scope'
import { parseWith, readJsonBody } from '../../../utils/http'
import { EXTERNAL_CHANNELS, SOURCE_KEY_MAX, ingestChannelData } from '../../../utils/store/channels'
import { isValidDay } from '../../../utils/tz'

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

const bodySchema = z.object({
  websiteId: z.string().trim().max(64).nullable().optional(),
  channel: z.enum(EXTERNAL_CHANNELS),
  sourceKey: z.string().trim().min(1).max(SOURCE_KEY_MAX).optional(),
  mode: z.enum(['daily', 'snapshot']).optional(),
  day: daySchema.optional(),
  lagDays: z.number().int().min(0).max(30).optional(),
  metrics: z.record(z.string(), z.unknown()).optional(),
  dimensions: z.record(z.string(), z.unknown()).optional(),
  records: z.array(recordSchema).min(1).max(1000).optional(),
  snapshot: snapshotSchema.optional(),
})

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'collect')
  const body = parseWith(bodySchema, await readJsonBody(event, 1024 * 1024))
  const scopeId = await resolveWriteScope(auth, body.websiteId)
  const mode = body.mode || (body.snapshot ? 'snapshot' : 'daily')

  if (mode === 'snapshot') {
    if (!body.snapshot)
      throw createError({ statusCode: 400, statusMessage: 'snapshot payload required for snapshot mode' })
    return ingestChannelData({
      scopeId,
      channel: body.channel,
      sourceKey: body.sourceKey,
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
    channel: body.channel,
    sourceKey: body.sourceKey,
    mode: 'daily',
    lagDays: body.lagDays,
    records,
  })
})
