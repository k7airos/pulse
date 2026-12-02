export interface AuthUser {
  id: string
  username: string
  email: string | null
  lastLoginAt: number | null
  mustChangePassword?: boolean
}

export interface AuthSessionItem {
  id: string
  deviceLabel: string
  rememberMe: boolean
  createdAt: number
  lastSeenAt: number
  expiresAt: number
  revokedAt: number | null
  current: boolean
}

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

const MUTATING_METHODS = new Set<string>(['POST', 'PATCH', 'PUT', 'DELETE'])
const LEGACY_ADMIN_STORAGE_KEY = 'pulse_admin_key'

export function scrubLegacyAdminKey() {
  if (!import.meta.client && typeof window === 'undefined')
    return
  // Scrub legacy root key if present from pre-M1 versions
  try {
    globalThis.localStorage?.removeItem(LEGACY_ADMIN_STORAGE_KEY)
  }
  catch { /* ignore */ }
}

export function usePulseAdmin() {
  scrubLegacyAdminKey()
  const { t } = useI18n()
  const { describeError } = useApiError()

  const user = useState<AuthUser | null>('pulse-auth-user', () => null)
  const authType = useState<'session' | 'apikey' | null>('pulse-auth-type', () => null)
  const scopes = useState<string[]>('pulse-auth-scopes', () => [])
  const websiteId = useState<string | null>('pulse-auth-website-id', () => null)
  const csrfToken = useState<string>('pulse-auth-csrf', () => '')
  const memoryApiKey = useState<string>('pulse-auth-memory-key', () => '')
  const needsSetup = useState<boolean>('pulse-auth-needs-setup', () => false)
  const requiresBootstrapKey = useState<boolean>('pulse-auth-requires-bootstrap', () => true)
  const error = useState<string>('pulse-admin-error', () => '')
  const ready = useState<boolean>('pulse-admin-ready', () => false)
  const loggingIn = useState<boolean>('pulse-admin-logging-in', () => false)

  const isLoggedIn = computed(() =>
    authType.value === 'session' || (authType.value === 'apikey' && !!memoryApiKey.value),
  )
  const isGlobalAdmin = computed(() => scopes.value.includes('admin') && !websiteId.value)

  function clearAuth() {
    user.value = null
    authType.value = null
    scopes.value = []
    websiteId.value = null
    csrfToken.value = ''
    memoryApiKey.value = ''
    error.value = ''
  }

  function serverCookieHeaders(): Record<string, string> | undefined {
    if (!import.meta.server)
      return undefined
    const h = useRequestHeaders(['cookie'])
    return h.cookie ? { cookie: h.cookie } : undefined
  }

  async function initAuth(force = false) {
    scrubLegacyAdminKey()

    if (ready.value && !force)
      return

    if (authType.value === 'apikey' && memoryApiKey.value) {
      ready.value = true
      return
    }

    const headers = serverCookieHeaders()
    try {
      const status = await $fetch<{
        needsSetup: boolean
        requiresBootstrapKey: boolean
        authenticated: boolean
        authType?: 'apikey' | 'session'
      }>('/v1/auth/status', { headers })

      needsSetup.value = status.needsSetup
      requiresBootstrapKey.value = status.requiresBootstrapKey

      if (status.authenticated) {
        const me = await $fetch<{
          authType: 'session' | 'apikey'
          user: AuthUser | null
          scopes: string[]
          websiteId: string | null
          csrfToken?: string
        }>('/v1/auth/me', { headers })
        authType.value = me.authType
        user.value = me.user
        scopes.value = me.scopes || []
        websiteId.value = me.websiteId ?? null
        csrfToken.value = me.csrfToken || ''
      }
      else {
        clearAuth()
      }
    }
    catch {
      clearAuth()
    }
    finally {
      ready.value = true
    }
  }

  async function api<T>(path: string, opts: { method?: string, body?: unknown, clearOn401?: boolean } = {}): Promise<T> {
    error.value = ''
    if (!isLoggedIn.value)
      throw new Error(t('errors.notSignedIn'))

    const method = (opts.method || 'GET').toUpperCase() as HttpMethod
    const headers: Record<string, string> = {}

    if (authType.value === 'apikey') {
      headers['x-api-key'] = memoryApiKey.value
    }
    else {
      const ssrHeaders = serverCookieHeaders()
      if (ssrHeaders?.cookie)
        headers.cookie = ssrHeaders.cookie
      if (MUTATING_METHODS.has(method) && csrfToken.value)
        headers['x-csrf-token'] = csrfToken.value
    }

    try {
      return await ($fetch as (url: string, opts?: Record<string, unknown>) => Promise<T>)(path, {
        method,
        body: opts.body,
        headers,
      })
    }
    catch (e: unknown) {
      const status = (e as { statusCode?: number, status?: number })?.statusCode
        || (e as { status?: number })?.status
      error.value = describeError(e)
      if (status === 401 && opts.clearOn401 !== false) {
        clearAuth()
        if (import.meta.client)
          void initAuth(true)
      }
      throw e
    }
  }

  async function setup(payload: { username: string, email?: string, password: string, bootstrapKey?: string }) {
    scrubLegacyAdminKey()
    loggingIn.value = true
    error.value = ''
    try {
      const res = await $fetch<{
        user: AuthUser
        csrfToken: string
        expiresAt: number
      }>('/v1/auth/setup', {
        method: 'POST',
        body: {
          username: payload.username.trim(),
          email: payload.email?.trim() || undefined,
          password: payload.password,
          bootstrapKey: payload.bootstrapKey?.trim() || undefined,
        },
      })
      authType.value = 'session'
      user.value = res.user
      scopes.value = ['admin', 'read', 'collect']
      websiteId.value = null
      csrfToken.value = res.csrfToken
      memoryApiKey.value = ''
      needsSetup.value = false
      requiresBootstrapKey.value = false
      ready.value = true
      return true
    }
    catch (e: unknown) {
      error.value = describeError(e) || t('login.failed')
      return false
    }
    finally {
      loggingIn.value = false
    }
  }

  async function loginWithPassword(payload: { identifier: string, password: string, rememberMe?: boolean }) {
    scrubLegacyAdminKey()
    const id = payload.identifier.trim()
    if (!id || !payload.password) {
      error.value = t('login.emptyCredentials')
      return false
    }
    loggingIn.value = true
    error.value = ''
    try {
      const res = await $fetch<{
        user: AuthUser
        csrfToken: string
        expiresAt: number
      }>('/v1/auth/login', {
        method: 'POST',
        body: {
          identifier: id,
          password: payload.password,
          rememberMe: !!payload.rememberMe,
        },
      })
      authType.value = 'session'
      user.value = res.user
      scopes.value = ['admin', 'read', 'collect']
      websiteId.value = null
      csrfToken.value = res.csrfToken
      memoryApiKey.value = ''
      needsSetup.value = false
      ready.value = true
      return true
    }
    catch (e: unknown) {
      error.value = describeError(e) || t('login.failed')
      return false
    }
    finally {
      loggingIn.value = false
    }
  }

  async function loginWithKey(key: string) {
    scrubLegacyAdminKey()
    const trimmed = key.trim()
    if (!trimmed) {
      error.value = t('login.emptyKey')
      return false
    }
    loggingIn.value = true
    error.value = ''
    try {
      const me = await $fetch<{
        authType: 'apikey'
        scopes: string[]
        websiteId: string | null
      }>('/v1/auth/me', {
        headers: { 'x-api-key': trimmed },
      })
      authType.value = 'apikey'
      user.value = null
      scopes.value = me.scopes || []
      websiteId.value = me.websiteId ?? null
      csrfToken.value = ''
      memoryApiKey.value = trimmed
      ready.value = true
      return true
    }
    catch (e: unknown) {
      clearAuth()
      error.value = describeError(e) || t('login.failed')
      return false
    }
    finally {
      loggingIn.value = false
    }
  }

  async function logout() {
    const currentType = authType.value
    const currentCsrf = csrfToken.value
    clearAuth()
    if (currentType === 'session') {
      try {
        await $fetch('/v1/auth/logout', {
          method: 'POST',
          headers: currentCsrf ? { 'x-csrf-token': currentCsrf } : undefined,
        })
      }
      catch { /* ignore */ }
    }
  }

  async function logoutAll() {
    await api<{ ok: boolean }>('/v1/auth/logout-all', { method: 'POST' })
    clearAuth()
  }

  async function changePassword(currentPassword: string, newPassword: string) {
    await api<{ ok: boolean }>('/v1/auth/password', {
      method: 'POST',
      body: { currentPassword, newPassword },
      clearOn401: false,
    })
  }

  async function fetchSessions() {
    const res = await api<{ sessions: AuthSessionItem[] }>('/v1/auth/sessions')
    return res.sessions || []
  }

  async function revokeSession(sessionId: string) {
    const res = await api<{ ok: boolean, revokedCurrent: boolean }>(`/v1/auth/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    })
    if (res.revokedCurrent)
      clearAuth()
    return res
  }

  return {
    user,
    authType,
    scopes,
    websiteId,
    csrfToken,
    memoryApiKey,
    needsSetup,
    requiresBootstrapKey,
    error,
    ready,
    loggingIn,
    isLoggedIn,
    isGlobalAdmin,
    initAuth,
    clearAuth,
    api,
    setup,
    loginWithPassword,
    loginWithKey,
    logout,
    logoutAll,
    changePassword,
    fetchSessions,
    revokeSession,
  }
}
