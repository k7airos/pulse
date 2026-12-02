import { z } from 'zod'
import { assertGlobalAdmin, extractApiKey, verifyApiKey } from '../../../utils/auth/apiKey'
import { hashPassword } from '../../../utils/auth/password'
import { createAdminSession } from '../../../utils/auth/session'
import { useSqlite } from '../../../utils/db'
import { clientIp, parseWith, readJsonBody } from '../../../utils/http'
import { newId } from '../../../utils/ids'
import { rateLimit, rateLimitPeek } from '../../../utils/rateLimit'

const setupSchema = z.object({
  username: z.string().trim().min(2).max(64).regex(/^[a-zA-Z0-9._-]+$/, 'Only letters, numbers, ., _, - allowed'),
  email: z.string().trim().email().max(128).optional().or(z.literal('')).nullable(),
  password: z.string().min(12).max(256),
  bootstrapKey: z.string().trim().optional(),
})

export default defineEventHandler(async (event) => {
  const ip = clientIp(event)
  const failKey = `authfail:${ip}`
  if (!rateLimitPeek(failKey))
    throw createError({ statusCode: 429, statusMessage: 'Too many failed attempts' })
  if (!rateLimit(`authsetup:${ip}`, 10, 60_000))
    throw createError({ statusCode: 429, statusMessage: 'Rate limit' })

  const body = parseWith(setupSchema, await readJsonBody(event, 4 * 1024))
  const sqlite = useSqlite()

  const preCount = sqlite.prepare('SELECT COUNT(*) AS c FROM admin_users').get() as { c: number }
  if (preCount.c > 0)
    throw createError({ statusCode: 409, statusMessage: 'Admin account already initialized' })

  if (process.env.PULSE_ALLOW_OPEN_SETUP !== '1') {
    const key = body.bootstrapKey || extractApiKey(event)
    if (!key)
      throw createError({ statusCode: 401, statusMessage: 'Bootstrap admin key required' })
    const ctx = await verifyApiKey(key)
    if (!ctx) {
      rateLimit(failKey, 30, 60_000)
      throw createError({ statusCode: 401, statusMessage: 'Invalid or revoked API key' })
    }
    assertGlobalAdmin(ctx)
  }

  const passwordHash = await hashPassword(body.password)
  const userId = newId('adm')
  const email = body.email?.trim() || null
  const now = Date.now()

  const insertTx = sqlite.transaction(() => {
    const count = sqlite.prepare('SELECT COUNT(*) AS c FROM admin_users').get() as { c: number }
    if (count.c > 0)
      throw createError({ statusCode: 409, statusMessage: 'Admin account already initialized' })

    sqlite.prepare(`
      INSERT INTO admin_users (id, username, email, password_hash, must_change_password, created_at, updated_at, last_login_at)
      VALUES (?, ?, ?, ?, 0, ?, ?, ?)
    `).run(userId, body.username, email, passwordHash, now, now, now)

    sqlite.prepare(`
      INSERT INTO system_meta (key, value, updated_at) VALUES ('bootstrap_admin_initialized', '1', ?)
      ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at
    `).run(now)
  })

  insertTx()

  const sess = await createAdminSession(event, userId, false)
  return {
    user: {
      id: userId,
      username: body.username,
      email,
      lastLoginAt: now,
    },
    csrfToken: sess.csrfToken,
    expiresAt: sess.expiresAt,
  }
})
