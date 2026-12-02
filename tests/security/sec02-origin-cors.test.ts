import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApiKey } from '../../server/utils/auth/apiKey'
import { useDb } from '../../server/utils/db'
import { websites } from '../../server/database/schema'
import { newId, newPublicId } from '../../server/utils/ids'
import { startTestServer, type TestServer, useIsolatedPulseEnv } from '../helpers/testEnv'

useIsolatedPulseEnv()

describe('SEC-02: Origin: null & CORS canonicalization', () => {
  let srv: TestServer

  beforeAll(async () => {
    srv = await startTestServer()
  })

  afterAll(async () => {
    await srv.close()
  })

  async function createSite(domain: string | null = 'example.com') {
    const db = useDb()
    const id = newId('site')
    const publicId = newPublicId()
    await db.insert(websites).values({
      id,
      name: 'Test Site',
      domain,
      publicId,
      createdAt: Date.now(),
    })
    return { id, publicId }
  }

  it('rejects Origin: null on POST /v1/collect with 403 and never echoes Access-Control-Allow-Origin: null', async () => {
    const site = await createSite('example.com')
    const res = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'origin': 'null',
      },
      body: JSON.stringify({ websiteId: site.publicId, type: 'pageview', path: '/' }),
    })
    expect(res.status).toBe(403)
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('rejects Origin: null preflight OPTIONS /v1/collect with 403 and omits ACAO', async () => {
    const res = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'OPTIONS',
      headers: { origin: 'null' },
    })
    expect(res.status).toBe(403)
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('canonicalizes //v1/collect and /v1/%63ollect so Origin: null cannot bypass cors-collect', async () => {
    const res1 = await fetch(`${srv.baseUrl}//v1/collect`, {
      method: 'OPTIONS',
      headers: { origin: 'null' },
    })
    expect(res1.status).toBe(403)
    expect(res1.headers.get('access-control-allow-origin')).toBeNull()

    const res2 = await fetch(`${srv.baseUrl}/v1/%63ollect`, {
      method: 'OPTIONS',
      headers: { origin: 'null' },
    })
    expect(res2.status).toBe(403)
    expect(res2.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('allows valid cross-origin browser collect and preflight', async () => {
    const site = await createSite('example.com')
    const preflight = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'OPTIONS',
      headers: { origin: 'https://app.example.com' },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://app.example.com')

    const collect = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'origin': 'https://app.example.com',
      },
      body: JSON.stringify({ websiteId: site.publicId, type: 'pageview', path: '/pricing' }),
    })
    expect(collect.status).toBe(202)
    expect(collect.headers.get('access-control-allow-origin')).toBe('https://app.example.com')
  })

  it('allows no-Origin curl/server callers on POST /v1/collect and rejects mismatched Origin', async () => {
    const site = await createSite('example.com')
    const curlRes = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ websiteId: site.publicId, type: 'pageview', path: '/' }),
    })
    expect(curlRes.status).toBe(202)

    const evilRes = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://evil.example.net',
      },
      body: JSON.stringify({ websiteId: site.publicId, type: 'pageview', path: '/' }),
    })
    expect(evilRes.status).toBe(403)
  })

  it('does not enable Nitro routeRules cors: true on /v1/collect or /v1/collect/**', () => {
    const cfg = readFileSync(join(process.cwd(), 'nuxt.config.ts'), 'utf8')
    expect(cfg).not.toMatch(/['"]\/v1\/collect['"]\s*:/)
    expect(cfg).not.toMatch(/['"]\/v1\/collect\/\*\*['"]\s*:/)
    expect(cfg).toContain("'/script.js'")
  })

  it('accepts authenticated collect key even when Origin is absent', async () => {
    const site = await createSite('example.com')
    const key = await createApiKey({ websiteId: site.id, name: 'collect-test', scopes: ['collect'] })
    const res = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key.key,
      },
      body: JSON.stringify({ websiteId: site.publicId, type: 'pageview', path: '/app' }),
    })
    expect(res.status).toBe(202)
  })
})
