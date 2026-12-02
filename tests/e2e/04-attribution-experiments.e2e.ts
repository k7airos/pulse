import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { UtcClock, buildFixture3Attribution, buildFixture4Experiments } from './fixtures'
import { startPulseServer, type PulseClient, type PulseServer } from './harness'

describe('Area 4: UTM, Multi-Model/Zero-Link Attribution & A/B Experiments (F15, F16)', () => {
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
  it('T1-ATTR-01: exposes utm_term and utm_content in breakdown and report filters', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'UtmSite', timezone: 'UTC' })
    const { id: siteId, publicId } = siteRes.data.website
    const f3 = buildFixture3Attribution(publicId, clock)
    await admin.post('/v1/collect/batch', { items: f3.modelItems })

    const bdTerm = await admin.get(`/v1/websites/${siteId}/breakdown?by=utm_term&startDay=${f3.startDay}&endDay=${f3.endDay}`)
    expect(bdTerm.status).toBe(200)
    const terms = (bdTerm.data.rows as Array<{ x: string; count: number }>).map(r => r.x)
    expect(terms).toContain('ai_tool')
    expect(terms).toContain('digest')

    const bdContent = await admin.get(`/v1/websites/${siteId}/breakdown?by=utm_content&startDay=${f3.startDay}&endDay=${f3.endDay}`)
    expect(bdContent.status).toBe(200)
    const contents = (bdContent.data.rows as Array<{ x: string; count: number }>).map(r => r.x)
    expect(contents).toContain('hero_a')
    expect(contents).toContain('cta1')

    const filteredReport = await admin.get(`/v1/websites/${siteId}/report?utm_term=ai_tool&startDay=${f3.startDay}&endDay=${f3.endDay}`)
    expect(filteredReport.status).toBe(200)
    expect(filteredReport.data.totals.visitors).toBe(1)
  })

  it('T1-ATTR-02: session, first_touch, and last_non_direct attribution models match Fixture 3 conversions', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'AttrModelSite', timezone: 'UTC' })
    const { id: siteId, publicId } = siteRes.data.website
    const f3 = buildFixture3Attribution(publicId, clock)
    await admin.post('/v1/collect/batch', { items: f3.modelItems })

    const goalRes = await admin.post(`/v1/websites/${siteId}/goals`, {
      name: 'Purchase',
      type: 'event',
      value: 'purchase',
    })
    const goalId = goalRes.data.goal.id

    const toMap = (channels: Array<{ channel: string; conversions: number }>) => {
      const m: Record<string, number> = {}
      for (const c of channels)
        m[c.channel] = c.conversions
      return m
    }

    const rSession = await admin.get(`/v1/websites/${siteId}/attribution?model=session&goalId=${goalId}&startDay=${f3.startDay}&endDay=${f3.endDay}`)
    expect(rSession.status).toBe(200)
    const mSession = toMap(rSession.data.channels)
    expect(mSession.direct).toBe(f3.expectedModels.session.direct)
    expect(mSession.social).toBe(f3.expectedModels.session.social)
    expect(mSession.email ?? 0).toBe(0)
    expect(mSession.paid ?? 0).toBe(0)

    const rFirst = await admin.get(`/v1/websites/${siteId}/attribution?model=first_touch&goalId=${goalId}&startDay=${f3.startDay}&endDay=${f3.endDay}`)
    expect(rFirst.status).toBe(200)
    const mFirst = toMap(rFirst.data.channels)
    expect(mFirst.social).toBe(1)
    expect(mFirst.email).toBe(1)
    expect(mFirst.paid).toBe(1)
    expect(mFirst.direct).toBe(1)

    const rLnd = await admin.get(`/v1/websites/${siteId}/attribution?model=last_non_direct&goalId=${goalId}&startDay=${f3.startDay}&endDay=${f3.endDay}`)
    expect(rLnd.status).toBe(200)
    const mLnd = toMap(rLnd.data.channels)
    expect(mLnd.social).toBe(1)
    expect(mLnd.email).toBe(1)
    expect(mLnd.organic_search).toBe(1)
    expect(mLnd.direct).toBe(1)
    expect(mLnd.paid ?? 0).toBe(0)
  })

  it('T1-ATTR-03: zero-link site mode computes (direct + organic_search)/t.co = 11/3 (3.67x) with daily series', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'ZeroLinkSite', timezone: 'UTC' })
    const { id: siteId, publicId } = siteRes.data.website
    const f3 = buildFixture3Attribution(publicId, clock)
    await admin.post('/v1/collect/batch', { items: f3.zeroLinkItems })

    const attr = await admin.get(`/v1/websites/${siteId}/attribution?source=site&days=14`)
    expect(attr.status).toBe(200)
    expect(attr.data.zeroLink.numerator).toBe(f3.expectedZeroLink.numerator)
    expect(attr.data.zeroLink.denominator).toBe(f3.expectedZeroLink.denominator)
    expect(attr.data.zeroLink.multiplier).toBeCloseTo(f3.expectedZeroLink.multiplier, 2)
    expect(Array.isArray(attr.data.zeroLink.daily)).toBe(true)
  })

  it('T1-ATTR-04: zero-link GitHub 14d mode computes 139/36 (3.86x) from GitHub dimensions.referrers', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'ZeroLinkGhSite', domain: 'example.com', timezone: 'UTC' })
    const siteId = siteRes.data.website.id

    const ingest = await admin.post('/v1/channels/ingest', {
      websiteId: siteId,
      channel: 'github',
      sourceKey: 'k7airos/pulse-zl',
      mode: 'daily',
      day: clock.dayKey(0),
      metrics: { stars: 59, forks: 10, uniqueVisitors: 63, views: 173 },
      dimensions: {
        referrers: [
          { referrer: 'example.com', uniques: 80, views: 210 },
          { referrer: 'google.com', uniques: 59, views: 145 },
          { referrer: 't.co', uniques: 36, views: 98 },
        ],
      },
    })
    expect([200, 202]).toContain(ingest.status)

    const attr = await admin.get(`/v1/websites/${siteId}/attribution?source=github&days=14`)
    expect(attr.status).toBe(200)
    expect(attr.data.zeroLink.numerator).toBe(139)
    expect(attr.data.zeroLink.denominator).toBe(36)
    expect(attr.data.zeroLink.multiplier).toBeCloseTo(139 / 36, 2)
  })

  it('T1-EXP-01: full experiment CRUD lifecycle (create, list, get, patch status, delete)', async () => {
    const createRes = await admin.post('/v1/experiments', {
      name: 'Landing Hero Test',
      hypothesis: 'Shorter hero improves signups',
      channel: 'web',
      goalType: 'event',
      goalValue: 'signup',
      variants: [
        { key: 'control', label: 'Control' },
        { key: 'treatment', label: 'Treatment' },
      ],
    })
    expect([200, 201]).toContain(createRes.status)
    const expId = createRes.data.experiment.id
    expect(createRes.data.experiment.status).toBe('draft')

    const listRes = await admin.get('/v1/experiments')
    expect(listRes.status).toBe(200)
    expect((listRes.data.experiments as any[]).some(e => e.id === expId)).toBe(true)

    const getRes = await admin.get(`/v1/experiments/${expId}`)
    expect(getRes.status).toBe(200)
    expect(getRes.data.experiment.name).toBe('Landing Hero Test')

    const p1 = await admin.patch(`/v1/experiments/${expId}`, { status: 'running' })
    expect(p1.status).toBe(200)
    expect(p1.data.experiment.status).toBe('running')

    const p2 = await admin.patch(`/v1/experiments/${expId}`, { status: 'completed' })
    expect(p2.status).toBe(200)
    expect(p2.data.experiment.status).toBe('completed')

    const del = await admin.delete(`/v1/experiments/${expId}`)
    expect(del.status).toBe(200)

    const afterDel = await admin.get(`/v1/experiments/${expId}`)
    expect(afterDel.status).toBe(404)
  })

  it('T1-EXP-02: experiment metric ingest & Z-test compute exact CTR, conversionRate, +50% lift, and pValue ~ 0.000723', async () => {
    const f4 = buildFixture4Experiments(clock)
    const createRes = await admin.post('/v1/experiments', {
      name: f4.significant.name,
      hypothesis: f4.significant.hypothesis,
      channel: f4.significant.channel,
      goalType: f4.significant.goalType,
      goalValue: f4.significant.goalValue,
      status: 'running',
      variants: f4.significant.variants.map(v => ({ key: v.key, label: v.label })),
    })
    const expId = createRes.data.experiment.id

    const mRes = await admin.post(`/v1/experiments/${expId}/metrics`, {
      records: f4.significant.variants.map(v => ({ variantKey: v.key, ...v.metrics })),
    })
    expect([200, 202]).toContain(mRes.status)

    const res = await admin.get(`/v1/experiments/${expId}/results`)
    expect(res.status).toBe(200)
    const variants = res.data.variants as Array<any>
    const ctrl = variants.find(v => v.key === 'control')
    const treat = variants.find(v => v.key === 'treatment')

    expect(ctrl.ctr).toBeCloseTo(f4.significant.expected.controlCtr, 4)
    expect(treat.ctr).toBeCloseTo(f4.significant.expected.treatmentCtr, 4)
    expect(ctrl.conversionRate).toBeCloseTo(f4.significant.expected.controlConvRate, 4)
    expect(treat.conversionRate).toBeCloseTo(f4.significant.expected.treatmentConvRate, 4)
    expect(treat.liftPct).toBeCloseTo(f4.significant.expected.liftPct, 3)
    expect(treat.pValue).toBeCloseTo(f4.significant.expected.pValueApprox, 3)
    expect(treat.significant95).toBe(true)
  })

  it('T1-EXP-03: auto-counts exposures and conversions from /v1/collect props { experiment, variant }', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'ExpAutoSite', timezone: 'UTC' })
    const { id: siteId, publicId } = siteRes.data.website

    const createRes = await admin.post('/v1/experiments', {
      websiteId: siteId,
      name: 'Auto Event Experiment',
      channel: 'web',
      goalType: 'event',
      goalValue: 'signup',
      status: 'running',
      variants: [
        { key: 'control', label: 'Control' },
        { key: 'treatment', label: 'Treatment' },
      ],
    })
    const expId = createRes.data.experiment.id

    const items = [
      // Control: 4 visitors, 1 converts
      ...Array.from({ length: 4 }, (_, i) => ({
        websiteId: publicId,
        visitorId: `exp_c_${i}`,
        sessionId: `exp_cs_${i}`,
        type: 'pageview' as const,
        path: '/landing',
        props: { experiment: expId, variant: 'control' },
        ts: clock.tsAt(-1, 10, i),
      })),
      {
        websiteId: publicId,
        visitorId: 'exp_c_0',
        sessionId: 'exp_cs_0',
        type: 'event' as const,
        name: 'signup',
        path: '/landing',
        props: { experiment: expId, variant: 'control' },
        ts: clock.tsAt(-1, 10, 20),
      },
      // Treatment: 4 visitors, 3 convert
      ...Array.from({ length: 4 }, (_, i) => ({
        websiteId: publicId,
        visitorId: `exp_t_${i}`,
        sessionId: `exp_ts_${i}`,
        type: 'pageview' as const,
        path: '/landing',
        props: { experiment: expId, variant: 'treatment' },
        ts: clock.tsAt(-1, 11, i),
      })),
      ...Array.from({ length: 3 }, (_, i) => ({
        websiteId: publicId,
        visitorId: `exp_t_${i}`,
        sessionId: `exp_ts_${i}`,
        type: 'event' as const,
        name: 'signup',
        path: '/landing',
        props: { experiment: expId, variant: 'treatment' },
        ts: clock.tsAt(-1, 11, 20 + i),
      })),
    ]

    const batch = await admin.post('/v1/collect/batch', { items })
    expect(batch.status).toBe(202)

    const results = await admin.get(`/v1/experiments/${expId}/results`)
    expect(results.status).toBe(200)
    const ctrl = results.data.variants.find((v: any) => v.key === 'control')
    const treat = results.data.variants.find((v: any) => v.key === 'treatment')
    expect(ctrl.exposures).toBe(4)
    expect(ctrl.conversions).toBe(1)
    expect(treat.exposures).toBe(4)
    expect(treat.conversions).toBe(3)
    expect(treat.conversionRate).toBeCloseTo(0.75, 4)
  })

  // Tier 2 Boundaries
  it('T2-ATTR-01: zero-link returns multiplier=null when denominator is 0 and multiplier=0 when numerator is 0', async () => {
    // 0 t.co hits -> null
    const siteNull = await admin.post('/v1/websites', { name: 'ZlNullSite', timezone: 'UTC' })
    await admin.post('/v1/collect/batch', {
      items: [
        { websiteId: siteNull.data.website.publicId, visitorId: 'zln_1', sessionId: 'zln_s1', type: 'pageview', path: '/', ts: clock.tsAt(-1, 10, 0) },
      ],
    })
    const resNull = await admin.get(`/v1/websites/${siteNull.data.website.id}/attribution?source=site&days=14`)
    expect(resNull.status).toBe(200)
    expect(resNull.data.zeroLink.denominator).toBe(0)
    expect(resNull.data.zeroLink.multiplier).toBeNull()

    // 0 numerator, 2 t.co -> 0
    const siteZero = await admin.post('/v1/websites', { name: 'ZlZeroSite', timezone: 'UTC' })
    await admin.post('/v1/collect/batch', {
      items: [
        { websiteId: siteZero.data.website.publicId, visitorId: 'zlz_1', sessionId: 'zlz_s1', type: 'pageview', path: '/', referrer: 'https://t.co/1', ts: clock.tsAt(-1, 10, 0) },
        { websiteId: siteZero.data.website.publicId, visitorId: 'zlz_2', sessionId: 'zlz_s2', type: 'pageview', path: '/', referrer: 'https://t.co/2', ts: clock.tsAt(-1, 10, 1) },
      ],
    })
    const resZero = await admin.get(`/v1/websites/${siteZero.data.website.id}/attribution?source=site&days=14`)
    expect(resZero.status).toBe(200)
    expect(resZero.data.zeroLink.numerator).toBe(0)
    expect(resZero.data.zeroLink.denominator).toBe(2)
    expect(resZero.data.zeroLink.multiplier).toBe(0)
  })

  it('T2-ATTR-02: last_non_direct falls back cleanly to direct when visitor only ever had direct sessions', async () => {
    const siteRes = await admin.post('/v1/websites', { name: 'DirectOnlyLnd', timezone: 'UTC' })
    const { id: siteId, publicId } = siteRes.data.website
    const goal = (await admin.post(`/v1/websites/${siteId}/goals`, { name: 'Buy', type: 'event', value: 'buy' })).data.goal

    await admin.post('/v1/collect/batch', {
      items: [
        { websiteId: publicId, visitorId: 'dir_only_v', sessionId: 'dir_s1', type: 'pageview', path: '/', ts: clock.tsAt(-2, 10, 0) },
        { websiteId: publicId, visitorId: 'dir_only_v', sessionId: 'dir_s2', type: 'pageview', path: '/buy', ts: clock.tsAt(-1, 10, 0) },
        { websiteId: publicId, visitorId: 'dir_only_v', sessionId: 'dir_s2', type: 'event', name: 'buy', path: '/buy', ts: clock.tsAt(-1, 10, 5) },
      ],
    })

    const res = await admin.get(`/v1/websites/${siteId}/attribution?model=last_non_direct&goalId=${goal.id}&days=7`)
    expect(res.status).toBe(200)
    const dir = (res.data.channels as any[]).find(c => c.channel === 'direct')
    expect(dir?.conversions).toBe(1)
  })

  it('T2-EXP-01: experiment with 0 exposures/conversions returns pValue=null and significant95=false without NaN', async () => {
    const expRes = await admin.post('/v1/experiments', {
      name: 'Zero Exp',
      channel: 'web',
      variants: [{ key: 'control', label: 'Control' }, { key: 'treatment', label: 'Treatment' }],
    })
    const expId = expRes.data.experiment.id

    const results = await admin.get(`/v1/experiments/${expId}/results`)
    expect(results.status).toBe(200)
    for (const v of results.data.variants) {
      expect(v.conversionRate).toBe(0)
      expect(v.pValue).toBeNull()
      expect(v.significant95).toBe(false)
    }
  })

  it('T2-EXP-02: statistically insignificant difference (10/100 vs 11/100) yields pValue > 0.05 and significant95=false', async () => {
    const f4 = buildFixture4Experiments(clock)
    const expRes = await admin.post('/v1/experiments', {
      name: f4.nonSignificant.name,
      channel: f4.nonSignificant.channel,
      variants: f4.nonSignificant.variants.map(v => ({ key: v.key, label: v.label })),
    })
    const expId = expRes.data.experiment.id
    await admin.post(`/v1/experiments/${expId}/metrics`, {
      records: f4.nonSignificant.variants.map(v => ({ variantKey: v.key, ...v.metrics })),
    })

    const results = await admin.get(`/v1/experiments/${expId}/results`)
    expect(results.status).toBe(200)
    const treat = results.data.variants.find((v: any) => v.key === 'treatment')
    expect(treat.pValue).toBeGreaterThan(0.05)
    expect(treat.pValue).toBeCloseTo(f4.nonSignificant.expected.pValueApprox, 2)
    expect(treat.significant95).toBe(false)
  })

  it('T2-EXP-03: rejects experiment creation with <2 variants or duplicate variant keys (400)', async () => {
    const oneVar = await admin.post('/v1/experiments', {
      name: 'SingleVariant',
      channel: 'web',
      variants: [{ key: 'only', label: 'Only' }],
    })
    expect(oneVar.status).toBe(400)

    const dupVar = await admin.post('/v1/experiments', {
      name: 'DupVariant',
      channel: 'web',
      variants: [{ key: 'a', label: 'A1' }, { key: 'a', label: 'A2' }],
    })
    expect(dupVar.status).toBe(400)
  })
})
