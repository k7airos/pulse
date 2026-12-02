import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApiKey, ensureBootstrapAdmin, ensureEnvAdminUser } from '../../server/utils/auth/apiKey'
import { resetRateLimitsForTest } from '../../server/utils/rateLimit'
import { extractSessionCookie, startTestServer, type TestServer, useIsolatedPulseEnv } from '../helpers/testEnv'

useIsolatedPulseEnv()

describe('SEC-01 & F10–F12: Cross-Device Single-Admin Auth, CSRF, Sessions & API Key Compatibility', () => {
  let srv: TestServer

  beforeAll(async () => {
    srv = await startTestServer()
  })

  afterAll(async () => {
    await srv.close()
  })

  it('does not persist auth tokens in browser localStorage', () => {
    const composable = readFileSync(join(process.cwd(), 'app/composables/usePulseAdmin.ts'), 'utf8')
    expect(composable).not.toContain('localStorage.setItem')
    expect(composable).not.toContain('localStorage.getItem')
  })

  it('enforces bootstrap-key-gated setup, 409 duplicate guard, and sets HttpOnly cookie', async () => {
    process.env.PULSE_BOOTSTRAP_ADMIN_KEY = 'pk_live_setup_bootstrap_key_1234567'
    await ensureBootstrapAdmin()

    const statusBefore = await (await fetch(`${srv.baseUrl}/v1/auth/status`)).json() as {
      needsSetup: boolean
      requiresBootstrapKey: boolean
      authenticated: boolean
    }
    expect(statusBefore.needsSetup).toBe(true)
    expect(statusBefore.requiresBootstrapKey).toBe(true)
    expect(statusBefore.authenticated).toBe(false)

    // Missing bootstrap key -> 401
    const noKey = await fetch(`${srv.baseUrl}/v1/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'correct-horse-battery-staple' }),
    })
    expect(noKey.status).toBe(401)

    // Read-only key -> 403
    const readKey = await createApiKey({ websiteId: null, name: 'global-read', scopes: ['read'] })
    const readAttempt = await fetch(`${srv.baseUrl}/v1/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'correct-horse-battery-staple',
        bootstrapKey: readKey.key,
      }),
    })
    expect(readAttempt.status).toBe(403)

    // Valid global bootstrap key -> 200 + session cookie + csrfToken
    const setupRes = await fetch(`${srv.baseUrl}/v1/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        email: 'admin@example.com',
        password: 'correct-horse-battery-staple',
        bootstrapKey: process.env.PULSE_BOOTSTRAP_ADMIN_KEY,
      }),
    })
    expect(setupRes.status).toBe(200)
    const setCookieHeader = setupRes.headers.get('set-cookie') || ''
    expect(setCookieHeader).toContain('pulse_session=')
    expect(setCookieHeader).toContain('HttpOnly')
    expect(setCookieHeader).toContain('SameSite=Lax')
    const cookie = extractSessionCookie(setupRes)
    const setupBody = await setupRes.json() as { user: { username: string }, csrfToken: string }
    expect(setupBody.user.username).toBe('admin')
    expect(setupBody.csrfToken).toBeTruthy()

    // Second setup attempt -> 409
    const dupRes = await fetch(`${srv.baseUrl}/v1/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'attacker',
        password: 'another-long-password-1234',
        bootstrapKey: process.env.PULSE_BOOTSTRAP_ADMIN_KEY,
      }),
    })
    expect(dupRes.status).toBe(409)

    // Session cookie works on GET /v1/auth/me and GET /v1/websites
    const meRes = await fetch(`${srv.baseUrl}/v1/auth/me`, { headers: { cookie } })
    expect(meRes.status).toBe(200)
    const meJson = await meRes.json() as { authType: string, user: { username: string } }
    expect(meJson.authType).toBe('session')
    expect(meJson.user.username).toBe('admin')
  })

  it('supports login across devices, enforces CSRF on cookie mutations, and revokes sessions on password change / logout', async () => {
    process.env.PULSE_ADMIN_USERNAME = 'owner'
    process.env.PULSE_ADMIN_EMAIL = 'owner@example.com'
    process.env.PULSE_ADMIN_PASSWORD = 'initial-strong-password-123'
    await ensureEnvAdminUser()

    // Wrong password -> 401
    const badLogin = await fetch(`${srv.baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'owner', password: 'wrong-password' }),
    })
    expect(badLogin.status).toBe(401)

    // Device A login (by email)
    const loginA = await fetch(`${srv.baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 Chrome/125.0 Mac OS X' },
      body: JSON.stringify({ identifier: 'owner@example.com', password: 'initial-strong-password-123' }),
    })
    expect(loginA.status).toBe(200)
    const cookieA = extractSessionCookie(loginA)
    const bodyA = await loginA.json() as { csrfToken: string }

    // Device B login (by username)
    const loginB = await fetch(`${srv.baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 Firefox/126.0 Linux' },
      body: JSON.stringify({ identifier: 'owner', password: 'initial-strong-password-123', rememberMe: true }),
    })
    expect(loginB.status).toBe(200)
    const cookieB = extractSessionCookie(loginB)
    const bodyB = await loginB.json() as { csrfToken: string }

    // Cookie mutation WITHOUT x-csrf-token -> 403
    const noCsrf = await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cookie': cookieA },
      body: JSON.stringify({ name: 'No CSRF Site' }),
    })
    expect(noCsrf.status).toBe(403)

    // Cookie mutation with wrong Origin -> 403
    const evilOrigin = await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'cookie': cookieA,
        'x-csrf-token': bodyA.csrfToken,
        'origin': 'https://evil.test',
      },
      body: JSON.stringify({ name: 'Evil Origin Site' }),
    })
    expect(evilOrigin.status).toBe(403)

    // Cookie mutation with valid x-csrf-token -> 200
    const createOk = await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'cookie': cookieA,
        'x-csrf-token': bodyA.csrfToken,
      },
      body: JSON.stringify({ name: 'Legit Site' }),
    })
    expect(createOk.status).toBe(200)

    // Exclusive precedence: valid session cookie + invalid API key header -> 401 (never falls back to cookie!)
    const badKeyWithCookie = await fetch(`${srv.baseUrl}/v1/websites`, {
      headers: {
        'cookie': cookieA,
        'x-api-key': 'pk_live_invalid_key',
      },
    })
    expect(badKeyWithCookie.status).toBe(401)

    // List sessions from Device A -> shows 2 active sessions
    const sessListRes = await fetch(`${srv.baseUrl}/v1/auth/sessions`, { headers: { cookie: cookieA } })
    expect(sessListRes.status).toBe(200)
    const sessList = await sessListRes.json() as { sessions: Array<{ id: string, current: boolean, revokedAt: number | null }> }
    expect(sessList.sessions.length).toBe(2)
    expect(sessList.sessions.filter(s => s.current)).toHaveLength(1)

    // Password change on Device A revokes Device B session
    const pwdRes = await fetch(`${srv.baseUrl}/v1/auth/password`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'cookie': cookieA,
        'x-csrf-token': bodyA.csrfToken,
      },
      body: JSON.stringify({
        currentPassword: 'initial-strong-password-123',
        newPassword: 'rotated-strong-password-456',
      }),
    })
    expect(pwdRes.status).toBe(200)

    // Device B is now revoked (401), Device A stays valid (200)
    expect((await fetch(`${srv.baseUrl}/v1/overview`, { headers: { cookie: cookieB } })).status).toBe(401)
    expect((await fetch(`${srv.baseUrl}/v1/overview`, { headers: { cookie: cookieA } })).status).toBe(200)

    // Device A logout invalidates Device A cookie
    const logoutRes = await fetch(`${srv.baseUrl}/v1/auth/logout`, {
      method: 'POST',
      headers: { 'cookie': cookieA, 'x-csrf-token': bodyA.csrfToken },
    })
    expect(logoutRes.status).toBe(200)
    expect((await fetch(`${srv.baseUrl}/v1/overview`, { headers: { cookie: cookieA } })).status).toBe(401)

    // Login again with new password + test DELETE /v1/auth/sessions/:id & logout-all
    const loginNew = await fetch(`${srv.baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'owner', password: 'rotated-strong-password-456' }),
    })
    expect(loginNew.status).toBe(200)
    const cookieNew = extractSessionCookie(loginNew)
    const bodyNew = await loginNew.json() as { csrfToken: string }

    const loginExtra = await fetch(`${srv.baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'owner', password: 'rotated-strong-password-456' }),
    })
    const cookieExtra = extractSessionCookie(loginExtra)

    const sessions2 = await (await fetch(`${srv.baseUrl}/v1/auth/sessions`, { headers: { cookie: cookieNew } })).json() as {
      sessions: Array<{ id: string, current: boolean, revokedAt: number | null }>
    }
    const targetOther = sessions2.sessions.find(s => !s.current && !s.revokedAt)!
    const delRes = await fetch(`${srv.baseUrl}/v1/auth/sessions/${targetOther.id}`, {
      method: 'DELETE',
      headers: { 'cookie': cookieNew, 'x-csrf-token': bodyNew.csrfToken },
    })
    expect(delRes.status).toBe(200)
    expect((await fetch(`${srv.baseUrl}/v1/overview`, { headers: { cookie: cookieExtra } })).status).toBe(401)

    // logout-all revokes remaining sessions
    const logoutAllRes = await fetch(`${srv.baseUrl}/v1/auth/logout-all`, {
      method: 'POST',
      headers: { 'cookie': cookieNew, 'x-csrf-token': bodyNew.csrfToken },
    })
    expect(logoutAllRes.status).toBe(200)
    expect((await fetch(`${srv.baseUrl}/v1/overview`, { headers: { cookie: cookieNew } })).status).toBe(401)
    expect(bodyB.csrfToken).toBeTruthy()
  })

  it('rate limits brute-force password login attempts with 429', async () => {
    process.env.PULSE_ADMIN_USERNAME = 'admin'
    process.env.PULSE_ADMIN_PASSWORD = 'very-secure-password-1234'
    await ensureEnvAdminUser()
    resetRateLimitsForTest()

    for (let i = 0; i < 10; i++) {
      const r = await fetch(`${srv.baseUrl}/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ identifier: 'admin', password: `wrong-${i}` }),
      })
      expect(r.status).toBe(401)
    }

    const locked = await fetch(`${srv.baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'admin', password: 'very-secure-password-1234' }),
    })
    expect(locked.status).toBe(429)
  })

  it('preserves API key scoping (collect/read/admin), site isolation, and 401/403 boundaries', async () => {
    const globalAdmin = await createApiKey({ websiteId: null, name: 'g-admin', scopes: ['admin'] })

    // Unauthenticated -> 401
    expect((await fetch(`${srv.baseUrl}/v1/websites`)).status).toBe(401)

    // Create two sites with global admin API key
    const siteARes = await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': globalAdmin.key },
      body: JSON.stringify({ name: 'Site A', withKeys: true }),
    })
    expect(siteARes.status).toBe(200)
    const siteA = await siteARes.json() as {
      website: { id: string, publicId: string }
      keys: Array<{ name: string, key: string, scopes: string[] }>
    }

    const siteBRes = await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': globalAdmin.key },
      body: JSON.stringify({ name: 'Site B', withKeys: false }),
    })
    const siteB = await siteBRes.json() as { website: { id: string } }

    const collectKey = siteA.keys.find(k => k.scopes.includes('collect'))!.key
    const readKey = siteA.keys.find(k => k.scopes.includes('read'))!.key

    // collect-only key -> 403 on read/admin endpoints, 200 on /v1/auth/me
    expect((await fetch(`${srv.baseUrl}/v1/websites`, { headers: { 'x-api-key': collectKey } })).status).toBe(403)
    expect((await fetch(`${srv.baseUrl}/v1/auth/me`, { headers: { 'x-api-key': collectKey } })).status).toBe(200)

    // read-only key -> 200 on own site, 403 on other site, 403 on admin endpoints
    expect((await fetch(`${srv.baseUrl}/v1/websites/${siteA.website.id}`, { headers: { 'x-api-key': readKey } })).status).toBe(200)
    expect((await fetch(`${srv.baseUrl}/v1/websites/${siteB.website.id}`, { headers: { 'x-api-key': readKey } })).status).toBe(403)
    expect((await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': readKey },
      body: JSON.stringify({ name: 'Nope' }),
    })).status).toBe(403)
  })
})
