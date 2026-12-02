import { requireAuth } from '../../../utils/auth/apiKey'
import { parseOptionalScopeId, resolveReadScopeFilter } from '../../../utils/auth/scope'
import { parseOptionalStringParam } from '../../../utils/http'
import { listExperiments } from '../../../utils/store/experiments'

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'read')
  const q = getQuery(event)
  const scopeId = resolveReadScopeFilter(auth, parseOptionalScopeId(q.websiteId))
  const status = parseOptionalStringParam(q.status, 'status') ?? null
  const channel = parseOptionalStringParam(q.channel, 'channel') ?? null

  return {
    experiments: listExperiments({ scopeId, status, channel }),
  }
})
