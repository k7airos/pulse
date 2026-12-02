import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { UtcClock, buildFixture5Cockpit, buildFixture6Voc } from './fixtures'
import { hmacSha256, startPulseServer, type PulseClient, type PulseServer } from './harness'

describe('Area 5: External Channels, VOC Feedback & Growth Cockpit API (F17, F18)', () => {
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
  it('T1-CH-01: creates connectors for all 5 channels and idempotently upserts duplicate (channel, sourceKey, day)', async () => {
    const channels = [
      { channel: 'appstore', name: 'App Store Connect', sourceKey: 'app.pulse.idem', lagDays: 2 },
      { channel: 'github', name: 'GitHub Repo', sourceKey: 'k7airos/pulse-idem' },
      { channel: 'relay', name: 'Relay Pool', sourceKey: 'pool-idem' },
      { channel: 'x', name: 'X Account', sourceKey: '@pulse_idem' },
      { channel: 'custom', name: 'Custom Feed', sourceKey: 'custom-idem' },
    ]
    for (const c of channels) {
      const res = await admin.post('/v1/channels/connectors', c)
      expect([200, 201]).toContain(res.status)
    }

    const listRes = await admin.get('/v1/channels')
    expect(listRes.status).toBe(200)
    expect((listRes.data.connectors as any[]).length).toBeGreaterThanOrEqual(5)

    const day = clock.dayKey(-2)
    // Post same (channel, sourceKey, day) twice — second overwrites/upserts, never doubles
    const r1 = await admin.post('/v1/channels/ingest', {
      channel: 'appstore',
      sourceKey: 'app.pulse.idem',
      mode: 'daily',
      day,
      metrics: { downloads: 100, impressions: 1000 },
    })
    expect([200, 202]).toContain(r1.status)

    const r2 = await admin.post('/v1/channels/ingest', {
      channel: 'appstore',
      sourceKey: 'app.pulse.idem',
      mode: 'daily',
      day,
      metrics: { downloads: 120, impressions: 1500 },
    })
    expect([200, 202]).toContain(r2.status)

    const metricsRes = await admin.get(`/v1/channels/metrics?channel=appstore&sourceKey=app.pulse.idem&startDay=${day}&endDay=${day}`)
    expect(metricsRes.status).toBe(200)
    const rows = (metricsRes.data.records ?? metricsRes.data.metrics ?? metricsRes.data.daily) as any[]
    expect(rows).toHaveLength(1)
    expect(rows[0].metrics.downloads).toBe(120)
    expect(rows[0].metrics.impressions).toBe(1500)
  })

  it('T1-CH-02: bulk JSON and CSV import via POST /v1/channels/import persists metrics cleanly', async () => {
    const d1 = clock.dayKey(-4)
    const d2 = clock.dayKey(-3)

    const jsonImp = await admin.post('/v1/channels/import', {
      format: 'json',
      channel: 'github',
      sourceKey: 'k7airos/import-json',
      data: [
        { day: d1, metrics: { stars: 10, forks: 2, uniqueVisitors: 25, views: 70 } },
        { day: d2, metrics: { stars: 12, forks: 3, uniqueVisitors: 30, views: 85 } },
      ],
    })
    expect([200, 202]).toContain(jsonImp.status)

    const csvData = [
      'day,downloads,impressions',
      `${d1},40,900`,
      `${d2},55,1200`,
    ].join('\n')

    const csvImp = await admin.post('/v1/channels/import', {
      format: 'csv',
      channel: 'appstore',
      sourceKey: 'app.pulse.csv',
      data: csvData,
    })
    expect([200, 202]).toContain(csvImp.status)

    const ghMetrics = await admin.get(`/v1/channels/metrics?channel=github&sourceKey=k7airos/import-json&startDay=${d1}&endDay=${d2}`)
    expect(ghMetrics.status).toBe(200)
    const ghRows = (ghMetrics.data.records ?? ghMetrics.data.metrics ?? ghMetrics.data.daily) as any[]
    expect(ghRows).toHaveLength(2)

    const ascMetrics = await admin.get(`/v1/channels/metrics?channel=appstore&sourceKey=app.pulse.csv&startDay=${d1}&endDay=${d2}`)
    expect(ascMetrics.status).toBe(200)
    const ascRows = (ascMetrics.data.records ?? ascMetrics.data.metrics ?? ascMetrics.data.daily) as any[]
    expect(ascRows).toHaveLength(2)
    expect(ascRows.reduce((s, r) => s + Number(r.metrics.downloads), 0)).toBe(95)
  })

  it('T1-CH-03: HMAC-SHA256 webhook accepts valid x-pulse-signature, rejects tampered signature, and supports API key auth', async () => {
    const secret = 'webhook_super_secret_2026'
    const conn = await admin.post('/v1/channels/connectors', {
      channel: 'relay',
      name: 'Relay Webhook',
      sourceKey: 'relay-wh-pool',
      webhookSecret: secret,
    })
    expect([200, 201]).toContain(conn.status)

    const payloadObj = {
      sourceKey: 'relay-wh-pool',
      mode: 'daily',
      day: clock.dayKey(-1),
      metrics: { dauDedup: 88, dauPeak: 95 },
    }
    const rawPayload = JSON.stringify(payloadObj)
    const validSig = hmacSha256(secret, rawPayload)

    const okRes = await srv.client().post('/v1/channels/webhook/relay', undefined, {
      rawBody: rawPayload,
      headers: { 'x-pulse-signature': validSig },
    })
    expect([200, 202]).toContain(okRes.status)

    const badRes = await srv.client().post('/v1/channels/webhook/relay', undefined, {
      rawBody: rawPayload,
      headers: { 'x-pulse-signature': '0000000000000000000000000000000000000000000000000000000000000000' },
    })
    expect([401, 403]).toContain(badRes.status)

    const keyRes = await admin.post('/v1/channels/webhook/relay', {
      sourceKey: 'relay-wh-pool',
      mode: 'daily',
      day: clock.dayKey(0),
      metrics: { dauDedup: 99, dauPeak: 99 },
    })
    expect([200, 202]).toContain(keyRes.status)
  })

  it('T1-CH-04: GET /v1/cockpit?days=7 against Fixture 5 matches all 4 KPIs, lagDays=2, status strip, and charts', async () => {
    const isolated = await startPulseServer()
    try {
      const isoAdmin = isolated.adminClient()
      const f5 = buildFixture5Cockpit(clock)

      await isoAdmin.post('/v1/channels/connectors', {
        channel: 'appstore',
        name: 'App Store',
        sourceKey: 'app.pulse.demo',
        lagDays: 2,
      })
      await isoAdmin.post('/v1/channels/connectors', {
        channel: 'github',
        name: 'GitHub',
        sourceKey: 'k7airos/pulse',
      })
      await isoAdmin.post('/v1/channels/connectors', {
        channel: 'relay',
        name: 'Relay Global',
        sourceKey: 'global-pool',
      })

      await isoAdmin.post('/v1/channels/ingest', {
        channel: 'appstore',
        sourceKey: 'app.pulse.demo',
        mode: 'daily',
        lagDays: 2,
        records: f5.appstoreRecords,
      })
      await isoAdmin.post('/v1/channels/ingest', {
        channel: 'github',
        sourceKey: 'k7airos/pulse',
        mode: 'daily',
        records: f5.githubRecords,
      })
      await isoAdmin.post('/v1/channels/ingest', {
        channel: 'relay',
        sourceKey: 'global-pool',
        mode: 'daily',
        records: f5.relayDaily,
      })
      await isoAdmin.post('/v1/channels/ingest', {
        channel: 'relay',
        sourceKey: 'global-pool',
        mode: 'snapshot',
        snapshot: f5.relaySnapshot,
      })

      const cockpit = await isoAdmin.get(`/v1/cockpit?days=7&endDay=${clock.dayKey(0)}`)
      expect(cockpit.status).toBe(200)
      const d = cockpit.data

      expect(d.header.nodesOnline).toBe(f5.expected.relay.nodesOnline)
      expect(d.header.nodesTotal).toBe(f5.expected.relay.nodesTotal)
      expect(d.header.criticalAlerts).toBe(f5.expected.relay.alertsCritical)
      expect(d.header.poolVersion).toBe(f5.expected.relay.poolVersion)

      expect(d.kpis.appstore.downloads).toBe(f5.expected.appstore.downloads)
      expect(d.kpis.appstore.impressions).toBe(f5.expected.appstore.impressions)
      expect(d.kpis.appstore.lagDays).toBe(2)
      expect(d.kpis.appstore.downloadsDeltaPct).toBeCloseTo(f5.expected.appstore.downloadsDeltaPct, 2)

      expect(d.kpis.github.stars).toBe(f5.expected.github.stars)
      expect(d.kpis.github.forks).toBe(f5.expected.github.forks)
      expect(d.kpis.github.visitors7d).toBe(f5.expected.github.visitors7d)
      expect(d.kpis.github.views7d).toBe(f5.expected.github.views7d)

      expect(d.kpis.zeroLink.multiplier).toBeCloseTo(f5.expected.zeroLink.multiplier, 2)
      expect(d.kpis.zeroLink.numerator).toBe(f5.expected.zeroLink.numerator)
      expect(d.kpis.zeroLink.denominator).toBe(f5.expected.zeroLink.denominator)

      expect(d.kpis.relay.dauToday).toBe(f5.expected.relay.dauToday)
      expect(d.kpis.relay.dauPeak).toBe(f5.expected.relay.dauPeak)
      expect(d.kpis.relay.dauDeltaPct).toBeCloseTo(f5.expected.relay.dauDeltaPct, 2)
      expect(d.kpis.relay.lagNotice).toBeTruthy()

      expect(Array.isArray(d.charts.ascDaily)).toBe(true)
      expect(d.charts.ascDaily.length).toBeGreaterThanOrEqual(7)
      expect(Array.isArray(d.charts.githubDaily)).toBe(true)
      expect(Array.isArray(d.charts.resonanceDaily)).toBe(true)
    }
    finally {
      await isolated.stop()
    }
  })

  it('T1-CH-05: site-scoped /v1/websites/:id/cockpit isolates site channels and enforces read key site boundaries', async () => {
    const siteA = (await admin.post('/v1/websites', { name: 'CockpitSiteA' })).data
    const siteB = (await admin.post('/v1/websites', { name: 'CockpitSiteB' })).data
    const siteARead = (siteA.keys as Array<{ key: string; scopes: string[] }>)
      .find(k => k.scopes.includes('read') && !k.scopes.includes('admin'))!.key

    await admin.post('/v1/channels/ingest', {
      websiteId: siteA.website.id,
      channel: 'appstore',
      sourceKey: 'siteA.app',
      mode: 'daily',
      day: clock.dayKey(-2),
      metrics: { downloads: 77, impressions: 770 },
    })
    await admin.post('/v1/channels/ingest', {
      websiteId: siteB.website.id,
      channel: 'appstore',
      sourceKey: 'siteB.app',
      mode: 'daily',
      day: clock.dayKey(-2),
      metrics: { downloads: 999, impressions: 9990 },
    })

    const readerA = srv.client().setApiKey(siteARead)
    const cockA = await readerA.get(`/v1/websites/${siteA.website.id}/cockpit?days=7&endDay=${clock.dayKey(0)}`)
    expect(cockA.status).toBe(200)
    expect(cockA.data.kpis.appstore.downloads).toBe(77)

    // Cross-site cockpit and explicit global/cross-site channel metrics must be forbidden (403);
    // omitting websiteId auto-narrows site-bound read keys strictly to their own site (scope.ts).
    const cockB = await readerA.get(`/v1/websites/${siteB.website.id}/cockpit?days=7&endDay=${clock.dayKey(0)}`)
    expect(cockB.status).toBe(403)

    const narrowedMetrics = await readerA.get('/v1/channels/metrics?channel=appstore')
    expect(narrowedMetrics.status).toBe(200)
    const narrowedRecords = (narrowedMetrics.data.records ?? []) as Array<{
      scopeId?: string
      websiteId?: string | null
      sourceKey?: string
      metrics?: Record<string, unknown>
    }>
    expect(narrowedRecords.length).toBe(1)
    expect(narrowedRecords.every(r => r.websiteId === siteA.website.id && r.scopeId === siteA.website.id)).toBe(true)
    expect(narrowedRecords[0]?.sourceKey).toBe('siteA.app')
    expect(narrowedRecords[0]?.metrics?.downloads).toBe(77)

    const explicitGlobalMetrics = await readerA.get('/v1/channels/metrics?channel=appstore&websiteId=__global__')
    expect(explicitGlobalMetrics.status).toBe(403)

    const crossSiteMetrics = await readerA.get(`/v1/channels/metrics?channel=appstore&websiteId=${siteB.website.id}`)
    expect(crossSiteMetrics.status).toBe(403)
  })

  it('T1-VOC-01: single & batch VOC write and multi-dim filter/summary rollups match Fixture 6', async () => {
    const isolated = await startPulseServer()
    try {
      const isoAdmin = isolated.adminClient()
      const f6 = buildFixture6Voc(clock)

      // 1 single + 5 batch
      const sRes = await isoAdmin.post('/v1/voc', f6.items[0])
      expect([200, 201]).toContain(sRes.status)

      const bRes = await isoAdmin.post('/v1/voc', { items: f6.items.slice(1) })
      expect([200, 201]).toContain(bRes.status)

      const all = await isoAdmin.get('/v1/voc')
      expect(all.status).toBe(200)
      expect(all.data.total).toBe(f6.expected.total)
      expect(all.data.summary.bySentiment).toMatchObject(f6.expected.bySentiment)
      expect(all.data.summary.bySource).toMatchObject(f6.expected.bySource)
      expect(all.data.summary.byCategory).toMatchObject(f6.expected.byCategory)
      expect(all.data.summary.byStatus).toMatchObject(f6.expected.byStatus)

      const byTag = await isoAdmin.get('/v1/voc?tag=ui')
      expect(byTag.data.total).toBe(f6.expected.tagUiCount)

      const negCrit = await isoAdmin.get('/v1/voc?sentiment=negative&priority=critical')
      expect(negCrit.data.total).toBe(f6.expected.negCriticalCount)

      const qRes = await isoAdmin.get('/v1/voc?q=cockpit')
      expect(qRes.data.total).toBe(f6.expected.queryCockpitCount)

      const paged = await isoAdmin.get('/v1/voc?limit=2&offset=2')
      expect(paged.status).toBe(200)
      expect(paged.data.items).toHaveLength(2)
      expect(paged.data.total).toBe(6)
    }
    finally {
      await isolated.stop()
    }
  })

  it('T1-VOC-02: VOC PATCH triage, DELETE removal, and externalId upsert idempotency', async () => {
    const create1 = await admin.post('/v1/voc', {
      externalId: 'voc_idem_1',
      source: 'github',
      author: 'tester',
      title: 'Initial issue',
      content: 'Original description',
      sentiment: 'negative',
      category: 'bug',
      status: 'new',
      priority: 'medium',
      tags: ['init'],
    })
    expect([200, 201]).toContain(create1.status)

    // Duplicate (scope_id, source, externalId) updates rather than duplicating
    const create2 = await admin.post('/v1/voc', {
      externalId: 'voc_idem_1',
      source: 'github',
      author: 'tester',
      title: 'Updated issue',
      content: 'Updated description',
      sentiment: 'negative',
      category: 'bug',
      status: 'new',
      priority: 'high',
      tags: ['init', 'verified'],
    })
    expect([200, 201]).toContain(create2.status)

    const list1 = await admin.get('/v1/voc?q=Updated%20issue')
    expect(list1.data.items).toHaveLength(1)
    const vocId = list1.data.items[0].id

    const patchRes = await admin.patch(`/v1/voc/${vocId}`, {
      status: 'resolved',
      priority: 'low',
      tags: ['fixed'],
    })
    expect(patchRes.status).toBe(200)
    expect(patchRes.data.item.status).toBe('resolved')

    const delRes = await admin.delete(`/v1/voc/${vocId}`)
    expect(delRes.status).toBe(200)

    const afterDel = await admin.get('/v1/voc?q=Updated%20issue')
    expect(afterDel.data.items).toHaveLength(0)
  })

  // Tier 2 Boundaries
  it('T2-CH-01: /v1/channels/import rejects malformed CSV headers, missing day, or invalid YYYY-MM-DD with 400', async () => {
    const badDate = await admin.post('/v1/channels/import', {
      format: 'csv',
      channel: 'appstore',
      sourceKey: 'app.bad',
      data: 'day,downloads\n2026-13-45,10',
    })
    expect(badDate.status).toBe(400)

    const missingDayCol = await admin.post('/v1/channels/import', {
      format: 'csv',
      channel: 'appstore',
      sourceKey: 'app.bad',
      data: 'date,downloads\n2026-01-01,10',
    })
    expect(missingDayCol.status).toBe(400)
  })

  it('T2-CH-02: strict scope_id isolation between global (__global__) and website-scoped channel ingest', async () => {
    const isolated = await startPulseServer()
    try {
      const isoAdmin = isolated.adminClient()
      const site = (await isoAdmin.post('/v1/websites', { name: 'ScopedOnlySite' })).data.website

      // Global ingest only
      await isoAdmin.post('/v1/channels/ingest', {
        channel: 'appstore',
        sourceKey: 'global.only',
        mode: 'daily',
        day: clock.dayKey(-2),
        metrics: { downloads: 333, impressions: 1000 },
      })

      // Site-scoped ingest only
      await isoAdmin.post('/v1/channels/ingest', {
        websiteId: site.id,
        channel: 'appstore',
        sourceKey: 'site.only',
        mode: 'daily',
        day: clock.dayKey(-2),
        metrics: { downloads: 44, impressions: 200 },
      })

      const siteCockpit = await isoAdmin.get(`/v1/websites/${site.id}/cockpit?days=7&endDay=${clock.dayKey(0)}`)
      expect(siteCockpit.status).toBe(200)
      expect(siteCockpit.data.kpis.appstore.downloads).toBe(44)

      const globalCockpit = await isoAdmin.get(`/v1/cockpit?days=7&endDay=${clock.dayKey(0)}`)
      expect(globalCockpit.status).toBe(200)
      expect(globalCockpit.data.kpis.appstore.downloads).toBe(333)
    }
    finally {
      await isolated.stop()
    }
  })

  it('T2-CH-03: lagDays=2 evaluates strict 7d window D(-8)..D(-2) without treating missing D(-1)/D(0) as zero drops', async () => {
    const isolated = await startPulseServer()
    try {
      const isoAdmin = isolated.adminClient()
      await isoAdmin.post('/v1/channels/connectors', {
        channel: 'appstore',
        name: 'Lag2',
        sourceKey: 'lag2.app',
        lagDays: 2,
      })
      const records = Array.from({ length: 7 }, (_, i) => ({
        day: clock.dayKey(-8 + i),
        metrics: { downloads: 10, impressions: 100 },
      }))
      await isoAdmin.post('/v1/channels/ingest', {
        channel: 'appstore',
        sourceKey: 'lag2.app',
        mode: 'daily',
        lagDays: 2,
        records,
      })

      const cockpit = await isoAdmin.get(`/v1/cockpit?days=7&endDay=${clock.dayKey(0)}`)
      expect(cockpit.status).toBe(200)
      expect(cockpit.data.kpis.appstore.downloads).toBe(70)
      expect(cockpit.data.kpis.appstore.impressions).toBe(700)
      expect(cockpit.data.kpis.appstore.lagDays).toBe(2)
    }
    finally {
      await isolated.stop()
    }
  })

  it('T2-VOC-01: empty search returns empty summary (200) while empty content or >200 batch items returns 400', async () => {
    const emptySearch = await admin.get('/v1/voc?q=nonexistent_xyz_9999')
    expect(emptySearch.status).toBe(200)
    expect(emptySearch.data.items).toEqual([])
    expect(emptySearch.data.total).toBe(0)

    const emptyContent = await admin.post('/v1/voc', {
      source: 'x',
      content: '   ',
      sentiment: 'neutral',
    })
    expect(emptyContent.status).toBe(400)

    const tooMany = await admin.post('/v1/voc', {
      items: Array.from({ length: 201 }, (_, i) => ({
        source: 'x',
        content: `item ${i}`,
        sentiment: 'neutral',
      })),
    })
    expect(tooMany.status).toBe(400)
  })

  it('T2-VOC-02: PATCH /v1/voc/voc_nonexistent returns 404', async () => {
    const res = await admin.patch('/v1/voc/voc_nonexistent_id_000', { status: 'resolved' })
    expect(res.status).toBe(404)
  })
})
