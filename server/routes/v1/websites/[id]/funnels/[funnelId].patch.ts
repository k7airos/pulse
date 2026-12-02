import { z } from 'zod'
import { parseWith, readJsonBody } from '../../../../../utils/http'
import { loadSite } from '../../../../../utils/siteRequest'
import { updateFunnel } from '../../../../../utils/store/funnels'

const step = z.object({
  type: z.enum(['path', 'event']),
  value: z.string().trim().min(1).max(256),
}).refine(s => s.type !== 'path' || s.value.startsWith('/'), { message: 'path steps must start with "/"', path: ['value'] })

const bodySchema = z.object({
  name: z.string().trim().min(1).max(128).optional(),
  steps: z.array(step).min(2).max(8).optional(),
  windowMinutes: z.number().int().min(1).max(10080).optional(),
}).refine(
  b => b.name !== undefined || b.steps !== undefined || b.windowMinutes !== undefined,
  { message: 'At least one field (name, steps, windowMinutes) must be provided' },
)

export default defineEventHandler(async (event) => {
  const site = await loadSite(event, 'admin')
  const funnelId = getRouterParam(event, 'funnelId')!
  const body = parseWith(bodySchema, await readJsonBody(event, 4 * 1024))
  const funnel = updateFunnel(site.id, funnelId, body)
  if (!funnel)
    throw createError({ statusCode: 404, statusMessage: 'Funnel not found' })
  return { funnel }
})
