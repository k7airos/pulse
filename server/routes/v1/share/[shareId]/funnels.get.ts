import { clientIp } from '../../../../utils/http'
import { rateLimit } from '../../../../utils/rateLimit'
import { loadSharedSite } from '../../../../utils/siteRequest'
import { buildFunnels } from '../../../../utils/store/report'

export default defineEventHandler((event) => {
  if (!rateLimit(`share-funnels:${clientIp(event)}`, 30, 60_000))
    throw createError({ statusCode: 429, statusMessage: 'Rate limit' })
  return buildFunnels(loadSharedSite(event), getQuery(event), { isPublicShare: true })
})
