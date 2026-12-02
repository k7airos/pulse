import { eq } from 'drizzle-orm'
import { adminUsers } from '../../../database/schema'
import { authenticateRequest } from '../../../utils/auth/apiKey'
import { useDb } from '../../../utils/db'

export default defineEventHandler(async (event) => {
  const auth = await authenticateRequest(event)

  if (auth.authType === 'session' && auth.userId) {
    const db = useDb()
    const rows = await db.select({
      id: adminUsers.id,
      username: adminUsers.username,
      email: adminUsers.email,
      lastLoginAt: adminUsers.lastLoginAt,
      mustChangePassword: adminUsers.mustChangePassword,
    }).from(adminUsers).where(eq(adminUsers.id, auth.userId)).limit(1)

    const user = rows[0] || null
    return {
      authType: 'session' as const,
      user: user
        ? {
            id: user.id,
            username: user.username,
            email: user.email,
            lastLoginAt: user.lastLoginAt,
            mustChangePassword: Boolean(user.mustChangePassword),
          }
        : null,
      scopes: auth.scopes,
      websiteId: null,
      csrfToken: auth.csrfToken,
    }
  }

  return {
    authType: 'apikey' as const,
    user: null,
    scopes: auth.scopes,
    websiteId: auth.websiteId,
    keyName: auth.name,
  }
})
