import { assertWebsiteAccess, resolveWebsiteById } from './apiKey'
import type { AuthContext } from './apiKey'

export const GLOBAL_SCOPE = '__global__'

/**
 * Parse an optional `?websiteId=` query parameter strictly.
 * Rejects repeated/array query parameters (`?websiteId=a&websiteId=b`) or non-strings with 400.
 */
export function parseOptionalScopeId(raw: unknown): string | null {
  if (raw === undefined || raw === null)
    return null
  if (typeof raw !== 'string')
    throw createError({ statusCode: 400, statusMessage: 'websiteId query parameter must be a single string' })
  const trimmed = raw.trim()
  return trimmed || null
}

/**
 * Resolve the write `scope_id` for optional website-scoped or global resources.
 * Site-scoped API keys (`auth.websiteId !== null`) can NEVER write to `'__global__'` or other sites.
 */
export async function resolveWriteScope(auth: AuthContext, rawWebsiteId?: string | null): Promise<string> {
  const id = typeof rawWebsiteId === 'string' ? rawWebsiteId.trim() : ''
  if (id) {
    if (id === GLOBAL_SCOPE) {
      if (auth.websiteId)
        throw createError({ statusCode: 403, statusMessage: 'API key not allowed for global scope' })
      return GLOBAL_SCOPE
    }
    assertWebsiteAccess(auth, id)
    const site = await resolveWebsiteById(id)
    if (!site)
      throw createError({ statusCode: 404, statusMessage: 'Website not found' })
    return site.id
  }

  if (auth.websiteId)
    throw createError({ statusCode: 403, statusMessage: 'API key not allowed for global scope' })
  return GLOBAL_SCOPE
}

/**
 * Resolve a read `scope_id` filter for list/query endpoints.
 * - Site-scoped key: rejects mismatched `rawWebsiteId` with 403 and always forces `auth.websiteId`.
 * - Global key / session: returns trimmed `rawWebsiteId` if non-empty, else `null` (all scopes).
 */
export function resolveReadScopeFilter(auth: AuthContext, rawWebsiteId?: string | null): string | null {
  const id = typeof rawWebsiteId === 'string' ? rawWebsiteId.trim() : ''
  if (auth.websiteId) {
    if (id && id !== auth.websiteId)
      throw createError({ statusCode: 403, statusMessage: 'API key not allowed for this website' })
    return auth.websiteId
  }
  return id || null
}

/** Assert access to an existing resource's `scopeId`. */
export function assertResourceScope(auth: AuthContext, scopeId: string) {
  if (scopeId === GLOBAL_SCOPE) {
    if (auth.websiteId)
      throw createError({ statusCode: 403, statusMessage: 'API key not allowed for global scope' })
    return
  }
  assertWebsiteAccess(auth, scopeId)
}
