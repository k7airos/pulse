import { z } from 'zod'
import { getDummyPasswordHash, verifyPassword } from '../../../utils/auth/password'
import { createAdminSession } from '../../../utils/auth/session'
import { useSqlite } from '../../../utils/db'
import { clientIp, parseWith, readJsonBody } from '../../../utils/http'
import { rateLimit, rateLimitPeek } from '../../../utils/rateLimit'

const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(128),
  password: z.string().min(1).max(256),
  rememberMe: z.boolean().optional().default(false),
})

interface AdminUserRow {
  id: string
  username: string
  email: string | null
  passwordHash: string
}

export default defineEventHandler(async (event) => {
  const ip = clientIp(event)
  const failKey = `authfail:${ip}`
  if (!rateLimitPeek(failKey))
    throw createError({ statusCode: 429, statusMessage: 'Too many failed attempts' })
  if (!rateLimit(`authlogin:${ip}`, 20, 60_000))
    throw createError({ statusCode: 429, statusMessage: 'Rate limit' })

  const body = parseWith(loginSchema, await readJsonBody(event, 4 * 1024))
  const idRateKey = `authlogin:id:${body.identifier.toLowerCase()}`
  if (!rateLimitPeek(idRateKey))
    throw createError({ statusCode: 429, statusMessage: 'Too many failed attempts' })

  const sqlite = useSqlite()
  const user = sqlite.prepare(`
    SELECT id, username, email, password_hash AS passwordHash
    FROM admin_users
    WHERE LOWER(username) = LOWER(?) OR (email IS NOT NULL AND LOWER(email) = LOWER(?))
    LIMIT 1
  `).get(body.identifier, body.identifier) as AdminUserRow | undefined

  const hashToCheck = user ? user.passwordHash : await getDummyPasswordHash()
  const ok = await verifyPassword(body.password, hashToCheck)
  if (!user || !ok) {
    rateLimit(failKey, 30, 60_000)
    rateLimit(idRateKey, 10, 60_000)
    throw createError({ statusCode: 401, statusMessage: 'Invalid username or password' })
  }

  const now = Date.now()
  sqlite.prepare('UPDATE admin_users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, user.id)
  const sess = await createAdminSession(event, user.id, body.rememberMe)

  return {
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      lastLoginAt: now,
    },
    csrfToken: sess.csrfToken,
    expiresAt: sess.expiresAt,
  }
})
