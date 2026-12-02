import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { H3Event } from 'h3'
import { and, eq, isNull } from 'drizzle-orm'
import { adminUsers, apiKeys, systemMeta, websites } from '../../database/schema'
import { useDb, getDataDir } from '../db'
import { clientIp } from '../http'
import { keyPrefixOf, newApiKeyPlain, newId } from '../ids'
import { rateLimit, rateLimitPeek } from '../rateLimit'
import { hashPassword } from './password'
import { verifyCsrf, verifySessionCookie } from './session'

export type Scope = 'collect' | 'read' | 'admin'

export interface AuthContext {
  keyId: string
  websiteId: string | null
  scopes: Scope[]
  name: string
  authType: 'apikey' | 'session' | 'local_admin'
  userId?: string
  csrfToken?: string
}

export function hashApiKey(plain: string) {
  return createHash('sha256').update(plain).digest('hex')
}

export function parseScopes(raw: string): Scope[] {
  return raw
    .split(',')
    .map(s => s.trim())
    .filter(Boolean) as Scope[]
}

export function scopesToString(scopes: Scope[]) {
  return [...new Set(scopes)].join(',')
}

export function extractApiKey(event: { headers?: Headers } | { node?: { req?: { headers?: Record<string, string | string[] | undefined> } } }) {
  // H3: prefer getRequestHeader when available
  try {
    // @ts-expect-error h3 event
    const x = getRequestHeader(event, 'x-api-key')
    if (x !== undefined)
      return x.trim()
    // @ts-expect-error h3 event
    const auth = getRequestHeader(event, 'authorization')
    if (auth && /^bearer(?:\s+|$)/i.test(auth.trim()))
      return auth.trim().slice(6).trim()
  }
  catch { /* fall through */ }

  const h = (event as { node?: { req?: { headers?: Record<string, string | string[] | undefined> } } }).node?.req?.headers || {}
  const x = h['x-api-key']
  if (x !== undefined)
    return Array.isArray(x) ? String(x[0] ?? '').trim() : String(x).trim()

  const auth = h.authorization
  const a = Array.isArray(auth) ? auth[0] : auth
  if (typeof a === 'string' && /^bearer(?:\s+|$)/i.test(a.trim()))
    return a.trim().slice(6).trim()
  return null
}

export async function verifyApiKey(plain: string): Promise<AuthContext | null> {
  if (!plain)
    return null
  const db = useDb()
  const hash = hashApiKey(plain)
  const rows = await db.select().from(apiKeys).where(eq(apiKeys.keyHash, hash)).limit(1)
  const row = rows[0]
  if (!row || row.revokedAt)
    return null

  // Throttled: avoid a DB write on every single request.
  const now = Date.now()
  if (!row.lastUsedAt || now - row.lastUsedAt > 60_000) {
    try {
      await db.update(apiKeys)
        .set({ lastUsedAt: now })
        .where(eq(apiKeys.id, row.id))
    }
    catch { /* ignore */ }
  }

  return {
    keyId: row.id,
    websiteId: row.websiteId,
    scopes: parseScopes(row.scopes),
    name: row.name,
    authType: 'apikey',
  }
}

export function hasScope(ctx: AuthContext, scope: Scope) {
  if (ctx.scopes.includes('admin'))
    return true
  return ctx.scopes.includes(scope)
}

/**
 * Resolve either an explicit API key header (`x-api-key` / `Authorization: Bearer`)
 * or a `pulse_session` cookie (with CSRF verification on mutating methods).
 *
 * Precedence is strictly exclusive: if an API key header is present and invalid,
 * this throws 401 and NEVER falls back to a browser cookie.
 */
export async function authenticateRequest(
  event: Parameters<typeof extractApiKey>[0] & { context: Record<string, unknown> },
  opts?: { allowMutationWithoutCsrf?: boolean },
): Promise<AuthContext> {
  const ip = clientIp(event as never)
  const failKey = `authfail:${ip}`
  if (!rateLimitPeek(failKey))
    throw createError({ statusCode: 429, statusMessage: 'Too many failed attempts' })

  const plain = extractApiKey(event)
  if (plain !== null) {
    const ctx = await verifyApiKey(plain)
    if (!ctx) {
      rateLimit(failKey, 30, 60_000)
      throw createError({ statusCode: 401, statusMessage: 'Invalid or revoked API key' })
    }
    event.context.pulseAuth = ctx
    return ctx
  }

  const sessionRes = await verifySessionCookie(event as H3Event)
  if (!sessionRes)
    throw createError({ statusCode: 401, statusMessage: 'Authentication required' })

  const method = getMethod(event as H3Event).toUpperCase()
  if (!opts?.allowMutationWithoutCsrf && ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method))
    verifyCsrf(event as H3Event, sessionRes.session.csrfToken)

  const ctx: AuthContext = {
    keyId: sessionRes.session.id,
    userId: sessionRes.user.id,
    authType: 'session',
    websiteId: null,
    scopes: ['admin', 'read', 'collect'],
    name: sessionRes.user.username,
    csrfToken: sessionRes.session.csrfToken,
  }
  event.context.pulseAuth = ctx
  return ctx
}

export async function requireAuth(
  event: Parameters<typeof extractApiKey>[0] & { context: Record<string, unknown> },
  scope: Scope,
): Promise<AuthContext> {
  const ctx = await authenticateRequest(event)
  if (!hasScope(ctx, scope)) {
    throw createError({ statusCode: 403, statusMessage: `Missing scope: ${scope}` })
  }
  return ctx
}

/** Only keys not bound to a website (the bootstrap/global admin) may pass. */
export function assertGlobalAdmin(ctx: AuthContext) {
  if (ctx.websiteId || !hasScope(ctx, 'admin')) {
    throw createError({ statusCode: 403, statusMessage: 'Global admin key required' })
  }
}

export async function insertApiKey(opts: {
  plain: string
  websiteId?: string | null
  name: string
  scopes: Scope[]
}) {
  const id = newId('key')
  const now = Date.now()
  const db = useDb()
  await db.insert(apiKeys).values({
    id,
    websiteId: opts.websiteId ?? null,
    name: opts.name,
    keyPrefix: keyPrefixOf(opts.plain),
    keyHash: hashApiKey(opts.plain),
    scopes: scopesToString(opts.scopes),
    createdAt: now,
    revokedAt: null,
    lastUsedAt: null,
  })
  return {
    id,
    name: opts.name,
    websiteId: opts.websiteId ?? null,
    keyPrefix: keyPrefixOf(opts.plain),
    scopes: opts.scopes,
    key: opts.plain,
    createdAt: now,
  }
}

export async function createApiKey(opts: {
  websiteId?: string | null
  name: string
  scopes: Scope[]
}) {
  return insertApiKey({
    plain: newApiKeyPlain(),
    websiteId: opts.websiteId,
    name: opts.name,
    scopes: opts.scopes,
  })
}

export async function listKeys(websiteId?: string | null) {
  const db = useDb()
  const cols = {
    id: apiKeys.id,
    websiteId: apiKeys.websiteId,
    name: apiKeys.name,
    keyPrefix: apiKeys.keyPrefix,
    scopes: apiKeys.scopes,
    createdAt: apiKeys.createdAt,
    revokedAt: apiKeys.revokedAt,
    lastUsedAt: apiKeys.lastUsedAt,
  }
  if (websiteId === undefined)
    return db.select(cols).from(apiKeys)
  if (websiteId === null)
    return db.select(cols).from(apiKeys).where(isNull(apiKeys.websiteId))
  return db.select(cols).from(apiKeys).where(eq(apiKeys.websiteId, websiteId))
}

export async function getKeyById(id: string) {
  const db = useDb()
  const rows = await db.select().from(apiKeys).where(eq(apiKeys.id, id)).limit(1)
  return rows[0] || null
}

export async function revokeKey(id: string) {
  const db = useDb()
  const now = Date.now()
  await db.update(apiKeys)
    .set({ revokedAt: now })
    .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
  return { id, revokedAt: now }
}

export async function resolveWebsiteByPublicId(publicId: string) {
  const db = useDb()
  const rows = await db.select().from(websites).where(eq(websites.publicId, publicId)).limit(1)
  return rows[0] || null
}

export async function resolveWebsiteById(id: string) {
  const db = useDb()
  const rows = await db.select().from(websites).where(eq(websites.id, id)).limit(1)
  return rows[0] || null
}

const BOOTSTRAP_META_KEY = 'bootstrap_admin_initialized'

async function markBootstrapInitialized() {
  const db = useDb()
  const now = Date.now()
  await db.insert(systemMeta)
    .values({ key: BOOTSTRAP_META_KEY, value: '1', updatedAt: now })
    .onConflictDoUpdate({
      target: systemMeta.key,
      set: { value: '1', updatedAt: now },
    })
}

/**
 * Bootstrap the initial global admin API key exactly once per database.
 * Never resurrects a key once initialized or if any global key (even revoked) or admin user exists.
 */
export async function ensureBootstrapAdmin() {
  const db = useDb()
  const meta = await db.select().from(systemMeta).where(eq(systemMeta.key, BOOTSTRAP_META_KEY)).limit(1)
  if (meta.length)
    return { bootstrapped: false as const }

  const existingUser = await db.select({ id: adminUsers.id }).from(adminUsers).limit(1)
  if (existingUser.length) {
    await markBootstrapInitialized()
    return { bootstrapped: false as const }
  }

  const existingGlobalKey = await db.select({ id: apiKeys.id }).from(apiKeys)
    .where(isNull(apiKeys.websiteId))
    .limit(1)
  if (existingGlobalKey.length) {
    await markBootstrapInitialized()
    return { bootstrapped: false as const }
  }

  const config = useRuntimeConfig()
  const envKey = String(config.pulseBootstrapAdminKey || process.env.PULSE_BOOTSTRAP_ADMIN_KEY || '').trim()
  if (envKey && envKey.length < 24) {
    console.error('[pulse] PULSE_BOOTSTRAP_ADMIN_KEY is shorter than 24 chars; ignoring it and generating a random key')
  }
  const useEnv = envKey.length >= 24
  const plain = useEnv ? envKey : newApiKeyPlain()
  const generated = !useEnv

  const created = await insertApiKey({
    plain,
    websiteId: null,
    name: 'bootstrap-admin',
    scopes: ['admin', 'read', 'collect'],
  })
  await markBootstrapInitialized()

  if (generated) {
    try {
      writeFileSync(join(getDataDir(), 'BOOTSTRAP_ADMIN_KEY.txt'), `${created.key}\n`, { encoding: 'utf8', mode: 0o600 })
      console.info('[pulse] Bootstrap admin key → PULSE_DATA_DIR/BOOTSTRAP_ADMIN_KEY.txt')
      console.info(`[pulse] prefix ${created.keyPrefix}…`)
    }
    catch {
      // Never print the secret to logs; the operator can set PULSE_BOOTSTRAP_ADMIN_KEY instead.
      console.error('[pulse] Could not write BOOTSTRAP_ADMIN_KEY.txt; set PULSE_BOOTSTRAP_ADMIN_KEY (>=24 chars) and restart with an empty data dir')
    }
  }
  else {
    console.info('[pulse] Bootstrap admin key loaded from PULSE_BOOTSTRAP_ADMIN_KEY')
  }

  return { bootstrapped: true as const, generated }
}

/** Optional env-var seeding for automated / Docker deployments (`PULSE_ADMIN_PASSWORD`). */
export async function ensureEnvAdminUser() {
  const password = process.env.PULSE_ADMIN_PASSWORD
  if (!password)
    return { seeded: false as const }

  const db = useDb()
  const existing = await db.select({ id: adminUsers.id }).from(adminUsers).limit(1)
  if (existing.length)
    return { seeded: false as const }

  if (password.length < 12) {
    console.error('[pulse] PULSE_ADMIN_PASSWORD must be at least 12 chars; skipping admin seed')
    return { seeded: false as const }
  }

  const rawUser = (process.env.PULSE_ADMIN_USERNAME || 'admin').trim()
  const username = /^[a-zA-Z0-9._-]{2,64}$/.test(rawUser) ? rawUser : 'admin'
  const rawEmail = process.env.PULSE_ADMIN_EMAIL?.trim() || null
  const passwordHash = await hashPassword(password)
  const now = Date.now()

  await db.insert(adminUsers).values({
    id: newId('adm'),
    username,
    email: rawEmail,
    passwordHash,
    mustChangePassword: 0,
    createdAt: now,
    updatedAt: now,
    lastLoginAt: null,
  })
  await markBootstrapInitialized()
  console.info(`[pulse] Seeded initial admin user "${username}" from PULSE_ADMIN_PASSWORD`)
  return { seeded: true as const, username }
}

export function assertWebsiteAccess(ctx: AuthContext, websiteId: string) {
  if (hasScope(ctx, 'admin') && !ctx.websiteId)
    return
  if (ctx.websiteId && ctx.websiteId !== websiteId) {
    throw createError({ statusCode: 403, statusMessage: 'API key not allowed for this website' })
  }
}
