import { loadSite } from '../../../../../utils/siteRequest'
import { deleteChange } from '../../../../../utils/store/changes'

export default defineEventHandler(async (event) => {
  const site = await loadSite(event, 'admin')
  if (!deleteChange(site.id, getRouterParam(event, 'changeId')!))
    throw createError({ statusCode: 404, statusMessage: 'Change not found' })
  return { ok: true }
})
