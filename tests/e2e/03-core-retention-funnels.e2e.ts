import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { UtcClock, buildFixture1Funnel, buildFixture2Retention } from './fixtures'
import { startPulseServer, type PulseClient, type PulseServer } from './harness'

describe('Area 3: Core Analytics, Deduplicated DAU/Retention & Funnels (Core, F13, F14)', () => {
  let srv: PulseServer
  let admin: PulseClient
  const clock = new UtcClock()

  beforeAll(async () => {
    srv = await startPulseServer()
    admin = srv.adminClient()
  })

  afterAll(async () => {
    await srv.stop()
  })

  // Tier 1
  it('T1-CORE-01: text/plain & JSON collect + batch populate report, breakdown, and rotatable public share endpoints', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'CoreSite', domain: 'core.example', timezone: 'UTC' })
    expect(siteRes.status).toBe(200)
    const { id: siteId, publicId } = siteRes.data.website
    const collectKey = (siteRes.data.keys as Array<{ key: string; scopes: string[] }>)
      .find(k => k.scopes.includes('collect') && !k.scopes.includes('admin'))!.key

    // Anonymous text/plain beacon (like navigator.sendBeacon)
    const beacon = await srv.client().post('/v1/collect', undefined, {
      rawBody: JSON.stringify({
        websiteId: publicId,
        type: 'pageview',
        path: '/home',
        visitorId: 'core_v1',
        sessionId: 'core_s1',
      }),
      contentType: 'text/plain',
      origin: 'https://core.example',
    })
    expect(beacon.status).toBe(202)

    // Batch collect with collect key
    const batch = await srv.client().setApiKey(collectKey).post('/v1/collect/batch', {
      items: [
        { websiteId: publicId, type: 'pageview', path: '/pricing', visitorId: 'core_v1', sessionId: 'core_s1', ts: clock.todayTs(2_000) },
        { websiteId: publicId, type: 'event', name: 'cta_click', path: '/pricing', visitorId: 'core_v2', sessionId: 'core_s2', ts: clock.todayTs(1_000) },
      ],
    })
    expect(batch.status).toBe(202)
    expect(batch.data.accepted).toBe(2)

    const report = await admin.get(`/v1/websites/${siteId}/report?days=1`)
    expect(report.status).toBe(200)
    expect(report.data.totals.pageviews).toBe(2)
    expect(report.data.totals.events).toBe(1)
    expect(report.data.totals.visitors).toBe(2)

    const bd = await admin.get(`/v1/websites/${siteId}/breakdown?by=path&days=1`)
    expect(bd.status).toBe(200)
    expect((bd.data.rows as Array<{ x: string; count: number }>).find(r => r.x === '/pricing')?.count).toBe(1)

    const bdEv = await admin.get(`/v1/websites/${siteId}/breakdown?by=event&days=1`)
    expect(bdEv.status).toBe(200)
    expect((bdEv.data.rows as Array<{ x: string; count: number }>).find(r => r.x === 'cta_click')?.count).toBe(1)

    // Enable share, query public endpoints, then rotate shareId and verify old ID returns 404
    const share1 = await admin.post(`/v1/websites/${siteId}/share`, {})
    expect(share1.status).toBe(200)
    const oldShareId = share1.data.shareId

    const pubReport = await srv.client().get(`/v1/share/${oldShareId}/report?days=1`)
    expect(pubReport.status).toBe(200)
    expect(pubReport.data.totals.visitors).toBe(2)
    expect(pubReport.data.website.name).toBe('CoreSite')

    const pubBd = await srv.client().get(`/v1/share/${oldShareId}/breakdown?by=path&days=1`)
    expect(pubBd.status).toBe(200)
    expect(pubBd.data.rows.length).toBeGreaterThan(0)

    const share2 = await admin.post(`/v1/websites/${siteId}/share`, {})
    expect(share2.status).toBe(200)
    expect(share2.data.shareId).not.toBe(oldShareId)

    const oldAfterRotate = await srv.client().get(`/v1/share/${oldShareId}/report`)
    expect(oldAfterRotate.status).toBe(404)
    const newAfterRotate = await srv.client().get(`/v1/share/${share2.data.shareId}/report?days=1`)
    expect(newAfterRotate.status).toBe(200)
  })

  it('T1-RET-01: deduplicated DAU/WAU/MAU & stickiness match Fixture 2 exactly', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'RetSite1', timezone: 'UTC' })
    const { id: siteId, publicId } = siteRes.data.website
    const f2 = buildFixture2Retention(publicId, clock)

    const batch = await admin.post('/v1/collect/batch', { items: f2.items })
    expect(batch.status).toBe(202)
    expect(batch.data.accepted).toBe(f2.items.length)

    const ret = await admin.get(`/v1/websites/${siteId}/retention?startDay=${f2.startDay}&endDay=${f2.endDay}&offsets=0,1,3,7`)
    expect(ret.status).toBe(200)

    expect(ret.data.summary.dauToday).toBe(f2.expected.summary.dauToday)
    expect(ret.data.summary.dauPeak).toBe(f2.expected.summary.dauPeak)
    expect(ret.data.summary.dauAvg).toBeCloseTo(f2.expected.summary.dauAvg, 4)
    expect(ret.data.summary.wau).toBe(f2.expected.summary.wau)
    expect(ret.data.summary.mau).toBe(f2.expected.summary.mau)
    expect(ret.data.summary.stickiness).toBeCloseTo(f2.expected.summary.stickiness, 4)

    const dailyDau = (ret.data.daily as Array<{ dau: number }>).map(d => d.dau)
    expect(dailyDau).toEqual(f2.expected.dailyDau)
  })

  it('T1-RET-02: cohort retention counts/rates & ISO week granularity match Fixture 2', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'RetSite2', timezone: 'UTC' })
    const { id: siteId, publicId } = siteRes.data.website
    const f2 = buildFixture2Retention(publicId, clock)
    await admin.post('/v1/collect/batch', { items: f2.items })

    const ret = await admin.get(`/v1/websites/${siteId}/retention?startDay=${f2.startDay}&endDay=${f2.endDay}&offsets=0,1,3,7`)
    expect(ret.status).toBe(200)

    const cohorts = ret.data.cohorts as Array<{ cohortDay: string; size: number; counts: Record<string, number>; rates: Record<string, number> }>
    const c7 = cohorts.find(c => c.cohortDay === f2.cohortDayMinus7)!
    expect(c7).toBeTruthy()
    expect(c7.size).toBe(4)
    expect(c7.counts['0'] ?? c7.counts[0]).toBe(4)
    expect(c7.counts['1'] ?? c7.counts[1]).toBe(2)
    expect(c7.counts['3'] ?? c7.counts[3]).toBe(2)
    expect(c7.counts['7'] ?? c7.counts[7]).toBe(2)
    expect(c7.rates['7'] ?? c7.rates[7]).toBeCloseTo(0.5, 4)

    const c6 = cohorts.find(c => c.cohortDay === f2.cohortDayMinus6)!
    expect(c6.size).toBe(2)
    expect(c6.counts['1'] ?? c6.counts[1]).toBe(1)
    expect(c6.counts['3'] ?? c6.counts[3]).toBe(1)

    const c2 = cohorts.find(c => c.cohortDay === f2.cohortDayMinus2)!
    expect(c2.size).toBe(2)
    expect(c2.counts['1'] ?? c2.counts[1]).toBe(1)

    const weekly = await admin.get(`/v1/websites/${siteId}/retention?startDay=${f2.startDay}&endDay=${f2.endDay}&granularity=week`)
    expect(weekly.status).toBe(200)
    expect(Array.isArray(weekly.data.cohorts)).toBe(true)
    expect(weekly.data.cohorts.length).toBeGreaterThanOrEqual(1)
  })

  it('T1-RET-03: cohort retention survives raw event pruning via visitor_cohorts', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'RetPruneSite', timezone: 'UTC' })
    const { id: siteId, publicId } = siteRes.data.website
    const f2 = buildFixture2Retention(publicId, clock)
    await admin.post('/v1/collect/batch', { items: f2.items })

    const pruneRes = await admin.post(`/v1/websites/${siteId}/prune`, { days: 2 })
    expect(pruneRes.status).toBe(200)
    expect(pruneRes.data.events).toBeGreaterThan(0)

    const retAfter = await admin.get(`/v1/websites/${siteId}/retention?startDay=${f2.startDay}&endDay=${f2.endDay}&offsets=0,1,3,7`)
    expect(retAfter.status).toBe(200)
    const c7 = (retAfter.data.cohorts as any[]).find(c => c.cohortDay === f2.cohortDayMinus7)
    expect(c7).toBeTruthy()
    expect(c7.size).toBe(4)
    expect(c7.counts['7'] ?? c7.counts[7]).toBe(2)
    expect(c7.rates['7'] ?? c7.rates[7]).toBeCloseTo(0.5, 4)
  })

  it('T1-FUN-01: step-0 repeat refreshes window lastTs and produces exact [6, 4, 2] funnel counts', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'FunnelSite1', timezone: 'UTC' })
    const { id: siteId, publicId } = siteRes.data.website
    const f1 = buildFixture1Funnel(publicId, clock)

    const batch = await admin.post('/v1/collect/batch', { items: f1.items })
    expect(batch.status).toBe(202)

    const createFun = await admin.post(`/v1/websites/${siteId}/funnels`, {
      name: 'Signup Funnel',
      steps: f1.steps,
      windowMinutes: f1.windowMinutes,
    })
    expect(createFun.status).toBe(200)

    const funRes = await admin.get(`/v1/websites/${siteId}/funnels?startDay=${f1.startDay}&endDay=${f1.endDay}`)
    expect(funRes.status).toBe(200)
    const result = funRes.data.funnels[0].result
    expect(result.steps.map((s: any) => s.visitors)).toEqual(f1.expected.visitors)
    expect(result.steps[1].fromPrevious).toBeCloseTo(f1.expected.fromPrevious[1], 3)
    expect(result.steps[2].fromPrevious).toBeCloseTo(f1.expected.fromPrevious[2], 3)
    expect(result.steps[2].fromFirst).toBeCloseTo(f1.expected.fromFirst[2], 3)
  })

  it('T1-FUN-02: funnel groupBy=channel segments counts and PATCH updates windowMinutes', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'FunnelSite2', timezone: 'UTC' })
    const { id: siteId, publicId } = siteRes.data.website
    const f1 = buildFixture1Funnel(publicId, clock)
    await admin.post('/v1/collect/batch', { items: f1.items })

    const createFun = await admin.post(`/v1/websites/${siteId}/funnels`, {
      name: 'Segmented Funnel',
      steps: f1.steps,
      windowMinutes: 30,
    })
    const funnelId = createFun.data.funnel.id

    const grouped = await admin.get(`/v1/websites/${siteId}/funnels/${funnelId}?groupBy=channel&startDay=${f1.startDay}&endDay=${f1.endDay}`)
    expect(grouped.status).toBe(200)
    const groups = (grouped.data.groups ?? grouped.data.funnel?.groups ?? grouped.data.result?.groups) as Array<{ key: string; steps: Array<{ visitors: number }> }>
    expect(Array.isArray(groups)).toBe(true)

    const byKey = new Map(groups.map(g => [g.key, g.steps.map(s => s.visitors)]))
    expect(byKey.get('organic_search')).toEqual(f1.expected.byChannel.organic_search)
    expect(byKey.get('social')).toEqual(f1.expected.byChannel.social)
    expect(byKey.get('direct')).toEqual(f1.expected.byChannel.direct)

    // PATCH windowMinutes from 30 -> 60 so v_expired now converts
    const patchRes = await admin.patch(`/v1/websites/${siteId}/funnels/${funnelId}`, {
      name: 'Updated Funnel 60m',
      windowMinutes: 60,
    })
    expect(patchRes.status).toBe(200)
    expect(patchRes.data.funnel.windowMinutes).toBe(60)
    expect(patchRes.data.funnel.name).toBe('Updated Funnel 60m')

    const afterPatch = await admin.get(`/v1/websites/${siteId}/funnels?startDay=${f1.startDay}&endDay=${f1.endDay}`)
    expect(afterPatch.data.funnels[0].result.steps.map((s: any) => s.visitors)).toEqual(f1.expected.afterWindow60Visitors)
  })

  it('T1-FUN-03: public /v1/share/:shareId/funnels returns accurate funnel without leaking private IDs', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'ShareFunnelSite', timezone: 'UTC' })
    const { id: siteId, publicId } = siteRes.data.website
    const f1 = buildFixture1Funnel(publicId, clock)
    await admin.post('/v1/collect/batch', { items: f1.items })
    await admin.post(`/v1/websites/${siteId}/funnels`, {
      name: 'Public Funnel',
      steps: f1.steps,
      windowMinutes: 30,
    })
    const shareRes = await admin.post(`/v1/websites/${siteId}/share`, {})
    const shareId = shareRes.data.shareId

    const pubFun = await srv.client().get(`/v1/share/${shareId}/funnels?startDay=${f1.startDay}&endDay=${f1.endDay}`)
    expect(pubFun.status).toBe(200)
    expect(pubFun.data.funnels[0].result.steps.map((s: any) => s.visitors)).toEqual(f1.expected.visitors)
    expect(JSON.stringify(pubFun.data)).not.toContain(siteId)
  })

  // Tier 2 Boundaries
  it('T2-RET-01: retention on empty website returns all zeros and empty cohorts without NaN or 500', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'EmptyRetSite', timezone: 'UTC' })
    const siteId = siteRes.data.website.id

    const ret = await admin.get(`/v1/websites/${siteId}/retention?startDay=${clock.dayKey(-7)}&endDay=${clock.dayKey(0)}`)
    expect(ret.status).toBe(200)
    expect(ret.data.summary).toMatchObject({
      dauToday: 0,
      dauAvg: 0,
      dauPeak: 0,
      wau: 0,
      mau: 0,
      stickiness: 0,
    })
    expect(ret.data.cohorts).toEqual([])
  })

  it('T2-RET-02: events without visitorId (cookieless/anonymous) do not crash retention or cohort math', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'AnonVisitorSite', domain: 'anon.example', timezone: 'UTC' })
    const { id: siteId, publicId } = siteRes.data.website

    const r1 = await srv.client().post('/v1/collect', {
      websiteId: publicId,
      type: 'pageview',
      path: '/no-visitor-id',
    }, { origin: 'https://anon.example' })
    expect(r1.status).toBe(202)

    const ret = await admin.get(`/v1/websites/${siteId}/retention?range=7d`)
    expect(ret.status).toBe(200)
    expect(Number.isFinite(ret.data.summary.dauToday)).toBe(true)
  })

  it('T2-FUN-01: funnel creation enforces step count (2..8), leading slash on path, and windowMinutes (1..10080)', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'FunnelBoundsSite', timezone: 'UTC' })
    const siteId = siteRes.data.website.id

    // 1 step -> 400
    expect((await admin.post(`/v1/websites/${siteId}/funnels`, {
      name: 'TooShort',
      steps: [{ type: 'path', value: '/a' }],
    })).status).toBe(400)

    // 9 steps -> 400
    expect((await admin.post(`/v1/websites/${siteId}/funnels`, {
      name: 'TooLong',
      steps: Array.from({ length: 9 }, (_, i) => ({ type: 'path', value: `/s${i}` })),
    })).status).toBe(400)

    // path missing leading slash -> 400
    expect((await admin.post(`/v1/websites/${siteId}/funnels`, {
      name: 'BadPath',
      steps: [{ type: 'path', value: 'no-slash' }, { type: 'path', value: '/ok' }],
    })).status).toBe(400)

    // windowMinutes boundaries 1 and 10080 -> 200; 0 and 10081 -> 400
    expect((await admin.post(`/v1/websites/${siteId}/funnels`, {
      name: 'MinWin',
      steps: [{ type: 'path', value: '/a' }, { type: 'path', value: '/b' }],
      windowMinutes: 1,
    })).status).toBe(200)
    expect((await admin.post(`/v1/websites/${siteId}/funnels`, {
      name: 'MaxWin',
      steps: Array.from({ length: 8 }, (_, i) => ({ type: 'path', value: `/p${i}` })),
      windowMinutes: 10080,
    })).status).toBe(200)
    expect((await admin.post(`/v1/websites/${siteId}/funnels`, {
      name: 'ZeroWin',
      steps: [{ type: 'path', value: '/a' }, { type: 'path', value: '/b' }],
      windowMinutes: 0,
    })).status).toBe(400)
    expect((await admin.post(`/v1/websites/${siteId}/funnels`, {
      name: 'OverWin',
      steps: [{ type: 'path', value: '/a' }, { type: 'path', value: '/b' }],
      windowMinutes: 10081,
    })).status).toBe(400)
  })

  it('T2-FUN-02: funnel window boundary is inclusive at exact windowMinutes*60_000 and exclusive at +1ms', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'WinBoundarySite', timezone: 'UTC' })
    const { id: siteId, publicId } = siteRes.data.website
    const t0 = clock.tsAt(-2, 12, 0, 0)
    const winMs = 10 * 60_000

    await admin.post('/v1/collect/batch', {
      items: [
        // Visitor A: exact 10m0.000s -> counts
        { websiteId: publicId, visitorId: 'wb_exact', sessionId: 'wb_s1', type: 'pageview', path: '/s1', ts: t0 },
        { websiteId: publicId, visitorId: 'wb_exact', sessionId: 'wb_s1', type: 'pageview', path: '/s2', ts: t0 + winMs },
        // Visitor B: 10m0.001s -> resets / drops
        { websiteId: publicId, visitorId: 'wb_over', sessionId: 'wb_s2', type: 'pageview', path: '/s1', ts: t0 },
        { websiteId: publicId, visitorId: 'wb_over', sessionId: 'wb_s2', type: 'pageview', path: '/s2', ts: t0 + winMs + 1 },
      ],
    })

    await admin.post(`/v1/websites/${siteId}/funnels`, {
      name: 'Exact10m',
      steps: [{ type: 'path', value: '/s1' }, { type: 'path', value: '/s2' }],
      windowMinutes: 10,
    })

    const res = await admin.get(`/v1/websites/${siteId}/funnels?startDay=${clock.dayKey(-3)}&endDay=${clock.dayKey(-1)}`)
    expect(res.status).toBe(200)
    expect(res.data.funnels[0].result.steps.map((s: any) => s.visitors)).toEqual([2, 1])
  })

  it('T2-FUN-03: events in Asia/Shanghai (UTC+8) are bucketed to local calendar day across UTC midnight', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'ShanghaiSite', timezone: 'Asia/Shanghai' })
    const { id: siteId, publicId } = siteRes.data.website

    // 16:15 UTC on D(-2) == 00:15 UTC+8 on D(-1)
    // 15:45 UTC on D(-1) == 23:45 UTC+8 on D(-1)
    await admin.post('/v1/collect/batch', {
      items: [
        { websiteId: publicId, visitorId: 'sh_v1', sessionId: 'sh_s1', type: 'pageview', path: '/sh1', ts: clock.tsAt(-2, 16, 15) },
        { websiteId: publicId, visitorId: 'sh_v2', sessionId: 'sh_s2', type: 'pageview', path: '/sh2', ts: clock.tsAt(-1, 15, 45) },
      ],
    })

    const dayMinus1 = await admin.get(`/v1/websites/${siteId}/report?startDay=${clock.dayKey(-1)}&endDay=${clock.dayKey(-1)}`)
    expect(dayMinus1.status).toBe(200)
    expect(dayMinus1.data.totals.pageviews).toBe(2)
    expect(dayMinus1.data.totals.visitors).toBe(2)

    const dayMinus2 = await admin.get(`/v1/websites/${siteId}/report?startDay=${clock.dayKey(-2)}&endDay=${clock.dayKey(-2)}`)
    expect(dayMinus2.status).toBe(200)
    expect(dayMinus2.data.totals.pageviews).toBe(0)
  })
})
