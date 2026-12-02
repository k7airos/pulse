import { z } from 'zod'
import { requireAuth } from '../../../../utils/auth/apiKey'
import { assertResourceScope } from '../../../../utils/auth/scope'
import { parseWith, readJsonBody } from '../../../../utils/http'
import { getExperimentById, upsertExperimentMetrics } from '../../../../utils/store/experiments'
import { isValidDay } from '../../../../utils/tz'

const metricRecordSchema = z.object({
  day: z.string().refine(isValidDay, 'day must be a valid YYYY-MM-DD calendar date'),
  variant: z.string().trim().min(1).max(64).optional(),
  variantKey: z.string().trim().min(1).max(64).optional(),
  exposures: z.number().int().min(0).max(100_000_000).optional(),
  impressions: z.number().int().min(0).max(100_000_000).optional(),
  clicks: z.number().int().min(0).max(100_000_000).optional(),
  conversions: z.number().int().min(0).max(100_000_000).optional(),
  value: z.number().min(0).max(1e12).optional(),
  notes: z.string().trim().max(512).nullable().optional(),
  mode: z.enum(['replace', 'increment']).optional(),
}).refine(r => Boolean(r.variant || r.variantKey), { message: 'variant or variantKey is required' })

const bodySchema = z.union([
  z.object({
    records: z.array(metricRecordSchema).min(1).max(366),
  }),
  metricRecordSchema,
])

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'collect')
  const expId = getRouterParam(event, 'expId')!
  const exp = getExperimentById(expId)
  if (!exp)
    throw createError({ statusCode: 404, statusMessage: 'Experiment not found' })
  assertResourceScope(auth, exp.scopeId)

  const body = parseWith(bodySchema, await readJsonBody(event, 256 * 1024))
  const rawList = 'records' in body ? body.records : [body]
  const normalized = rawList.map(r => ({
    ...r,
    variant: (r.variant || r.variantKey)!,
  }))
  return upsertExperimentMetrics(exp, normalized)
})
