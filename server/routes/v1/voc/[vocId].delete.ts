import { requireAuth } from '../../../utils/auth/apiKey'
import { assertResourceScope } from '../../../utils/auth/scope'
import { deleteVocItem, getVocById } from '../../../utils/store/voc'

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'admin')
  const vocId = getRouterParam(event, 'vocId')!
  const existing = getVocById(vocId)
  if (!existing)
    throw createError({ statusCode: 404, statusMessage: 'VOC feedback not found' })
  assertResourceScope(auth, existing.scopeId)
  deleteVocItem(vocId)
  return { ok: true }
})
