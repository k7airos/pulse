import { loadSite } from '../../../../utils/siteRequest'
import { listChanges } from '../../../../utils/store/changes'

export default defineEventHandler(async (event) => {
  const site = await loadSite(event, 'read')
  return listChanges(site, getQuery(event))
})
