import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { computed, ref, type Ref } from 'vue'
import { useApiError } from '../../app/composables/useApiError'
import { scrubLegacyAdminKey, usePulseAdmin } from '../../app/composables/usePulseAdmin'
import { ensureEnvAdminUser } from '../../server/utils/auth/apiKey'
import { extractSessionCookie, startTestServer, type TestServer, useIsolatedPulseEnv } from '../helpers/testEnv'

useIsolatedPulseEnv()

const enMessages = JSON.parse(
  readFileSync(join(process.cwd(), 'i18n/locales/en.json'), 'utf8'),
) as Record<string, unknown>

function lookupKey(obj: Record<string, unknown>, path: string): string | undefined {
  let cur: unknown = obj
  for (const part of path.split('.')) {
    if (!cur || typeof cur !== 'object')
      return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return typeof cur === 'string' ? cur : undefined
}

describe('usePulseAdmin regression: 401 session preservation & error handling', () => {
  let srv: TestServer
  let cookieJar = ''
  const stateStore = new Map<string, Ref<unknown>>()

  beforeAll(async () => {
    srv = await startTestServer()

    const g = globalThis as Record<string, unknown>
    g.computed = computed
    g.useState = <T>(key: string, init: () => T): Ref<T> => {
      if (!stateStore.has(key))
        stateStore.set(key, ref(init()))
      return stateStore.get(key) as Ref<T>
    }
    g.useRequestHeaders = () => ({})
    g.useI18n = () => ({
      t: (key: string, params?: Record<string, unknown>) => {
        let val = lookupKey(enMessages, key) ?? key
        if (params) {
          for (const [k, v] of Object.entries(params))
            val = val.replaceAll(`{${k}}`, String(v))
        }
        return val
      },
      te: (key: string) => lookupKey(enMessages, key) !== undefined,
    })
    g.useApiError = useApiError
    g.$fetch = async (path: string, opts: { method?: string, body?: unknown, headers?: Record<string, string> } = {}) => {
      const headers: Record<string, string> = { ...(opts.headers || {}) }
      if (cookieJar && !headers.cookie)
        headers.cookie = cookieJar
      if (opts.body !== undefined && !headers['content-type'])
        headers['content-type'] = 'application/json'

      const res = await fetch(`${srv.baseUrl}${path}`, {
        method: opts.method || 'GET',
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      })

      const sessionCookie = extractSessionCookie(res)
      if (sessionCookie)
        cookieJar = sessionCookie

      const text = await res.text()
      const data = text ? JSON.parse(text) : null
      if (!res.ok) {
        const err = new Error(data?.statusMessage || res.statusText) as Error & {
          statusCode?: number
          status?: number
          statusMessage?: string
          data?: unknown
        }
        err.statusCode = res.status
        err.status = res.status
        err.statusMessage = data?.statusMessage || res.statusText
        err.data = data
        throw err
      }
      return data
    }
  })

  afterAll(async () => {
    await srv.close()
  })

  beforeEach(() => {
    stateStore.clear()
    cookieJar = ''
  })

  it('keeps session, csrfToken, and localized wrongPassword error when changePassword receives 401', async () => {
    process.env.PULSE_ADMIN_USERNAME = 'owner'
    process.env.PULSE_ADMIN_PASSWORD = 'initial-strong-password-123'
    await ensureEnvAdminUser()

    const admin = usePulseAdmin()
    await admin.initAuth(true)
    expect(admin.needsSetup.value).toBe(false)
    expect(admin.isLoggedIn.value).toBe(false)

    const loggedIn = await admin.loginWithPassword({
      identifier: 'owner',
      password: 'initial-strong-password-123',
    })
    expect(loggedIn).toBe(true)
    expect(admin.isLoggedIn.value).toBe(true)
    expect(admin.authType.value).toBe('session')
    const initialCsrf = admin.csrfToken.value
    expect(initialCsrf).toBeTruthy()

    await expect(
      admin.changePassword('wrong-current-password', 'new-strong-password-1234'),
    ).rejects.toMatchObject({ statusCode: 401 })

    // Regression assertions: session state must NOT be wiped and wrongPassword message must be preserved
    expect(admin.isLoggedIn.value).toBe(true)
    expect(admin.authType.value).toBe('session')
    expect(admin.csrfToken.value).toBe(initialCsrf)
    expect(admin.error.value).toBe(enMessages.apiErrors && (enMessages.apiErrors as Record<string, string>).wrongPassword)

    // Session remains usable for subsequent authenticated calls
    const sessions = await admin.fetchSessions()
    expect(sessions.length).toBeGreaterThanOrEqual(1)
  })

  it('still clears auth on 401 for regular api() calls when session is invalid', async () => {
    process.env.PULSE_ADMIN_USERNAME = 'owner'
    process.env.PULSE_ADMIN_PASSWORD = 'initial-strong-password-123'
    await ensureEnvAdminUser()

    const admin = usePulseAdmin()
    await admin.loginWithPassword({
      identifier: 'owner',
      password: 'initial-strong-password-123',
    })
    expect(admin.isLoggedIn.value).toBe(true)

    // Simulate expired/missing cookie
    cookieJar = ''
    await expect(admin.fetchSessions()).rejects.toMatchObject({ statusCode: 401 })
    expect(admin.isLoggedIn.value).toBe(false)
    expect(admin.authType.value).toBeNull()
    expect(admin.csrfToken.value).toBe('')
  })

  it('scrubs legacy localStorage.pulse_admin_key unconditionally across hydration, initAuth(ready=true), and auth methods', async () => {
    process.env.PULSE_ADMIN_USERNAME = 'owner'
    process.env.PULSE_ADMIN_PASSWORD = 'initial-strong-password-123'
    await ensureEnvAdminUser()

    const store = new Map<string, string>()
    const g = globalThis as Record<string, unknown>
    const prevWindow = g.window
    const prevStorage = g.localStorage
    g.window = {}
    g.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    }

    try {
      store.set('pulse_admin_key', 'legacy_root_secret')
      store.set('unrelated_key', 'keep_me')
      scrubLegacyAdminKey()
      expect(store.has('pulse_admin_key')).toBe(false)
      expect(store.get('unrelated_key')).toBe('keep_me')

      // Invoking usePulseAdmin() on client scrubs even before initAuth
      store.set('pulse_admin_key', 'legacy_root_secret')
      const admin = usePulseAdmin()
      expect(store.has('pulse_admin_key')).toBe(false)

      // Even when ready.value === true (SSR hydration path), initAuth() still scrubs
      admin.ready.value = true
      store.set('pulse_admin_key', 'legacy_root_secret')
      await admin.initAuth()
      expect(store.has('pulse_admin_key')).toBe(false)

      // loginWithPassword() also scrubs unconditionally
      store.set('pulse_admin_key', 'legacy_root_secret')
      const ok = await admin.loginWithPassword({
        identifier: 'owner',
        password: 'initial-strong-password-123',
      })
      expect(ok).toBe(true)
      expect(store.has('pulse_admin_key')).toBe(false)

      // loginWithKey() also scrubs unconditionally
      store.set('pulse_admin_key', 'legacy_root_secret')
      await admin.loginWithKey('invalid-key')
      expect(store.has('pulse_admin_key')).toBe(false)
    }
    finally {
      if (prevWindow === undefined)
        delete g.window
      else
        g.window = prevWindow
      if (prevStorage === undefined)
        delete g.localStorage
      else
        g.localStorage = prevStorage
    }
  })
})
