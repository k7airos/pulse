import { z } from 'zod'
import { requireAuth } from '../../../utils/auth/apiKey'
import { assertResourceScope } from '../../../utils/auth/scope'
import { parseWith, readJsonBody } from '../../../utils/http'
import { getExperimentById, updateExperiment } from '../../../utils/store/experiments'
import { isValidDay } from '../../../utils/tz'

const daySchema = z.string().refine(isValidDay, 'day must be a valid YYYY-MM-DD calendar date')

const variantSchema = z.union([
  z.string().trim().min(1).max(64),
  z.object({
    key: z.string().trim().min(1).max(64),
    label: z.string().trim().max(128).optional(),
    description: z.string().trim().max(512).optional(),
  }),
])

const bodySchema = z.object({
  name: z.string().trim().min(1).max(128).optional(),
  hypothesis: z.string().trim().max(1000).nullable().optional(),
  channel: z.string().trim().min(1).max(64).optional(),
  status: z.enum(['draft', 'running', 'paused', 'completed']).optional(),
  controlVariant: z.string().trim().min(1).max(64).optional(),
  variants: z.array(variantSchema).min(2).max(16).optional(),
  targetMetric: z.string().trim().min(1).max(64).optional(),
  goalId: z.string().trim().max(64).nullable().optional(),
  goalType: z.enum(['path', 'event']).nullable().optional(),
  goalValue: z.string().trim().max(256).nullable().optional(),
  startDay: daySchema.nullable().optional(),
  endDay: daySchema.nullable().optional(),
})

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'admin')
  const expId = getRouterParam(event, 'expId')!
  const exp = getExperimentById(expId)
  if (!exp)
    throw createError({ statusCode: 404, statusMessage: 'Experiment not found' })
  assertResourceScope(auth, exp.scopeId)
  const body = parseWith(bodySchema, await readJsonBody(event, 32 * 1024))
  return { experiment: updateExperiment(exp, body) }
})
