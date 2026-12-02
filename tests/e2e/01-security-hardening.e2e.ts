import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startPulseServer, type PulseClient, type PulseServer } from './harness'

describe('Area 1: Security Hardening & Usability Preservation (F2–F9)', () => {
  let srv: PulseServer
  let admin: PulseClient
  let siteId: string
  let publicId: string
  let collectKey: string
  let readKey: string

  beforeAll(async () => {
    srv = await startPulseServer()
    admin = srv.adminClient()

    const created = await admin.post('/v1/websites', {
      name: 'SecTestSite',
      domain: 'example.com',
      timezone: 'UTC',
      withKeys: true,
    })
    expect(created.status).toBe(200)
    siteId = created.data.website.id
    publicId = created.data.website.publicId

    const keys = created.data.keys as Array<{ key: string; scopes: string[] }>
    collectKey = keys.find(k => k.scopes.includes('collect') && !k.scopes.includes('admin'))!.key
    readKey = keys.find(k => k.scopes.includes('read') && !k.scopes.includes('admin'))!.key
  })

  afterAll(async () => {
    await srv.stop()
  })

  // Tier 1
  it('T1-SEC-01: browser auth uses HttpOnly session cookie (not localStorage key) and logout revokes server session', async () => {
    const isolated = await startPulseServer()
    try {
      const browserClient = isolated.client()
      const setupRes = await browserClient.setup({
        username: 'sec_admin',
        email: 'sec@example.com',
        password: 'StrongPassword#2026',
        bootstrapKey: isolated.bootstrapKey,
      })
      expect(setupRes.status).toBe(200)
      expect(setupRes.data.csrfToken).toBeTruthy()
      expect(setupRes.data.key).toBeUndefined()
      expect(setupRes.data.apiKey).toBeUndefined()

      const sessionCookie = setupRes.rawSetCookies.find(c => c.startsWith('pulse_session='))
      expect(sessionCookie).toBeTruthy()
      expect(sessionCookie!.toLowerCase()).toContain('httponly')
      expect(sessionCookie!.toLowerCase()).toContain('samesite=lax')

      const sitesOk = await browserClient.get('/v1/websites')
      expect(sitesOk.status).toBe(200)

      const savedCookie = browserClient.cookieHeader()
      const logoutRes = await browserClient.logout()
      expect(logoutRes.status).toBe(200)

      // Old session cookie must be revoked server-side
      const afterLogout = await isolated.client().get('/v1/websites', {
        headers: { cookie: savedCookie },
      })
      expect(afterLogout.status).toBe(401)
    }
    finally {
      await isolated.stop()
    }
  })

  it('T1-SEC-02: rejects Origin: null on POST /v1/collect (403) and does not echo null ACAO on OPTIONS', async () => {
    const anon = srv.client()
    const postRes = await anon.post('/v1/collect', {
      websiteId: publicId,
      type: 'pageview',
      path: '/null-origin',
    }, { origin: 'null' })
    expect(postRes.status).toBe(403)

    const preflight = await anon.options('/v1/collect', {
      origin: 'null',
      headers: { 'access-control-request-method': 'POST' },
    })
    const acao = preflight.headers.get('access-control-allow-origin')
    expect(acao).not.toBe('null')
    expect(acao).not.toBe('*')
  })

  it('T1-SEC-03: preserves collect for allowed domain, subdomain, and server-side curl without Origin', async () => {
    const anon = srv.client()
    const domainRes = await anon.post('/v1/collect', {
      websiteId: publicId,
      type: 'pageview',
      path: '/allowed-root',
    }, { origin: 'https://example.com' })
    expect(domainRes.status).toBe(202)
    expect(domainRes.data).toMatchObject({ ok: true, accepted: 1 })

    const subRes = await anon.post('/v1/collect', {
      websiteId: publicId,
      type: 'pageview',
      path: '/allowed-sub',
    }, { origin: 'https://app.example.com' })
    expect(subRes.status).toBe(202)
    expect(subRes.data).toMatchObject({ ok: true, accepted: 1 })

    const curlRes = await anon.post('/v1/collect', {
      websiteId: publicId,
      type: 'pageview',
      path: '/server-side',
    })
    expect(curlRes.status).toBe(202)
    expect(curlRes.data).toMatchObject({ ok: true, accepted: 1 })
  })

  it('T1-SEC-04: /v1/collect/batch enforces authfail brute-force lockout (401 -> 429) and rejects non-collect scope (403)', async () => {
    const isolated = await startPulseServer()
    try {
      const isoAdmin = isolated.adminClient()
      const siteRes = await isoAdmin.post('/v1/websites', { name: 'BatchBrute', domain: 'batch.example' })
      const pubId = siteRes.data.website.publicId
      const rKey = (siteRes.data.keys as Array<{ key: string; scopes: string[] }>)
        .find(k => k.scopes.includes('read') && !k.scopes.includes('collect'))!.key

      // Valid key without collect scope -> 403
      const forbidden = await isolated.client().setApiKey(rKey).post('/v1/collect/batch', {
        items: [{ websiteId: pubId, type: 'pageview', path: '/' }],
      })
      expect(forbidden.status).toBe(403)

      // 30 invalid API key attempts -> 401, 31st -> 429
      const badClient = isolated.client().setApiKey('pk_live_invalid_batch_key_0000000000')
      for (let i = 0; i < 30; i++) {
        const res = await badClient.post('/v1/collect/batch', {
          items: [{ websiteId: pubId, type: 'pageview', path: '/' }],
        })
        expect(res.status).toBe(401)
      }
      const locked = await badClient.post('/v1/collect/batch', {
        items: [{ websiteId: pubId, type: 'pageview', path: '/' }],
      })
      expect(locked.status).toBe(429)
    }
    finally {
      await isolated.stop()
    }
  })

  it('T1-SEC-05: /v1/collect trips authfail lockout on repeated bad API keys while preserving unauthenticated browser collect', async () => {
    const isolated = await startPulseServer()
    try {
      const isoAdmin = isolated.adminClient()
      const siteRes = await isoAdmin.post('/v1/websites', { name: 'CollectBrute', domain: 'collect.example' })
      const pubId = siteRes.data.website.publicId

      const badClient = isolated.client().setApiKey('pk_live_bad_collect_key_0000000000')
      for (let i = 0; i < 30; i++) {
        const res = await badClient.post('/v1/collect', {
          websiteId: pubId,
          type: 'pageview',
          path: '/bad-key',
        })
        expect(res.status).toBe(401)
      }
      const locked = await badClient.post('/v1/collect', {
        websiteId: pubId,
        type: 'pageview',
        path: '/bad-key',
      })
      expect(locked.status).toBe(429)

      // Anonymous browser collect on the same route from allowed Origin remains 202
      const browserRes = await isolated.client().post('/v1/collect', {
        websiteId: pubId,
        type: 'pageview',
        path: '/browser-still-works',
      }, { origin: 'https://collect.example' })
      expect(browserRes.status).toBe(202)
      expect(browserRes.data).toMatchObject({ ok: true, accepted: 1 })
    }
    finally {
      await isolated.stop()
    }
  })

  it('T1-SEC-06: clientIp trusts XFF last hop over spoofed X-Real-IP under PULSE_TRUST_PROXY=1 and ignores cf-ipcountry when untrusted', async () => {
    // Part A: untrusted proxy ignores cf-ipcountry header
    const untrustedRes = await srv.client().post('/v1/collect', {
      websiteId: publicId,
      type: 'pageview',
      path: '/geo-untrusted',
      visitorId: 'geo_untrusted_v1',
    }, {
      origin: 'https://example.com',
      headers: { 'cf-ipcountry': 'DE', 'x-forwarded-for': '8.8.8.8' },
    })
    expect(untrustedRes.status).toBe(202)
    const eventsRes = await admin.get(`/v1/websites/${siteId}/events?pathPrefix=/geo-untrusted&limit=5`)
    expect(eventsRes.status).toBe(200)
    expect(eventsRes.data.events[0].country).not.toBe('DE')

    // Part B: trusted proxy takes last XFF hop over rotating X-Real-IP
    const proxied = await startPulseServer({ env: { PULSE_TRUST_PROXY: '1' } })
    try {
      const pAdmin = proxied.adminClient()
      const siteRes = await pAdmin.post('/v1/websites', { name: 'ProxySite', domain: 'proxy.example' })
      const pubId = siteRes.data.website.publicId

      for (let i = 0; i < 30; i++) {
        const res = await proxied.client().setApiKey('pk_live_wrong_key_123456789012345').post('/v1/collect/batch', {
          items: [{ websiteId: pubId, type: 'pageview', path: '/' }],
        }, {
          headers: {
            'x-forwarded-for': `198.51.100.${i}, 203.0.113.10`,
            'x-real-ip': `192.0.2.${i + 1}`,
          },
        })
        expect(res.status).toBe(401)
      }

      // Spoofing a new X-Real-IP and leading XFF hop must still hit 203.0.113.10 lockout
      const blocked = await proxied.client().setApiKey('pk_live_wrong_key_123456789012345').post('/v1/collect/batch', {
        items: [{ websiteId: pubId, type: 'pageview', path: '/' }],
      }, {
        headers: {
          'x-forwarded-for': '198.51.100.250, 203.0.113.10',
          'x-real-ip': '192.0.2.250',
        },
      })
      expect(blocked.status).toBe(429)
    }
    finally {
      await proxied.stop()
    }
  })

  it('T1-SEC-07: chunked POST /v1/collect (>16KB, no Content-Length) aborts early with 413 while valid 2KB succeeds', async () => {
    const validPad = 'a'.repeat(1800)
    const validBody = JSON.stringify({
      websiteId: publicId,
      type: 'pageview',
      path: '/chunked-ok',
      props: { pad: validPad },
    })
    expect(Buffer.byteLength(validBody)).toBeLessThan(16 * 1024)

    const okRes = await srv.client().postChunked('/v1/collect', [
      validBody.slice(0, 500),
      validBody.slice(500),
    ], { origin: 'https://example.com' })
    expect(okRes.status).toBe(202)

    const bigPrefix = `{"websiteId":"${publicId}","type":"pageview","path":"/chunked-big","props":{"pad":"`
    const chunkA = 'x'.repeat(8192)
    const chunkB = 'y'.repeat(8192)
    const bigSuffix = '"}}'
    const tooBigRes = await srv.client().postChunked('/v1/collect', [
      bigPrefix,
      chunkA,
      chunkB,
      bigSuffix,
    ], { origin: 'https://example.com' })
    expect(tooBigRes.status).toBe(413)
  })

  it('T1-SEC-08: strips non-UTM secret query params from stored events.url while keeping UTM attribution fields', async () => {
    const res = await srv.client().post('/v1/collect', {
      websiteId: publicId,
      type: 'pageview',
      path: '/auth-callback',
      url: 'https://example.com/auth-callback?token=secret_abc&code=oauth123&utm_source=x&utm_term=kw_sec',
      visitorId: 'sec_utm_visitor',
    }, { origin: 'https://example.com' })
    expect(res.status).toBe(202)

    const events = await admin.get(`/v1/websites/${siteId}/events?pathPrefix=/auth-callback&limit=5`)
    expect(events.status).toBe(200)
    const ev = events.data.events[0]
    expect(ev.utmSource).toBe('x')
    expect(ev.url).toContain('utm_term=kw_sec')
    expect(ev.url).not.toContain('secret_abc')
    expect(ev.url).not.toContain('token=')
    expect(ev.url).not.toContain('oauth123')
    expect(ev.url).not.toContain('code=')
  })

  it('T1-SEC-09: GET /v1/health never resurrects a revoked bootstrap admin key', async () => {
    const isolated = await startPulseServer()
    try {
      const isoAdmin = isolated.adminClient()
      // Create an admin session so we can inspect/revoke the bootstrap key and verify afterwards
      const setup = await isolated.client().setup({
        username: 'owner_sec9',
        password: 'StrongPassword#2026',
        bootstrapKey: isolated.bootstrapKey,
      })
      expect(setup.status).toBe(200)

      const db = new DatabaseSync(join(isolated.dataDir, 'pulse.sqlite'), { readOnly: true })
      const row = db.prepare('SELECT id FROM api_keys WHERE website_id IS NULL AND revoked_at IS NULL LIMIT 1').get() as { id: string } | undefined
      db.close()
      const bootstrapId = row?.id
      expect(bootstrapId).toBeTruthy()

      const del = await isoAdmin.delete(`/v1/keys/${bootstrapId}`)
      expect(del.status).toBe(200)

      // Trigger health endpoint multiple times
      const h1 = await isolated.client().get('/v1/health')
      expect(h1.status).toBe(200)
      const h2 = await isolated.client().get('/v1/health')
      expect(h2.status).toBe(200)

      // Revoked bootstrap key MUST remain rejected (401)
      const checkOld = await isoAdmin.get('/v1/websites')
      expect(checkOld.status).toBe(401)
    }
    finally {
      await isolated.stop()
    }
  })

  it('T1-SEC-10: masks shareId for read-only keys, sets CSP/security headers, and blocks path traversal bypasses', async () => {
    const shareRes = await admin.post(`/v1/websites/${siteId}/share`, {})
    expect(shareRes.status).toBe(200)
    expect(typeof shareRes.data.shareId).toBe('string')

    const adminList = await admin.get('/v1/websites')
    expect(adminList.status).toBe(200)
    const adminSite = (adminList.data.websites as any[]).find(w => w.id === siteId)
    expect(adminSite.shareId).toBe(shareRes.data.shareId)

    const reader = srv.client().setApiKey(readKey)
    const readList = await reader.get('/v1/websites')
    expect(readList.status).toBe(200)
    const readSite = (readList.data.websites as any[]).find(w => w.id === siteId)
    expect(readSite.shareId ?? null).toBeNull()

    const readSingle = await reader.get(`/v1/websites/${siteId}`)
    expect(readSingle.status).toBe(200)
    expect(readSingle.data.website.shareId ?? null).toBeNull()

    // Security headers on HTML and API
    const apiHealth = await srv.client().get('/v1/health')
    expect(apiHealth.status).toBe(200)
    const apiCsp = apiHealth.headers.get('content-security-policy') || ''
    expect(apiCsp).toContain("default-src 'self'")
    expect(apiCsp).toContain('script-src')
    expect(apiCsp).toContain("frame-ancestors 'none'")

    const htmlRes = await srv.client().get('/')
    expect(htmlRes.status).toBe(200)
    expect(htmlRes.headers.get('x-content-type-options')).toBe('nosniff')
    expect(htmlRes.headers.get('x-frame-options')).toBe('DENY')
    const csp = htmlRes.headers.get('content-security-policy') || ''
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain('script-src')
    expect(csp).toContain("frame-ancestors 'none'")

    // Path canonicalization / traversal checks
    const trav1 = await srv.client().get('//v1/websites')
    expect([401, 404]).toContain(trav1.status)
    const trav2 = await srv.client().get('/%2fv1/websites')
    expect([400, 401, 404]).toContain(trav2.status)
  })

  // Tier 2 Boundaries
  it('T2-SEC-01: exact 16KB payload succeeds (202) while 16KB+1 fails (413) for both Content-Length and chunked', async () => {
    const baseObj = { websiteId: publicId, type: 'pageview', path: '/b16k', props: { p: '' } }
    const baseLen = Buffer.byteLength(JSON.stringify(baseObj))
    const exactPad = 'a'.repeat(16 * 1024 - baseLen)
    const exactJson = JSON.stringify({ ...baseObj, props: { p: exactPad } })
    expect(Buffer.byteLength(exactJson)).toBe(16 * 1024)

    const overJson = JSON.stringify({ ...baseObj, props: { p: `${exactPad}b` } })
    expect(Buffer.byteLength(overJson)).toBe(16 * 1024 + 1)

    const okCl = await srv.client().post('/v1/collect', undefined, {
      rawBody: exactJson,
      origin: 'https://example.com',
    })
    expect(okCl.status).toBe(202)

    const failCl = await srv.client().post('/v1/collect', undefined, {
      rawBody: overJson,
      origin: 'https://example.com',
    })
    expect(failCl.status).toBe(413)

    const okChunked = await srv.client().postChunked('/v1/collect', [
      exactJson.slice(0, 4096),
      exactJson.slice(4096),
    ], { origin: 'https://example.com' })
    expect(okChunked.status).toBe(202)

    const failChunked = await srv.client().postChunked('/v1/collect', [
      overJson.slice(0, 8192),
      overJson.slice(8192),
    ], { origin: 'https://example.com' })
    expect(failChunked.status).toBe(413)
  })

  it('T2-SEC-02: strips sensitive params when only secrets exist or when mixed with UTMs and hash', async () => {
    await srv.client().post('/v1/collect', {
      websiteId: publicId,
      type: 'pageview',
      path: '/only-secrets',
      url: 'https://example.com/only-secrets?token=abc&password=123',
    }, { origin: 'https://example.com' })

    await srv.client().post('/v1/collect', {
      websiteId: publicId,
      type: 'pageview',
      path: '/mixed-secrets',
      url: 'https://example.com/mixed-secrets?token=abc&utm_source=x&utm_content=c1#secret_frag',
    }, { origin: 'https://example.com' })

    const onlyRes = await admin.get(`/v1/websites/${siteId}/events?pathPrefix=/only-secrets&limit=5`)
    expect(onlyRes.data.events[0].url).toBe('https://example.com/only-secrets')

    const mixedRes = await admin.get(`/v1/websites/${siteId}/events?pathPrefix=/mixed-secrets&limit=5`)
    const mixedUrl = mixedRes.data.events[0].url as string
    expect(mixedUrl).not.toContain('token=')
    expect(mixedUrl).not.toContain('secret_frag')
    expect(mixedUrl).toContain('utm_source=x')
    expect(mixedUrl).toContain('utm_content=c1')
  })

  it('T2-SEC-03: flooding unique IPs does not reset an active lockout on IP A', async () => {
    const isolated = await startPulseServer({ env: { PULSE_TRUST_PROXY: '1' } })
    try {
      const isoAdmin = isolated.adminClient()
      const siteRes = await isoAdmin.post('/v1/websites', { name: 'FloodLimit', domain: 'flood.example' })
      const pubId = siteRes.data.website.publicId

      // Exhaust IP A
      for (let i = 0; i < 30; i++) {
        const res = await isolated.client().setApiKey('pk_live_invalid_flood_a_0000000000').post('/v1/collect/batch', {
          items: [{ websiteId: pubId, type: 'pageview', path: '/' }],
        }, { headers: { 'x-forwarded-for': '203.0.113.50' } })
        expect(res.status).toBe(401)
      }

      // Flood 100 distinct unique IPs
      for (let i = 1; i <= 100; i++) {
        await isolated.client().setApiKey('pk_live_invalid_flood_other_0000').post('/v1/collect/batch', {
          items: [{ websiteId: pubId, type: 'pageview', path: '/' }],
        }, { headers: { 'x-forwarded-for': `198.51.100.${i}` } })
      }

      // IP A must STILL be locked out (429)
      const stillLocked = await isolated.client().setApiKey('pk_live_invalid_flood_a_0000000000').post('/v1/collect/batch', {
        items: [{ websiteId: pubId, type: 'pageview', path: '/' }],
      }, { headers: { 'x-forwarded-for': '203.0.113.50' } })
      expect(stillLocked.status).toBe(429)
    }
    finally {
      await isolated.stop()
    }
  })

  it('T2-SEC-04: rejects suffix-spoofed Origin https://evil-example.com (403) while allowing https://app.example.com (202)', async () => {
    const evilRes = await srv.client().post('/v1/collect', {
      websiteId: publicId,
      type: 'pageview',
      path: '/evil-origin',
    }, { origin: 'https://evil-example.com' })
    expect(evilRes.status).toBe(403)

    const goodRes = await srv.client().post('/v1/collect', {
      websiteId: publicId,
      type: 'pageview',
      path: '/good-origin',
    }, { origin: 'https://app.example.com' })
    expect(goodRes.status).toBe(202)
  })

  it('T2-SEC-05: clampTs clamps ancient (>366d) and future (>5m) timestamps to now even with collect API key', async () => {
    const now = Date.now()
    const ancientTs = now - 367 * 24 * 60 * 60 * 1000
    const futureTs = now + 10 * 60 * 1000

    const col = srv.client().setApiKey(collectKey)
    const r1 = await col.post('/v1/collect', {
      websiteId: publicId,
      type: 'pageview',
      path: '/clamp-ancient',
      ts: ancientTs,
    })
    expect(r1.status).toBe(202)

    const r2 = await col.post('/v1/collect', {
      websiteId: publicId,
      type: 'pageview',
      path: '/clamp-future',
      ts: futureTs,
    })
    expect(r2.status).toBe(202)

    const events = await admin.get(`/v1/websites/${siteId}/events?pathPrefix=/clamp-&limit=10`)
    expect(events.status).toBe(200)
    const list = events.data.events as Array<{ path: string; ts: number }>
    const e1 = list.find(e => e.path === '/clamp-ancient')!
    const e2 = list.find(e => e.path === '/clamp-future')!
    expect(Math.abs(e1.ts - now)).toBeLessThan(60_000)
    expect(Math.abs(e2.ts - now)).toBeLessThan(60_000)
  })
})
