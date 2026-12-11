import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApiKey } from '../../server/utils/auth/apiKey'
import { UtcClock, buildFixture3Attribution, buildFixture4Experiments } from '../e2e/fixtures'
import { startTestServer, type TestServer, useIsolatedPulseEnv } from '../helpers/testEnv'

useIsolatedPulseEnv()

describe('F15 Attribution & F16 Experiments API', () => {
  let srv: TestServer
  let adminKey: string
  const clock = new UtcClock()

  beforeAll(async () => {
    srv = await startTestServer()
  })

  afterAll(async () => {
    await srv.close()
  })

  async function createSite(name: string, domain: string | null = null) {
    const k = await createApiKey({ websiteId: null, name: 'admin', scopes: ['admin', 'read', 'collect'] })
    adminKey = k.key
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

  it('supports utm_term/utm_content filters, session/first_touch/last_non_direct models, and zero-link site/github/combined', async () => {
    const siteA = await createSite('AttrA', 'example.com')
    const siteB = await createSite('AttrB', 'other.example')
    const readKeyA = siteA.keys.find(k => k.scopes.includes('read') && !k.scopes.includes('admin'))!.key

    const f3 = buildFixture3Attribution(siteA.website.publicId, clock)
    await fetch(`${srv.baseUrl}/v1/collect/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ items: f3.modelItems }),
    })

    // utm_term and utm_content in breakdown & report
    const bdTerm = await (await fetch(
      `${srv.baseUrl}/v1/websites/${siteA.website.id}/breakdown?by=utm_term&startDay=${f3.startDay}&endDay=${f3.endDay}`,
      { headers: { 'x-api-key': adminKey } },
    )).json()
    expect(bdTerm.rows.map((r: { x: string }) => r.x)).toContain('ai_tool')

    const repContent = await (await fetch(
      `${srv.baseUrl}/v1/websites/${siteA.website.id}/report?utm_content=hero_a&startDay=${f3.startDay}&endDay=${f3.endDay}`,
      { headers: { 'x-api-key': adminKey } },
    )).json()
    expect(repContent.totals.visitors).toBe(1)

    // Create goal
    const goal = (await (await fetch(`${srv.baseUrl}/v1/websites/${siteA.website.id}/goals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'Purchase', type: 'event', value: 'purchase' }),
    })).json()).goal

    const toMap = (channels: Array<{ channel: string, conversions: number }>) =>
      Object.fromEntries(channels.map(c => [c.channel, c.conversions]))

    const rSess = await (await fetch(
      `${srv.baseUrl}/v1/websites/${siteA.website.id}/attribution?model=session&goalId=${goal.id}&startDay=${f3.startDay}&endDay=${f3.endDay}`,
      { headers: { 'x-api-key': readKeyA } },
    )).json()
    expect(toMap(rSess.channels)).toMatchObject(f3.expectedModels.session)

    const rFirst = await (await fetch(
      `${srv.baseUrl}/v1/websites/${siteA.website.id}/attribution?model=first_touch&goalId=${goal.id}&startDay=${f3.startDay}&endDay=${f3.endDay}`,
      { headers: { 'x-api-key': readKeyA } },
    )).json()
    expect(toMap(rFirst.channels)).toMatchObject(f3.expectedModels.first_touch)

    const rLnd = await (await fetch(
      `${srv.baseUrl}/v1/websites/${siteA.website.id}/attribution?model=last_non_direct&goalId=${goal.id}&startDay=${f3.startDay}&endDay=${f3.endDay}`,
      { headers: { 'x-api-key': readKeyA } },
    )).json()
    expect(toMap(rLnd.channels)).toMatchObject(f3.expectedModels.last_non_direct)

    // Unknown goalId -> 404; cross-site read key -> 403
    expect((await fetch(
      `${srv.baseUrl}/v1/websites/${siteA.website.id}/attribution?goalId=goal_missing`,
      { headers: { 'x-api-key': readKeyA } },
    )).status).toBe(404)
    expect((await fetch(
      `${srv.baseUrl}/v1/websites/${siteB.website.id}/attribution`,
      { headers: { 'x-api-key': readKeyA } },
    )).status).toBe(403)

    // Zero-link site, github, and combined
    await fetch(`${srv.baseUrl}/v1/collect/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ items: f3.zeroLinkItems }),
    })
    await fetch(`${srv.baseUrl}/v1/channels/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        websiteId: siteA.website.id,
        channel: 'github',
        sourceKey: 'k7airos/pulse',
        mode: 'daily',
        day: clock.dayKey(0),
        metrics: { stars: 50, uniqueVisitors: 100, views: 200 },
        dimensions: {
          referrers: [
            { referrer: 'example.com', uniques: 80 },
            { referrer: 'google.com', uniques: 59 },
            { referrer: 't.co', uniques: 36 },
          ],
        },
      }),
    })

    const ghAttr = await (await fetch(
      `${srv.baseUrl}/v1/websites/${siteA.website.id}/attribution?source=github&days=14`,
      { headers: { 'x-api-key': readKeyA } },
    )).json()
    expect(ghAttr.zeroLink.numerator).toBe(139)
    expect(ghAttr.zeroLink.denominator).toBe(36)
    expect(ghAttr.zeroLink.multiplier).toBeCloseTo(139 / 36, 2)

    const combinedAttr = await (await fetch(
      `${srv.baseUrl}/v1/websites/${siteA.website.id}/attribution?source=combined&days=14`,
      { headers: { 'x-api-key': readKeyA } },
    )).json()
    expect(combinedAttr.zeroLink.denominator).toBeGreaterThan(36)
    expect(combinedAttr.zeroLink.numerator).toBeGreaterThan(139)
  })

  it('handles experiment CRUD, manual + auto-event counting, Z-test pValue, and scope isolation', async () => {
    const site = await createSite('ExpSite')
    const f4 = buildFixture4Experiments(clock)

    // Rejects <2 variants and duplicate keys
    expect((await fetch(`${srv.baseUrl}/v1/experiments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'Bad1', variants: ['only'] }),
    })).status).toBe(400)
    expect((await fetch(`${srv.baseUrl}/v1/experiments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'Bad2', variants: [{ key: 'a' }, { key: 'a' }] }),
    })).status).toBe(400)

    // Significant experiment
    const expRes = await fetch(`${srv.baseUrl}/v1/experiments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        name: f4.significant.name,
        channel: 'x',
        variants: f4.significant.variants.map(v => ({ key: v.key, label: v.label })),
      }),
    })
    expect(expRes.status).toBe(200)
    const exp = (await expRes.json()).experiment
    expect(exp.status).toBe('draft')

    // Reject unknown variant in metrics
    expect((await fetch(`${srv.baseUrl}/v1/experiments/${exp.id}/metrics`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ day: f4.day, variantKey: 'nonexistent', exposures: 10 }),
    })).status).toBe(400)

    await fetch(`${srv.baseUrl}/v1/experiments/${exp.id}/metrics`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        records: f4.significant.variants.map(v => ({ variantKey: v.key, ...v.metrics })),
      }),
    })

    const results = await (await fetch(`${srv.baseUrl}/v1/experiments/${exp.id}/results`, {
      headers: { 'x-api-key': adminKey },
    })).json()
    const treat = results.variants.find((v: { key: string }) => v.key === 'treatment')
    expect(treat.ctr).toBeCloseTo(f4.significant.expected.controlCtr ? f4.significant.expected.treatmentCtr : 0, 4)
    expect(treat.liftPct).toBeCloseTo(f4.significant.expected.liftPct, 3)
    expect(treat.pValue).toBeCloseTo(f4.significant.expected.pValueApprox, 3)
    expect(treat.significant95).toBe(true)

    // Auto-counted site events with goalId
    const goal = (await (await fetch(`${srv.baseUrl}/v1/websites/${site.website.id}/goals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'Signup', type: 'event', value: 'signup' }),
    })).json()).goal

    const autoExp = (await (await fetch(`${srv.baseUrl}/v1/experiments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        websiteId: site.website.id,
        name: 'AutoExp',
        goalId: goal.id,
        status: 'running',
        variants: ['control', 'treatment'],
      }),
    })).json()).experiment

    await fetch(`${srv.baseUrl}/v1/collect/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        items: [
          { websiteId: site.website.publicId, visitorId: 'ev1', type: 'pageview', path: '/', props: { experiment: autoExp.id, variant: 'control' }, ts: clock.tsAt(-1, 10, 0) },
          { websiteId: site.website.publicId, visitorId: 'ev2', type: 'pageview', path: '/', props: { experiment: autoExp.id, variant: 'treatment' }, ts: clock.tsAt(-1, 10, 0) },
          { websiteId: site.website.publicId, visitorId: 'ev2', type: 'event', name: 'signup', path: '/', ts: clock.tsAt(-1, 10, 5) },
        ],
      }),
    })

    const autoRes = await (await fetch(`${srv.baseUrl}/v1/experiments/${autoExp.id}/results`, {
      headers: { 'x-api-key': adminKey },
    })).json()
    const autoCtrl = autoRes.variants.find((v: { key: string }) => v.key === 'control')
    const autoTreat = autoRes.variants.find((v: { key: string }) => v.key === 'treatment')
    expect(autoCtrl.exposures).toBe(1)
    expect(autoCtrl.conversions).toBe(0)
    expect(autoTreat.exposures).toBe(1)
    expect(autoTreat.conversions).toBe(1)
    expect(autoTreat.conversionRate).toBe(1)
  })

  it('Tier 5 (Iter 2): rejects inverted merged ranges on GET /v1/experiments/:expId/results when partial endDay < exp.startDay or startDay > exp.endDay', async () => {
    await createSite('ExpRangeSite')
    const dStart = clock.dayKey(-10)
    const dMid = clock.dayKey(-7)
    const dEnd = clock.dayKey(-5)
    const dBefore = clock.dayKey(-15)
    const dAfter = clock.dayKey(-1)

    const boundedExp = (await (await fetch(`${srv.baseUrl}/v1/experiments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        name: 'BoundedExp',
        variants: ['control', 'treatment'],
        startDay: dStart,
        endDay: dEnd,
      }),
    })).json()).experiment

    // Single-sided endDay before exp.startDay -> 400
    const beforeRes = await fetch(`${srv.baseUrl}/v1/experiments/${boundedExp.id}/results?endDay=${dBefore}`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(beforeRes.status).toBe(400)

    // Single-sided startDay after exp.endDay -> 400
    const afterRes = await fetch(`${srv.baseUrl}/v1/experiments/${boundedExp.id}/results?startDay=${dAfter}`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(afterRes.status).toBe(400)

    // Valid single-sided startDay within bounds -> 200 with merged range
    const okRes = await fetch(`${srv.baseUrl}/v1/experiments/${boundedExp.id}/results?startDay=${dMid}`, {
      headers: { 'x-api-key': adminKey },
    })
    expect(okRes.status).toBe(200)
    expect((await okRes.json()).range).toEqual({ startDay: dMid, endDay: dEnd })
  })

  it('supports goalMode none/single/all, allGoals=1, and separates convertingVisitors from totalConversions', async () => {
    const site = await createSite('MultiGoalAttrSite', 'multigoal.example')
    const readKey = site.keys.find(k => k.scopes.includes('read') && !k.scopes.includes('admin'))!.key
    const startDay = clock.dayKey(-3)
    const endDay = clock.dayKey(-1)

    // Seed events:
    // - v1 (social via t.co + UTM): hits /pricing (goal 1) twice, and signup event (goal 2) once => 3 hits, 1 converting visitor
    // - v2 (social via t.co + UTM): only pageview /, does not convert => total social visitors = 2
    // - v3 (direct): hits signup event once => 1 hit, 1 converting visitor
    const batchRes = await fetch(`${srv.baseUrl}/v1/collect/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({
        items: [
          {
            websiteId: site.website.publicId,
            visitorId: 'v1',
            sessionId: 'mg_s1',
            type: 'pageview',
            path: '/pricing',
            url: 'https://multigoal.example/pricing?utm_source=x&utm_medium=social&utm_campaign=mg_camp',
            referrer: 'https://t.co/123',
            ts: clock.tsAt(-2, 10, 0),
          },
          {
            websiteId: site.website.publicId,
            visitorId: 'v1',
            sessionId: 'mg_s1',
            type: 'pageview',
            path: '/pricing',
            url: 'https://multigoal.example/pricing?utm_source=x&utm_medium=social&utm_campaign=mg_camp',
            referrer: 'https://t.co/123',
            ts: clock.tsAt(-2, 10, 2),
          },
          {
            websiteId: site.website.publicId,
            visitorId: 'v1',
            sessionId: 'mg_s1',
            type: 'event',
            name: 'signup',
            path: '/pricing',
            url: 'https://multigoal.example/pricing?utm_source=x&utm_medium=social&utm_campaign=mg_camp',
            referrer: 'https://t.co/123',
            ts: clock.tsAt(-2, 10, 5),
          },
          {
            websiteId: site.website.publicId,
            visitorId: 'v2',
            sessionId: 'mg_s2',
            type: 'pageview',
            path: '/',
            url: 'https://multigoal.example/?utm_source=x&utm_medium=social&utm_campaign=mg_camp',
            referrer: 'https://t.co/456',
            ts: clock.tsAt(-2, 11, 0),
          },
          {
            websiteId: site.website.publicId,
            visitorId: 'v3',
            sessionId: 'mg_s3',
            type: 'pageview',
            path: '/',
            ts: clock.tsAt(-2, 12, 0),
          },
          {
            websiteId: site.website.publicId,
            visitorId: 'v3',
            sessionId: 'mg_s3',
            type: 'event',
            name: 'signup',
            path: '/',
            ts: clock.tsAt(-2, 12, 5),
          },
        ],
      }),
    })
    expect(batchRes.status).toBe(202)

    // allGoals=1 when site has 0 goals -> goalMode 'none'
    const noGoalsRes = await (await fetch(
      `${srv.baseUrl}/v1/websites/${site.website.id}/attribution?allGoals=1&startDay=${startDay}&endDay=${endDay}`,
      { headers: { 'x-api-key': readKey } },
    )).json()
    expect(noGoalsRes.goalMode).toBe('none')
    expect(noGoalsRes.goal).toBeNull()
    expect(noGoalsRes.totalConversions).toBe(0)
    expect(noGoalsRes.totalConvertingVisitors).toBe(0)

    // Create two goals: Pricing path and Signup event
    const gPricing = (await (await fetch(`${srv.baseUrl}/v1/websites/${site.website.id}/goals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'Pricing', type: 'path', value: '/pricing' }),
    })).json()).goal
    const gSignup = (await (await fetch(`${srv.baseUrl}/v1/websites/${site.website.id}/goals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: JSON.stringify({ name: 'Signup', type: 'event', value: 'signup' }),
    })).json()).goal

    // 1. Omitted goalId & allGoals -> goalMode: 'none' with 0s
    const noneRes = await (await fetch(
      `${srv.baseUrl}/v1/websites/${site.website.id}/attribution?startDay=${startDay}&endDay=${endDay}`,
      { headers: { 'x-api-key': readKey } },
    )).json()
    expect(noneRes.goalMode).toBe('none')
    expect(noneRes.goal).toBeNull()
    expect(noneRes.totalConversions).toBe(0)
    expect(noneRes.totalConvertingVisitors).toBe(0)
    for (const ch of noneRes.channels) {
      expect(ch.conversions).toBe(0)
      expect(ch.convertingVisitors).toBe(0)
      expect(ch.conversionRate).toBe(0)
      expect(ch.visitorConversionRate).toBe(0)
    }

    // 2. Single goalId -> goalMode: 'single' + goal metadata
    const singleRes = await (await fetch(
      `${srv.baseUrl}/v1/websites/${site.website.id}/attribution?goalId=${gPricing.id}&startDay=${startDay}&endDay=${endDay}`,
      { headers: { 'x-api-key': readKey } },
    )).json()
    expect(singleRes.goalMode).toBe('single')
    expect(singleRes.goal).toEqual({ id: gPricing.id, name: 'Pricing', type: 'path', value: '/pricing' })
    expect(singleRes.totalConversions).toBe(2)
    expect(singleRes.totalConvertingVisitors).toBe(1)
    const singleSocial = singleRes.channels.find((c: { channel: string }) => c.channel === 'social')
    expect(singleSocial.visitors).toBe(2)
    expect(singleSocial.conversions).toBe(2)
    expect(singleSocial.convertingVisitors).toBe(1)
    expect(singleSocial.conversionRate).toBeCloseTo(1, 5)
    expect(singleSocial.visitorConversionRate).toBeCloseTo(0.5, 5)

    // 3. allGoals=1 -> goalMode: 'all', sums both goals
    const allRes = await (await fetch(
      `${srv.baseUrl}/v1/websites/${site.website.id}/attribution?allGoals=1&startDay=${startDay}&endDay=${endDay}`,
      { headers: { 'x-api-key': readKey } },
    )).json()
    expect(allRes.goalMode).toBe('all')
    expect(allRes.goal).toBeNull()
    expect(allRes.totalConversions).toBe(4) // 2x /pricing + 1x signup (v1) + 1x signup (v3)
    expect(allRes.totalConvertingVisitors).toBe(2) // v1 + v3
    const allSocial = allRes.channels.find((c: { channel: string }) => c.channel === 'social')
    expect(allSocial.visitors).toBe(2)
    expect(allSocial.conversions).toBe(3)
    expect(allSocial.convertingVisitors).toBe(1)
    expect(allSocial.conversionRate).toBeCloseTo(1.5, 5)
    expect(allSocial.visitorConversionRate).toBeCloseTo(0.5, 5)
    const allDirect = allRes.channels.find((c: { channel: string }) => c.channel === 'direct')
    expect(allDirect.visitors).toBe(1)
    expect(allDirect.conversions).toBe(1)
    expect(allDirect.convertingVisitors).toBe(1)
    expect(allDirect.visitorConversionRate).toBeCloseTo(1, 5)

    const allUtm = allRes.utmCampaigns.find((u: { utmCampaign: string | null }) => u.utmCampaign === 'mg_camp')
    expect(allUtm.visitors).toBe(2)
    expect(allUtm.conversions).toBe(3)
    expect(allUtm.convertingVisitors).toBe(1)
    expect(allUtm.conversionRate).toBeCloseTo(1.5, 5)
    expect(allUtm.visitorConversionRate).toBeCloseTo(0.5, 5)
    expect(gSignup.id).toBeTruthy()
  })
})
