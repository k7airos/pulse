export interface CollectPayload {
  websiteId: string
  type: 'pageview' | 'event'
  name?: string
  path?: string
  url?: string
  referrer?: string
  props?: Record<string, string | number | boolean>
  sessionId?: string
  visitorId?: string
  ts?: number
  language?: string
  country?: string
  browser?: string
  os?: string
  device?: 'desktop' | 'mobile' | 'tablet'
}

export class UtcClock {
  readonly now: number
  readonly year: number
  readonly month: number
  readonly date: number
  readonly todayStartUtc: number

  constructor(now = Date.now()) {
    this.now = now
    const d = new Date(now)
    this.year = d.getUTCFullYear()
    this.month = d.getUTCMonth()
    this.date = d.getUTCDate()
    this.todayStartUtc = Date.UTC(this.year, this.month, this.date)
  }

  dayKey(offsetDays: number): string {
    const ms = Date.UTC(this.year, this.month, this.date + offsetDays)
    return new Date(ms).toISOString().slice(0, 10)
  }

  tsAt(offsetDays: number, hh: number, mm: number, ss = 0): number {
    const ts = Date.UTC(this.year, this.month, this.date + offsetDays, hh, mm, ss)
    if (offsetDays >= 0 && ts > this.now)
      return this.todayTs(1_000)
    return ts
  }

  /** Midnight-safe timestamp guaranteed to lie inside [todayStartUtc, now]. */
  todayTs(offsetBackMs = 5_000): number {
    const candidate = this.now - offsetBackMs
    const floor = this.todayStartUtc + 100
    if (candidate >= floor)
      return candidate
    return Math.min(this.now, this.todayStartUtc + 50)
  }
}

export class TzClock extends UtcClock {
  readonly timeZone: string

  constructor(timeZone = 'UTC', now = Date.now()) {
    super(now)
    this.timeZone = timeZone
  }

  override dayKey(offsetDays: number): string {
    if (this.timeZone === 'UTC')
      return super.dayKey(offsetDays)
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: this.timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(this.now))
    const o: Record<string, number> = {}
    for (const p of parts) {
      if (p.type !== 'literal')
        o[p.type] = Number(p.value)
    }
    const ms = Date.UTC(o.year!, o.month! - 1, o.day! + offsetDays)
    return new Date(ms).toISOString().slice(0, 10)
  }
}

export function buildFixture1Funnel(publicId: string, clock = new UtcClock()) {
  const items: CollectPayload[] = [
    // v_happy (organic_search): 10:00 /landing -> 10:10 /pricing -> 10:25 signup
    { websiteId: publicId, visitorId: 'v_happy', sessionId: 'f1_s1', type: 'pageview', path: '/landing', referrer: 'https://www.google.com/search?q=pulse', ts: clock.tsAt(-2, 10, 0) },
    { websiteId: publicId, visitorId: 'v_happy', sessionId: 'f1_s1', type: 'pageview', path: '/pricing', ts: clock.tsAt(-2, 10, 10) },
    { websiteId: publicId, visitorId: 'v_happy', sessionId: 'f1_s1', type: 'event', name: 'signup', path: '/pricing', ts: clock.tsAt(-2, 10, 25) },

    // v_repeat_step0 (social): 10:00 /landing -> 10:25 /landing (resets lastTs) -> 10:40 /pricing (+15m) -> 10:50 signup
    { websiteId: publicId, visitorId: 'v_repeat_step0', sessionId: 'f1_s2', type: 'pageview', path: '/landing', referrer: 'https://t.co/abc', ts: clock.tsAt(-2, 10, 0) },
    { websiteId: publicId, visitorId: 'v_repeat_step0', sessionId: 'f1_s2', type: 'pageview', path: '/landing', ts: clock.tsAt(-2, 10, 25) },
    { websiteId: publicId, visitorId: 'v_repeat_step0', sessionId: 'f1_s2', type: 'pageview', path: '/pricing', ts: clock.tsAt(-2, 10, 40) },
    { websiteId: publicId, visitorId: 'v_repeat_step0', sessionId: 'f1_s2', type: 'event', name: 'signup', path: '/pricing', ts: clock.tsAt(-2, 10, 50) },

    // v_expired (organic_search): 10:00 /landing -> 10:35 /pricing (+35m > 30m) -> 10:40 signup
    { websiteId: publicId, visitorId: 'v_expired', sessionId: 'f1_s3', type: 'pageview', path: '/landing', referrer: 'https://www.google.com/search?q=analytics', ts: clock.tsAt(-2, 10, 0) },
    { websiteId: publicId, visitorId: 'v_expired', sessionId: 'f1_s3', type: 'pageview', path: '/pricing', ts: clock.tsAt(-2, 10, 35) },
    { websiteId: publicId, visitorId: 'v_expired', sessionId: 'f1_s3', type: 'event', name: 'signup', path: '/pricing', ts: clock.tsAt(-2, 10, 40) },

    // v_restart_succeeds (social): 10:00 /landing -> 10:45 /landing -> 10:55 /pricing
    { websiteId: publicId, visitorId: 'v_restart_succeeds', sessionId: 'f1_s4', type: 'pageview', path: '/landing', referrer: 'https://t.co/xyz', ts: clock.tsAt(-2, 10, 0) },
    { websiteId: publicId, visitorId: 'v_restart_succeeds', sessionId: 'f1_s4', type: 'pageview', path: '/landing', ts: clock.tsAt(-2, 10, 45) },
    { websiteId: publicId, visitorId: 'v_restart_succeeds', sessionId: 'f1_s4', type: 'pageview', path: '/pricing', ts: clock.tsAt(-2, 10, 55) },

    // v_wrong_order (direct): /pricing -> signup -> /landing
    { websiteId: publicId, visitorId: 'v_wrong_order', sessionId: 'f1_s5', type: 'pageview', path: '/pricing', ts: clock.tsAt(-2, 10, 0) },
    { websiteId: publicId, visitorId: 'v_wrong_order', sessionId: 'f1_s5', type: 'event', name: 'signup', path: '/pricing', ts: clock.tsAt(-2, 10, 5) },
    { websiteId: publicId, visitorId: 'v_wrong_order', sessionId: 'f1_s5', type: 'pageview', path: '/landing', ts: clock.tsAt(-2, 10, 10) },

    // v_exact_boundary (direct): 10:00 /landing -> 10:30 /pricing (exact 30m inclusive)
    { websiteId: publicId, visitorId: 'v_exact_boundary', sessionId: 'f1_s6', type: 'pageview', path: '/landing', ts: clock.tsAt(-2, 10, 0) },
    { websiteId: publicId, visitorId: 'v_exact_boundary', sessionId: 'f1_s6', type: 'pageview', path: '/pricing', ts: clock.tsAt(-2, 10, 30) },
  ]

  return {
    startDay: clock.dayKey(-3),
    endDay: clock.dayKey(-1),
    steps: [
      { type: 'path' as const, value: '/landing' },
      { type: 'path' as const, value: '/pricing' },
      { type: 'event' as const, value: 'signup' },
    ],
    windowMinutes: 30,
    items,
    expected: {
      visitors: [6, 4, 2],
      fromPrevious: [1, 4 / 6, 0.5],
      fromFirst: [1, 4 / 6, 2 / 6],
      byChannel: {
        organic_search: [2, 1, 1],
        social: [2, 2, 1],
        direct: [2, 1, 0],
      },
      afterWindow60Visitors: [6, 5, 3], // v_expired (+1 at step 1 & step 2) now completes!
    },
  }
}

export function buildFixture2Retention(publicId: string, clock = new UtcClock()) {
  const items: CollectPayload[] = [
    // Cohort D(-7): u1, u2, u3, u4
    { websiteId: publicId, visitorId: 'u1', sessionId: 'r_u1_d7a', type: 'pageview', path: '/', ts: clock.tsAt(-7, 9, 0) },
    { websiteId: publicId, visitorId: 'u1', sessionId: 'r_u1_d7b', type: 'pageview', path: '/docs', ts: clock.tsAt(-7, 14, 0) },
    { websiteId: publicId, visitorId: 'u1', sessionId: 'r_u1_d6', type: 'pageview', path: '/', ts: clock.tsAt(-6, 10, 0) },
    { websiteId: publicId, visitorId: 'u1', sessionId: 'r_u1_d4', type: 'pageview', path: '/', ts: clock.tsAt(-4, 10, 0) },
    { websiteId: publicId, visitorId: 'u1', sessionId: 'r_u1_d0', type: 'pageview', path: '/', ts: clock.todayTs(8_000) },

    { websiteId: publicId, visitorId: 'u2', sessionId: 'r_u2_d7', type: 'pageview', path: '/', ts: clock.tsAt(-7, 11, 0) },
    { websiteId: publicId, visitorId: 'u2', sessionId: 'r_u2_d6', type: 'pageview', path: '/', ts: clock.tsAt(-6, 11, 0) },
    { websiteId: publicId, visitorId: 'u2', sessionId: 'r_u2_d0', type: 'pageview', path: '/', ts: clock.todayTs(7_000) },

    { websiteId: publicId, visitorId: 'u3', sessionId: 'r_u3_d7', type: 'pageview', path: '/', ts: clock.tsAt(-7, 12, 0) },
    { websiteId: publicId, visitorId: 'u3', sessionId: 'r_u3_d4', type: 'pageview', path: '/', ts: clock.tsAt(-4, 12, 0) },

    { websiteId: publicId, visitorId: 'u4', sessionId: 'r_u4_d7', type: 'pageview', path: '/', ts: clock.tsAt(-7, 13, 0) },

    // Cohort D(-6): u5, u6
    { websiteId: publicId, visitorId: 'u5', sessionId: 'r_u5_d6', type: 'pageview', path: '/', ts: clock.tsAt(-6, 12, 0) },
    { websiteId: publicId, visitorId: 'u5', sessionId: 'r_u5_d5', type: 'pageview', path: '/', ts: clock.tsAt(-5, 12, 0) },
    { websiteId: publicId, visitorId: 'u5', sessionId: 'r_u5_d3', type: 'pageview', path: '/', ts: clock.tsAt(-3, 12, 0) },

    { websiteId: publicId, visitorId: 'u6', sessionId: 'r_u6_d6', type: 'pageview', path: '/', ts: clock.tsAt(-6, 13, 0) },

    // Cohort D(-2): u7, u8
    { websiteId: publicId, visitorId: 'u7', sessionId: 'r_u7_d2', type: 'pageview', path: '/', ts: clock.tsAt(-2, 10, 0) },
    { websiteId: publicId, visitorId: 'u7', sessionId: 'r_u7_d1', type: 'pageview', path: '/', ts: clock.tsAt(-1, 10, 0) },

    { websiteId: publicId, visitorId: 'u8', sessionId: 'r_u8_d2', type: 'pageview', path: '/', ts: clock.tsAt(-2, 11, 0) },

    // Cohort D(0): u9 (3 hits across 2 sessions), u10
    { websiteId: publicId, visitorId: 'u9', sessionId: 'r_u9_d0a', type: 'pageview', path: '/', ts: clock.todayTs(6_000) },
    { websiteId: publicId, visitorId: 'u9', sessionId: 'r_u9_d0a', type: 'pageview', path: '/pricing', ts: clock.todayTs(5_000) },
    { websiteId: publicId, visitorId: 'u9', sessionId: 'r_u9_d0b', type: 'pageview', path: '/docs', ts: clock.todayTs(4_000) },

    { websiteId: publicId, visitorId: 'u10', sessionId: 'r_u10_d0', type: 'pageview', path: '/', ts: clock.todayTs(3_000) },
  ]

  return {
    startDay: clock.dayKey(-7),
    endDay: clock.dayKey(0),
    cohortDayMinus7: clock.dayKey(-7),
    cohortDayMinus6: clock.dayKey(-6),
    cohortDayMinus2: clock.dayKey(-2),
    items,
    expected: {
      dailyDau: [4, 4, 1, 2, 1, 2, 1, 4],
      summary: {
        dauToday: 4,
        dauPeak: 4,
        dauAvg: 2.375,
        wau: 9,
        mau: 10,
        stickiness: 0.4,
      },
      cohorts: {
        dMinus7: { size: 4, counts: { 0: 4, 1: 2, 3: 2, 7: 2 }, rates: { 0: 1, 1: 0.5, 3: 0.5, 7: 0.5 } },
        dMinus6: { size: 2, counts: { 0: 2, 1: 1, 3: 1 }, rates: { 0: 1, 1: 0.5, 3: 0.5 } },
        dMinus2: { size: 2, counts: { 0: 2, 1: 1 }, rates: { 0: 1, 1: 0.5 } },
      },
    },
  }
}

export function buildFixture3Attribution(publicId: string, clock = new UtcClock()) {
  const modelItems: CollectPayload[] = [
    // a1 (D(-3), s1): social + purchase
    {
      websiteId: publicId,
      visitorId: 'a1',
      sessionId: 'attr_s1',
      type: 'pageview',
      path: '/landing',
      url: 'https://example.com/landing?utm_source=x&utm_medium=social&utm_campaign=launch&utm_term=ai_tool&utm_content=hero_a',
      referrer: 'https://t.co/xyz',
      ts: clock.tsAt(-3, 10, 0),
    },
    {
      websiteId: publicId,
      visitorId: 'a1',
      sessionId: 'attr_s1',
      type: 'event',
      name: 'purchase',
      path: '/checkout',
      ts: clock.tsAt(-3, 10, 15),
    },

    // a2: email (D(-4)) -> direct (D(-2)) + purchase
    {
      websiteId: publicId,
      visitorId: 'a2',
      sessionId: 'attr_s2a',
      type: 'pageview',
      path: '/nl',
      url: 'https://example.com/nl?utm_source=newsletter&utm_medium=email&utm_campaign=launch&utm_term=digest&utm_content=cta1',
      ts: clock.tsAt(-4, 10, 0),
    },
    {
      websiteId: publicId,
      visitorId: 'a2',
      sessionId: 'attr_s2b',
      type: 'pageview',
      path: '/checkout',
      ts: clock.tsAt(-2, 11, 0),
    },
    {
      websiteId: publicId,
      visitorId: 'a2',
      sessionId: 'attr_s2b',
      type: 'event',
      name: 'purchase',
      path: '/checkout',
      ts: clock.tsAt(-2, 11, 5),
    },

    // a3: paid (D(-5)) -> organic_search (D(-3)) -> direct (D(-1)) + purchase
    {
      websiteId: publicId,
      visitorId: 'a3',
      sessionId: 'attr_s3a',
      type: 'pageview',
      path: '/ad',
      url: 'https://example.com/ad?utm_source=google&utm_medium=cpc&utm_campaign=launch&utm_term=metrics_pro&utm_content=ad_v2',
      ts: clock.tsAt(-5, 9, 0),
    },
    {
      websiteId: publicId,
      visitorId: 'a3',
      sessionId: 'attr_s3b',
      type: 'pageview',
      path: '/docs',
      referrer: 'https://www.google.com/search?q=pulse+analytics',
      ts: clock.tsAt(-3, 14, 0),
    },
    {
      websiteId: publicId,
      visitorId: 'a3',
      sessionId: 'attr_s3c',
      type: 'pageview',
      path: '/buy',
      ts: clock.tsAt(-1, 16, 0),
    },
    {
      websiteId: publicId,
      visitorId: 'a3',
      sessionId: 'attr_s3c',
      type: 'event',
      name: 'purchase',
      path: '/buy',
      ts: clock.tsAt(-1, 16, 5),
    },

    // a5: direct (D(-2)) + purchase
    {
      websiteId: publicId,
      visitorId: 'a5',
      sessionId: 'attr_s5',
      type: 'pageview',
      path: '/home',
      ts: clock.tsAt(-2, 15, 0),
    },
    {
      websiteId: publicId,
      visitorId: 'a5',
      sessionId: 'attr_s5',
      type: 'event',
      name: 'purchase',
      path: '/home',
      ts: clock.tsAt(-2, 15, 10),
    },
  ]

  // Isolated Zero-Link site items: 7 direct + 4 organic_search vs 3 t.co => 11/3 = 3.6667x
  const zeroLinkItems: CollectPayload[] = [
    ...Array.from({ length: 7 }, (_, i) => ({
      websiteId: publicId,
      visitorId: `zl_dir_${i}`,
      sessionId: `zl_dir_s_${i}`,
      type: 'pageview' as const,
      path: '/',
      ts: clock.tsAt(-2, 10, i),
    })),
    ...Array.from({ length: 4 }, (_, i) => ({
      websiteId: publicId,
      visitorId: `zl_org_${i}`,
      sessionId: `zl_org_s_${i}`,
      type: 'pageview' as const,
      path: '/',
      referrer: 'https://www.google.com/search?q=pulse',
      ts: clock.tsAt(-2, 11, i),
    })),
    ...Array.from({ length: 3 }, (_, i) => ({
      websiteId: publicId,
      visitorId: `zl_tco_${i}`,
      sessionId: `zl_tco_s_${i}`,
      type: 'pageview' as const,
      path: '/',
      referrer: `https://t.co/post${i}`,
      ts: clock.tsAt(-2, 12, i),
    })),
  ]

  return {
    startDay: clock.dayKey(-5),
    endDay: clock.dayKey(-1),
    modelItems,
    zeroLinkItems,
    expectedModels: {
      session: { direct: 3, social: 1, email: 0, paid: 0, organic_search: 0 },
      first_touch: { social: 1, email: 1, paid: 1, direct: 1, organic_search: 0 },
      last_non_direct: { social: 1, email: 1, organic_search: 1, direct: 1, paid: 0 },
    },
    expectedZeroLink: {
      numerator: 11,
      denominator: 3,
      multiplier: 11 / 3,
    },
  }
}

export function buildFixture4Experiments(clock = new UtcClock()) {
  const day = clock.dayKey(-1)
  return {
    day,
    significant: {
      name: 'X CTA Copy Test',
      hypothesis: 'Explicit benefit CTA improves conversion by >=20%',
      channel: 'x',
      goalType: 'event',
      goalValue: 'signup',
      variants: [
        { key: 'control', label: 'Control', metrics: { day, exposures: 1000, impressions: 1000, clicks: 50, conversions: 100 } },
        { key: 'treatment', label: 'Treatment', metrics: { day, exposures: 1000, impressions: 1000, clicks: 90, conversions: 150 } },
      ],
      expected: {
        controlCtr: 0.05,
        treatmentCtr: 0.09,
        controlConvRate: 0.1,
        treatmentConvRate: 0.15,
        liftPct: 0.5,
        pValueApprox: 0.000723,
        significant95: true,
      },
    },
    nonSignificant: {
      name: 'Subtle Headline Test',
      channel: 'web',
      variants: [
        { key: 'control', label: 'Control', metrics: { day, exposures: 100, impressions: 100, clicks: 15, conversions: 10 } },
        { key: 'treatment', label: 'Treatment', metrics: { day, exposures: 100, impressions: 100, clicks: 16, conversions: 11 } },
      ],
      expected: {
        pValueApprox: 0.8175,
        significant95: false,
      },
    },
  }
}

export function buildFixture5Cockpit(clock = new UtcClock()) {
  const ascCurrentDownloads = [42, 46, 55, 82, 95, 98, 106] // sum = 524, D(-8)..D(-2)
  const ascCurrentImpressions = [1800, 2100, 2400, 3100, 3500, 3600, 3621] // sum = 20121
  const ascPriorDownloads = [10, 12, 13, 14, 14, 15, 15] // sum = 93, D(-15)..D(-9)
  const ascPriorImpressions = [200, 200, 200, 210, 210, 220, 221] // sum = 1461

  const appstoreRecords = [
    ...ascPriorDownloads.map((downloads, i) => ({
      day: clock.dayKey(-15 + i),
      metrics: { downloads, impressions: ascPriorImpressions[i], proceeds: Math.round(downloads * 2) },
    })),
    ...ascCurrentDownloads.map((downloads, i) => ({
      day: clock.dayKey(-8 + i),
      metrics: { downloads, impressions: ascCurrentImpressions[i], proceeds: Math.round(downloads * 2) },
    })),
  ]

  const ghPriorVisitors = [10, 12, 12, 13, 13, 14, 15] // sum = 89, D(-13)..D(-7)
  const ghPriorViews = [35, 38, 39, 40, 40, 42, 42] // sum = 276
  const ghCurrVisitors = [35, 42, 48, 50, 55, 58, 63] // sum = 351, D(-6)..D(0)
  const ghCurrViews = [95, 115, 130, 140, 150, 160, 173] // sum = 963

  const githubRecords = [
    ...ghPriorVisitors.map((uniqueVisitors, i) => ({
      day: clock.dayKey(-13 + i),
      metrics: { stars: 40 + i, forks: 8, uniqueVisitors, views: ghPriorViews[i] },
    })),
    ...ghCurrVisitors.map((uniqueVisitors, i) => ({
      day: clock.dayKey(-6 + i),
      metrics: { stars: 53 + i, forks: 10, uniqueVisitors, views: ghCurrViews[i] },
      ...(i === 6
        ? {
            dimensions: {
              referrers: [
                { referrer: 'example.com', uniques: 80, views: 210 },
                { referrer: 'google.com', uniques: 59, views: 145 },
                { referrer: 't.co', uniques: 36, views: 98 },
              ],
            },
          }
        : {}),
    })),
  ]

  const relayDaily = [
    { day: clock.dayKey(-1), metrics: { dauDedup: 170, dauPeak: 170 } },
    { day: clock.dayKey(0), metrics: { dauDedup: 204, dauPeak: 204 } },
  ]

  const relaySnapshot = {
    snapshotAt: clock.todayTs(2_000),
    status: 'ok',
    summary: {
      nodesOnline: 10,
      nodesTotal: 10,
      dauDedup: 204,
      dauPeak: 204,
      alertsCritical: 0,
      poolVersion: 'Pool v1.8.1',
    },
    items: Array.from({ length: 10 }, (_, idx) => ({
      nodeId: `relay-node-${String(idx + 1).padStart(2, '0')}`,
      region: idx % 2 === 0 ? 'ap-east' : 'us-west',
      status: 'online',
      dau: 20 + (idx < 4 ? 1 : 0),
      latencyMs: 18 + idx,
    })),
  }

  return {
    endDay: clock.dayKey(0),
    appstoreRecords,
    githubRecords,
    relayDaily,
    relaySnapshot,
    expected: {
      appstore: {
        downloads: 524,
        downloadsDeltaPct: 431 / 93,
        impressions: 20121,
        impressionsDeltaPct: 18660 / 1461,
        lagDays: 2,
      },
      github: {
        stars: 59,
        forks: 10,
        visitors7d: 351,
        visitorsDeltaPct: 262 / 89,
        views7d: 963,
        viewsDeltaPct: 687 / 276,
      },
      zeroLink: {
        numerator: 139,
        denominator: 36,
        multiplier: 139 / 36,
      },
      relay: {
        dauToday: 204,
        dauDeltaPct: 0.2,
        dauPeak: 204,
        nodesOnline: 10,
        nodesTotal: 10,
        alertsCritical: 0,
        poolVersion: 'Pool v1.8.1',
      },
    },
  }
}

export function buildFixture6Voc(clock = new UtcClock()) {
  const items = [
    {
      externalId: 'voc_1',
      source: 'x',
      author: '@alice',
      title: 'Love the new Growth Cockpit',
      content: 'The cockpit resonance view is super fast and readable.',
      sentiment: 'positive',
      category: 'praise',
      status: 'new',
      priority: 'low',
      tags: ['speed', 'ui'],
      createdAt: clock.tsAt(-3, 12, 0),
    },
    {
      externalId: 'voc_2',
      source: 'github',
      author: 'bob-dev',
      title: 'Funnel window edge case',
      content: 'Repeated step-0 views should refresh the funnel timer window.',
      sentiment: 'negative',
      category: 'bug',
      status: 'triaged',
      priority: 'critical',
      tags: ['funnel', 'window'],
      createdAt: clock.tsAt(-2, 14, 0),
    },
    {
      externalId: 'voc_3',
      source: 'discord',
      author: 'carol#1024',
      title: 'MCP support request',
      content: 'Need remote Streamable HTTP MCP endpoint for our AI agents.',
      sentiment: 'neutral',
      category: 'feature',
      status: 'planned',
      priority: 'high',
      tags: ['mcp', 'api'],
      createdAt: clock.tsAt(-2, 16, 0),
    },
    {
      externalId: 'voc_4',
      source: 'appstore',
      author: 'ios_user_9',
      title: 'Clean mobile layout',
      content: 'Works nicely on mobile screens.',
      sentiment: 'positive',
      category: 'ux',
      status: 'resolved',
      priority: 'medium',
      tags: ['mobile', 'ui'],
      createdAt: clock.tsAt(-1, 10, 0),
    },
    {
      externalId: 'voc_5',
      source: 'wechat',
      author: 'dev_zhang',
      title: 'SQLite WAL tuning',
      content: 'Please expose retention pruning safeguards.',
      sentiment: 'negative',
      category: 'performance',
      status: 'new',
      priority: 'high',
      tags: ['sqlite'],
      createdAt: clock.tsAt(-1, 15, 0),
    },
    {
      externalId: 'voc_6',
      source: 'telegram',
      author: '@selfhoster',
      title: 'Self-host licensing question',
      content: 'Is single-node MIT self-hosting free for small teams?',
      sentiment: 'neutral',
      category: 'pricing',
      status: 'ignored',
      priority: 'low',
      tags: ['selfhost'],
      createdAt: clock.todayTs(4_000),
    },
  ]

  return {
    items,
    expected: {
      total: 6,
      bySentiment: { positive: 2, negative: 2, neutral: 2 },
      bySource: { x: 1, github: 1, discord: 1, appstore: 1, wechat: 1, telegram: 1 },
      byCategory: { praise: 1, bug: 1, feature: 1, ux: 1, performance: 1, pricing: 1 },
      byStatus: { new: 2, triaged: 1, planned: 1, resolved: 1, ignored: 1 },
      tagUiCount: 2,
      negCriticalCount: 1,
      queryCockpitCount: 1,
    },
  }
}
