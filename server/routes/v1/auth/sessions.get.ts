import { adminUsers } from '../../../database/schema'
import { assertGlobalAdmin, requireAuth } from '../../../utils/auth/apiKey'
import { listUserSessions } from '../../../utils/auth/session'
import { useDb } from '../../../utils/db'

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'admin')
  assertGlobalAdmin(auth)

  let userId = auth.userId
  if (!userId) {
    const db = useDb()
    const rows = await db.select({ id: adminUsers.id }).from(adminUsers).limit(1)
    userId = rows[0]?.id
  }
  if (!userId)
    return { sessions: [] }

  const sessions = await listUserSessions(userId, auth.authType === 'session' ? auth.keyId : undefined)
  return { sessions }
})
