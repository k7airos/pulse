import { assertWebsiteAccess, requireAuth, resolveWebsiteById } from '../../utils/auth/apiKey'
import { GLOBAL_SCOPE, parseOptionalScopeId } from '../../utils/auth/scope'
import { buildCockpit } from '../../utils/store/cockpit'
import { parseOptionalDay } from '../../utils/tz'

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'read')
  const q = getQuery(event)
  const rawWebsiteId = parseOptionalScopeId(q.websiteId)

  let scopeId = GLOBAL_SCOPE
  let domain: string | null = null
  let timezone: string | null = null
  let title = 'Growth Cockpit'

  if (auth.websiteId) {
    if (rawWebsiteId && rawWebsiteId !== auth.websiteId)
      throw createError({ statusCode: 403, statusMessage: 'API key not allowed for this website' })
    const site = await resolveWebsiteById(auth.websiteId)
    if (!site)
      throw createError({ statusCode: 404, statusMessage: 'Website not found' })
    scopeId = site.id
    domain = site.domain
    timezone = site.timezone
    title = `${site.name} — Growth Cockpit`
  }
  else if (rawWebsiteId && rawWebsiteId !== GLOBAL_SCOPE) {
    assertWebsiteAccess(auth, rawWebsiteId)
    const site = await resolveWebsiteById(rawWebsiteId)
    if (!site)
      throw createError({ statusCode: 404, statusMessage: 'Website not found' })
    scopeId = site.id
    domain = site.domain
    timezone = site.timezone
    title = `${site.name} — Growth Cockpit`
  }

  const startDay = parseOptionalDay(q.startDay, 'startDay')
  const endDay = parseOptionalDay(q.endDay, 'endDay')
  if (startDay && endDay && startDay > endDay)
    throw createError({ statusCode: 400, statusMessage: 'startDay must be <= endDay' })

  return buildCockpit({
    scopeId,
    domain,
    timezone,
    title,
    days: q.days,
    startDay,
    endDay,
  })
})
