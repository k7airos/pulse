import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { websites } from '../../server/database/schema'
import { createApiKey } from '../../server/utils/auth/apiKey'
import { useDb } from '../../server/utils/db'
import { newId, newPublicId } from '../../server/utils/ids'
import { resetRateLimitsForTest } from '../../server/utils/rateLimit'
import { startTestServer, type TestServer, useIsolatedPulseEnv } from '../helpers/testEnv'

useIsolatedPulseEnv()

describe('SEC-03: Collect key brute-force & scope enforcement', () => {
  let srv: TestServer

  beforeAll(async () => {
    srv = await startTestServer()
  })

  afterAll(async () => {
    await srv.close()
  })

  async function createSite() {
    const db = useDb()
    const id = newId('site')
    const publicId = newPublicId()
    await db.insert(websites).values({
      id,
      name: 'Rate Limit Site',
      domain: 'example.com',
      publicId,
      createdAt: Date.now(),
    })
    return { id, publicId }
  }

  it('returns 401 on invalid key in /v1/collect/batch and locks out after 30 failures with 429', async () => {
    const site = await createSite()
    for (let i = 0; i < 30; i++) {
      const res = await fetch(`${srv.baseUrl}/v1/collect/batch`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': `pk_live_invalid_${i}`,
        },
        body: JSON.stringify({ items: [{ websiteId: site.publicId, type: 'pageview', path: '/' }] }),
      })
      expect(res.status).toBe(401)
    }

    const locked = await fetch(`${srv.baseUrl}/v1/collect/batch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': 'pk_live_invalid_final',
      },
      body: JSON.stringify({ items: [{ websiteId: site.publicId, type: 'pageview', path: '/' }] }),
    })
    expect(locked.status).toBe(429)
  })

  it('returns 403 when valid key lacks collect scope on /v1/collect/batch and /v1/collect', async () => {
    const site = await createSite()
    const readKey = await createApiKey({ websiteId: site.id, name: 'read-only', scopes: ['read'] })

    const batchRes = await fetch(`${srv.baseUrl}/v1/collect/batch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': readKey.key,
      },
      body: JSON.stringify({ items: [{ websiteId: site.publicId, type: 'pageview', path: '/' }] }),
    })
    expect(batchRes.status).toBe(403)

    const singleRes = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': readKey.key,
      },
      body: JSON.stringify({ websiteId: site.publicId, type: 'pageview', path: '/' }),
    })
    expect(singleRes.status).toBe(403)
  })

  it('locks out invalid keys on /v1/collect after 30 failures while keeping anonymous /v1/collect working', async () => {
    const site = await createSite()

    for (let i = 0; i < 30; i++) {
      const res = await fetch(`${srv.baseUrl}/v1/collect`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': `pk_live_bad_${i}`,
        },
        body: JSON.stringify({ websiteId: site.publicId, type: 'pageview', path: '/' }),
      })
      expect(res.status).toBe(401)
    }

    const locked = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': 'pk_live_bad_31',
      },
      body: JSON.stringify({ websiteId: site.publicId, type: 'pageview', path: '/' }),
    })
    expect(locked.status).toBe(429)

    // Anonymous browser request from valid domain is NOT blocked by authfail:${ip}
    const anon = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'origin': 'https://example.com',
      },
      body: JSON.stringify({ websiteId: site.publicId, type: 'pageview', path: '/' }),
    })
    expect(anon.status).toBe(202)

    // Valid collect key works once rate limit is reset
    resetRateLimitsForTest()
    const collectKey = await createApiKey({ websiteId: site.id, name: 'collect-ok', scopes: ['collect'] })
    const validBatch = await fetch(`${srv.baseUrl}/v1/collect/batch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': collectKey.key,
      },
      body: JSON.stringify({ items: [{ websiteId: site.publicId, type: 'pageview', path: '/ok' }] }),
    })
    expect(validBatch.status).toBe(202)
  })

  it('rejects empty Authorization: Bearer token on /v1/collect with 401 instead of falling back to anonymous collect', async () => {
    const site = await createSite()

    const emptyBearer = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://example.com',
        'authorization': 'Bearer ',
      },
      body: JSON.stringify({ websiteId: site.publicId, type: 'pageview', path: '/empty-bearer' }),
    })
    expect(emptyBearer.status).toBe(401)
    const errBody = await emptyBearer.json() as { statusMessage?: string }
    expect(errBody.statusMessage).toBe('Invalid or revoked API key')

    // Anonymous request without Authorization header still succeeds
    const anon = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'origin': 'https://example.com',
      },
      body: JSON.stringify({ websiteId: site.publicId, type: 'pageview', path: '/anon-ok' }),
    })
    expect(anon.status).toBe(202)
  })
})
