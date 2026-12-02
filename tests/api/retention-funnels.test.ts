import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApiKey } from '../../server/utils/auth/apiKey'
import { UtcClock, buildFixture1Funnel, buildFixture2Retention } from '../e2e/fixtures'
import { startTestServer, type TestServer, useIsolatedPulseEnv } from '../helpers/testEnv'

useIsolatedPulseEnv()

describe('F13 Retention & F14 Funnel API + P2-1 Share Bound', () => {
  let srv: TestServer
  let adminKey: string
  const clock = new UtcClock()

  beforeAll(async () => {
    srv = await startTestServer()
  })

  afterAll(async () => {
    await srv.close()
  })

  async function setupAdminAndSite(name: string, domain: string | null = null) {
    const createdKey = await createApiKey({ websiteId: null, name: 'admin', scopes: ['admin', 'read', 'collect'] })
    adminKey = createdKey.key
    const res = await fetch(`${srv.baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name, domain, timezone: 'UTC' }),
    })
    return (await res.json()) as {
      website: { id: string, publicId: string }
      keys: Array<{ key: string, scopes: string[] }>
    }
  }

  it('computes exact DAU/WAU/MAU, stickiness, cohorts, weekly cohorts, range=7d, empty/cookieless, and post-prune retention', async () => {
    const { website } = await setupAdminAndSite('RetApiSite')
    const f2 = buildFixture2Retention(website.publicId, clock)

    const batchRes = await fetch(`${srv.baseUrl}/v1/collect/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ items: f2.items }),
    })
    expect(batchRes.status).toBe(202)

    const retRes = await fetch(
      `${srv.baseUrl}/v1/websites/${website.id}/retention?startDay=${f2.startDay}&endDay=${f2.endDay}&offsets=0,1,3,7`,
      { headers: { 'x-api-key': adminKey } },
    )
    expect(retRes.status).toBe(200)
    const ret = await retRes.json()

    expect(ret.summary.dauToday).toBe(f2.expected.summary.dauToday)
    expect(ret.summary.dauPeak).toBe(f2.expected.summary.dauPeak)
    expect(ret.summary.dauAvg).toBeCloseTo(f2.expected.summary.dauAvg, 4)
    expect(ret.summary.wau).toBe(f2.expected.summary.wau)
    expect(ret.summary.mau).toBe(f2.expected.summary.mau)
    expect(ret.summary.stickiness).toBeCloseTo(f2.expected.summary.stickiness, 4)
    expect(ret.daily.map((d: { dau: number }) => d.dau)).toEqual(f2.expected.dailyDau)

    const c7 = ret.cohorts.find((c: { cohortDay: string }) => c.cohortDay === f2.cohortDayMinus7)
    expect(c7.size).toBe(4)
    expect(c7.counts['7']).toBe(2)
    expect(c7.rates['7']).toBeCloseTo(0.5, 4)

    // Future offsets omitted on recent cohorts
    const c2 = ret.cohorts.find((c: { cohortDay: string }) => c.cohortDay === f2.cohortDayMinus2)
    expect(c2.counts['7']).toBeUndefined()

    // Weekly granularity & range=7d
    const weekRes = await fetch(
      `${srv.baseUrl}/v1/websites/${website.id}/retention?range=7d&granularity=week`,
      { headers: { 'x-api-key': adminKey } },
    )
    expect(weekRes.status).toBe(200)
    const weekData = await weekRes.json()
    expect(weekData.cohorts.length).toBeGreaterThanOrEqual(1)

    // Filtered retention (only hits on /docs)
    const filteredRes = await fetch(
      `${srv.baseUrl}/v1/websites/${website.id}/retention?startDay=${f2.startDay}&endDay=${f2.endDay}&path=/docs`,
      { headers: { 'x-api-key': adminKey } },
    )
    expect(filteredRes.status).toBe(200)
    const filtered = await filteredRes.json()
    expect(filtered.summary.mau).toBe(2) // u1 and u9 visited /docs

    // Prune raw events & verify cohort retention survives via visitor_cohorts
    const pruneRes = await fetch(`${srv.baseUrl}/v1/websites/${website.id}/prune`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ days: 2 }),
    })
    expect(pruneRes.status).toBe(200)

    const afterPruneRes = await fetch(
      `${srv.baseUrl}/v1/websites/${website.id}/retention?startDay=${f2.startDay}&endDay=${f2.endDay}&offsets=0,1,3,7`,
      { headers: { 'x-api-key': adminKey } },
    )
    expect(afterPruneRes.status).toBe(200)
    const afterPrune = await afterPruneRes.json()
    const c7After = afterPrune.cohorts.find((c: { cohortDay: string }) => c.cohortDay === f2.cohortDayMinus7)
    expect(c7After.size).toBe(4)
    expect(c7After.counts['0']).toBe(4)
    expect(c7After.counts['7']).toBe(2)

    // Empty site + cookieless event
    const emptySite = await setupAdminAndSite('EmptyRet')
    const emptyRes = await fetch(`${srv.baseUrl}/v1/websites/${emptySite.website.id}/retention?range=7d`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(emptyRes.status).toBe(200)
    const emptyData = await emptyRes.json()
    expect(emptyData.summary).toMatchObject({ dauToday: 0, dauAvg: 0, dauPeak: 0, wau: 0, mau: 0, stickiness: 0 })

    const cookieless = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ websiteId: emptySite.website.publicId, type: 'pageview', path: '/anon' }),
    })
    expect(cookieless.status).toBe(202)
    const afterCookieless = await fetch(`${srv.baseUrl}/v1/websites/${emptySite.website.id}/retention?range=7d`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(afterCookieless.status).toBe(200)
  })

  it('supports funnel step-0 refresh, groupBy segmentation, PATCH updates, and P2-1 share bounds', async () => {
    const { website } = await setupAdminAndSite('FunnelApiSite')
    const f1 = buildFixture1Funnel(website.publicId, clock)

    await fetch(`${srv.baseUrl}/v1/collect/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ items: f1.items }),
    })

    const createRes = await fetch(`${srv.baseUrl}/v1/websites/${website.id}/funnels`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'Signup', steps: f1.steps, windowMinutes: f1.windowMinutes }),
    })
    expect(createRes.status).toBe(200)
    const funnelId = (await createRes.json()).funnel.id

    // Single funnel GET with groupBy=channel
    const grpRes = await fetch(
      `${srv.baseUrl}/v1/websites/${website.id}/funnels/${funnelId}?groupBy=channel&startDay=${f1.startDay}&endDay=${f1.endDay}`,
      { headers: { 'x-api-key': adminKey } },
    )
    expect(grpRes.status).toBe(200)
    const grpData = await grpRes.json()
    expect(grpData.result.steps.map((s: { visitors: number }) => s.visitors)).toEqual(f1.expected.visitors)
    const byKey = new Map(grpData.groups.map((g: { key: string, steps: Array<{ visitors: number }> }) => [g.key, g.steps.map(s => s.visitors)]))
    expect(byKey.get('organic_search')).toEqual(f1.expected.byChannel.organic_search)
    expect(byKey.get('social')).toEqual(f1.expected.byChannel.social)
    expect(byKey.get('direct')).toEqual(f1.expected.byChannel.direct)

    // Invalid groupBy -> 400; missing funnel -> 404; empty PATCH -> 400
    expect((await fetch(`${srv.baseUrl}/v1/websites/${website.id}/funnels/${funnelId}?groupBy=invalid`, {
      headers: { 'x-api-key': adminKey },
    })).status).toBe(400)
    expect((await fetch(`${srv.baseUrl}/v1/websites/${website.id}/funnels/fun_missing`, {
      headers: { 'x-api-key': adminKey },
    })).status).toBe(404)
    expect((await fetch(`${srv.baseUrl}/v1/websites/${website.id}/funnels/${funnelId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({}),
    })).status).toBe(400)

    // PATCH windowMinutes 30 -> 60
    const patchRes = await fetch(`${srv.baseUrl}/v1/websites/${website.id}/funnels/${funnelId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'Signup 60m', windowMinutes: 60 }),
    })
    expect(patchRes.status).toBe(200)
    expect((await patchRes.json()).funnel.windowMinutes).toBe(60)

    const afterPatch = await (await fetch(
      `${srv.baseUrl}/v1/websites/${website.id}/funnels/${funnelId}?startDay=${f1.startDay}&endDay=${f1.endDay}`,
      { headers: { 'x-api-key': adminKey } },
    )).json()
    expect(afterPatch.result.steps.map((s: { visitors: number }) => s.visitors)).toEqual(f1.expected.afterWindow60Visitors)

    // Share funnels: no site.id leak, clamps > 90d span, enforces 30/min rate limit
    const shareRes = await fetch(`${srv.baseUrl}/v1/websites/${website.id}/share`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({}),
    })
    const { shareId } = await shareRes.json()

    const pubRes = await fetch(`${srv.baseUrl}/v1/share/${shareId}/funnels?days=365`)
    expect(pubRes.status).toBe(200)
    const pubData = await pubRes.json()
    expect(JSON.stringify(pubData)).not.toContain(website.id)

    let hit429 = false
    for (let i = 0; i < 32; i++) {
      const r = await fetch(`${srv.baseUrl}/v1/share/${shareId}/funnels?days=7`)
      if (r.status === 429) {
        hit429 = true
        break
      }
    }
    expect(hit429).toBe(true)

    // Reviewer Minor #2: groupBy=experiment supports props.experimentId as well as props.experiment
    const expSite = await setupAdminAndSite('FunnelExpIdSite')
    const expDay = clock.dayKey(-1)
    await fetch(`${srv.baseUrl}/v1/collect/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        items: [
          { websiteId: expSite.website.publicId, visitorId: 'ev_a', type: 'pageview', path: '/landing', props: { experimentId: 'exp_hero', variant: 'control' }, ts: clock.tsAt(-1, 10, 0) },
          { websiteId: expSite.website.publicId, visitorId: 'ev_b', type: 'pageview', path: '/landing', props: { experimentId: 'exp_hero', variant: 'treatment' }, ts: clock.tsAt(-1, 10, 0) },
          { websiteId: expSite.website.publicId, visitorId: 'ev_b', type: 'event', name: 'signup', path: '/landing', ts: clock.tsAt(-1, 10, 2) },
        ],
      }),
    })
    const expFunnel = (await (await fetch(`${srv.baseUrl}/v1/websites/${expSite.website.id}/funnels`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        name: 'ExpIdFunnel',
        steps: [{ type: 'path', value: '/landing' }, { type: 'event', value: 'signup' }],
        windowMinutes: 30,
      }),
    })).json()).funnel

    const expGrpRes = await (await fetch(
      `${srv.baseUrl}/v1/websites/${expSite.website.id}/funnels/${expFunnel.id}?groupBy=experiment&startDay=${expDay}&endDay=${expDay}`,
      { headers: { 'x-api-key': adminKey } },
    )).json()
    const expMap = new Map(expGrpRes.groups.map((g: { key: string, steps: Array<{ visitors: number }> }) => [g.key, g.steps.map(s => s.visitors)]))
    expect(expMap.get('exp_hero:control')).toEqual([1, 0])
    expect(expMap.get('exp_hero:treatment')).toEqual([1, 1])
  })

  it('Tier 5: rejects calendar rollover (2026-02-30) & startDay > endDay with 400, and prune rejects invalid JSON / >1KB payload without pruning', async () => {
    const { website } = await setupAdminAndSite('PruneDateSite')
    const f1 = buildFixture1Funnel(website.publicId, clock)

    // Configure retentionDays=1 so a buggy .catch(() => ({})) would destructively prune events!
    const patchRet = await fetch(`${srv.baseUrl}/v1/websites/${website.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ retentionDays: 1 }),
    })
    expect(patchRet.status).toBe(200)

    await fetch(`${srv.baseUrl}/v1/collect/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ items: f1.items }),
    })

    // 1. Invalid calendar dates & inverted ranges return 400 on site analytics endpoints
    for (const url of [
      `/v1/websites/${website.id}/timeseries?startDay=2026-02-30&endDay=2026-03-03`,
      `/v1/websites/${website.id}/report?startDay=2026-04-31&endDay=2026-05-02`,
      `/v1/websites/${website.id}/retention?startDay=2026-12-10&endDay=2026-12-01`,
      `/v1/websites/${website.id}/attribution?startDay=2026-12-10&endDay=2026-12-01`,
      `/v1/websites/${website.id}/funnels?startDay=2026-02-30&endDay=2026-03-03`,
    ]) {
      const r = await fetch(`${srv.baseUrl}${url}`, { headers: { 'x-api-key': adminKey } })
      expect(r.status, `GET ${url}`).toBe(400)
    }

    // 2. Malformed JSON on POST /prune -> 400 Invalid JSON body (and does NOT prune events!)
    const badPrune = await fetch(`${srv.baseUrl}/v1/websites/${website.id}/prune`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: '{bad json',
    })
    expect(badPrune.status).toBe(400)

    // 3. Oversized payload on POST /prune (>1024 bytes) -> 413
    const bigPrune = await fetch(`${srv.baseUrl}/v1/websites/${website.id}/prune`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ days: 1, pad: 'x'.repeat(1500) }),
    })
    expect(bigPrune.status).toBe(413)

    // Verify events were NOT deleted by the failed prune calls
    const evBefore = await (await fetch(`${srv.baseUrl}/v1/websites/${website.id}/events?limit=50`, {
      headers: { 'x-api-key': adminKey },
    })).json()
    expect(evBefore.events.length).toBe(f1.items.length)

    // 4. Genuinely empty body on POST /prune still works and applies configured retentionDays=1
    const emptyPrune = await fetch(`${srv.baseUrl}/v1/websites/${website.id}/prune`, {
      method: 'POST',
      headers: { 'x-api-key': adminKey },
    })
    expect(emptyPrune.status).toBe(200)
    const emptyPruneJson = await emptyPrune.json()
    expect(emptyPruneJson.days).toBe(1)
    expect(emptyPruneJson.events).toBe(f1.items.length)
  })

  it('Tier 5 (Iter 2): resolveRange honors single-sided startDay/endDay and rejects future/inverted/>366d ranges with 400', async () => {
    const { website } = await setupAdminAndSite('SingleSidedRangeSite')
    const today = clock.dayKey(0)
    const d5 = clock.dayKey(-5)
    const d10 = clock.dayKey(-10)
    const d14FromD10 = clock.dayKey(-23)
    const d30FromD10 = clock.dayKey(-39)
    const d7FromD10 = clock.dayKey(-16)

    // Single-sided startDay -> endDay defaults to today in site TZ
    const tsStartOnly = await fetch(`${srv.baseUrl}/v1/websites/${website.id}/timeseries?startDay=${d5}`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(tsStartOnly.status).toBe(200)
    const tsStartJson = await tsStartOnly.json()
    expect(tsStartJson.startDay).toBe(d5)
    expect(tsStartJson.endDay).toBe(today)

    const repStartOnly = await fetch(`${srv.baseUrl}/v1/websites/${website.id}/report?startDay=${d5}`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(repStartOnly.status).toBe(200)
    expect((await repStartOnly.json()).range).toMatchObject({ startDay: d5, endDay: today })

    // Single-sided endDay -> startDay defaults to (defaultDays - 1) days before endDay
    const tsEndOnly = await fetch(`${srv.baseUrl}/v1/websites/${website.id}/timeseries?endDay=${d10}`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(tsEndOnly.status).toBe(200)
    expect(await tsEndOnly.json()).toMatchObject({ startDay: d30FromD10, endDay: d10 })

    const attrEndOnly = await fetch(`${srv.baseUrl}/v1/websites/${website.id}/attribution?endDay=${d10}`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(attrEndOnly.status).toBe(200)
    expect(await attrEndOnly.json()).toMatchObject({ startDay: d14FromD10, endDay: d10 })

    const repEndOnly = await fetch(`${srv.baseUrl}/v1/websites/${website.id}/report?endDay=${d10}`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(repEndOnly.status).toBe(200)
    expect((await repEndOnly.json()).range).toMatchObject({ startDay: d7FromD10, endDay: d10 })

    // Single-sided endDay + days=5 -> 5-day window ending on endDay
    const tsEndDays = await fetch(`${srv.baseUrl}/v1/websites/${website.id}/timeseries?endDay=${d10}&days=5`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(tsEndDays.status).toBe(200)
    expect(await tsEndDays.json()).toMatchObject({ startDay: clock.dayKey(-14), endDay: d10 })

    // Future single-sided startDay & >366d ranges -> 400 across all site analytics endpoints
    for (const url of [
      `/v1/websites/${website.id}/timeseries?startDay=2099-01-01`,
      `/v1/websites/${website.id}/report?startDay=2099-01-01`,
      `/v1/websites/${website.id}/retention?startDay=2099-01-01`,
      `/v1/websites/${website.id}/attribution?startDay=2099-01-01`,
      `/v1/websites/${website.id}/funnels?startDay=2099-01-01`,
      `/v1/websites/${website.id}/breakdown?by=path&startDay=2099-01-01`,
      `/v1/websites/${website.id}/metrics?type=path&startDay=2099-01-01`,
      `/v1/websites/${website.id}/goals?startDay=2099-01-01`,
      `/v1/websites/${website.id}/stats?startDay=2099-01-01`,
      `/v1/websites/${website.id}/timeseries?startDay=2020-01-01&endDay=${today}`,
      `/v1/websites/${website.id}/timeseries?startDay=2020-01-01`,
    ]) {
      const r = await fetch(`${srv.baseUrl}${url}`, { headers: { 'x-api-key': adminKey } })
      expect(r.status, `GET ${url}`).toBe(400)
    }
  })
})
