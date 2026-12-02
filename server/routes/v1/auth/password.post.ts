import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { adminUsers } from '../../../database/schema'
import { assertGlobalAdmin, requireAuth } from '../../../utils/auth/apiKey'
import { hashPassword, verifyPassword } from '../../../utils/auth/password'
import { revokeAllUserSessions } from '../../../utils/auth/session'
import { useDb } from '../../../utils/db'
import { parseWith, readJsonBody } from '../../../utils/http'

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(12).max(256),
})

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'admin')
  assertGlobalAdmin(auth)

  const body = parseWith(passwordSchema, await readJsonBody(event, 4 * 1024))
  const db = useDb()

  const rows = auth.userId
    ? await db.select().from(adminUsers).where(eq(adminUsers.id, auth.userId)).limit(1)
    : await db.select().from(adminUsers).limit(1)

  const user = rows[0]
  if (!user)
    throw createError({ statusCode: 404, statusMessage: 'Admin account not found' })

  const ok = await verifyPassword(body.currentPassword, user.passwordHash)
  if (!ok)
    throw createError({ statusCode: 401, statusMessage: 'Current password is incorrect' })

  const nextHash = await hashPassword(body.newPassword)
  const now = Date.now()

  await db.update(adminUsers)
    .set({
      passwordHash: nextHash,
      mustChangePassword: 0,
      updatedAt: now,
    })
    .where(eq(adminUsers.id, user.id))

  await revokeAllUserSessions(user.id, auth.authType === 'session' ? auth.keyId : undefined)

  return { ok: true }
})
