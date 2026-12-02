import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startPulseServer, type PulseClient, type PulseServer } from './harness'

describe('Area 2: Cross-Device Single-Admin Auth, Sessions, CSRF & API Keys (F10–F12)', () => {
  let srv: PulseServer
  let deviceA: PulseClient
  const passwordV1 = 'InitialAdminPass#2026'
  const passwordV2 = 'RotatedAdminPass#2026'

  beforeAll(async () => {
    srv = await startPulseServer()
    deviceA = srv.client()
  })

  afterAll(async () => {
    await srv.stop()
  })

  // Tier 1
  it('T1-AUTH-01: fresh server reports needsSetup=true and setup with bootstrapKey creates admin + HttpOnly session cookie', async () => {
    const statusBefore = await srv.client().get('/v1/auth/status')
    expect(statusBefore.status).toBe(200)
    expect(statusBefore.data).toMatchObject({
      needsSetup: true,
      authenticated: false,
    })

    const setup = await deviceA.setup({
      username: 'owner_admin',
      email: 'owner@pulse.local',
      password: passwordV1,
      bootstrapKey: srv.bootstrapKey,
    })
    expect(setup.status).toBe(200)
    expect(setup.data.user.username).toBe('owner_admin')
    expect(setup.data.user.email).toBe('owner@pulse.local')
    expect(typeof setup.data.csrfToken).toBe('string')
    expect(typeof setup.data.expiresAt).toBe('number')

    const cookieHeader = setup.rawSetCookies.find(c => c.startsWith('pulse_session='))
    expect(cookieHeader).toBeTruthy()
    expect(cookieHeader!.toLowerCase()).toContain('httponly')
    expect(cookieHeader!.toLowerCase()).toContain('samesite=lax')

    const statusAfter = await deviceA.get('/v1/auth/status')
    expect(statusAfter.status).toBe(200)
    expect(statusAfter.data).toMatchObject({
      needsSetup: false,
      authenticated: true,
      authType: 'session',
    })
  })

  it('T1-AUTH-02: login works with username or email and GET /v1/auth/me returns session + scopes + csrfToken', async () => {
    const devByUser = srv.client()
    const rUser = await devByUser.login({ identifier: 'owner_admin', password: passwordV1 })
    expect(rUser.status).toBe(200)
    expect(rUser.data.user.username).toBe('owner_admin')
    expect(rUser.data.csrfToken).toBeTruthy()

    const meUser = await devByUser.me()
    expect(meUser.status).toBe(200)
    expect(meUser.data).toMatchObject({
      authType: 'session',
      user: { username: 'owner_admin', email: 'owner@pulse.local' },
      scopes: ['admin', 'read', 'collect'],
      websiteId: null,
    })
    expect(meUser.data.csrfToken).toBeTruthy()

    const devByEmail = srv.client()
    const rEmail = await devByEmail.login({ identifier: 'OWNER@PULSE.LOCAL', password: passwordV1, rememberMe: true })
    expect(rEmail.status).toBe(200)
    expect(rEmail.data.user.username).toBe('owner_admin')

    await devByUser.logout()
    await devByEmail.logout()
  })

  it('T1-AUTH-03: cross-device sessions appear in GET /v1/auth/sessions and Device A can revoke Device B individually', async () => {
    const deviceB = srv.client()
    const loginB = await deviceB.login({ identifier: 'owner_admin', password: passwordV1 })
    expect(loginB.status).toBe(200)

    const sessionsRes = await deviceA.get('/v1/auth/sessions')
    expect(sessionsRes.status).toBe(200)
    const sessions = sessionsRes.data.sessions as Array<{ id: string; current?: boolean; isCurrent?: boolean }>
    expect(sessions.length).toBeGreaterThanOrEqual(2)

    const other = sessions.find(s => !s.current && !s.isCurrent)
    expect(other).toBeTruthy()

    const delRes = await deviceA.delete(`/v1/auth/sessions/${other!.id}`)
    expect(delRes.status).toBe(200)

    // Device B is immediately invalidated while Device A remains active
    const checkB = await deviceB.get('/v1/websites')
    expect(checkB.status).toBe(401)

    const checkA = await deviceA.get('/v1/websites')
    expect(checkA.status).toBe(200)
  })

  it('T1-AUTH-04: logout revokes only current session while logout-all revokes all active sessions', async () => {
    const c1 = srv.client()
    const c2 = srv.client()
    const c3 = srv.client()
    await c1.login({ identifier: 'owner_admin', password: passwordV1 })
    await c2.login({ identifier: 'owner_admin', password: passwordV1 })
    await c3.login({ identifier: 'owner_admin', password: passwordV1 })

    const out1 = await c1.logout()
    expect(out1.status).toBe(200)
    expect((await c1.get('/v1/auth/me')).status).toBe(401)
    expect((await c2.get('/v1/auth/me')).status).toBe(200)

    const outAll = await c2.post('/v1/auth/logout-all', {})
    expect(outAll.status).toBe(200)
    expect((await c2.get('/v1/auth/me')).status).toBe(401)
    expect((await c3.get('/v1/auth/me')).status).toBe(401)

    // Re-login Device A for subsequent tests
    const reLogin = await deviceA.login({ identifier: 'owner_admin', password: passwordV1 })
    expect(reLogin.status).toBe(200)
  })

  it('T1-AUTH-05: POST /v1/auth/password updates password, revokes other sessions, and rejects old password', async () => {
    const otherDevice = srv.client()
    await otherDevice.login({ identifier: 'owner_admin', password: passwordV1 })

    const pwRes = await deviceA.post('/v1/auth/password', {
      currentPassword: passwordV1,
      newPassword: passwordV2,
    })
    expect(pwRes.status).toBe(200)
    expect(pwRes.data.ok).toBe(true)

    // Other device session was revoked
    expect((await otherDevice.get('/v1/websites')).status).toBe(401)
    // Current device still works
    expect((await deviceA.get('/v1/websites')).status).toBe(200)

    // Old password rejected, new password accepted
    const oldTry = await srv.client().login({ identifier: 'owner_admin', password: passwordV1 })
    expect(oldTry.status).toBe(401)

    const newClient = srv.client()
    const newTry = await newClient.login({ identifier: 'owner_admin', password: passwordV2 })
    expect(newTry.status).toBe(200)
    await newClient.logout()
  })

  it('T1-AUTH-06: cookie mutations enforce CSRF token and Origin host check (403 on missing/bad CSRF or cross-origin)', async () => {
    const noCsrf = await deviceA.post('/v1/websites', { name: 'CsrfFail' }, { omitCsrf: true })
    expect(noCsrf.status).toBe(403)

    const badCsrf = await deviceA.post('/v1/websites', { name: 'CsrfBad' }, { csrfOverride: 'wrong-csrf-token' })
    expect(badCsrf.status).toBe(403)

    const badOrigin = await deviceA.post('/v1/websites', { name: 'OriginBad' }, { origin: 'https://evil.attacker.example' })
    expect(badOrigin.status).toBe(403)

    const okSite = await deviceA.post('/v1/websites', { name: 'CsrfOk', domain: 'csrf-ok.example' })
    expect(okSite.status).toBe(200)
    expect(okSite.data.website.id).toMatch(/^site_/)
  })

  it('T1-AUTH-07: x-api-key takes strict precedence over pulse_session cookie without fallback', async () => {
    // Valid cookie + invalid API key -> 401 (never falls back to cookie!)
    const badKeyWithCookie = await deviceA.get('/v1/websites', {
      headers: { 'x-api-key': 'pk_live_invalid_override_key_0000' },
    })
    expect(badKeyWithCookie.status).toBe(401)

    // Create a site and get its read-only key
    const siteRes = await deviceA.post('/v1/websites', { name: 'PrecedenceSite' })
    const readKey = (siteRes.data.keys as Array<{ key: string; scopes: string[] }>)
      .find(k => k.scopes.includes('read') && !k.scopes.includes('admin'))!.key

    // Valid cookie (global admin) + read-only x-api-key -> enforces read-only (403 on admin write)
    const adminMutationWithReadKey = await deviceA.post('/v1/websites', { name: 'ShouldForbid' }, {
      headers: { 'x-api-key': readKey },
    })
    expect(adminMutationWithReadKey.status).toBe(403)
  })

  it('T1-AUTH-08: API keys (x-api-key and Authorization: Bearer) work without CSRF and enforce site boundaries', async () => {
    const siteA = (await deviceA.post('/v1/websites', { name: 'KeySiteA' })).data
    const siteB = (await deviceA.post('/v1/websites', { name: 'KeySiteB' })).data

    const siteARead = (siteA.keys as Array<{ key: string; scopes: string[] }>)
      .find(k => k.scopes.includes('read') && !k.scopes.includes('admin'))!.key
    const siteACollect = (siteA.keys as Array<{ key: string; scopes: string[] }>)
      .find(k => k.scopes.includes('collect') && !k.scopes.includes('admin'))!.key

    // Bearer token collect without CSRF
    const colRes = await srv.client().setBearerToken(siteACollect).post('/v1/collect/batch', {
      items: [{ websiteId: siteA.website.publicId, type: 'pageview', path: '/api-key-ok' }],
    })
    expect(colRes.status).toBe(202)

    // Bearer read key can read Site A, forbidden on Site B
    const bearerReader = srv.client().setBearerToken(siteARead)
    expect((await bearerReader.get(`/v1/websites/${siteA.website.id}/report`)).status).toBe(200)
    expect((await bearerReader.get(`/v1/websites/${siteB.website.id}/report`)).status).toBe(403)

    // Read key cannot create goals (403)
    expect((await bearerReader.post(`/v1/websites/${siteA.website.id}/goals`, { name: 'G', type: 'path', value: '/g' })).status).toBe(403)
  })

  // Tier 2 Boundaries
  it('T2-AUTH-01: setup rejects wrong bootstrapKey (401/403) and rejects second setup (409) even with valid bootstrapKey', async () => {
    const isolated = await startPulseServer()
    try {
      const badSetup = await isolated.client().setup({
        username: 'bad_owner',
        password: 'StrongPassword#2026',
        bootstrapKey: 'pk_live_wrong_bootstrap_key_0000000',
      })
      expect([401, 403]).toContain(badSetup.status)

      const goodSetup = await isolated.client().setup({
        username: 'real_owner',
        password: 'StrongPassword#2026',
        bootstrapKey: isolated.bootstrapKey,
      })
      expect(goodSetup.status).toBe(200)

      const secondSetup = await isolated.client().setup({
        username: 'second_owner',
        password: 'StrongPassword#2026',
        bootstrapKey: isolated.bootstrapKey,
      })
      expect([403, 409]).toContain(secondSetup.status)
    }
    finally {
      await isolated.stop()
    }
  })

  it('T2-AUTH-02: login brute-force triggers 429 and password endpoint rejects weak (<12 chars) or wrong currentPassword', async () => {
    const isolated = await startPulseServer({ env: { PULSE_ALLOW_OPEN_SETUP: '1' } })
    try {
      const owner = isolated.client()
      expect((await owner.setup({ username: 'brute_admin', password: 'StrongPassword#2026' })).status).toBe(200)

      // Weak password rejected
      const weakPw = await owner.post('/v1/auth/password', {
        currentPassword: 'StrongPassword#2026',
        newPassword: 'short',
      })
      expect(weakPw.status).toBe(400)

      // Wrong currentPassword rejected
      const wrongCur = await owner.post('/v1/auth/password', {
        currentPassword: 'WrongCurrentPassword#1',
        newPassword: 'AnotherStrongPass#2026',
      })
      expect(wrongCur.status).toBe(401)

      // Rapid wrong logins hit 429
      let saw429 = false
      for (let i = 0; i < 15; i++) {
        const res = await isolated.client().login({ identifier: 'brute_admin', password: `wrong-pass-${i}` })
        if (res.status === 429) {
          saw429 = true
          break
        }
        expect(res.status).toBe(401)
      }
      expect(saw429).toBe(true)
    }
    finally {
      await isolated.stop()
    }
  })

  it('T2-AUTH-03: forged or malformed pulse_session cookie is rejected (401)', async () => {
    const forged = srv.client()
    forged.cookies.set('pulse_session', 'forged_invalid_session_token_value')
    const res = await forged.get('/v1/auth/me')
    expect(res.status).toBe(401)

    const statusRes = await forged.get('/v1/auth/status')
    expect(statusRes.status).toBe(200)
    expect(statusRes.data.authenticated).toBe(false)
  })

  it('T2-AUTH-04: CSRF token from Session A paired with pulse_session cookie from Session B fails (403)', async () => {
    const isolated = await startPulseServer()
    try {
      const setupRes = await isolated.client().setup({
        username: 'csrf_owner',
        password: passwordV2,
        bootstrapKey: isolated.bootstrapKey,
      })
      expect(setupRes.status).toBe(200)

      const sessA = isolated.client()
      const sessB = isolated.client()
      const aRes = await sessA.login({ identifier: 'csrf_owner', password: passwordV2 })
      const bRes = await sessB.login({ identifier: 'csrf_owner', password: passwordV2 })
      expect(aRes.status).toBe(200)
      expect(bRes.status).toBe(200)

      const crossCsrf = await sessB.post('/v1/websites', { name: 'CrossSessionCsrf' }, {
        csrfOverride: aRes.data.csrfToken,
      })
      expect(crossCsrf.status).toBe(403)

      await sessA.logout()
      await sessB.logout()
    }
    finally {
      await isolated.stop()
    }
  })

  it('T2-AUTH-05: site-bound admin key cannot revoke another site key or a global key (403)', async () => {
    const admin = srv.adminClient()
    const siteA = (await admin.post('/v1/websites', { name: 'RevokeScopeA' })).data
    const siteB = (await admin.post('/v1/websites', { name: 'RevokeScopeB' })).data

    const adminKeyA = await admin.post(`/v1/websites/${siteA.website.id}/keys`, {
      name: 'siteA-admin',
      scopes: ['admin', 'read', 'collect'],
    })
    const adminKeyB = await admin.post(`/v1/websites/${siteB.website.id}/keys`, {
      name: 'siteB-admin',
      scopes: ['admin', 'read', 'collect'],
    })
    expect(adminKeyA.status).toBe(200)
    expect(adminKeyB.status).toBe(200)

    const keyAClient = srv.client().setApiKey(adminKeyA.data.key.key)
    const revB = await keyAClient.delete(`/v1/keys/${adminKeyB.data.key.id}`)
    expect(revB.status).toBe(403)

    // Also cannot revoke global bootstrap key
    const db = new DatabaseSync(join(srv.dataDir, 'pulse.sqlite'), { readOnly: true })
    const globalRow = db.prepare('SELECT id FROM api_keys WHERE website_id IS NULL AND revoked_at IS NULL LIMIT 1').get() as { id: string } | undefined
    db.close()
    expect(globalRow?.id).toBeTruthy()
    const revGlobal = await keyAClient.delete(`/v1/keys/${globalRow!.id}`)
    expect(revGlobal.status).toBe(403)
  })
})
