import { requireAuth } from '../../../utils/auth/apiKey'
import { parseOptionalScopeId, resolveReadScopeFilter } from '../../../utils/auth/scope'
import { listConnectorsAndSummary } from '../../../utils/store/channels'

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'read')
  const q = getQuery(event)
  const scopeId = resolveReadScopeFilter(auth, parseOptionalScopeId(q.websiteId))
  return listConnectorsAndSummary(scopeId)
})
