import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { H3Event } from 'h3'
import { and, desc, eq, isNull, lt, ne } from 'drizzle-orm'
import { adminSessions, adminUsers } from '../../database/schema'
import { useDb } from '../db'
import { parseUA } from '../enrich'
import { newId } from '../ids'

export const SESSION_COOKIE = 'pulse_session'

const RENEWAL_THROTTLE_MS = 5 * 60_000
const PRUNE_THROTTLE_MS = 60 * 60_000
const STALE_RETENTION_MS = 30 * 86_400_000
let lastSessionPruneAt = 0

export function getSessionTtlMs(rememberMe: boolean): number {
  const rawDays = Number(process.env.PULSE_SESSION_TTL_DAYS)
  const baseDays = Number.isFinite(rawDays) && rawDays >= 1 ? Math.min(90, Math.trunc(rawDays)) : 7
  const days = rememberMe ? Math.max(baseDays, 30) : baseDays
  return days * 86_400_000
}

export function isSecureCookie(event: H3Event): boolean {
  if (process.env.PULSE_COOKIE_SECURE === '1' || process.env.PULSE_COOKIE_SECURE === 'true')
    return true
  if (process.env.PULSE_COOKIE_SECURE === '0' || process.env.PULSE_COOKIE_SECURE === 'false')
    return false
  const socketEncrypted = Boolean((event.node?.req?.socket as { encrypted?: boolean } | undefined)?.encrypted)
  if (socketEncrypted)
    return true
  const trustProxy = process.env.PULSE_TRUST_PROXY === '1' || process.env.PULSE_TRUST_PROXY === 'true'
  if (trustProxy) {
    const proto = getRequestHeader(event, 'x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
    if (proto === 'https')
      return true
  }
  return false
}

export function hashSessionToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}

export function deviceLabelFromEvent(event: H3Event): string {
  const ua = getRequestHeader(event, 'user-agent')
  const env = parseUA(ua)
  const parts = [env.browser, env.os, env.device].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'Unknown device'
}

export async function createAdminSession(event: H3Event, userId: string, rememberMe = false) {
  const db = useDb()
  const rawToken = randomBytes(32).toString('base64url')
  const csrfToken = randomBytes(32).toString('base64url')
  const id = newId('sess')
  const now = Date.now()
  const ttlMs = getSessionTtlMs(rememberMe)
  const expiresAt = now + ttlMs

  await db.insert(adminSessions).values({
    id,
    userId,
    tokenHash: hashSessionToken(rawToken),
    csrfToken,
    deviceLabel: deviceLabelFromEvent(event),
    rememberMe: rememberMe ? 1 : 0,
    createdAt: now,
    lastSeenAt: now,
    expiresAt,
    revokedAt: null,
  })

  setCookie(event, SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: isSecureCookie(event),
    maxAge: Math.floor(ttlMs / 1000),
  })

  return { sessionId: id, csrfToken, expiresAt }
}

export async function verifySessionCookie(event: H3Event) {
  const raw = getCookie(event, SESSION_COOKIE)
  if (!raw)
    return null

  const db = useDb()
  const tokenHash = hashSessionToken(raw)
  const rows = await db
    .select({
      session: adminSessions,
      user: {
        id: adminUsers.id,
        username: adminUsers.username,
        email: adminUsers.email,
        mustChangePassword: adminUsers.mustChangePassword,
        lastLoginAt: adminUsers.lastLoginAt,
        createdAt: adminUsers.createdAt,
      },
    })
    .from(adminSessions)
    .innerJoin(adminUsers, eq(adminSessions.userId, adminUsers.id))
    .where(eq(adminSessions.tokenHash, tokenHash))
    .limit(1)

  const row = rows[0]
  if (!row)
    return null

  const now = Date.now()
  if (row.session.revokedAt !== null || row.session.expiresAt <= now)
    return null

  // Throttled sliding renewal & expired session cleanup
  if (now - row.session.lastSeenAt > RENEWAL_THROTTLE_MS) {
    const ttlMs = getSessionTtlMs(Boolean(row.session.rememberMe))
    let nextExpiresAt = row.session.expiresAt
    if (row.session.expiresAt - now < ttlMs * 0.5) {
      nextExpiresAt = now + ttlMs
      try {
        setCookie(event, SESSION_COOKIE, raw, {
          httpOnly: true,
          sameSite: 'lax',
          path: '/',
          secure: isSecureCookie(event),
          maxAge: Math.floor(ttlMs / 1000),
        })
      }
      catch { /* ignore header set failure */ }
    }

    try {
      await db.update(adminSessions)
        .set({ lastSeenAt: now, expiresAt: nextExpiresAt })
        .where(eq(adminSessions.id, row.session.id))
      row.session.lastSeenAt = now
      row.session.expiresAt = nextExpiresAt
    }
    catch { /* ignore */ }

    if (now - lastSessionPruneAt > PRUNE_THROTTLE_MS) {
      lastSessionPruneAt = now
      try {
        await db.delete(adminSessions).where(lt(adminSessions.expiresAt, now - STALE_RETENTION_MS))
      }
      catch { /* ignore */ }
    }
  }

  return row
}

export function verifyCsrf(event: H3Event, expectedCsrfToken: string) {
  const sent = getRequestHeader(event, 'x-csrf-token') || ''
  const a = Buffer.from(sent, 'utf8')
  const b = Buffer.from(expectedCsrfToken, 'utf8')
  if (!sent || a.length !== b.length || !timingSafeEqual(a, b)) {
    throw createError({ statusCode: 403, statusMessage: 'Invalid CSRF token' })
  }

  const trustProxy = process.env.PULSE_TRUST_PROXY === '1' || process.env.PULSE_TRUST_PROXY === 'true'
  const expectedHost = (
    trustProxy
      ? getRequestHeader(event, 'x-forwarded-host')?.split(',')[0]?.trim() || getRequestHeader(event, 'host')
      : getRequestHeader(event, 'host')
  )?.trim().toLowerCase()

  const origin = getRequestHeader(event, 'origin')
  if (origin !== undefined) {
    const trimmed = origin.trim()
    if (trimmed.toLowerCase() === 'null') {
      throw createError({ statusCode: 403, statusMessage: 'Cross-origin request rejected' })
    }
    try {
      const originHost = new URL(trimmed).host.toLowerCase()
      if (expectedHost && originHost !== expectedHost) {
        throw createError({ statusCode: 403, statusMessage: 'Cross-origin request rejected' })
      }
    }
    catch (err) {
      if ((err as { statusCode?: number })?.statusCode === 403)
        throw err
      throw createError({ statusCode: 403, statusMessage: 'Cross-origin request rejected' })
    }
    return
  }

  const referer = getRequestHeader(event, 'referer')
  if (referer && referer.trim()) {
    try {
      const refHost = new URL(referer.trim()).host.toLowerCase()
      if (expectedHost && refHost !== expectedHost) {
        throw createError({ statusCode: 403, statusMessage: 'Cross-origin request rejected' })
      }
    }
    catch (err) {
      if ((err as { statusCode?: number })?.statusCode === 403)
        throw err
      throw createError({ statusCode: 403, statusMessage: 'Cross-origin request rejected' })
    }
  }
}

export function clearSessionCookie(event: H3Event) {
  deleteCookie(event, SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: isSecureCookie(event),
  })
}

export async function revokeSessionById(sessionId: string) {
  const db = useDb()
  const now = Date.now()
  await db.update(adminSessions)
    .set({ revokedAt: now })
    .where(and(eq(adminSessions.id, sessionId), isNull(adminSessions.revokedAt)))
  return now
}

export async function revokeAllUserSessions(userId: string, exceptSessionId?: string) {
  const db = useDb()
  const now = Date.now()
  const cond = exceptSessionId
    ? and(eq(adminSessions.userId, userId), isNull(adminSessions.revokedAt), ne(adminSessions.id, exceptSessionId))
    : and(eq(adminSessions.userId, userId), isNull(adminSessions.revokedAt))
  const res = await db.update(adminSessions)
    .set({ revokedAt: now })
    .where(cond)
  return res.changes
}

export async function listUserSessions(userId: string, currentSessionId?: string) {
  const db = useDb()
  const rows = await db
    .select({
      id: adminSessions.id,
      deviceLabel: adminSessions.deviceLabel,
      rememberMe: adminSessions.rememberMe,
      createdAt: adminSessions.createdAt,
      lastSeenAt: adminSessions.lastSeenAt,
      expiresAt: adminSessions.expiresAt,
      revokedAt: adminSessions.revokedAt,
    })
    .from(adminSessions)
    .where(eq(adminSessions.userId, userId))
    .orderBy(desc(adminSessions.lastSeenAt))
    .limit(25)

  return rows.map(r => ({
    id: r.id,
    deviceLabel: r.deviceLabel || 'Unknown device',
    rememberMe: Boolean(r.rememberMe),
    createdAt: r.createdAt,
    lastSeenAt: r.lastSeenAt,
    expiresAt: r.expiresAt,
    revokedAt: r.revokedAt,
    current: r.id === currentSessionId,
  }))
}
