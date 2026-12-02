import { requireAuth } from '../../../../utils/auth/apiKey'
import { assertResourceScope } from '../../../../utils/auth/scope'
import { parseOptionalStringParam } from '../../../../utils/http'
import { getExperimentById, getExperimentResults } from '../../../../utils/store/experiments'
import { parseOptionalDay } from '../../../../utils/tz'

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'read')
  const expId = getRouterParam(event, 'expId')!
  const exp = getExperimentById(expId)
  if (!exp)
    throw createError({ statusCode: 404, statusMessage: 'Experiment not found' })
  assertResourceScope(auth, exp.scopeId)

  const q = getQuery(event)
  const startDay = parseOptionalDay(q.startDay, 'startDay')
  const endDay = parseOptionalDay(q.endDay, 'endDay')
  if (startDay && endDay && startDay > endDay)
    throw createError({ statusCode: 400, statusMessage: 'startDay must be <= endDay' })
  const includeAutoRaw = parseOptionalStringParam(q.includeAutoEvents, 'includeAutoEvents')
  const includeAutoEvents = includeAutoRaw !== '0' && includeAutoRaw !== 'false'

  return getExperimentResults(exp, { startDay, endDay, includeAutoEvents })
})
