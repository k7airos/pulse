import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApiKey, ensureEnvAdminUser } from '../../server/utils/auth/apiKey'
import { extractSessionCookie, startTestServer, type TestServer, useIsolatedPulseEnv } from '../helpers/testEnv'

useIsolatedPulseEnv()

describe('Global API Keys (/v1/keys)', () => {
  let srv: TestServer

  beforeAll(async () => {
    srv = await startTestServer()
  })

  afterAll(async () => {
    await srv.close()
  })

  it('rejects unauthenticated, non-admin, and site-bound admin callers on GET/POST /v1/keys', async () => {
    // Unauthenticated -> 401
    expect((await fetch(`${srv.baseUrl}/v1/keys`)).status).toBe(401)
    expect((await fetch(`${srv.baseUrl}/v1/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'unauth', scopes: ['read'] }),
    })).status).toBe(401)

    // Global read key -> 403
    const globalRead = await createApiKey({ websiteId: null, name: 'g-read', scopes: ['read'] })
    expect((await fetch(`${srv.baseUrl}/v1/keys`, {
      headers: { 'x-api-key': globalRead.key },
    })).status).toBe(403)
    expect((await fetch(`${srv.baseUrl}/v1/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': globalRead.key },
      body: JSON.stringify({ name: 'nope', scopes: ['read'] }),
    })).status).toBe(403)

    // Site-bound admin key -> 403
    const globalAdmin = await createApiKey({ websiteId: null, name: 'g-admin', scopes: ['admin'] })
    const siteRes = await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': globalAdmin.key },
      body: JSON.stringify({ name: 'Site Only' }),
    })
    expect(siteRes.status).toBe(200)
    const { website } = await siteRes.json() as { website: { id: string } }

    const siteAdmin = await createApiKey({ websiteId: website.id, name: 'site-admin', scopes: ['admin'] })
    expect((await fetch(`${srv.baseUrl}/v1/keys`, {
      headers: { 'x-api-key': siteAdmin.key },
    })).status).toBe(403)
    expect((await fetch(`${srv.baseUrl}/v1/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': siteAdmin.key },
      body: JSON.stringify({ name: 'nope', scopes: ['read'] }),
    })).status).toBe(403)
  })

  it('enforces CSRF on cookie-authenticated POST /v1/keys', async () => {
    process.env.PULSE_ADMIN_USERNAME = 'admin'
    process.env.PULSE_ADMIN_PASSWORD = 'very-secure-password-1234'
    await ensureEnvAdminUser()

    const loginRes = await fetch(`${srv.baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'admin', password: 'very-secure-password-1234' }),
    })
    expect(loginRes.status).toBe(200)
    const cookie = extractSessionCookie(loginRes)
    const { csrfToken } = await loginRes.json() as { csrfToken: string }

    // Missing x-csrf-token -> 403
    const noCsrf = await fetch(`${srv.baseUrl}/v1/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'cookie-key', scopes: ['read'] }),
    })
    expect(noCsrf.status).toBe(403)

    // With x-csrf-token -> 200
    const withCsrf = await fetch(`${srv.baseUrl}/v1/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrfToken },
      body: JSON.stringify({ name: 'cookie-key', scopes: ['read'] }),
    })
    expect(withCsrf.status).toBe(200)
    const created = await withCsrf.json() as { key: { id: string, websiteId: string | null, scopes: string[], key: string } }
    expect(created.key.websiteId).toBeNull()
    expect(created.key.scopes).toEqual(['read'])
    expect(created.key.key).toMatch(/^pk_live_/)
  })

  it('creates deduped global read key, verifies cross-site read & write boundaries, listing scopes, and revocation', async () => {
    const globalAdmin = await createApiKey({ websiteId: null, name: 'g-admin', scopes: ['admin'] })

    // Create two distinct websites (Site A with site-bound keys)
    const siteARes = await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': globalAdmin.key },
      body: JSON.stringify({ name: 'Site Alpha', withKeys: true }),
    })
    expect(siteARes.status).toBe(200)
    const siteA = await siteARes.json() as { website: { id: string } }

    const siteBRes = await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': globalAdmin.key },
      body: JSON.stringify({ name: 'Site Beta', withKeys: false }),
    })
    expect(siteBRes.status).toBe(200)
    const siteB = await siteBRes.json() as { website: { id: string } }

    // Create global read key with duplicate scopes -> deduped
    const createRes = await fetch(`${srv.baseUrl}/v1/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': globalAdmin.key },
      body: JSON.stringify({ name: '  global-mcp-read  ', scopes: ['read', 'read'] }),
    })
    expect(createRes.status).toBe(200)
    const { key: globalRead } = await createRes.json() as {
      key: { id: string, name: string, websiteId: string | null, scopes: string[], key: string, keyPrefix: string }
    }
    expect(globalRead.name).toBe('global-mcp-read')
    expect(globalRead.websiteId).toBeNull()
    expect(globalRead.scopes).toEqual(['read'])
    expect(globalRead.key).toMatch(/^pk_live_/)

    // Global read key reads both websites across /v1/websites, /v1/overview, /v1/cockpit, /v1/websites/:id/stats
    const websitesRes = await fetch(`${srv.baseUrl}/v1/websites`, { headers: { 'x-api-key': globalRead.key } })
    expect(websitesRes.status).toBe(200)
    const websitesJson = await websitesRes.json() as { websites: Array<{ id: string }> }
    const ids = websitesJson.websites.map(w => w.id)
    expect(ids).toContain(siteA.website.id)
    expect(ids).toContain(siteB.website.id)

    const overviewRes = await fetch(`${srv.baseUrl}/v1/overview`, { headers: { 'x-api-key': globalRead.key } })
    expect(overviewRes.status).toBe(200)
    const overviewJson = await overviewRes.json() as { sites: Array<{ id: string }> }
    expect(overviewJson.sites.map(w => w.id)).toEqual(expect.arrayContaining([siteA.website.id, siteB.website.id]))

    const cockpitRes = await fetch(`${srv.baseUrl}/v1/cockpit`, { headers: { 'x-api-key': globalRead.key } })
    expect(cockpitRes.status).toBe(200)

    const statsARes = await fetch(`${srv.baseUrl}/v1/websites/${siteA.website.id}/stats`, { headers: { 'x-api-key': globalRead.key } })
    expect(statsARes.status).toBe(200)
    const statsBRes = await fetch(`${srv.baseUrl}/v1/websites/${siteB.website.id}/stats`, { headers: { 'x-api-key': globalRead.key } })
    expect(statsBRes.status).toBe(200)

    // Global read key gets 403 on admin mutations
    expect((await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': globalRead.key },
      body: JSON.stringify({ name: 'Forbidden Site' }),
    })).status).toBe(403)
    expect((await fetch(`${srv.baseUrl}/v1/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': globalRead.key },
      body: JSON.stringify({ name: 'Forbidden Key', scopes: ['read'] }),
    })).status).toBe(403)
    expect((await fetch(`${srv.baseUrl}/v1/keys/${globalRead.id}`, {
      method: 'DELETE',
      headers: { 'x-api-key': globalRead.key },
    })).status).toBe(403)

    // GET /v1/keys returns only global keys and never leaks keyHash or plaintext key
    const listGlobalRes = await fetch(`${srv.baseUrl}/v1/keys`, { headers: { 'x-api-key': globalAdmin.key } })
    expect(listGlobalRes.status).toBe(200)
    const listGlobal = await listGlobalRes.json() as { keys: Array<Record<string, unknown>> }
    expect(listGlobal.keys.length).toBeGreaterThanOrEqual(2)
    expect(listGlobal.keys.every(k => k.websiteId === null)).toBe(true)
    expect(listGlobal.keys.some(k => k.id === globalRead.id)).toBe(true)
    for (const k of listGlobal.keys) {
      expect(k).not.toHaveProperty('keyHash')
      expect(k).not.toHaveProperty('key')
    }

    // GET /v1/keys?scope=all includes site-bound keys
    const listAllRes = await fetch(`${srv.baseUrl}/v1/keys?scope=all`, { headers: { 'x-api-key': globalAdmin.key } })
    expect(listAllRes.status).toBe(200)
    const listAll = await listAllRes.json() as { keys: Array<Record<string, unknown>> }
    expect(listAll.keys.some(k => k.websiteId === siteA.website.id)).toBe(true)
    expect(listAll.keys.some(k => k.id === globalRead.id)).toBe(true)
    for (const k of listAll.keys) {
      expect(k).not.toHaveProperty('keyHash')
      expect(k).not.toHaveProperty('key')
    }

    // GET /v1/keys?scope=bad -> 400
    expect((await fetch(`${srv.baseUrl}/v1/keys?scope=bad`, {
      headers: { 'x-api-key': globalAdmin.key },
    })).status).toBe(400)

    // Revoking global key via DELETE /v1/keys/:id immediately yields 401 on reuse
    const delRes = await fetch(`${srv.baseUrl}/v1/keys/${globalRead.id}`, {
      method: 'DELETE',
      headers: { 'x-api-key': globalAdmin.key },
    })
    expect(delRes.status).toBe(200)
    expect((await fetch(`${srv.baseUrl}/v1/websites`, {
      headers: { 'x-api-key': globalRead.key },
    })).status).toBe(401)
  })

  it('validates POST /v1/keys payloads (empty/whitespace name, empty scopes, unknown scope)', async () => {
    const globalAdmin = await createApiKey({ websiteId: null, name: 'g-admin', scopes: ['admin'] })

    for (const payload of [
      { name: '', scopes: ['read'] },
      { name: '   ', scopes: ['read'] },
      { name: 'valid', scopes: [] },
      { name: 'valid', scopes: ['superuser'] },
    ]) {
      const res = await fetch(`${srv.baseUrl}/v1/keys`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': globalAdmin.key },
        body: JSON.stringify(payload),
      })
      expect(res.status).toBe(400)
    }
  })
})
