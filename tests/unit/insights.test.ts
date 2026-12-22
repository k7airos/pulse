import { describe, expect, it } from 'vitest'
import { useSqlite } from '../../server/utils/db'
import { FINDING_TEXT } from '../../server/utils/insightText'
import { getAttribution } from '../../server/utils/store/attribution'
import { createFunnel } from '../../server/utils/store/funnels'
import { createGoal } from '../../server/utils/store/goals'
import { ingestChannelData } from '../../server/utils/store/channels'
import { buildInsights } from '../../server/utils/store/insights'
import { addDays } from '../../server/utils/tz'
import { useIsolatedPulseEnv } from '../helpers/testEnv'
import { addVisits, createTestSite, signupGoal } from '../helpers/visits'

const kinds = (r: ReturnType<typeof buildInsights>) => r.findings.map(f => `${f.kind}${f.segment ? `=${f.segment.value}` : ''}`)

describe('insights: what the diagnosis says about known traffic', () => {
  useIsolatedPulseEnv()

  it('points at the weak and strong sources, with numbers equal to the attribution report', async () => {
    const site = await createTestSite()
    const goal = signupGoal(site.id)
    addVisits(site.id, [
      { n: 600, converted: 24, referrer: 'https://www.google.com/', landing: '/guide' },
      { n: 400, converted: 16 },
      { n: 400, converted: 3, utm: 'utm_source=google&utm_medium=cpc&utm_campaign=generic', landing: '/ads' },
      { n: 150, converted: 21, utm: 'utm_source=newsletter&utm_medium=email&utm_campaign=weekly' },
      { n: 9, converted: 1, referrer: 'https://www.reddit.com/' },
    ])
    const r = buildInsights(site, { days: 28, lang: 'zh' })
    expect(r.goal?.id).toBe(goal.id)
    expect(r.totals).toMatchObject({ visitors: 1559, converted: 65, unlinked: 0 })

    // Each campaign is also a whole channel and one is a whole landing page: said once. The homepage
    // only looks strong because the newsletter links to it: not said at all.
    expect(kinds(r)).toEqual(['campaign_weak=google / cpc / generic', 'campaign_strong=newsletter / email / weekly', 'ai_none'])
    expect(r.acquisition.channels.find(c => c.value === 'paid')).toMatchObject({ label: '付费广告', visitors: 400, converted: 3, verdict: 'weak', need: 0 })

    // Nine visitors prove nothing, whatever their rate.
    const social = r.acquisition.channels.find(c => c.value === 'social')!
    expect(social.verdict).toBe('unknown')
    expect(social.need).toBeGreaterThan(50)

    const weak = r.findings.find(f => f.kind === 'campaign_weak')!
    expect(weak.confidence).toBe('high')
    expect(weak.evidence).toContain('近 28 天 400 个访客里有 3 个完成「Signup」，转化率 0.8%')
    expect(weak.action).toContain('/ads')
    expect(weak.impact).toBeGreaterThan(15)

    const attribution = getAttribution(site, { startDay: r.range.startDay, endDay: r.range.endDay, goalId: goal.id })
    for (const c of attribution.channels)
      expect(r.acquisition.channels.find(x => x.value === c.channel), c.channel).toMatchObject({ visitors: c.visitors, converted: c.convertingVisitors })
  })

  it('judges paid campaigns by what a conversion costs once spend is known', async () => {
    const site = await createTestSite()
    signupGoal(site.id)
    addVisits(site.id, [
      { n: 500, converted: 25 },
      { n: 300, converted: 24, utm: 'utm_source=google&utm_medium=cpc&utm_campaign=brand', landing: '/brand' },
      { n: 600, converted: 5, utm: 'utm_source=google&utm_medium=cpc&utm_campaign=q4/generic', landing: '/generic' },
      { n: 400, converted: 4, utm: 'utm_source=meta&utm_medium=cpc&utm_campaign=lookalike', landing: '/meta' },
    ])
    const { endDay } = buildInsights(site, {}).range
    const spend = (sourceKey: string, total: number) => ingestChannelData({
      scopeId: site.id, channel: 'ads', sourceKey, records: [0, 1, 2, 3].map(i => ({ day: addDays(endDay, -i * 5), metrics: { spend: total / 4 } })),
    })
    spend('Google/CPC/Brand', 1200)
    spend('google / cpc / q4/generic', 4000)
    spend('meta / cpc / lookalike', 100)
    spend('tiktok / cpc / typo', 300)

    const r = buildInsights(site, { lang: 'zh' })
    expect(r.acquisition.campaigns.map(c => [c.value, c.spend, c.costPer])).toEqual(expect.arrayContaining([
      ['google / cpc / brand', 1200, 50], ['google / cpc / q4/generic', 4000, 800], ['meta / cpc / lookalike', 100, 25],
    ]))
    // `lookalike` is the cheapest, but on four conversions: the money goes to the cheapest proven one.
    expect(r.findings.find(f => f.kind === 'budget_shift')?.title).toBe('把「google / cpc / q4/generic」的预算挪一部分到「google / cpc / brand」')

    addVisits(site.id, [{ n: 200, converted: 6, utm: 'utm_source=meta&utm_medium=cpc&utm_campaign=lookalike', landing: '/meta' }])
    const r2 = buildInsights(site, { lang: 'zh' })
    expect(r2.findings.find(f => f.kind === 'budget_shift')).toMatchObject({
      title: '把「google / cpc / q4/generic」的预算挪一部分到「meta / cpc / lookalike」',
      evidence: '近 28 天前者花了 4,000，换来 5 个转化，每个 800；后者花了 100，换来 10 个，每个 10。',
    })
    // A low conversion rate at a low cost is not a reason to cut.
    expect(r2.findings.find(f => f.kind === 'campaign_weak' && f.segment?.value.startsWith('meta'))?.action ?? '先别砍').toContain('先别砍')
    expect(kinds(r2)).toContain('spend_unmatched=tiktok / cpc / typo')
  })

  it('blames the page when several campaigns fail on it, and the phone when it is one of three devices', async () => {
    const site = await createTestSite()
    signupGoal(site.id)
    addVisits(site.id, [
      ...['a', 'b', 'c'].map(c => ({ n: 150, converted: 1, utm: `utm_source=google&utm_medium=cpc&utm_campaign=${c}`, landing: '/promo' })),
      { n: 300, converted: 24, utm: 'utm_source=google&utm_medium=cpc&utm_campaign=d', landing: '/tour' },
      { n: 600, converted: 48 },
    ])
    expect(kinds(buildInsights(site, {}))).toEqual(['landing_weak=/promo', 'ai_none'])

    const devices = await createTestSite('Devices', 'devices.example')
    signupGoal(devices.id)
    addVisits(devices.id, [
      { n: 600, converted: 60, device: 'desktop' }, { n: 600, converted: 18, device: 'mobile' }, { n: 30, converted: 2, device: 'tablet' },
    ])
    expect(kinds(buildInsights(devices, {}))).toEqual(['device_weak=mobile', 'ai_none'])
  })

  it('finds a broken browser without also blaming the device or its neighbours', async () => {
    const site = await createTestSite()
    signupGoal(site.id)
    addVisits(site.id, [
      { n: 500, converted: 40, device: 'mobile', browser: 'Chrome' },
      { n: 300, converted: 2, device: 'mobile', browser: 'Safari' },
      { n: 500, converted: 30, device: 'desktop', browser: 'Chrome' },
      { n: 300, converted: 20, device: 'desktop', browser: 'Safari' },
    ])
    expect(kinds(buildInsights(site, {}))).toEqual(['browser_weak=mobile/Safari', 'ai_none'])
  })

  it('separates AI assistants, names the pages they cite and the ones they skip', async () => {
    const site = await createTestSite()
    signupGoal(site.id)
    addVisits(site.id, [
      { n: 300, converted: 12, referrer: 'https://www.google.com/', landing: '/compare' },
      { n: 300, converted: 12, referrer: 'https://www.google.com/', landing: '/faq' },
      { n: 40, converted: 2, referrer: 'https://chatgpt.com/', landing: '/compare' },
      { n: 20, converted: 1, utm: 'utm_source=perplexity', landing: '/compare' },
    ])
    const r = buildInsights(site, { lang: 'zh' })
    expect(r.ai.engines.map(e => [e.label, e.visitors])).toEqual([['ChatGPT', 40], ['Perplexity', 20]])
    expect(r.findings.find(f => f.kind === 'ai_pages')?.data).toMatchObject({ pages: [{ path: '/compare', visitors: 60 }] })
    expect(r.findings.find(f => f.kind === 'ai_gap')?.data).toEqual({ pages: [{ path: '/faq', searchVisitors: 300 }] })
    expect(kinds(r)).not.toContain('ai_none')
  })

  it('names the one referring site that converts badly instead of blaming all of them', async () => {
    const site = await createTestSite()
    signupGoal(site.id)
    addVisits(site.id, [
      { n: 600, converted: 60, referrer: 'https://www.google.com/' },
      { n: 600, converted: 60 },
      { n: 300, converted: 2, referrer: 'https://news.ycombinator.com/' },
      { n: 200, converted: 20, referrer: 'https://github.com/' },
    ])
    const found = kinds(buildInsights(site, {}))
    expect(found).toContain('referrer_weak=news.ycombinator.com')
    expect(found).not.toContain('channel_weak=referral')
  })

  it('does not ask for the homepage to be cited by AI, however much search it gets', async () => {
    const site = await createTestSite()
    signupGoal(site.id)
    addVisits(site.id, [
      { n: 500, converted: 20, referrer: 'https://www.google.com/', landing: '/' },
      { n: 300, converted: 12, referrer: 'https://www.google.com/', landing: '/faq' },
      { n: 60, converted: 3, referrer: 'https://chatgpt.com/', landing: '/compare' },
    ])
    expect(buildInsights(site, {}).findings.find(f => f.kind === 'ai_gap')?.data).toEqual({ pages: [{ path: '/faq', searchVisitors: 300 }] })
  })

  it('promises no more from a budget shift than the cheaper campaign has shown it can take', async () => {
    const site = await createTestSite()
    signupGoal(site.id)
    addVisits(site.id, [
      { n: 500, converted: 5, utm: 'utm_source=meta&utm_medium=cpc&utm_campaign=big' },
      { n: 100, converted: 20, utm: 'utm_source=google&utm_medium=cpc&utm_campaign=tiny' },
    ])
    const { endDay } = buildInsights(site, {}).range
    for (const [sourceKey, spend] of [['meta / cpc / big', 5000], ['google / cpc / tiny', 100]] as const)
      ingestChannelData({ scopeId: site.id, channel: 'ads', sourceKey, records: [{ day: endDay, metrics: { spend } }] })
    // Half of 5,000 at 5 each would be 500 conversions; doubling a campaign that brought 20 is worth 20.
    expect(buildInsights(site, {}).findings.find(f => f.kind === 'budget_shift')?.impact).toBe(20)
  })

  it('reports search movement only when there is a full previous period', async () => {
    const site = await createTestSite()
    signupGoal(site.id)
    const google = 'https://www.google.com/'
    addVisits(site.id, [
      { n: 200, converted: 10, referrer: google, landing: '/old-guide', from: 28, to: 54 },
      { n: 80, converted: 4, referrer: google, landing: '/old-guide' },
      { n: 100, converted: 5, referrer: google, landing: '/steady', from: 28, to: 54 },
      { n: 105, converted: 5, referrer: google, landing: '/steady' },
      { n: 40, converted: 2, referrer: google, landing: '/rising', from: 28, to: 54 },
      { n: 120, converted: 6, referrer: google, landing: '/rising' },
    ])
    // Tracking started a day into the previous period: comparing would invent growth.
    expect(buildInsights(site, {}).previous).toBeNull()

    addVisits(site.id, [{ n: 1, from: 55, to: 55 }])
    const r = buildInsights(site, {})
    expect(r.previous).not.toBeNull()
    expect(kinds(r).filter(k => k.startsWith('search_page'))).toEqual(['search_page_down=/old-guide', 'search_page_up=/rising'])
  })

  it('keeps backend conversions out of the comparison instead of making every source look bad', async () => {
    const site = await createTestSite()
    signupGoal(site.id)
    addVisits(site.id, [
      { n: 300, converted: 15, referrer: 'https://www.google.com/' },
      { n: 300, converted: 14 },
    ])
    const db = useSqlite()
    const day = buildInsights(site, {}).range.endDay
    const known = db.prepare('SELECT visitor_id AS v FROM events WHERE website_id = ? AND visitor_id NOT IN (SELECT visitor_id FROM events WHERE name = \'signup\') LIMIT 1').get(site.id) as { v: string }
    const backend = db.prepare(`INSERT INTO events (id, website_id, type, name, visitor_id, session_id, ts, day, channel) VALUES (?, ?, 'event', 'signup', ?, ?, ?, ?, 'direct')`)
    backend.run('b-known', site.id, known.v, null, Date.now(), day)
    // Half of them invent a session of their own, as a server SDK would.
    for (let i = 0; i < 40; i++)
      backend.run(`b-${i}`, site.id, null, i % 2 ? `backend-${i}` : null, Date.now(), day)

    const r = buildInsights(site, {})
    expect(r.totals).toMatchObject({ visitors: 600, converted: 30, unlinked: 40 })
    expect(kinds(r)).toEqual(expect.arrayContaining(['unlinked']))
    expect(kinds(r).some(k => /weak|strong/.test(k))).toBe(false)
  })

  it('explains what is missing before judging anything', async () => {
    const site = await createTestSite()
    expect(kinds(buildInsights(site, {}))).toEqual(['no_data'])

    addVisits(site.id, [{ n: 60, converted: 6, landing: '/pricing' }])
    const noGoal = buildInsights(site, {})
    expect(noGoal.findings[0]).toMatchObject({ kind: 'no_goal', area: 'data' })
    expect(noGoal.goalCandidates[0]).toEqual({ type: 'event', value: 'signup', visitors: 6 })

    signupGoal(site.id)
    expect(buildInsights(site, {}).findings[0]).toMatchObject({ kind: 'low_sample', area: 'data' })
  })

  it('prefers a real action over a page visit as the goal, and accepts another one', async () => {
    const site = await createTestSite()
    const page = createGoal(site.id, { name: 'Pricing', type: 'path', value: '/pricing' })
    const signup = signupGoal(site.id)
    addVisits(site.id, [{ n: 100, converted: 5, then: ['/pricing'] }])
    expect(buildInsights(site, {}).goal?.id).toBe(signup.id)
    expect(buildInsights(site, { goalId: page.id })).toMatchObject({ goal: { id: page.id }, totals: { converted: 100 } })
    expect(() => buildInsights(site, { goalId: 'goal_nope' })).toThrow()
  })

  it('names the funnel step that loses most people and the page they leave from', async () => {
    const site = await createTestSite()
    signupGoal(site.id)
    createFunnel(site.id, { name: 'Buy', steps: [{ type: 'path', value: '/' }, { type: 'path', value: '/pricing' }, { type: 'event', value: 'signup' }], windowMinutes: 60 })
    addVisits(site.id, [
      { n: 60, converted: 0, then: ['/docs', '/about', '/blog'] },
      { n: 240, converted: 20, then: ['/docs', '/pricing'] },
    ])
    const r = buildInsights(site, {})
    expect(r.findings.find(f => f.kind === 'funnel_step')?.data).toMatchObject({ funnel: 'Buy', step: 3, from: { value: '/pricing', visitors: 240 }, to: { visitors: 20 } })
    expect(r.findings.find(f => f.kind === 'exit_page')?.data).toMatchObject({ path: '/pricing', seen: 220, left: 220 })
    expect(r.conversion.journey).toEqual({ visitors: 300, engaged: 300, converted: 20 })
  })

  it('stays quiet about random traffic', async () => {
    // Same conversion rate everywhere: whatever gets reported here is a false alarm.
    let state = 7
    const random = () => (state = (state * 48271) % 2147483647) / 2147483647
    const pick = <T>(xs: T[]) => xs[Math.floor(random() * xs.length)]!
    const runs = 40
    let alarms = 0
    for (let i = 0; i < runs; i++) {
      const site = await createTestSite(`Noise ${i}`, `n${i}.example`)
      signupGoal(site.id)
      addVisits(site.id, Array.from({ length: 1500 }, () => ({
        n: 1,
        converted: Number(random() < 0.05),
        referrer: pick(['', 'https://www.google.com/', 'https://x.com/', 'https://chatgpt.com/', 'https://blog.example/']),
        utm: pick(['', '', 'utm_source=meta&utm_medium=cpc&utm_campaign=a', 'utm_source=meta&utm_medium=cpc&utm_campaign=b', 'utm_source=mail&utm_medium=email']),
        landing: `/p${Math.floor(random() ** 2 * 40)}`,
        device: pick(['desktop', 'mobile']),
        browser: pick(['Chrome', 'Safari', 'Edge']),
        country: pick(['US', 'CN', 'DE', 'JP', 'GB', 'FR']),
      })))
      alarms += Number(buildInsights(site, {}).findings.some(f => f.confidence === 'high' && /_(weak|strong|down|up)$/.test(f.kind)))
    }
    expect(alarms / runs).toBeLessThanOrEqual(0.15)
  })

  it('has the same findings worded in both languages, without leftovers', () => {
    expect(Object.keys(FINDING_TEXT.en).sort()).toEqual(Object.keys(FINDING_TEXT.zh).sort())
  })
})
