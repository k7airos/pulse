import { parseOptionalStringParam } from '../../../../utils/http'
import { loadSite, resolveRange } from '../../../../utils/siteRequest'
import { parseFilters } from '../../../../utils/store/filters'
import { getRetention } from '../../../../utils/store/retention'

export default defineEventHandler(async (event) => {
  const site = await loadSite(event, 'read')
  const q = getQuery(event)
  const { startDay, endDay } = resolveRange(site, q, 30)
  const granularityRaw = (parseOptionalStringParam(q.granularity, 'granularity') || 'day').toLowerCase()
  if (granularityRaw !== 'day' && granularityRaw !== 'week')
    throw createError({ statusCode: 400, statusMessage: 'granularity must be day or week' })

  let offsets: number[] | undefined
  const offsetsRaw = parseOptionalStringParam(q.offsets, 'offsets')
  if (offsetsRaw) {
    const parsed = offsetsRaw
      .split(',')
      .map(s => Number(s.trim()))
      .filter(n => Number.isInteger(n) && n >= 0 && n <= 365)
    if (parsed.length)
      offsets = parsed
  }

  const filters = parseFilters(q)
  return {
    startDay,
    endDay,
    granularity: (granularityRaw || 'day') as 'day' | 'week',
    ...getRetention(site.id, {
      startDay,
      endDay,
      granularity: (granularityRaw || 'day') as 'day' | 'week',
      offsets,
      filters,
    }),
  }
})
