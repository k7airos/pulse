import { assertGlobalAdmin, listKeys, requireAuth } from '../../../utils/auth/apiKey'

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'admin')
  assertGlobalAdmin(auth)

  const rawScope = getQuery(event).scope
  if (rawScope === undefined || rawScope === '' || rawScope === 'global')
    return { keys: await listKeys(null) }
  if (rawScope === 'all')
    return { keys: await listKeys() }

  throw createError({ statusCode: 400, statusMessage: 'Invalid scope parameter (expected global or all)' })
})
