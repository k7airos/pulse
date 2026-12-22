import { z } from 'zod'
import { requireAuth } from '../../../utils/auth/apiKey'
import { resolveWriteScope } from '../../../utils/auth/scope'
import { parseWith, readJsonBody } from '../../../utils/http'
import { EXTERNAL_CHANNELS, SOURCE_KEY_MAX, upsertConnector } from '../../../utils/store/channels'

const bodySchema = z.object({
  websiteId: z.string().trim().max(64).nullable().optional(),
  channel: z.enum(EXTERNAL_CHANNELS),
  name: z.string().trim().min(1).max(128),
  sourceKey: z.string().trim().min(1).max(SOURCE_KEY_MAX).optional(),
  lagDays: z.number().int().min(0).max(30).optional(),
  webhookSecret: z.string().trim().min(8).max(256).nullable().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  enabled: z.boolean().optional(),
})

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'admin')
  const body = parseWith(bodySchema, await readJsonBody(event, 32 * 1024))
  const scopeId = await resolveWriteScope(auth, body.websiteId)
  const connector = upsertConnector({
    scopeId,
    channel: body.channel,
    name: body.name,
    sourceKey: body.sourceKey,
    lagDays: body.lagDays,
    webhookSecret: body.webhookSecret,
    config: body.config,
    enabled: body.enabled,
  })
  return { connector }
})
