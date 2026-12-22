import { parseWith, readJsonBody } from '../../../../utils/http'
import { loadSite } from '../../../../utils/siteRequest'
import { addChange, changeSchema } from '../../../../utils/store/changes'

export default defineEventHandler(async (event) => {
  const site = await loadSite(event, 'collect')
  return { change: addChange(site, parseWith(changeSchema, await readJsonBody(event, 4 * 1024))) }
})
