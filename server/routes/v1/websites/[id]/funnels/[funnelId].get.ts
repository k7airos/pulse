import { loadSite, resolveRange } from '../../../../../utils/siteRequest'
import { parseFilters } from '../../../../../utils/store/filters'
import { getFunnel, runFunnel } from '../../../../../utils/store/funnels'
import { parseFunnelGroupBy } from '../../../../../utils/store/report'

export default defineEventHandler(async (event) => {
  const site = await loadSite(event, 'read')
  const funnelId = getRouterParam(event, 'funnelId')!
  const funnel = getFunnel(site.id, funnelId)
  if (!funnel)
    throw createError({ statusCode: 404, statusMessage: 'Funnel not found' })

  const q = getQuery(event)
  const { startDay, endDay } = resolveRange(site, q)
  const groupBy = parseFunnelGroupBy(q.groupBy)
  const result = runFunnel(site.id, funnel, startDay, endDay, parseFilters(q), { groupBy })

  return {
    funnel,
    startDay,
    endDay,
    result,
    ...(result.groups ? { groups: result.groups } : {}),
  }
})
