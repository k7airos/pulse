import { z } from 'zod'
import { requireAuth } from '../../../utils/auth/apiKey'
import { assertResourceScope } from '../../../utils/auth/scope'
import { parseWith, readJsonBody } from '../../../utils/http'
import {
  VOC_CATEGORIES,
  VOC_PRIORITIES,
  VOC_SENTIMENTS,
  VOC_STATUSES,
  getVocById,
  updateVocItem,
} from '../../../utils/store/voc'

const bodySchema = z.object({
  title: z.string().trim().max(256).nullable().optional(),
  content: z.string().trim().min(1).max(10_000).optional(),
  sentiment: z.enum(VOC_SENTIMENTS).optional(),
  category: z.enum(VOC_CATEGORIES).optional(),
  priority: z.enum(VOC_PRIORITIES).optional(),
  status: z.enum(VOC_STATUSES).optional(),
  tags: z.array(z.string().trim().min(1).max(48)).max(20).optional(),
}).refine(
  b => b.title !== undefined || b.content !== undefined || b.sentiment !== undefined || b.category !== undefined || b.priority !== undefined || b.status !== undefined || b.tags !== undefined,
  { message: 'At least one field must be provided' },
)

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'admin')
  const vocId = getRouterParam(event, 'vocId')!
  const existing = getVocById(vocId)
  if (!existing)
    throw createError({ statusCode: 404, statusMessage: 'VOC feedback not found' })
  assertResourceScope(auth, existing.scopeId)

  const body = parseWith(bodySchema, await readJsonBody(event, 64 * 1024))
  return { item: updateVocItem(vocId, body) }
})
