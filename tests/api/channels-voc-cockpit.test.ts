import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApiKey } from '../../server/utils/auth/apiKey'
import { UtcClock, buildFixture5Cockpit, buildFixture6Voc } from '../e2e/fixtures'
import { startTestServer, type TestServer, useIsolatedPulseEnv } from '../helpers/testEnv'

useIsolatedPulseEnv()

function sign(secret: string, body: string) {
  return createHmac('sha256', secret).update(body, 'utf8').digest('hex')
}

describe('F17 VOC & F18 External Channels + Growth Cockpit API', () => {
  let srv: TestServer
  let adminKey: string
  const clock = new UtcClock()

  beforeAll(async () => {
    srv = await startTestServer()
  })

  afterAll(async () => {
    await srv.close()
  })

  async function initAdmin() {
    const k = await createApiKey({ websiteId: null, name: 'admin', scopes: ['admin', 'read', 'collect'] })
    adminKey = k.key
    return adminKey
  }

  it('supports VOC single/batch upsert preserving triage status, tag/LIKE filters, rollups, and scope boundaries', async () => {
    await initAdmin()
    const f6 = buildFixture6Voc(clock)

    const s1 = await fetch(`${srv.baseUrl}/v1/voc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify(f6.items[0]),
    })
    expect(s1.status).toBe(200)

    const b1 = await fetch(`${srv.baseUrl}/v1/voc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ items: f6.items.slice(1) }),
    })
    expect(b1.status).toBe(200)

    const all = await (await fetch(`${srv.baseUrl}/v1/voc`, { headers: { 'x-api-key': adminKey } })).json()
    expect(all.total).toBe(6)
    expect(all.summary.bySentiment).toMatchObject(f6.expected.bySentiment)
    expect(all.summary.bySource).toMatchObject(f6.expected.bySource)

    // LIKE wildcard escaping (% must not match everything)
    const pctSearch = await (await fetch(`${srv.baseUrl}/v1/voc?q=%25`, { headers: { 'x-api-key': adminKey } })).json()
    expect(pctSearch.total).toBe(0)

    const tagUi = await (await fetch(`${srv.baseUrl}/v1/voc?tag=ui`, { headers: { 'x-api-key': adminKey } })).json()
    expect(tagUi.total).toBe(2)

    // PATCH triage then re-ingest same externalId -> status preserved!
    const targetId = tagUi.items.find((i: { externalId: string }) => i.externalId === 'voc_1').id
    await fetch(`${srv.baseUrl}/v1/voc/${targetId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ status: 'resolved', priority: 'high' }),
    })

    await fetch(`${srv.baseUrl}/v1/voc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ ...f6.items[0], content: 'Updated content', status: 'new' }),
    })
    const reRead = await (await fetch(`${srv.baseUrl}/v1/voc?q=Updated%20content`, { headers: { 'x-api-key': adminKey } })).json()
    expect(reRead.items).toHaveLength(1)
    expect(reRead.items[0].status).toBe('resolved')

    // BUG-1 regression: re-upsert omitting optional sentiment/category/priority/tags preserves prior values & status
    const bug1Create = await fetch(`${srv.baseUrl}/v1/voc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        source: 'github',
        externalId: 'gh-bug1',
        content: '100% crash_rate bug',
        sentiment: 'negative',
        category: 'bug',
        priority: 'high',
        tags: ['Crash', 'v2'],
      }),
    })
    expect(bug1Create.status).toBe(200)
    const bug1Id = (await bug1Create.json()).item.id

    await fetch(`${srv.baseUrl}/v1/voc/${bug1Id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ status: 'triaged' }),
    })

    const bug1Reupsert = await fetch(`${srv.baseUrl}/v1/voc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        source: 'github',
        externalId: 'gh-bug1',
        content: '100% crash_rate updated',
      }),
    })
    expect(bug1Reupsert.status).toBe(200)
    const bug1Item = (await bug1Reupsert.json()).item
    expect(bug1Item.sentiment).toBe('negative')
    expect(bug1Item.category).toBe('bug')
    expect(bug1Item.priority).toBe('high')
    expect(bug1Item.tags).toEqual(['crash', 'v2'])
    expect(bug1Item.status).toBe('triaged')

    const byTag = await (await fetch(`${srv.baseUrl}/v1/voc?q=100%25%20crash_rate&tag=crash`, {
      headers: { 'x-api-key': adminKey },
    })).json()
    expect(byTag.total).toBe(1)

    // >200 batch -> 400
    const tooMany = await fetch(`${srv.baseUrl}/v1/voc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ items: Array.from({ length: 201 }, (_, i) => ({ source: 'x', content: `m${i}` })) }),
    })
    expect(tooMany.status).toBe(400)
  })

  it('verifies HMAC webhooks, redacts secrets, parses CSV import, isolates scopes, and builds Growth Cockpit', async () => {
    await initAdmin()
    const f5 = buildFixture5Cockpit(clock)

    const connRes = await fetch(`${srv.baseUrl}/v1/channels/connectors`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        channel: 'relay',
        name: 'Relay Pool',
        sourceKey: 'global-pool',
        webhookSecret: 'super_secret_wh_key',
      }),
    })
    expect(connRes.status).toBe(200)
    const connData = await connRes.json()
    expect(connData.connector.hasWebhookSecret).toBe(true)
    expect(JSON.stringify(connData)).not.toContain('super_secret_wh_key')

    // Valid HMAC webhook
    const snapPayload = JSON.stringify({ sourceKey: 'global-pool', mode: 'snapshot', snapshot: f5.relaySnapshot })
    const whOk = await fetch(`${srv.baseUrl}/v1/channels/webhook/relay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-pulse-signature': `sha256=${sign('super_secret_wh_key', snapPayload)}` },
      body: snapPayload,
    })
    expect(whOk.status).toBe(200)

    // Invalid HMAC webhook -> 401 (never falls back even if API key also sent)
    const whBad = await fetch(`${srv.baseUrl}/v1/channels/webhook/relay`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': adminKey,
        'x-pulse-signature': '0'.repeat(64),
      },
      body: snapPayload,
    })
    expect(whBad.status).toBe(401)

    // CSV import & JSON ingest for Cockpit
    const csvLines = ['day,downloads,impressions,proceeds']
    for (const r of f5.appstoreRecords)
      csvLines.push(`${r.day},${r.metrics.downloads},${r.metrics.impressions},${r.metrics.proceeds}`)

    await fetch(`${srv.baseUrl}/v1/channels/connectors`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ channel: 'appstore', name: 'ASC', sourceKey: 'app.pulse.demo', lagDays: 2 }),
    })
    const csvRes = await fetch(`${srv.baseUrl}/v1/channels/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ format: 'csv', channel: 'appstore', sourceKey: 'app.pulse.demo', lagDays: 2, data: csvLines.join('\n') }),
    })
    expect(csvRes.status).toBe(200)

    await fetch(`${srv.baseUrl}/v1/channels/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ channel: 'github', sourceKey: 'k7airos/pulse', mode: 'daily', records: f5.githubRecords }),
    })
    await fetch(`${srv.baseUrl}/v1/channels/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ channel: 'relay', sourceKey: 'global-pool', mode: 'daily', records: f5.relayDaily }),
    })

    const cock = await (await fetch(`${srv.baseUrl}/v1/cockpit?days=7&endDay=${f5.endDay}`, { headers: { 'x-api-key': adminKey } })).json()
    expect(cock.header.nodesOnline).toBe(10)
    expect(cock.header.poolVersion).toBe('Pool v1.8.1')
    expect(cock.kpis.appstore.downloads).toBe(524)
    expect(cock.kpis.appstore.impressions).toBe(20121)
    expect(cock.kpis.appstore.lagDays).toBe(2)
    expect(cock.kpis.appstore.downloadsDeltaPct).toBeCloseTo(431 / 93, 3)
    expect(cock.kpis.github.stars).toBe(59)
    expect(cock.kpis.github.visitors7d).toBe(351)
    expect(cock.kpis.zeroLink.numerator).toBe(139)
    expect(cock.kpis.zeroLink.denominator).toBe(36)
    expect(cock.kpis.zeroLink.multiplier).toBeCloseTo(139 / 36, 3)
    expect(cock.kpis.relay.dauToday).toBe(204)
    expect(cock.kpis.relay.dauDeltaPct).toBeCloseTo(0.2, 3)
    expect(cock.charts.ascDaily).toHaveLength(7)
    expect(cock.charts.githubDaily).toHaveLength(7)
    expect(cock.charts.resonanceDaily).toHaveLength(7)
    expect([...cock.sources].sort()).toEqual(['appstore', 'github', 'relay'])

    // Site-scoped key isolation on cockpit & global channels
    const siteRes = await (await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'ScopedCockpitSite' }),
    })).json()
    const siteId = siteRes.website.id
    const siteReadKey = siteRes.keys.find((k: { scopes: string[] }) => k.scopes.includes('read') && !k.scopes.includes('admin')).key
    const siteAdminKey = (await createApiKey({ websiteId: siteId, name: 'site-admin', scopes: ['admin', 'read', 'collect'] })).key

    // Site admin cannot write to global scope
    expect((await fetch(`${srv.baseUrl}/v1/channels/connectors`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': siteAdminKey },
      body: JSON.stringify({ channel: 'x', name: 'GlobalFail', sourceKey: 'x1' }),
    })).status).toBe(403)

    // Site read key calling /v1/cockpit auto-scopes to siteId (sees 0 downloads, not global 524)
    const siteCock = await (await fetch(`${srv.baseUrl}/v1/cockpit?days=7&endDay=${f5.endDay}`, {
      headers: { 'x-api-key': siteReadKey },
    })).json()
    expect(siteCock.scopeId).toBe(siteId)
    expect(siteCock.kpis.appstore.downloads).toBe(0)
    expect(siteCock.sources).toEqual([])

    // Reviewer Minor #1: Webhook with signature header and unknown websiteId must return 401 (no 404 oracle)
    const whUnknownSite = await fetch(`${srv.baseUrl}/v1/channels/webhook/relay?websiteId=site_does_not_exist`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-pulse-signature': `sha256=${'a'.repeat(64)}`,
      },
      body: snapPayload,
    })
    expect(whUnknownSite.status).toBe(401)

    // API-key authenticated webhook with unknown websiteId still returns 404
    const whKeyUnknownSite = await fetch(`${srv.baseUrl}/v1/channels/webhook/relay?websiteId=site_does_not_exist`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': adminKey,
      },
      body: snapPayload,
    })
    expect(whKeyUnknownSite.status).toBe(404)
  })

  it('BUG-2: keeps kpis.appstore lag-adjusted [ascStart..ascEnd] while resonanceDaily includes App Store downloads in (ascEnd, endDay]', async () => {
    await initAdmin()
    const siteRes = await (await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'Bug2Site', timezone: 'UTC' }),
    })).json()
    const siteId = siteRes.website.id

    await fetch(`${srv.baseUrl}/v1/channels/connectors`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ websiteId: siteId, channel: 'appstore', name: 'ASC', sourceKey: 'app.bug2', lagDays: 2 }),
    })

    const impRes = await fetch(`${srv.baseUrl}/v1/channels/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        websiteId: siteId,
        format: 'csv',
        channel: 'appstore',
        sourceKey: 'app.bug2',
        lagDays: 2,
        data: 'day,downloads,impressions\n2026-11-21,1234,10000\n2026-11-22,200,1500\n',
      }),
    })
    expect(impRes.status).toBe(200)

    const cockRes = await fetch(`${srv.baseUrl}/v1/websites/${siteId}/cockpit?days=7&endDay=2026-11-23`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(cockRes.status).toBe(200)
    const cock = await cockRes.json()

    // With endDay=2026-11-23 and lagDays=2, ascEnd=2026-11-21 -> kpis.appstore excludes 2026-11-22
    expect(cock.kpis.appstore.endDay).toBe('2026-11-21')
    expect(cock.kpis.appstore.downloads).toBe(1234)

    // resonanceDaily spans [2026-11-17..2026-11-23] and includes 2026-11-22 downloads
    const nov21 = cock.charts.resonanceDaily.find((d: { day: string }) => d.day === '2026-11-21')
    const nov22 = cock.charts.resonanceDaily.find((d: { day: string }) => d.day === '2026-11-22')
    expect(nov21.appstoreDownloads).toBe(1234)
    expect(nov22.appstoreDownloads).toBe(200)
  })

  it('Tier 5: global cockpit deduplicates multi-day visitors, sums goalConversions across sites, and sums multi-repo GitHub stars/forks', async () => {
    await initAdmin()
    const siteA = await (await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'GlobalCockA', timezone: 'UTC' }),
    })).json()
    const siteB = await (await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'GlobalCockB', timezone: 'UTC' }),
    })).json()

    // Goals on both sites
    await fetch(`${srv.baseUrl}/v1/websites/${siteA.website.id}/goals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'SignupA', type: 'event', value: 'signup' }),
    })
    await fetch(`${srv.baseUrl}/v1/websites/${siteB.website.id}/goals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'SignupB', type: 'event', value: 'signup' }),
    })

    // Visitor v1 hits siteA on 3 distinct UTC days + converts once; v2 hits siteB once + converts once
    const batchRes = await fetch(`${srv.baseUrl}/v1/collect/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        items: [
          { websiteId: siteA.website.publicId, visitorId: 'v1', sessionId: 's1', type: 'pageview', path: '/', ts: clock.tsAt(-3, 10, 0) },
          { websiteId: siteA.website.publicId, visitorId: 'v1', sessionId: 's2', type: 'pageview', path: '/', ts: clock.tsAt(-2, 10, 0) },
          { websiteId: siteA.website.publicId, visitorId: 'v1', sessionId: 's3', type: 'pageview', path: '/', ts: clock.tsAt(-1, 10, 0) },
          { websiteId: siteA.website.publicId, visitorId: 'v1', sessionId: 's3', type: 'event', name: 'signup', path: '/', ts: clock.tsAt(-1, 10, 5) },
          { websiteId: siteB.website.publicId, visitorId: 'v2', sessionId: 's4', type: 'pageview', path: '/', ts: clock.tsAt(-1, 11, 0) },
          { websiteId: siteB.website.publicId, visitorId: 'v2', sessionId: 's4', type: 'event', name: 'signup', path: '/', ts: clock.tsAt(-1, 11, 5) },
        ],
      }),
    })
    expect(batchRes.status).toBe(202)

    // Multi-repo GitHub ingest on same day + earlier day for repoA
    const dPrev = clock.dayKey(-2)
    const dCurr = clock.dayKey(-1)
    await fetch(`${srv.baseUrl}/v1/channels/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        channel: 'github',
        sourceKey: 'org/repo-a',
        mode: 'daily',
        records: [
          { day: dPrev, metrics: { stars: 490, forks: 48, uniqueVisitors: 40, views: 100 } },
          { day: dCurr, metrics: { stars: 500, forks: 50, uniqueVisitors: 60, views: 200 } },
        ],
      }),
    })
    await fetch(`${srv.baseUrl}/v1/channels/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        channel: 'github',
        sourceKey: 'org/repo-b',
        mode: 'daily',
        records: [
          { day: dCurr, metrics: { stars: 20, forks: 2, uniqueVisitors: 50, views: 130 } },
        ],
      }),
    })

    const cockRes = await fetch(`${srv.baseUrl}/v1/cockpit?days=7&endDay=${clock.dayKey(0)}`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(cockRes.status).toBe(200)
    const cock = await cockRes.json()

    expect(cock.funnelSummary.siteTotals.pageviews).toBe(4)
    expect(cock.funnelSummary.siteTotals.events).toBe(2)
    expect(cock.funnelSummary.siteTotals.visitors).toBe(2)
    expect(cock.funnelSummary.goalConversions).toBe(2)
    expect(cock.funnelSummary.goalCount).toBe(2)
    expect(cock.funnelSummary.goalConvertingVisitors).toBe(2)
    expect(cock.funnelSummary.goalBreakdown).toHaveLength(2)
    expect(cock.funnelSummary.goalBreakdown).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'SignupA', site: siteA.website.name, conversions: 1, visitors: 1, rate: 1 }),
      expect.objectContaining({ name: 'SignupB', site: siteB.website.name, conversions: 1, visitors: 1, rate: 1 }),
    ]))

    // Site-scoped cockpit also returns goalCount, goalConvertingVisitors, and goalBreakdown
    const siteACockRes = await fetch(`${srv.baseUrl}/v1/websites/${siteA.website.id}/cockpit?days=7&endDay=${clock.dayKey(0)}`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(siteACockRes.status).toBe(200)
    const siteACock = await siteACockRes.json()
    expect(siteACock.funnelSummary.goalConversions).toBe(1)
    expect(siteACock.funnelSummary.goalCount).toBe(1)
    expect(siteACock.funnelSummary.goalConvertingVisitors).toBe(1)
    expect(siteACock.funnelSummary.goalBreakdown).toHaveLength(1)
    expect(siteACock.funnelSummary.goalBreakdown[0]).toMatchObject({
      name: 'SignupA',
      type: 'event',
      value: 'signup',
      conversions: 1,
      visitors: 1,
      rate: 1,
    })

    expect(cock.kpis.github.stars).toBe(520)
    expect(cock.kpis.github.forks).toBe(52)
    expect(cock.kpis.github.visitors7d).toBe(150)
    expect(cock.kpis.github.views7d).toBe(430)

    const currPoint = cock.charts.githubDaily.find((p: { day: string }) => p.day === dCurr)
    expect(currPoint.stars).toBe(520)
  })

  it('Tier 5: rejects non-existent calendar dates (2026-02-30) and inverted ranges (startDay > endDay) with 400 across cockpit, voc, channels, and experiments', async () => {
    await initAdmin()
    const siteRes = await (await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'DateGuardSite', timezone: 'UTC' }),
    })).json()
    const siteId = siteRes.website.id

    // Invalid calendar dates -> 400
    expect((await fetch(`${srv.baseUrl}/v1/cockpit?startDay=2026-02-30&endDay=2026-03-03`, {
      headers: { 'x-api-key': adminKey },
    })).status).toBe(400)
    expect((await fetch(`${srv.baseUrl}/v1/websites/${siteId}/cockpit?startDay=2026-04-31&endDay=2026-05-02`, {
      headers: { 'x-api-key': adminKey },
    })).status).toBe(400)
    expect((await fetch(`${srv.baseUrl}/v1/voc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ source: 'x', content: 'Bad day', day: '2026-02-30' }),
    })).status).toBe(400)
    expect((await fetch(`${srv.baseUrl}/v1/voc?startDay=2026-02-30`, {
      headers: { 'x-api-key': adminKey },
    })).status).toBe(400)
    expect((await fetch(`${srv.baseUrl}/v1/experiments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'BadDateExp', variants: ['a', 'b'], startDay: '2026-02-30' }),
    })).status).toBe(400)
    expect((await fetch(`${srv.baseUrl}/v1/channels/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ channel: 'x', day: '2026-02-30', metrics: { followers: 1 } }),
    })).status).toBe(400)
    expect((await fetch(`${srv.baseUrl}/v1/channels/metrics?startDay=2026-02-30`, {
      headers: { 'x-api-key': adminKey },
    })).status).toBe(400)

    // Inverted range startDay > endDay -> 400
    expect((await fetch(`${srv.baseUrl}/v1/cockpit?startDay=2026-12-10&endDay=2026-12-01`, {
      headers: { 'x-api-key': adminKey },
    })).status).toBe(400)
    expect((await fetch(`${srv.baseUrl}/v1/websites/${siteId}/cockpit?startDay=2026-12-10&endDay=2026-12-01`, {
      headers: { 'x-api-key': adminKey },
    })).status).toBe(400)
    expect((await fetch(`${srv.baseUrl}/v1/voc?startDay=2026-12-10&endDay=2026-12-01`, {
      headers: { 'x-api-key': adminKey },
    })).status).toBe(400)
    expect((await fetch(`${srv.baseUrl}/v1/channels/metrics?startDay=2026-12-10&endDay=2026-12-01`, {
      headers: { 'x-api-key': adminKey },
    })).status).toBe(400)
    expect((await fetch(`${srv.baseUrl}/v1/experiments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'InvExp', variants: ['a', 'b'], startDay: '2026-12-10', endDay: '2026-12-01' }),
    })).status).toBe(400)
  })

  it('Tier 5 (Iter 2): buildCockpit rejects >366d spans with 400 (no 800-day silent truncation) and global cockpit computes zeroLinkDetails.site across all websites', async () => {
    await initAdmin()
    const today = clock.dayKey(0)
    const dRecent = clock.dayKey(-2)

    const siteA = (await (await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'ZlGlobalA', domain: 'zla.example', timezone: 'UTC' }),
    })).json()).website
    const siteB = (await (await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'ZlGlobalB', domain: 'zlb.example', timezone: 'UTC' }),
    })).json()).website

    // Ingest recent App Store downloads to ensure >366d span rejects instead of silently truncating to 0
    await fetch(`${srv.baseUrl}/v1/channels/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        channel: 'appstore',
        sourceKey: 'app.span',
        mode: 'daily',
        lagDays: 0,
        records: [{ day: dRecent, metrics: { downloads: 777, impressions: 2000 } }],
      }),
    })

    // 1. >366d spans on global and site cockpit return 400 (never 200 with truncated KPIs/charts)
    for (const url of [
      `/v1/cockpit?startDay=2020-01-01&endDay=${today}`,
      `/v1/cockpit?startDay=2020-01-01`,
      `/v1/websites/${siteA.id}/cockpit?startDay=2020-01-01&endDay=${today}`,
    ]) {
      const r = await fetch(`${srv.baseUrl}${url}`, { headers: { 'x-api-key': adminKey } })
      expect(r.status, `GET ${url}`).toBe(400)
    }

    // 2. Seed site traffic across siteA (2 direct + 1 organic_search + 1 t.co) and siteB (1 direct + 1 t.co)
    // Using the same sessionId 'shared_s' on two distinct sites also verifies per-site session isolation in global mode
    const evTs = clock.tsAt(-1, 12, 0)
    const batchRes = await fetch(`${srv.baseUrl}/v1/collect/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        items: [
          { websiteId: siteA.publicId, visitorId: 'va1', sessionId: 'shared_s', type: 'pageview', path: '/', ts: evTs },
          { websiteId: siteA.publicId, visitorId: 'va2', sessionId: 'sa2', type: 'pageview', path: '/', ts: evTs },
          { websiteId: siteA.publicId, visitorId: 'va3', sessionId: 'sa3', type: 'pageview', path: '/', referrer: 'https://www.google.com/search?q=pulse', ts: evTs },
          { websiteId: siteA.publicId, visitorId: 'va4', sessionId: 'sa4', type: 'pageview', path: '/', referrer: 'https://t.co/xyz', ts: evTs },
          { websiteId: siteB.publicId, visitorId: 'vb1', sessionId: 'shared_s', type: 'pageview', path: '/', ts: evTs },
          { websiteId: siteB.publicId, visitorId: 'vb2', sessionId: 'sb2', type: 'pageview', path: '/', referrer: 'https://t.co/uvw', ts: evTs },
        ],
      }),
    })
    expect(batchRes.status).toBe(202)

    const cockRes = await fetch(`${srv.baseUrl}/v1/cockpit?days=7&endDay=${today}`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(cockRes.status).toBe(200)
    const cock = await cockRes.json()

    // Cross-site siteZeroLink: direct=3 (2 from A + 1 from B), organicSearch=1, tCo=2 => (3+1)/2 = 2
    expect(cock.zeroLinkDetails.site.numerator).toBe(4)
    expect(cock.zeroLinkDetails.site.denominator).toBe(2)
    expect(cock.zeroLinkDetails.site.multiplier).toBeCloseTo(2, 4)
    expect(cock.zeroLinkDetails.site.breakdown).toMatchObject({
      direct: 3,
      organicSearch: 1,
      tCo: 2,
      officialAndSearch: 4,
      socialLink: 2,
    })
    expect(cock.kpis.zeroLink.numerator).toBe(4)
    expect(cock.kpis.zeroLink.denominator).toBe(2)
    expect(cock.kpis.zeroLink.multiplier).toBeCloseTo(2, 4)
  })

  it('deduplicates goalConvertingVisitors across multiple goals and sorts goalBreakdown on site and global cockpit', async () => {
    await initAdmin()
    const siteA = (await (await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'FunnelDedupA', timezone: 'UTC' }),
    })).json()).website
    const siteB = (await (await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'FunnelDedupB', timezone: 'UTC' }),
    })).json()).website

    await fetch(`${srv.baseUrl}/v1/websites/${siteA.id}/goals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'VisitPricing', type: 'path', value: '/pricing' }),
    })
    await fetch(`${srv.baseUrl}/v1/websites/${siteA.id}/goals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'Signup', type: 'event', value: 'signup' }),
    })
    await fetch(`${srv.baseUrl}/v1/websites/${siteB.id}/goals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'Checkout', type: 'path', value: '/checkout' }),
    })

    // Visitor v1 hits /pricing twice and fires signup once on siteA (3 goal hits, 1 unique converting visitor)
    // Visitor v2 only views / on siteA (0 conversions)
    // Visitor v3 hits /checkout on siteB (1 goal hit, 1 unique converting visitor)
    const batchRes = await fetch(`${srv.baseUrl}/v1/collect/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        items: [
          { websiteId: siteA.publicId, visitorId: 'fd_v1', sessionId: 'fd_s1', type: 'pageview', path: '/pricing', ts: clock.tsAt(-1, 10, 0) },
          { websiteId: siteA.publicId, visitorId: 'fd_v1', sessionId: 'fd_s1', type: 'pageview', path: '/pricing', ts: clock.tsAt(-1, 10, 1) },
          { websiteId: siteA.publicId, visitorId: 'fd_v1', sessionId: 'fd_s1', type: 'event', name: 'signup', path: '/pricing', ts: clock.tsAt(-1, 10, 2) },
          { websiteId: siteA.publicId, visitorId: 'fd_v2', sessionId: 'fd_s2', type: 'pageview', path: '/', ts: clock.tsAt(-1, 11, 0) },
          { websiteId: siteB.publicId, visitorId: 'fd_v3', sessionId: 'fd_s3', type: 'pageview', path: '/checkout', ts: clock.tsAt(-1, 12, 0) },
        ],
      }),
    })
    expect(batchRes.status).toBe(202)

    const siteCock = await (await fetch(`${srv.baseUrl}/v1/websites/${siteA.id}/cockpit?days=7&endDay=${clock.dayKey(0)}`, {
      headers: { 'x-api-key': adminKey },
    })).json()
    expect(siteCock.funnelSummary.goalCount).toBe(2)
    expect(siteCock.funnelSummary.goalConversions).toBe(3)
    expect(siteCock.funnelSummary.goalConvertingVisitors).toBe(1)
    expect(siteCock.funnelSummary.goalBreakdown.map((g: { name: string, conversions: number, visitors: number, rate: number }) => ({
      name: g.name,
      conversions: g.conversions,
      visitors: g.visitors,
      rate: g.rate,
    }))).toEqual([
      { name: 'VisitPricing', conversions: 2, visitors: 1, rate: 0.5 },
      { name: 'Signup', conversions: 1, visitors: 1, rate: 0.5 },
    ])

    const globalCock = await (await fetch(`${srv.baseUrl}/v1/cockpit?days=7&endDay=${clock.dayKey(0)}`, {
      headers: { 'x-api-key': adminKey },
    })).json()
    expect(globalCock.funnelSummary.goalCount).toBe(3)
    expect(globalCock.funnelSummary.goalConversions).toBe(4)
    expect(globalCock.funnelSummary.goalConvertingVisitors).toBe(2)
    expect(globalCock.funnelSummary.goalBreakdown.map((g: { name: string, conversions: number }) => ({
      name: g.name,
      conversions: g.conversions,
    }))).toEqual([
      { name: 'VisitPricing', conversions: 2 },
      { name: 'Checkout', conversions: 1 },
      { name: 'Signup', conversions: 1 },
    ])
  })
})
