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
})
