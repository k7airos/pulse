import { eq } from 'drizzle-orm'
import { adminSessions } from '../../../../database/schema'
import { assertGlobalAdmin, requireAuth } from '../../../../utils/auth/apiKey'
import { clearSessionCookie, revokeSessionById } from '../../../../utils/auth/session'
import { useDb } from '../../../../utils/db'

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'admin')
  assertGlobalAdmin(auth)

  const id = getRouterParam(event, 'id')!
  const db = useDb()
  const rows = await db.select().from(adminSessions).where(eq(adminSessions.id, id)).limit(1)
  const target = rows[0]
  if (!target)
    throw createError({ statusCode: 404, statusMessage: 'Session not found' })

  if (auth.userId && target.userId !== auth.userId)
    throw createError({ statusCode: 403, statusMessage: 'Global admin key required' })

  await revokeSessionById(id)
  const revokedCurrent = auth.authType === 'session' && id === auth.keyId
  if (revokedCurrent)
    clearSessionCookie(event)

  return { ok: true, id, revokedCurrent }
})
