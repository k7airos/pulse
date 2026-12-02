import { loadSite } from '../../../../utils/siteRequest'
import { buildCockpit } from '../../../../utils/store/cockpit'
import { parseOptionalDay } from '../../../../utils/tz'

export default defineEventHandler(async (event) => {
  const site = await loadSite(event, 'read')
  const q = getQuery(event)
  const startDay = parseOptionalDay(q.startDay, 'startDay')
  const endDay = parseOptionalDay(q.endDay, 'endDay')
  if (startDay && endDay && startDay > endDay)
    throw createError({ statusCode: 400, statusMessage: 'startDay must be <= endDay' })

  return buildCockpit({
    scopeId: site.id,
    domain: site.domain,
    timezone: site.timezone,
    title: `${site.name} — Growth Cockpit`,
    days: q.days,
    startDay,
    endDay,
  })
})
