import { isNull } from 'drizzle-orm'
import { adminSessions } from '../../../database/schema'
import { assertGlobalAdmin, requireAuth } from '../../../utils/auth/apiKey'
import { clearSessionCookie, revokeAllUserSessions } from '../../../utils/auth/session'
import { useDb } from '../../../utils/db'

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'admin')
  assertGlobalAdmin(auth)

  let revokedCount = 0
  if (auth.userId) {
    revokedCount = await revokeAllUserSessions(auth.userId)
  }
  else {
    const db = useDb()
    const now = Date.now()
    const res = await db.update(adminSessions)
      .set({ revokedAt: now })
      .where(isNull(adminSessions.revokedAt))
    revokedCount = res.changes
  }

  clearSessionCookie(event)
  return { ok: true, revokedCount }
})
