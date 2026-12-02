import { requireAuth } from '../../../utils/auth/apiKey'
import { parseOptionalScopeId, resolveReadScopeFilter } from '../../../utils/auth/scope'
import { intParam, parseOptionalStringParam } from '../../../utils/http'
import { queryVoc } from '../../../utils/store/voc'
import { parseOptionalDay } from '../../../utils/tz'

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'read')
  const q = getQuery(event)
  const scopeId = resolveReadScopeFilter(auth, parseOptionalScopeId(q.websiteId))

  const str = (k: string) => parseOptionalStringParam(q[k], k) ?? null
  const startDay = parseOptionalDay(q.startDay, 'startDay') ?? null
  const endDay = parseOptionalDay(q.endDay, 'endDay') ?? null
  if (startDay && endDay && startDay > endDay)
    throw createError({ statusCode: 400, statusMessage: 'startDay must be <= endDay' })

  return queryVoc({
    scopeId,
    source: str('source'),
    sentiment: str('sentiment'),
    category: str('category'),
    status: str('status'),
    priority: str('priority'),
    tag: str('tag'),
    q: str('q'),
    startDay,
    endDay,
    limit: intParam(q.limit, 50, 1, 200),
    offset: intParam(q.offset, 0, 0, 100_000),
  })
})
