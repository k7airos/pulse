import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { websites } from '../../server/database/schema'
import { createApiKey } from '../../server/utils/auth/apiKey'
import { useDb, useSqlite } from '../../server/utils/db'
import { newId, newPublicId } from '../../server/utils/ids'
import { sanitizeEventUrl } from '../../server/utils/store/events'
import { startTestServer, type TestServer, useIsolatedPulseEnv } from '../helpers/testEnv'

useIsolatedPulseEnv()

describe('SEC-06: events.url sanitization preserves UTMs and strips secrets/PII', () => {
  let srv: TestServer

  beforeAll(async () => {
    srv = await startTestServer()
  })

  afterAll(async () => {
    await srv.close()
  })

  it('sanitizeEventUrl strips #hash and non-UTM params while retaining utm_*', () => {
    expect(sanitizeEventUrl('https://app.example.com/oauth/cb?code=secret123&token=tok_abc&utm_source=x&utm_medium=social&utm_campaign=launch&utm_term=ai&utm_content=hero#access_token=xyz'))
      .toBe('https://app.example.com/oauth/cb?utm_source=x&utm_medium=social&utm_campaign=launch&utm_term=ai&utm_content=hero')

    expect(sanitizeEventUrl('https://app.example.com/reset?email=user@test.com&secret=1#frag'))
      .toBe('https://app.example.com/reset')

    expect(sanitizeEventUrl('/pricing?ref=friend&utm_source=newsletter'))
      .toBe('/pricing?utm_source=newsletter')
  })

  it('persists sanitized url while populating utm_* columns and returns sanitized url from /v1/websites/:id/events', async () => {
    const db = useDb()
    const siteId = newId('site')
    const publicId = newPublicId()
    await db.insert(websites).values({
      id: siteId,
      name: 'UTM Site',
      domain: 'example.com',
      publicId,
      createdAt: Date.now(),
    })
    const readKey = await createApiKey({ websiteId: siteId, name: 'read', scopes: ['read'] })

    const collectRes = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        websiteId: publicId,
        type: 'pageview',
        path: '/callback',
        url: 'https://example.com/callback?token=super_secret_token&code=oauth_code&utm_source=x&utm_medium=social&utm_campaign=spring&utm_term=analytics&utm_content=post1#secret_hash',
      }),
    })
    expect(collectRes.status).toBe(202)

    const sqlite = useSqlite()
    const row = sqlite.prepare('SELECT url, utm_source, utm_medium, utm_campaign, utm_term, utm_content FROM events WHERE website_id = ?').get(siteId) as Record<string, string | null>
    expect(row.utm_source).toBe('x')
    expect(row.utm_medium).toBe('social')
    expect(row.utm_campaign).toBe('spring')
    expect(row.utm_term).toBe('analytics')
    expect(row.utm_content).toBe('post1')
    expect(row.url).toBe('https://example.com/callback?utm_source=x&utm_medium=social&utm_campaign=spring&utm_term=analytics&utm_content=post1')
    expect(row.url).not.toContain('super_secret_token')
    expect(row.url).not.toContain('oauth_code')
    expect(row.url).not.toContain('secret_hash')

    const eventsRes = await fetch(`${srv.baseUrl}/v1/websites/${siteId}/events`, {
      headers: { 'x-api-key': readKey.key },
    })
    expect(eventsRes.status).toBe(200)
    const body = await eventsRes.json() as { events: Array<{ url: string }> }
    expect(body.events).toHaveLength(1)
    expect(body.events[0]!.url).not.toContain('super_secret_token')
    expect(body.events[0]!.url).toContain('utm_source=x')
  })
})
