import { loadSite } from '../../../../utils/siteRequest'
import { buildInsights } from '../../../../utils/store/insights'

export default defineEventHandler(async (event) => {
  const site = await loadSite(event, 'read')
  return buildInsights(site, getQuery(event))
})
