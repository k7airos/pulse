import { requireAuth } from '../../../utils/auth/apiKey'
import { parseOptionalScopeId, resolveReadScopeFilter } from '../../../utils/auth/scope'
import { parseOptionalStringParam } from '../../../utils/http'
import { queryChannelMetrics } from '../../../utils/store/channels'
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

  const includeSnapshotsRaw = parseOptionalStringParam(q.includeSnapshots, 'includeSnapshots')
  return queryChannelMetrics({
    scopeId,
    channel: str('channel'),
    sourceKey: str('sourceKey'),
    startDay,
    endDay,
    includeSnapshots: includeSnapshotsRaw === '1' || includeSnapshotsRaw === 'true',
  })
})
