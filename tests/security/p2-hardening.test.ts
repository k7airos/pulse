import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { websites } from '../../server/database/schema'
import { createApiKey } from '../../server/utils/auth/apiKey'
import { useDb } from '../../server/utils/db'
import { newId, newPublicId, newShareId } from '../../server/utils/ids'
import { startTestServer, type TestServer, useIsolatedPulseEnv } from '../helpers/testEnv'

useIsolatedPulseEnv()

describe('P2 Security Hardening: shareId redaction, CSP, and .dockerignore', () => {
  let srv: TestServer

  beforeAll(async () => {
    srv = await startTestServer()
  })

  afterAll(async () => {
    await srv.close()
  })

  it('hides shareId from read-only API keys while exposing it to admin keys', async () => {
    const db = useDb()
    const siteId = newId('site')
    const shareId = newShareId()
    await db.insert(websites).values({
      id: siteId,
      name: 'Shared Site',
      domain: 'example.com',
      publicId: newPublicId(),
      shareId,
      createdAt: Date.now(),
    })

    const readKey = await createApiKey({ websiteId: siteId, name: 'read', scopes: ['read'] })
    const adminKey = await createApiKey({ websiteId: siteId, name: 'admin', scopes: ['admin'] })

    const readList = await fetch(`${srv.baseUrl}/v1/websites`, {
      headers: { 'x-api-key': readKey.key },
    })
    expect(readList.status).toBe(200)
    const readListJson = await readList.json() as { websites: Array<{ shareId: string | null }> }
    expect(readListJson.websites[0]!.shareId).toBeNull()

    const readOne = await fetch(`${srv.baseUrl}/v1/websites/${siteId}`, {
      headers: { 'x-api-key': readKey.key },
    })
    expect(readOne.status).toBe(200)
    const readOneJson = await readOne.json() as { website: { shareId: string | null } }
    expect(readOneJson.website.shareId).toBeNull()

    const adminOne = await fetch(`${srv.baseUrl}/v1/websites/${siteId}`, {
      headers: { 'x-api-key': adminKey.key },
    })
    expect(adminOne.status).toBe(200)
    const adminOneJson = await adminOne.json() as { website: { shareId: string | null } }
    expect(adminOneJson.website.shareId).toBe(shareId)

    // Public share endpoint itself remains functional
    const shareReport = await fetch(`${srv.baseUrl}/v1/share/${shareId}/report`)
    expect(shareReport.status).toBe(200)
  })

  it('sets hardened CSP and security headers on responses', async () => {
    const res = await fetch(`${srv.baseUrl}/v1/health`)
    expect(res.status).toBe(200)
    const csp = res.headers.get('content-security-policy') || ''
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("script-src 'self' 'unsafe-inline'")
    expect(csp).toContain("style-src 'self' 'unsafe-inline'")
    expect(csp).toContain("img-src 'self' data:")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('excludes .deploy.prod.env and SQLite/bootstrap artifacts in .dockerignore', () => {
    const content = readFileSync(join(process.cwd(), '.dockerignore'), 'utf8')
    expect(content).toContain('.deploy.prod.env')
    expect(content).toContain('*.sqlite*')
    expect(content).toContain('BOOTSTRAP_ADMIN_KEY.txt')
  })

  it('Tier 5: rejects empty/whitespace x-api-key without falling back to cookie, Bearer, or anonymous /v1/collect, and rejects empty webhook signature', async () => {
    const db = useDb()
    const siteId = newId('site')
    const publicId = newPublicId()
    await db.insert(websites).values({
      id: siteId,
      name: 'HeaderPrecSite',
      domain: 'prec.example',
      publicId,
      createdAt: Date.now(),
    })
    const adminKey = await createApiKey({ websiteId: null, name: 'admin-prec', scopes: ['admin', 'read', 'collect'] })

    process.env.PULSE_ALLOW_OPEN_SETUP = '1'
    const setupRes = await fetch(`${srv.baseUrl}/v1/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'prec_admin',
        password: 'StrongPassword#2026',
      }),
    })
    expect(setupRes.status).toBe(200)
    const setCookie = setupRes.headers.get('set-cookie') || ''
    const cookie = setCookie.split(';')[0]!
    expect(cookie).toContain('pulse_session=')

    // 1. x-api-key: "" + valid session cookie -> 401 (never falls back to cookie)
    const emptyWithCookie = await fetch(`${srv.baseUrl}/v1/websites`, {
      headers: { 'x-api-key': '', cookie },
    })
    expect(emptyWithCookie.status).toBe(401)

    // 2. x-api-key: "   " + valid Bearer -> 401 (never falls back to Bearer)
    const wsWithBearer = await fetch(`${srv.baseUrl}/v1/websites`, {
      headers: { 'x-api-key': '   ', 'authorization': `Bearer ${adminKey.key}` },
    })
    expect(wsWithBearer.status).toBe(401)

    // 3. POST /v1/collect with x-api-key: "" or "   " -> 401 (matches Authorization: Bearer )
    const collectEmpty = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'origin': 'https://prec.example', 'x-api-key': '' },
      body: JSON.stringify({ websiteId: publicId, type: 'pageview', path: '/' }),
    })
    expect(collectEmpty.status).toBe(401)

    const collectWs = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'origin': 'https://prec.example', 'x-api-key': '   ' },
      body: JSON.stringify({ websiteId: publicId, type: 'pageview', path: '/' }),
    })
    expect(collectWs.status).toBe(401)

    // 4. Empty x-pulse-signature: "" + valid x-api-key on webhook -> 401 (never falls back to API key)
    const whEmptySig = await fetch(`${srv.baseUrl}/v1/channels/webhook/relay`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-pulse-signature': '',
        'x-api-key': adminKey.key,
      },
      body: JSON.stringify({ day: '2026-12-01', metrics: { dauDedup: 10 } }),
    })
    expect(whEmptySig.status).toBe(401)
  })

  it('Tier 5: rejects repeated ?websiteId= query params with 400 across all 7 affected routes for both scoped and global keys', async () => {
    const db = useDb()
    const siteA = newId('site')
    const siteB = newId('site')
    await db.insert(websites).values([
      { id: siteA, name: 'MultiA', domain: 'a.example', publicId: newPublicId(), createdAt: Date.now() },
      { id: siteB, name: 'MultiB', domain: 'b.example', publicId: newPublicId(), createdAt: Date.now() },
    ])

    const scopedRead = await createApiKey({ websiteId: siteA, name: 'scoped-read', scopes: ['read'] })
    const scopedCollect = await createApiKey({ websiteId: siteA, name: 'scoped-collect', scopes: ['collect'] })
    const globalAdmin = await createApiKey({ websiteId: null, name: 'global-admin', scopes: ['admin', 'read', 'collect'] })

    const qs = `websiteId=${siteA}&websiteId=${siteB}`
    for (const path of [
      `/v1/channels/metrics?${qs}`,
      `/v1/channels?${qs}`,
      `/v1/cockpit?${qs}`,
      `/v1/experiments?${qs}`,
      `/v1/voc?${qs}`,
      `/v1/overview?${qs}`,
    ]) {
      const rScoped = await fetch(`${srv.baseUrl}${path}`, { headers: { 'x-api-key': scopedRead.key } })
      expect(rScoped.status, `scoped GET ${path}`).toBe(400)

      const rGlobal = await fetch(`${srv.baseUrl}${path}`, { headers: { 'x-api-key': globalAdmin.key } })
      expect(rGlobal.status, `global GET ${path}`).toBe(400)
    }

    const whScoped = await fetch(`${srv.baseUrl}/v1/channels/webhook/relay?${qs}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': scopedCollect.key },
      body: JSON.stringify({ day: '2026-12-01', metrics: { dauDedup: 1 } }),
    })
    expect(whScoped.status).toBe(400)

    const whGlobal = await fetch(`${srv.baseUrl}/v1/channels/webhook/relay?${qs}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': globalAdmin.key },
      body: JSON.stringify({ day: '2026-12-01', metrics: { dauDedup: 1 } }),
    })
    expect(whGlobal.status).toBe(400)
  })

  it('Tier 5 (Iter 2): rejects repeated scalar query params with 400 instead of silently coercing', async () => {
    const db = useDb()
    const siteId = newId('site')
    await db.insert(websites).values({
      id: siteId,
      name: 'ScalarParamSite',
      domain: 'scalar.example',
      publicId: newPublicId(),
      createdAt: Date.now(),
    })
    const adminKey = await createApiKey({ websiteId: null, name: 'scalar-admin', scopes: ['admin', 'read', 'collect'] })

    for (const path of [
      `/v1/websites/${siteId}/metrics?type=event&type=path`,
      `/v1/websites/${siteId}/retention?granularity=week&granularity=day`,
      `/v1/websites/${siteId}/retention?offsets=0,1&offsets=3,7`,
      `/v1/websites/${siteId}/attribution?model=first_touch&model=session`,
      `/v1/websites/${siteId}/attribution?source=github&source=site`,
      `/v1/websites/${siteId}/attribution?zeroLinkNumerator=direct&zeroLinkNumerator=t.co`,
      `/v1/websites/${siteId}/breakdown?by=path&by=event`,
      `/v1/websites/${siteId}/timeseries?channel=direct&channel=social`,
      `/v1/websites/${siteId}/timeseries?days=7&days=14`,
      `/v1/websites/${siteId}/timeseries?range=7d&range=14d`,
      `/v1/websites/${siteId}/report?compare=prev&compare=year`,
      `/v1/websites/${siteId}/funnels?groupBy=channel&groupBy=device`,
      `/v1/websites/${siteId}/events?name=a&name=b`,
      `/v1/websites/${siteId}/interest?pathPrefix=/a&pathPrefix=/b`,
      `/v1/experiments?status=running&status=draft`,
      `/v1/voc?sentiment=positive&sentiment=negative`,
      `/v1/channels/metrics?channel=github&channel=appstore`,
      `/v1/openapi.json?lang=en&lang=zh`,
    ]) {
      const r = await fetch(`${srv.baseUrl}${path}`, { headers: { 'x-api-key': adminKey.key } })
      expect(r.status, `GET ${path}`).toBe(400)
    }
  })
})
