import { describe, expect, it } from 'vitest'
import { websites } from '../../server/database/schema'
import { decryptWebhookSecret, encryptWebhookSecret } from '../../server/utils/auth/webhookSecret'
import { resetDbForTest, useDb, useSqlite } from '../../server/utils/db'
import { newId, newPublicId } from '../../server/utils/ids'
import { computeZeroLink, getAttribution } from '../../server/utils/store/attribution'
import { parseChannelCsv } from '../../server/utils/store/channels'
import { getBreakdown, ingestEvent } from '../../server/utils/store/events'
import { createExperiment, upsertExperimentMetrics } from '../../server/utils/store/experiments'
import { createFunnel, runFunnel } from '../../server/utils/store/funnels'
import { deleteSite, rebuildAggregates } from '../../server/utils/store/maintenance'
import { upsertVocItems } from '../../server/utils/store/voc'
import { isValidDay, tzDayKey } from '../../server/utils/tz'
import { useIsolatedPulseEnv } from '../helpers/testEnv'

useIsolatedPulseEnv()

describe('M2 Unit Tests: Cohorts, Maintenance, Funnel Engine, Zero-Link, CSV & Webhook Crypto', () => {
  it('updates visitor_cohorts only when an earlier timestamp arrives out of order', async () => {
    const db = useDb()
    const sqlite = useSqlite()
    const siteId = newId('site')
    await db.insert(websites).values({
      id: siteId,
      name: 'CohortSite',
      domain: 'cohort.example',
      publicId: newPublicId(),
      timezone: 'UTC',
      createdAt: Date.now(),
    })

    const site = { id: siteId, domain: 'cohort.example', timezone: 'UTC' }
    const now = Date.now()
    const tLater = now - 2 * 86_400_000
    const tEarlier = now - 5 * 86_400_000
    const tNewest = now - 1 * 86_400_000

    await ingestEvent({
      website: site,
      type: 'pageview',
      path: '/later',
      visitorId: 'vis_ooo',
      sessionId: 's_later',
      ts: tLater,
    })
    await ingestEvent({
      website: site,
      type: 'pageview',
      path: '/earlier',
      url: 'https://cohort.example/earlier?utm_source=x&utm_medium=social&utm_campaign=launch',
      referrer: 'https://t.co/xyz',
      visitorId: 'vis_ooo',
      sessionId: 's_earlier',
      ts: tEarlier,
    })
    await ingestEvent({
      website: site,
      type: 'pageview',
      path: '/newest',
      visitorId: 'vis_ooo',
      sessionId: 's_newest',
      ts: tNewest,
    })

    const row = sqlite.prepare(`
      SELECT first_seen_at AS firstSeenAt, first_day AS firstDay, first_channel AS firstChannel,
             first_utm_source AS firstUtmSource, first_utm_campaign AS firstUtmCampaign
      FROM visitor_cohorts WHERE website_id = ? AND visitor_id = ?
    `).get(siteId, 'vis_ooo') as {
      firstSeenAt: number
      firstDay: string
      firstChannel: string
      firstUtmSource: string
      firstUtmCampaign: string
    }

    expect(row.firstSeenAt).toBe(tEarlier)
    expect(row.firstDay).toBe(tzDayKey(tEarlier, 'UTC'))
    expect(row.firstChannel).toBe('social')
    expect(row.firstUtmSource).toBe('x')
    expect(row.firstUtmCampaign).toBe('launch')
  })

  it('backfills visitor_cohorts idempotently when migrating a pre-M2 database', async () => {
    const db = useDb()
    const sqlite = useSqlite()
    const siteId = newId('site')
    await db.insert(websites).values({
      id: siteId,
      name: 'LegacySite',
      domain: null,
      publicId: newPublicId(),
      timezone: 'UTC',
      createdAt: Date.now(),
    })

    const ts1 = Date.now() - 4 * 86_400_000
    const ts2 = Date.now() - 2 * 86_400_000
    const day1 = tzDayKey(ts1, 'UTC')
    const day2 = tzDayKey(ts2, 'UTC')

    sqlite.prepare(`
      INSERT INTO events (id, website_id, type, path, visitor_id, ts, day, channel)
      VALUES (?, ?, 'pageview', '/first', 'v_leg', ?, ?, 'organic_search'),
             (?, ?, 'pageview', '/second', 'v_leg', ?, ?, 'direct')
    `).run(newId('ev'), siteId, ts1, day1, newId('ev'), siteId, ts2, day2)

    sqlite.prepare('DELETE FROM visitor_cohorts').run()
    sqlite.prepare('DELETE FROM system_meta WHERE key = ?').run('visitor_cohorts_backfilled')

    resetDbForTest()
    useDb()
    const sqlite2 = useSqlite()

    const vc = sqlite2.prepare('SELECT first_seen_at AS ts, first_day AS day, first_channel AS ch FROM visitor_cohorts WHERE website_id = ? AND visitor_id = ?')
      .get(siteId, 'v_leg') as { ts: number, day: string, ch: string }
    expect(vc.ts).toBe(ts1)
    expect(vc.day).toBe(day1)
    expect(vc.ch).toBe('organic_search')
  })

  it('re-buckets visitor_cohorts.first_day on rebuildAggregates and cleans up site data on deleteSite', async () => {
    const db = useDb()
    const sqlite = useSqlite()
    const siteId = newId('site')
    await db.insert(websites).values({
      id: siteId,
      name: 'TzSite',
      domain: 'tz.example',
      publicId: newPublicId(),
      timezone: 'UTC',
      createdAt: Date.now(),
    })

    // 16:30 UTC -> next calendar day in Asia/Shanghai (00:30 UTC+8)
    const d = new Date()
    d.setUTCDate(d.getUTCDate() - 2)
    d.setUTCHours(16, 30, 0, 0)
    const ts = d.getTime()

    await ingestEvent({
      website: { id: siteId, domain: 'tz.example', timezone: 'UTC' },
      type: 'pageview',
      path: '/',
      visitorId: 'v_tz',
      sessionId: 's_tz',
      ts,
    })

    expect(tzDayKey(ts, 'UTC')).not.toBe(tzDayKey(ts, 'Asia/Shanghai'))
    rebuildAggregates(siteId, 'UTC', 'Asia/Shanghai')

    const vc = sqlite.prepare('SELECT first_day AS d FROM visitor_cohorts WHERE website_id = ? AND visitor_id = ?')
      .get(siteId, 'v_tz') as { d: string }
    expect(vc.d).toBe(tzDayKey(ts, 'Asia/Shanghai'))

    const siteExp = createExperiment({
      scopeId: siteId,
      name: 'SiteExp',
      variants: ['control', 'treatment'],
    })
    upsertExperimentMetrics(siteExp, [{ day: vc.d, variant: 'control', exposures: 10, conversions: 1 }])
    upsertVocItems([{ scopeId: siteId, source: 'x', content: 'Site feedback' }])

    const globalExp = createExperiment({
      scopeId: '__global__',
      name: 'GlobalExp',
      variants: ['control', 'treatment'],
    })

    deleteSite(siteId)
    expect((sqlite.prepare('SELECT COUNT(*) AS c FROM visitor_cohorts WHERE website_id = ?').get(siteId) as { c: number }).c).toBe(0)
    expect((sqlite.prepare('SELECT COUNT(*) AS c FROM experiments WHERE scope_id = ?').get(siteId) as { c: number }).c).toBe(0)
    expect((sqlite.prepare('SELECT COUNT(*) AS c FROM experiment_metrics WHERE experiment_id = ?').get(siteExp.id) as { c: number }).c).toBe(0)
    expect((sqlite.prepare('SELECT COUNT(*) AS c FROM voc_feedback WHERE scope_id = ?').get(siteId) as { c: number }).c).toBe(0)
    expect((sqlite.prepare('SELECT COUNT(*) AS c FROM experiments WHERE id = ?').get(globalExp.id) as { c: number }).c).toBe(1)
  })

  it('runFunnel refreshes lastTs on repeated step-0 and checks inclusive windowMinutes boundary', async () => {
    const db = useDb()
    const siteId = newId('site')
    await db.insert(websites).values({
      id: siteId,
      name: 'FunUnit',
      domain: null,
      publicId: newPublicId(),
      timezone: 'UTC',
      createdAt: Date.now(),
    })

    const baseTs = Date.now() - 2 * 86_400_000
    const site = { id: siteId, domain: null, timezone: 'UTC' }
    const day = tzDayKey(baseTs, 'UTC')

    // Visitor 1: repeated step-0 at +25m refreshes lastTs so +40m reaches step 1 within 30m window
    await ingestEvent({ website: site, type: 'pageview', path: '/a', visitorId: 'v1', ts: baseTs })
    await ingestEvent({ website: site, type: 'pageview', path: '/a', visitorId: 'v1', ts: baseTs + 25 * 60_000 })
    await ingestEvent({ website: site, type: 'pageview', path: '/b', visitorId: 'v1', ts: baseTs + 40 * 60_000 })

    // Visitor 2: exact 30m boundary -> passes
    await ingestEvent({ website: site, type: 'pageview', path: '/a', visitorId: 'v2', ts: baseTs })
    await ingestEvent({ website: site, type: 'pageview', path: '/b', visitorId: 'v2', ts: baseTs + 30 * 60_000 })

    // Visitor 3: 30m + 1ms -> fails
    await ingestEvent({ website: site, type: 'pageview', path: '/a', visitorId: 'v3', ts: baseTs })
    await ingestEvent({ website: site, type: 'pageview', path: '/b', visitorId: 'v3', ts: baseTs + 30 * 60_000 + 1 })

    const funnel = createFunnel(siteId, {
      name: 'Test',
      steps: [{ type: 'path', value: '/a' }, { type: 'path', value: '/b' }],
      windowMinutes: 30,
    })

    const res = runFunnel(siteId, funnel, day, day, {})
    expect(res.steps.map(s => s.visitors)).toEqual([3, 2])
  })

  it('zeroLink returns null on 0 denominator, 0 on 0 numerator, and classifies domainless GitHub referrers', async () => {
    const db = useDb()
    const siteId = newId('site')
    await db.insert(websites).values({
      id: siteId,
      name: 'ZlSite',
      domain: null,
      publicId: newPublicId(),
      timezone: 'UTC',
      createdAt: Date.now(),
    })

    const ts = Date.now() - 86_400_000
    const day = tzDayKey(ts, 'UTC')
    const site = { id: siteId, domain: null, timezone: 'UTC' }

    await ingestEvent({ website: site, type: 'pageview', path: '/', visitorId: 'z1', sessionId: 'zs1', ts })
    const resNull = computeZeroLink({ scopeId: siteId, domain: null, startDay: day, endDay: day, source: 'site' })
    expect(resNull.numerator).toBe(1)
    expect(resNull.denominator).toBe(0)
    expect(resNull.multiplier).toBeNull()

    const site2Id = newId('site')
    await db.insert(websites).values({
      id: site2Id,
      name: 'ZlZero',
      domain: null,
      publicId: newPublicId(),
      timezone: 'UTC',
      createdAt: Date.now(),
    })
    await ingestEvent({
      website: { id: site2Id, domain: null, timezone: 'UTC' },
      type: 'pageview',
      path: '/',
      referrer: 'https://t.co/abc',
      visitorId: 'z2',
      sessionId: 'zs2',
      ts,
    })
    const resZero = computeZeroLink({ scopeId: site2Id, domain: null, startDay: day, endDay: day, source: 'site' })
    expect(resZero.numerator).toBe(0)
    expect(resZero.denominator).toBe(1)
    expect(resZero.multiplier).toBe(0)
  })

  it('encrypts/decrypts webhook secrets with AES-256-GCM and parses RFC-4180 CSV strictly', () => {
    const enc1 = encryptWebhookSecret('whsec_secret_12345')
    const enc2 = encryptWebhookSecret('whsec_secret_12345')
    expect(enc1).toMatch(/^v1:[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/)
    expect(enc1).not.toBe(enc2) // random IV per encryption
    expect(decryptWebhookSecret(enc1)).toBe('whsec_secret_12345')

    const parsed = parseChannelCsv('\uFEFFday,downloads,impressions,notes\r\n2026-01-10,"1,250",4000,"note, ""ok"""\r\n')
    expect(parsed).toEqual([
      {
        day: '2026-01-10',
        metrics: {
          downloads: 1250,
          impressions: 4000,
          notes: 'note, "ok"',
        },
      },
    ])

    expect(() => parseChannelCsv('date,downloads\n2026-01-10,10')).toThrow()
    expect(() => parseChannelCsv('day,downloads\n2026-02-30,10')).toThrow()
  })

  it('batches >500 converting visitors in getAttribution first_touch and last_non_direct models', async () => {
    const db = useDb()
    const sqlite = useSqlite()
    const siteId = newId('site')
    await db.insert(websites).values({
      id: siteId,
      name: 'BatchAttrSite',
      domain: 'batch.example',
      publicId: newPublicId(),
      timezone: 'UTC',
      createdAt: Date.now(),
    })

    const goalId = newId('goal')
    sqlite.prepare(`INSERT INTO goals (id, website_id, name, type, value, created_at) VALUES (?, ?, 'Buy', 'event', 'buy', ?)`)
      .run(goalId, siteId, Date.now())

    const baseTs = Date.now() - 86_400_000
    const day = tzDayKey(baseTs, 'UTC')
    const insertEv = sqlite.prepare(`
      INSERT INTO events (id, website_id, type, name, path, visitor_id, session_id, ts, day, channel)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const insertVc = sqlite.prepare(`
      INSERT INTO visitor_cohorts (id, website_id, visitor_id, first_seen_at, first_day, first_channel)
      VALUES (?, ?, ?, ?, ?, ?)
    `)

    sqlite.transaction(() => {
      for (let i = 0; i < 1100; i++) {
        const vid = `bv_${i}`
        const firstCh = i % 2 === 0 ? 'social' : 'organic_search'
        insertVc.run(newId('vc'), siteId, vid, baseTs + i, day, firstCh)
        insertEv.run(newId('ev'), siteId, 'pageview', null, '/', vid, `s_${i}_1`, baseTs + i, day, firstCh)
        insertEv.run(newId('ev'), siteId, 'event', 'buy', '/checkout', vid, `s_${i}_2`, baseTs + 10_000 + i, day, 'direct')
      }
    })()

    const site = { id: siteId, domain: 'batch.example' }
    const firstTouch = getAttribution(site, { startDay: day, endDay: day, model: 'first_touch', goalId })
    const ftMap = Object.fromEntries(firstTouch.channels.map(c => [c.channel, c.conversions]))
    expect(ftMap.social).toBe(550)
    expect(ftMap.organic_search).toBe(550)

    const lastNonDirect = getAttribution(site, { startDay: day, endDay: day, model: 'last_non_direct', goalId })
    const lndMap = Object.fromEntries(lastNonDirect.channels.map(c => [c.channel, c.conversions]))
    expect(lndMap.social).toBe(550)
    expect(lndMap.organic_search).toBe(550)
  })

  it('Tier 5: isValidDay rejects rollover dates, parseChannelCsv blocks prototype-pollution headers, and getBreakdown(channel) aligns internal referrers with direct', async () => {
    expect(isValidDay('2026-02-28')).toBe(true)
    expect(isValidDay('2024-02-29')).toBe(true)
    expect(isValidDay('2026-02-29')).toBe(false)
    expect(isValidDay('2026-02-30')).toBe(false)
    expect(isValidDay('2026-04-31')).toBe(false)
    expect(isValidDay('2026-13-01')).toBe(false)

    for (const badCol of ['__proto__', 'constructor', 'prototype']) {
      expect(() => parseChannelCsv(`day,${badCol},downloads\n2026-01-10,1,20`)).toThrow()
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()

    const db = useDb()
    const siteId = newId('site')
    await db.insert(websites).values({
      id: siteId,
      name: 'InternalRefSite',
      domain: 'b.example',
      publicId: newPublicId(),
      timezone: 'UTC',
      createdAt: Date.now(),
    })

    const ts = Date.now() - 86_400_000
    const day = tzDayKey(ts, 'UTC')
    await ingestEvent({
      website: { id: siteId, domain: 'b.example', timezone: 'UTC' },
      type: 'pageview',
      path: '/next',
      referrer: 'https://b.example/home',
      visitorId: 'int_v1',
      sessionId: 'int_s1',
      ts,
    })

    const bd = getBreakdown(siteId, 'channel', day, day, {})
    expect(bd).toEqual([{ x: 'direct', count: 1, visitors: 1 }])

    const attr = getAttribution({ id: siteId, domain: 'b.example' }, { startDay: day, endDay: day })
    expect(attr.channels.find(c => c.channel === 'direct')?.pageviews).toBe(1)

    const filteredDirect = getBreakdown(siteId, 'path', day, day, { channel: 'direct' })
    expect(filteredDirect).toEqual([{ x: '/next', count: 1, visitors: 1 }])
  })
})
