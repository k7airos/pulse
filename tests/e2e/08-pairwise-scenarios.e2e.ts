import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  TzClock,
  UtcClock,
  buildFixture1Funnel,
  buildFixture2Retention,
  buildFixture3Attribution,
  buildFixture4Experiments,
  buildFixture5Cockpit,
  buildFixture6Voc,
} from './fixtures'
import {
  BrowserE2eHelper,
  McpE2eClient,
  hmacSha256,
  startPulseServer,
  type PulseClient,
  type PulseServer,
} from './harness'

describe('Area 8: Tier 3 Pairwise Combinations & Tier 4 Real-World E2E Scenarios', () => {
  const clock = new UtcClock()

  describe('Tier 3: Cross-Feature Pairwise Combinations (P01–P12)', () => {
    let srv: PulseServer
    let sessionClient: PulseClient

    beforeAll(async () => {
      srv = await startPulseServer()
      sessionClient = srv.client()
      const setup = await sessionClient.setup({
        username: 'pair_admin',
        email: 'pair@example.com',
        password: 'PairwiseStrongPass#2026',
        bootstrapKey: srv.bootstrapKey,
      })
      expect(setup.status).toBe(200)
    })

    afterAll(async () => {
      await srv.stop()
    })

    it('P01: cookie auth x streaming body cap x CSRF enforcement', async () => {
      const noCsrf = await sessionClient.post('/v1/websites', { name: 'P01Fail' }, { omitCsrf: true })
      expect(noCsrf.status).toBe(403)

      const hugeChunks = [`{"name":"${'a'.repeat(5000)}`, `${'b'.repeat(5000)}"}`]
      const tooBig = await sessionClient.postChunked('/v1/websites', hugeChunks)
      expect([400, 413]).toContain(tooBig.status)

      const ok = await sessionClient.post('/v1/websites', { name: 'P01Ok', domain: 'p01.example' })
      expect(ok.status).toBe(200)
    })

    it('P02: site-bound read key x retention, attribution, cockpit, experiments, and VOC scope isolation', async () => {
      const siteA = (await sessionClient.post('/v1/websites', { name: 'P02SiteA' })).data
      const siteB = (await sessionClient.post('/v1/websites', { name: 'P02SiteB' })).data
      const readA = (siteA.keys as Array<{ key: string; scopes: string[] }>)
        .find(k => k.scopes.includes('read') && !k.scopes.includes('admin'))!.key

      await sessionClient.post('/v1/voc', { websiteId: siteA.website.id, source: 'x', content: 'P02 A', sentiment: 'positive' })
      await sessionClient.post('/v1/experiments', {
        websiteId: siteA.website.id,
        name: 'P02 Exp A',
        channel: 'web',
        variants: [{ key: 'control', label: 'C' }, { key: 'treatment', label: 'T' }],
      })

      const reader = srv.client().setApiKey(readA)
      expect((await reader.get(`/v1/websites/${siteA.website.id}/retention?range=7d`)).status).toBe(200)
      expect((await reader.get(`/v1/websites/${siteA.website.id}/attribution?days=7`)).status).toBe(200)
      expect((await reader.get(`/v1/websites/${siteA.website.id}/cockpit?days=7`)).status).toBe(200)
      expect((await reader.get(`/v1/experiments?websiteId=${siteA.website.id}`)).status).toBe(200)
      expect((await reader.get(`/v1/voc?websiteId=${siteA.website.id}`)).status).toBe(200)

      // Site B & global admin connector mutations blocked (403)
      expect((await reader.get(`/v1/websites/${siteB.website.id}/retention?range=7d`)).status).toBe(403)
      expect((await reader.get(`/v1/websites/${siteB.website.id}/cockpit?days=7`)).status).toBe(403)
      expect((await reader.post('/v1/channels/connectors', { channel: 'x', name: 'X', sourceKey: 'x1' })).status).toBe(403)
    })

    it('P03: query secret stripping preserves utm_term/utm_content in attribution & breakdown', async () => {
      const site = (await sessionClient.post('/v1/websites', { name: 'P03Site', domain: 'p03.example', timezone: 'UTC' })).data
      const { id: siteId, publicId } = site.website

      const collect = await srv.client().post('/v1/collect', {
        websiteId: publicId,
        type: 'pageview',
        path: '/landing',
        url: 'https://p03.example/landing?token=super_secret_tok&utm_source=x&utm_medium=social&utm_term=kw_p03&utm_content=cta_p03',
        referrer: 'https://t.co/p03',
        visitorId: 'p03_v1',
        sessionId: 'p03_s1',
      }, { origin: 'https://p03.example' })
      expect(collect.status).toBe(202)

      const events = await sessionClient.get(`/v1/websites/${siteId}/events?limit=5`)
      expect(events.data.events[0].url).not.toContain('super_secret_tok')
      expect(events.data.events[0].url).toContain('utm_term=kw_p03')

      const bdTerm = await sessionClient.get(`/v1/websites/${siteId}/breakdown?by=utm_term&days=1`)
      expect((bdTerm.data.rows as any[]).some(r => r.x === 'kw_p03')).toBe(true)

      const bdContent = await sessionClient.get(`/v1/websites/${siteId}/breakdown?by=utm_content&days=1`)
      expect((bdContent.data.rows as any[]).some(r => r.x === 'cta_p03')).toBe(true)
    })

    it('P04: experiment props drive both /experiments/:id/results and /funnels?groupBy=experiment', async () => {
      const site = (await sessionClient.post('/v1/websites', { name: 'P04Site', timezone: 'UTC' })).data.website
      const exp = (await sessionClient.post('/v1/experiments', {
        websiteId: site.id,
        name: 'P04 Pairwise Exp',
        channel: 'web',
        goalType: 'event',
        goalValue: 'signup',
        status: 'running',
        variants: [{ key: 'control', label: 'C' }, { key: 'treatment', label: 'T' }],
      })).data.experiment

      const fun = (await sessionClient.post(`/v1/websites/${site.id}/funnels`, {
        name: 'P04 Exp Funnel',
        steps: [{ type: 'path', value: '/landing' }, { type: 'event', value: 'signup' }],
      })).data.funnel

      const batchRes = await srv.adminClient().post('/v1/collect/batch', {
        items: [
          { websiteId: site.publicId, visitorId: 'p04_c1', sessionId: 'p04_cs1', type: 'pageview', path: '/landing', props: { experiment: exp.id, variant: 'control' }, ts: clock.tsAt(-1, 10, 0) },
          { websiteId: site.publicId, visitorId: 'p04_t1', sessionId: 'p04_ts1', type: 'pageview', path: '/landing', props: { experiment: exp.id, variant: 'treatment' }, ts: clock.tsAt(-1, 10, 5) },
          { websiteId: site.publicId, visitorId: 'p04_t1', sessionId: 'p04_ts1', type: 'event', name: 'signup', path: '/landing', props: { experiment: exp.id, variant: 'treatment' }, ts: clock.tsAt(-1, 10, 10) },
        ],
      })
      expect(batchRes.status).toBe(202)

      const expRes = await sessionClient.get(`/v1/experiments/${exp.id}/results`)
      expect(expRes.status).toBe(200)
      expect(expRes.data.variants.find((v: any) => v.key === 'treatment').conversions).toBe(1)

      const funRes = await sessionClient.get(`/v1/websites/${site.id}/funnels/${fun.id}?groupBy=experiment&startDay=${clock.dayKey(-2)}&endDay=${clock.dayKey(0)}`)
      expect(funRes.status).toBe(200)
      const groups = (funRes.data.groups ?? funRes.data.result?.groups ?? []) as Array<{ key: string; steps: Array<{ visitors: number }> }>
      const treatGroup = groups.find(g => g.key.includes('treatment'))
      const ctrlGroup = groups.find(g => g.key.includes('control'))
      expect(treatGroup?.steps.map(s => s.visitors)).toEqual([1, 1])
      expect(ctrlGroup?.steps.map(s => s.visitors)).toEqual([1, 0])
    })

    it('P05: PATCH website timezone from UTC to Asia/Shanghai rebuilds retention & daily buckets consistently', async () => {
      const site = (await sessionClient.post('/v1/websites', { name: 'P05TzSite', timezone: 'UTC' })).data.website
      // 16:30 UTC on D(-2) -> D(-2) in UTC, but 00:30 on D(-1) in Asia/Shanghai
      const batchRes = await srv.adminClient().post('/v1/collect/batch', {
        items: [
          { websiteId: site.publicId, visitorId: 'p05_v1', sessionId: 'p05_s1', type: 'pageview', path: '/', ts: clock.tsAt(-2, 16, 30) },
        ],
      })
      expect(batchRes.status).toBe(202)

      const patch = await sessionClient.patch(`/v1/websites/${site.id}`, { timezone: 'Asia/Shanghai' })
      expect(patch.status).toBe(200)
      expect(patch.data.timezoneChanged).toBe(true)

      const ret = await sessionClient.get(`/v1/websites/${site.id}/retention?startDay=${clock.dayKey(-2)}&endDay=${clock.dayKey(-1)}`)
      expect(ret.status).toBe(200)
      const dMinus2 = (ret.data.daily as Array<{ day: string; dau: number }>).find(d => d.day === clock.dayKey(-2))
      const dMinus1 = (ret.data.daily as Array<{ day: string; dau: number }>).find(d => d.day === clock.dayKey(-1))
      expect(dMinus2?.dau).toBe(0)
      expect(dMinus1?.dau).toBe(1)
    })

    it('P06: external GitHub referrers ingest updates both /attribution?source=github and /cockpit zeroLink', async () => {
      const isolated = await startPulseServer()
      try {
        const isoAdmin = isolated.adminClient()
        const site = (await isoAdmin.post('/v1/websites', { name: 'P06Site', domain: 'example.com', timezone: 'UTC' })).data.website
        await isoAdmin.post('/v1/channels/ingest', {
          websiteId: site.id,
          channel: 'github',
          sourceKey: 'k7airos/p06',
          mode: 'daily',
          day: clock.dayKey(0),
          metrics: { stars: 10, forks: 2, uniqueVisitors: 50, views: 100 },
          dimensions: {
            referrers: [
              { referrer: 'example.com', uniques: 80, views: 160 },
              { referrer: 'google.com', uniques: 59, views: 100 },
              { referrer: 't.co', uniques: 36, views: 80 },
            ],
          },
        })

        const attr = await isoAdmin.get(`/v1/websites/${site.id}/attribution?source=github&days=14`)
        expect(attr.data.zeroLink.multiplier).toBeCloseTo(139 / 36, 2)

        const cockpit = await isoAdmin.get(`/v1/websites/${site.id}/cockpit?days=7`)
        expect(cockpit.data.kpis.zeroLink.multiplier).toBeCloseTo(139 / 36, 2)
      }
      finally {
        await isolated.stop()
      }
    })

    it('P07: HMAC webhook updates /cockpit resonance while rate-limiting invalid signatures per trusted clientIp', async () => {
      const proxied = await startPulseServer({ env: { PULSE_TRUST_PROXY: '1' } })
      try {
        const pAdmin = proxied.adminClient()
        const secret = 'p07_wh_secret'
        await pAdmin.post('/v1/channels/connectors', {
          channel: 'relay',
          name: 'P07 Relay',
          sourceKey: 'p07-pool',
          webhookSecret: secret,
        })

        const body = JSON.stringify({ sourceKey: 'p07-pool', mode: 'daily', day: clock.dayKey(0), metrics: { dauDedup: 142, dauPeak: 142 } })
        const ok = await proxied.client().post('/v1/channels/webhook/relay', undefined, {
          rawBody: body,
          headers: { 'x-pulse-signature': hmacSha256(secret, body), 'x-forwarded-for': '203.0.113.88' },
        })
        expect([200, 202]).toContain(ok.status)

        const cock = await pAdmin.get(`/v1/cockpit?days=7&endDay=${clock.dayKey(0)}`)
        expect(cock.data.kpis.relay.dauToday).toBe(142)

        // Repeated bad webhook signatures from same clientIp hit rate limit
        let sawRateLimit = false
        for (let i = 0; i < 40; i++) {
          const bad = await proxied.client().post('/v1/channels/webhook/relay', undefined, {
            rawBody: body,
            headers: { 'x-pulse-signature': 'deadbeef', 'x-forwarded-for': '203.0.113.89' },
          })
          if (bad.status === 429) {
            sawRateLimit = true
            break
          }
          expect([401, 403]).toContain(bad.status)
        }
        expect(sawRateLimit).toBe(true)
      }
      finally {
        await proxied.stop()
      }
    })

    it('P08: browser session + locale cookie + dark theme + ingested cockpit data persist across reload', async () => {
      let browser: Awaited<ReturnType<typeof BrowserE2eHelper.launchBrowser>> | null = null
      let ctx: Awaited<ReturnType<NonNullable<typeof browser>['newContext']>> | null = null
      try {
        browser = await BrowserE2eHelper.launchBrowser()
        ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' })
        const page = await ctx.newPage()
        await page.goto(`${srv.baseUrl}/`, { waitUntil: 'networkidle' })
        // Regression check (P3.1a/P3.1b): pre-M1 localStorage.pulse_admin_key must be scrubbed on SSR reload and on password login
        await page.evaluate(() => localStorage.setItem('pulse_admin_key', 'legacy_root_secret_should_be_scrubbed'))
        await page.reload({ waitUntil: 'networkidle' })
        expect(await page.evaluate(() => localStorage.getItem('pulse_admin_key'))).toBeNull()

        await page.evaluate(() => localStorage.setItem('pulse_admin_key', 'legacy_root_secret_should_be_scrubbed'))
        const userInput = page.locator('input[autocomplete="username"]').first()
        const passInput = page.locator('input[autocomplete="current-password"]').first()
        await userInput.waitFor({ state: 'visible' })
        await userInput.fill('pair_admin')
        await passInput.fill('PairwiseStrongPass#2026')
        await page.locator('button[type="submit"]').first().click()
        await page.getByRole('button', { name: /退出登录|退出|Log\s*out|Sign out/i }).first().waitFor({ state: 'visible' })
        await page.waitForLoadState('networkidle')
        expect(await page.evaluate(() => localStorage.getItem('pulse_admin_key'))).toBeNull()

        const srvHealth = await sessionClient.get('/v1/health')
        const srvClock = new TzClock(srvHealth.data?.timezone || 'UTC')
        await sessionClient.post('/v1/channels/ingest', {
          channel: 'appstore',
          sourceKey: 'p08.app',
          mode: 'daily',
          lagDays: 2,
          day: srvClock.dayKey(-2),
          metrics: { downloads: 321, impressions: 3210 },
        })

        await page.goto(`${srv.baseUrl}/cockpit`, { waitUntil: 'networkidle' })

        // Switch locale to English
        const langBtn = page.getByRole('button', { name: /^(语言|Language|中文|English)$/i }).first()
        await langBtn.waitFor({ state: 'visible' })
        await langBtn.click()
        const enOption = page.getByRole('menuitemcheckbox', { name: /English/i }).first()
        await enOption.waitFor({ state: 'visible' })
        await enOption.click()
        await page.waitForFunction(() => document.documentElement.lang === 'en', { timeout: 10_000 })

        // Toggle dark theme from light -> dark
        const themeBtn = page.getByRole('button', { name: /深色模式|浅色模式|Switch to (dark|light) mode/i }).first()
        await themeBtn.waitFor({ state: 'visible' })
        expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(false)
        await themeBtn.click()
        await page.waitForFunction(() => document.documentElement.classList.contains('dark') === true, { timeout: 10_000 })

        await page.evaluate(() => localStorage.setItem('pulse_admin_key', 'legacy_root_secret_should_be_scrubbed'))
        await page.reload({ waitUntil: 'networkidle' })
        expect(await page.evaluate(() => localStorage.getItem('pulse_admin_key'))).toBeNull()
        expect(await page.evaluate(() => document.documentElement.lang)).toBe('en')
        expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true)
        const body = await page.locator('body').innerText()
        expect(body).toContain('321')
        expect(body).toMatch(/Relay Nodes|Full-Funnel|API Docs/i)
      }
      finally {
        await ctx?.close().catch(() => {})
        await browser?.close().catch(() => {})
      }
    })

    it('P09: revoking an API key via REST immediately invalidates active MCP HTTP client (401)', async () => {
      const site = (await sessionClient.post('/v1/websites', { name: 'P09Site' })).data.website
      const keyRes = await sessionClient.post(`/v1/websites/${site.id}/keys`, { name: 'p09-key', scopes: ['read'] })
      const keyVal = keyRes.data.key.key
      const keyId = keyRes.data.key.id

      const mcp = McpE2eClient.connectHttp(srv.baseUrl, { apiKey: keyVal })
      await mcp.initialize()
      const ok = await mcp.callTool('get_report', { websiteId: site.id, days: 7 })
      expect(ok.isError).toBe(false)

      await sessionClient.delete(`/v1/keys/${keyId}`)

      const afterRevoke = await mcp.rawHttpPost({
        jsonrpc: '2.0',
        id: 99,
        method: 'tools/call',
        params: { name: 'get_report', arguments: { websiteId: site.id, days: 7 } },
      })
      expect(afterRevoke.status).toBe(401)
    })

    it('P10: MCP create_voc + ingest_channel_metrics immediately reflect in Playwright /cockpit UI', async () => {
      let isolated: PulseServer | null = null
      let browser: Awaited<ReturnType<typeof BrowserE2eHelper.launchBrowser>> | null = null
      let ctx: Awaited<ReturnType<NonNullable<typeof browser>['newContext']>> | null = null
      try {
        isolated = await startPulseServer()
        browser = await BrowserE2eHelper.launchBrowser()
        ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
        const c = isolated.client()
        await c.setup({ username: 'p10_admin', password: 'PairwiseStrongPass#2026', bootstrapKey: isolated.bootstrapKey })

        const srvHealth = await c.get('/v1/health')
        const srvClock = new TzClock(srvHealth.data?.timezone || 'UTC')
        const mcp = McpE2eClient.connectHttp(isolated.baseUrl, { apiKey: isolated.bootstrapKey })
        await mcp.initialize()
        await mcp.callTool('ingest_channel_metrics', {
          channel: 'appstore',
          sourceKey: 'p10.app',
          day: srvClock.dayKey(-2),
          lagDays: 2,
          metrics: { downloads: 654, impressions: 6540 },
        })
        await mcp.callTool('create_voc', {
          source: 'x',
          author: '@mcp_agent',
          title: 'MCP Live Feedback P10',
          content: 'Created directly by MCP agent tool',
          sentiment: 'positive',
          category: 'praise',
        })
        await mcp.close()

        const page = await ctx.newPage()
        await page.goto(`${isolated.baseUrl}/`, { waitUntil: 'networkidle' })
        await page.locator('input[autocomplete="username"]').first().waitFor({ state: 'visible' })
        await page.locator('input[autocomplete="username"]').first().fill('p10_admin')
        await page.locator('input[autocomplete="current-password"]').first().fill('PairwiseStrongPass#2026')
        await page.locator('button[type="submit"]').first().click()
        await page.getByRole('button', { name: /退出登录|退出|Log\s*out|Sign out/i }).first().waitFor({ state: 'visible' })
        await page.waitForLoadState('networkidle')

        await page.goto(`${isolated.baseUrl}/cockpit`, { waitUntil: 'networkidle' })
        expect(await page.locator('body').innerText()).toContain('654')

        const vocTab = page.getByRole('button', { name: /双社群与 VOC|VOC/i }).first()
        await vocTab.click()
        await page.getByText('MCP Live Feedback P10').first().waitFor({ state: 'visible', timeout: 8_000 })
        expect(await page.locator('body').innerText()).toContain('MCP Live Feedback P10')
      }
      finally {
        await ctx?.close().catch(() => {})
        await browser?.close().catch(() => {})
        await isolated?.stop()
      }
    })

    it('P11: public share link allows utm_term/utm_content filtering while mutations fail 401 and read keys hide shareId', async () => {
      const site = (await sessionClient.post('/v1/websites', { name: 'P11Site', domain: 'p11.example' })).data
      const readKey = (site.keys as Array<{ key: string; scopes: string[] }>)
        .find(k => k.scopes.includes('read') && !k.scopes.includes('admin'))!.key
      const share = (await sessionClient.post(`/v1/websites/${site.website.id}/share`, {})).data.shareId

      const batchRes = await srv.adminClient().post('/v1/collect/batch', {
        items: [
          {
            websiteId: site.website.publicId,
            visitorId: 'p11_v1',
            sessionId: 'p11_s1',
            type: 'pageview',
            path: '/p11',
            url: 'https://p11.example/p11?utm_term=p11term&utm_content=p11cta',
            ts: clock.todayTs(3_000),
          },
        ],
      })
      expect(batchRes.status).toBe(202)

      const pubFiltered = await srv.client().get(`/v1/share/${share}/report?utm_term=p11term&days=1`)
      expect(pubFiltered.status).toBe(200)
      expect(pubFiltered.data.totals.visitors).toBe(1)

      const unauthGoal = await srv.client().post(`/v1/websites/${site.website.id}/goals`, { name: 'G', type: 'path', value: '/g' })
      expect(unauthGoal.status).toBe(401)

      const readerSite = await srv.client().setApiKey(readKey).get(`/v1/websites/${site.website.id}`)
      expect(readerSite.data.website.shareId ?? null).toBeNull()
    })

    it('P12: exhausting authfail lockout via bad API keys does not block legitimate unauthenticated browser collect', async () => {
      const isolated = await startPulseServer()
      try {
        const isoAdmin = isolated.adminClient()
        const site = (await isoAdmin.post('/v1/websites', { name: 'P12Site', domain: 'p12.example' })).data.website

        for (let i = 0; i < 31; i++) {
          await isolated.client().setApiKey('pk_live_p12_bad_key_0000000000000').post('/v1/collect/batch', {
            items: [{ websiteId: site.publicId, type: 'pageview', path: '/' }],
          })
        }
        const lockedKeyRes = await isolated.client().setApiKey('pk_live_p12_bad_key_0000000000000').post('/v1/collect/batch', {
          items: [{ websiteId: site.publicId, type: 'pageview', path: '/' }],
        })
        expect(lockedKeyRes.status).toBe(429)

        // Browser anonymous collect still accepted
        const browserCollect = await isolated.client().post('/v1/collect', {
          websiteId: site.publicId,
          type: 'pageview',
          path: '/p12-browser',
        }, { origin: 'https://p12.example' })
        expect(browserCollect.status).toBe(202)
      }
      finally {
        await isolated.stop()
      }
    })
  })

  describe('Tier 4: Real-World End-to-End Application Scenarios (S1–S6)', () => {
    it('S1: Self-hosted fresh install, setup, cross-device incognito login, session revocation & password rotation', async () => {
      let srv: PulseServer | null = null
      let browser: Awaited<ReturnType<typeof BrowserE2eHelper.launchBrowser>> | null = null
      let ctxA: Awaited<ReturnType<NonNullable<typeof browser>['newContext']>> | null = null
      let ctxB: Awaited<ReturnType<NonNullable<typeof browser>['newContext']>> | null = null
      try {
        srv = await startPulseServer()
        browser = await BrowserE2eHelper.launchBrowser()
        ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } })
        ctxB = await browser.newContext({
          viewport: { width: 390, height: 844 },
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        })
        const health = await srv.client().get('/v1/health')
        expect(health.status).toBe(200)
        const status = await srv.client().get('/v1/auth/status')
        expect(status.data.needsSetup).toBe(true)

        const pageA = await ctxA.newPage()
        await pageA.goto(`${srv.baseUrl}/`, { waitUntil: 'networkidle' })
        const bkInput = pageA.locator('input[autocomplete="off"][placeholder*="pk_live"]').first()
        await bkInput.waitFor({ state: 'visible' })
        await bkInput.fill(srv.bootstrapKey)

        const setupUser = pageA.locator('input[autocomplete="username"]').first()
        await setupUser.waitFor({ state: 'visible' })
        await setupUser.fill('s1_owner')

        const setupPws = pageA.locator('input[autocomplete="new-password"]')
        await setupPws.first().waitFor({ state: 'visible' })
        expect(await setupPws.count()).toBe(2)
        await setupPws.nth(0).fill('Scenario1Pass#2026')
        await setupPws.nth(1).fill('Scenario1Pass#2026')

        await pageA.locator('button[type="submit"]').first().click()
        await pageA.getByRole('button', { name: /退出登录|退出|Log\s*out|Sign out/i }).first().waitFor({ state: 'visible' })
        await pageA.waitForLoadState('networkidle')
        expect(await pageA.evaluate(() => window.localStorage.getItem('pulse_admin_key'))).toBeNull()

        // Device B logs in via incognito browser
        const pageB = await ctxB.newPage()
        await pageB.goto(`${srv.baseUrl}/`, { waitUntil: 'networkidle' })
        const userB = pageB.locator('input[autocomplete="username"]').first()
        const pwB = pageB.locator('input[autocomplete="current-password"]').first()
        await userB.waitFor({ state: 'visible' })
        await userB.fill('s1_owner')
        await pwB.fill('Scenario1Pass#2026')
        await pageB.locator('button[type="submit"]').first().click()
        await pageB.getByRole('button', { name: /退出登录|退出|Log\s*out|Sign out/i }).first().waitFor({ state: 'visible' })
        await pageB.waitForLoadState('networkidle')

        // Create ProdApp via admin API
        const apiA = srv.adminClient()
        const site = (await apiA.post('/v1/websites', { name: 'ProdApp', domain: 'prodapp.example', timezone: 'UTC' })).data.website
        expect(site.name).toBe('ProdApp')

        await pageA.reload({ waitUntil: 'networkidle' })
        await pageA.getByText('ProdApp').first().waitFor({ state: 'visible' })

        // Revoke Device B session specifically by deviceLabel === 'Safari · iOS · mobile'
        const sessList = await apiA.get('/v1/auth/sessions')
        expect(sessList.status).toBe(200)
        const sessions = sessList.data.sessions as Array<{ id: string; deviceLabel: string; revokedAt: number | null }>
        expect(sessions.length).toBeGreaterThanOrEqual(2)
        const targetB = sessions.find(s => s.deviceLabel === 'Safari · iOS · mobile' && !s.revokedAt)
        expect(targetB).toBeTruthy()
        const delRes = await apiA.delete(`/v1/auth/sessions/${targetB!.id}`)
        expect(delRes.status).toBe(200)

        // Verify Device B logs out while Device A stays active
        await pageB.reload({ waitUntil: 'networkidle' })
        const bLoginPw = pageB.locator('input[autocomplete="current-password"]').first()
        await bLoginPw.waitFor({ state: 'visible' })
        expect(await bLoginPw.isVisible()).toBe(true)

        await pageA.reload({ waitUntil: 'networkidle' })
        await pageA.getByText('ProdApp').first().waitFor({ state: 'visible' })
        expect(await pageA.getByText('ProdApp').first().isVisible()).toBe(true)

        // Password rotation via AccountModal UI on Device A
        await pageA.getByRole('button', { name: /账号与会话|Account & sessions/i }).click()
        const dialogA = pageA.getByRole('dialog')
        await dialogA.waitFor({ state: 'visible' })
        await dialogA.locator('input[autocomplete="current-password"]').fill('Scenario1Pass#2026')
        const newPwsA = dialogA.locator('input[autocomplete="new-password"]')
        expect(await newPwsA.count()).toBe(2)
        await newPwsA.nth(0).fill('Scenario1Rotated#2026')
        await newPwsA.nth(1).fill('Scenario1Rotated#2026')
        await dialogA.getByRole('button', { name: /^(修改密码|Change password)$/i }).click()
        await pageA.waitForFunction(
          () => {
            const el = document.querySelector('[role="dialog"] input[autocomplete="current-password"]') as HTMLInputElement | null
            return Boolean(el && el.value === '')
          },
          { timeout: 10_000 },
        )
        expect(await dialogA.locator('input[autocomplete="current-password"]').inputValue()).toBe('')

        // Verify old password returns 401 and new password returns 200
        expect((await srv.client().login({ identifier: 's1_owner', password: 'Scenario1Pass#2026' })).status).toBe(401)
        expect((await srv.client().login({ identifier: 's1_owner', password: 'Scenario1Rotated#2026' })).status).toBe(200)
      }
      finally {
        await ctxA?.close().catch(() => {})
        await ctxB?.close().catch(() => {})
        await browser?.close().catch(() => {})
        await srv?.stop()
      }
    })

    it('S2: Browser anonymous tracking, Origin/secret hardening, Funnel [6,4,2] & prune-safe Cohort Retention', async () => {
      const srv = await startPulseServer()
      try {
        const admin = srv.adminClient()
        const site = (await admin.post('/v1/websites', { name: 'S2App', domain: 'prodapp.example', timezone: 'UTC' })).data.website

        // Origin: null & evil.com rejected; valid text/plain with secret token sanitized
        expect((await srv.client().post('/v1/collect', { websiteId: site.publicId, type: 'pageview', path: '/' }, { origin: 'null' })).status).toBe(403)
        expect((await srv.client().post('/v1/collect', { websiteId: site.publicId, type: 'pageview', path: '/' }, { origin: 'https://evil.com' })).status).toBe(403)
        expect((await srv.client().post('/v1/collect', undefined, {
          rawBody: JSON.stringify({ websiteId: site.publicId, type: 'pageview', path: '/cb', url: 'https://prodapp.example/cb?token=secret_s2&utm_source=x' }),
          contentType: 'text/plain',
          origin: 'https://prodapp.example',
        })).status).toBe(202)

        const f1 = buildFixture1Funnel(site.publicId, clock)
        const f2 = buildFixture2Retention(site.publicId, clock)
        await admin.post('/v1/collect/batch', { items: f1.items })
        await admin.post(`/v1/websites/${site.id}/funnels`, { name: 'S2 Funnel', steps: f1.steps, windowMinutes: 30 })

        const funRes = await admin.get(`/v1/websites/${site.id}/funnels?startDay=${f1.startDay}&endDay=${f1.endDay}`)
        expect(funRes.data.funnels[0].result.steps.map((s: any) => s.visitors)).toEqual([6, 4, 2])

        // Separate site for exact Fixture 2 retention + prune survival
        const retSite = (await admin.post('/v1/websites', { name: 'S2RetSite', timezone: 'UTC' })).data.website
        const f2Ret = buildFixture2Retention(retSite.publicId, clock)
        await admin.post('/v1/collect/batch', { items: f2Ret.items })
        await admin.post(`/v1/websites/${retSite.id}/prune`, { days: 2 })

        const retAfter = await admin.get(`/v1/websites/${retSite.id}/retention?startDay=${f2Ret.startDay}&endDay=${f2Ret.endDay}&offsets=0,1,3,7`)
        const c7 = (retAfter.data.cohorts as any[]).find(c => c.cohortDay === f2Ret.cohortDayMinus7)
        expect(c7.size).toBe(4)
        expect(c7.rates['7'] ?? c7.rates[7]).toBeCloseTo(0.5, 4)
      }
      finally {
        await srv.stop()
      }
    })

    it('S3: Multi-channel launch campaign, Zero-Link attribution & X A/B experiment Z-test', async () => {
      const srv = await startPulseServer()
      try {
        const admin = srv.adminClient()
        const site = (await admin.post('/v1/websites', { name: 'S3Launch', domain: 's3.example', timezone: 'UTC' })).data.website
        const f3 = buildFixture3Attribution(site.publicId, clock)
        const f4 = buildFixture4Experiments(clock)

        await admin.post('/v1/collect/batch', { items: f3.modelItems })
        const goal = (await admin.post(`/v1/websites/${site.id}/goals`, { name: 'Purchase', type: 'event', value: 'purchase' })).data.goal

        const lnd = await admin.get(`/v1/websites/${site.id}/attribution?model=last_non_direct&goalId=${goal.id}&startDay=${f3.startDay}&endDay=${f3.endDay}`)
        expect(lnd.status).toBe(200)
        const convMap = Object.fromEntries((lnd.data.channels as any[]).map(c => [c.channel, c.conversions]))
        expect(convMap.organic_search).toBe(1)
        expect(convMap.email).toBe(1)

        const exp = (await admin.post('/v1/experiments', {
          websiteId: site.id,
          name: f4.significant.name,
          channel: 'x',
          status: 'running',
          variants: f4.significant.variants.map(v => ({ key: v.key, label: v.label })),
        })).data.experiment
        await admin.post(`/v1/experiments/${exp.id}/metrics`, {
          records: f4.significant.variants.map(v => ({ variantKey: v.key, ...v.metrics })),
        })

        const expRes = await admin.get(`/v1/experiments/${exp.id}/results`)
        const treat = expRes.data.variants.find((v: any) => v.key === 'treatment')
        expect(treat.liftPct).toBeCloseTo(0.5, 3)
        expect(treat.significant95).toBe(true)
      }
      finally {
        await srv.stop()
      }
    })

    it('S4: Multi-platform Growth Cockpit workload (App Store + GitHub + Relay + VOC) across desktop, mobile & Playwright', async () => {
      let srv: PulseServer | null = null
      let browser: Awaited<ReturnType<typeof BrowserE2eHelper.launchBrowser>> | null = null
      let ctx: Awaited<ReturnType<NonNullable<typeof browser>['newContext']>> | null = null
      try {
        srv = await startPulseServer()
        browser = await BrowserE2eHelper.launchBrowser()
        const c = srv.client()
        await c.setup({ username: 's4_admin', password: 'Scenario4Pass#2026', bootstrapKey: srv.bootstrapKey })
        const srvHealth = await c.get('/v1/health')
        const srvClock = new TzClock(srvHealth.data?.timezone || 'UTC')
        const f5 = buildFixture5Cockpit(srvClock)
        const f6 = buildFixture6Voc(srvClock)

        await c.post('/v1/channels/connectors', { channel: 'appstore', name: 'App Store', sourceKey: 'app.pulse.demo', lagDays: 2 })
        await c.post('/v1/channels/connectors', { channel: 'github', name: 'GitHub', sourceKey: 'k7airos/pulse' })
        await c.post('/v1/channels/connectors', { channel: 'relay', name: 'Relay', sourceKey: 'global-pool', webhookSecret: 's4_secret' })

        await c.post('/v1/channels/ingest', { channel: 'appstore', sourceKey: 'app.pulse.demo', mode: 'daily', lagDays: 2, records: f5.appstoreRecords })
        await c.post('/v1/channels/ingest', { channel: 'github', sourceKey: 'k7airos/pulse', mode: 'daily', records: f5.githubRecords })
        await c.post('/v1/channels/ingest', { channel: 'relay', sourceKey: 'global-pool', mode: 'daily', records: f5.relayDaily })
        const snapRaw = JSON.stringify({ sourceKey: 'global-pool', mode: 'snapshot', snapshot: f5.relaySnapshot })
        await srv.client().post('/v1/channels/webhook/relay', undefined, {
          rawBody: snapRaw,
          headers: { 'x-pulse-signature': hmacSha256('s4_secret', snapRaw) },
        })
        await c.post('/v1/voc', { items: f6.items })

        ctx = await browser.newContext({ viewport: { width: 375, height: 812 } })
        const page = await ctx.newPage()
        await page.goto(`${srv.baseUrl}/`, { waitUntil: 'networkidle' })
        await page.locator('input[autocomplete="username"]').first().waitFor({ state: 'visible' })
        await page.locator('input[autocomplete="username"]').first().fill('s4_admin')
        await page.locator('input[autocomplete="current-password"]').first().fill('Scenario4Pass#2026')
        await page.locator('button[type="submit"]').first().click()
        await page.getByRole('button', { name: /退出登录|退出|Log\s*out|Sign out/i }).first().waitFor({ state: 'visible' })
        await page.waitForLoadState('networkidle')

        await page.goto(`${srv.baseUrl}/cockpit`, { waitUntil: 'networkidle' })
        await page.getByText('524').first().waitFor({ state: 'visible', timeout: 8_000 })
        const text = await page.locator('body').innerText()
        expect(text).toContain('524')
        expect(text).toContain('351u')
        expect(text).toContain('3.86x')
        expect(text).toContain('204')
        expect(text).toContain('10/10')

        const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2)
        expect(overflow).toBe(true)
      }
      finally {
        await ctx?.close().catch(() => {})
        await browser?.close().catch(() => {})
        await srv?.stop()
      }
    })

    it('S5: Agent-first MCP + OpenAPI automation loop (HTTP & stdio, scoped read vs global admin)', async () => {
      let srv: PulseServer | null = null
      let mcpRead: McpE2eClient | null = null
      let mcpAdmin: McpE2eClient | null = null
      let stdio: McpE2eClient | null = null
      try {
        srv = await startPulseServer()
        const admin = srv.adminClient()
        const spec = await srv.client().get('/v1/openapi.json?lang=en')
        expect(spec.status).toBe(200)
        expect(spec.data.paths['/v1/mcp']).toBeTruthy()

        const seedSite = (await admin.post('/v1/websites', { name: 'S5Seed' })).data
        const readKey = (seedSite.keys as Array<{ key: string; scopes: string[] }>)
          .find(k => k.scopes.includes('read') && !k.scopes.includes('admin'))!.key

        mcpRead = McpE2eClient.connectHttp(srv.baseUrl, { apiKey: readKey })
        await mcpRead.initialize()
        expect((await mcpRead.callTool('get_report', { websiteId: seedSite.website.id, days: 7 })).isError).toBe(false)
        expect((await mcpRead.callTool('create_website', { name: 'Nope' })).isError).toBe(true)
        await mcpRead.close()
        mcpRead = null

        mcpAdmin = McpE2eClient.connectHttp(srv.baseUrl, { apiKey: srv.bootstrapKey })
        await mcpAdmin.initialize()
        const ws = await mcpAdmin.callTool('create_website', { name: 'S5AgentSite', domain: 's5.example', timezone: 'UTC' })
        expect(ws.isError).toBe(false)
        const wsId = ws.parsed.website.id
        const wsPub = ws.parsed.website.publicId

        expect((await mcpAdmin.callTool('manage_goal', { action: 'create', websiteId: wsId, name: 'S5Goal', type: 'path', value: '/done' })).isError).toBe(false)
        expect((await mcpAdmin.callTool('collect_event', { websiteId: wsPub, type: 'pageview', path: '/done', visitorId: 's5_v1' })).isError).toBe(false)
        expect((await mcpAdmin.callTool('ingest_channel_metrics', { websiteId: wsId, channel: 'appstore', sourceKey: 's5.app', day: clock.dayKey(-2), lagDays: 2, metrics: { downloads: 42, impressions: 420 } })).isError).toBe(false)
        expect((await mcpAdmin.callTool('create_voc', { websiteId: wsId, source: 'github', content: 'S5 agent VOC', sentiment: 'positive' })).isError).toBe(false)
        const cock = await mcpAdmin.callTool('get_cockpit', { websiteId: wsId, days: 7 })
        expect(cock.isError).toBe(false)
        expect(cock.parsed.kpis.appstore.downloads).toBe(42)
        await mcpAdmin.close()
        mcpAdmin = null

        stdio = await McpE2eClient.connectStdio({ dataDir: srv.dataDir, apiKey: srv.bootstrapKey })
        await stdio.initialize()
        const stdioVoc = await stdio.callTool('query_voc', { websiteId: wsId })
        expect(stdioVoc.isError).toBe(false)
        expect(stdioVoc.parsed.total).toBe(1)
        await stdio.close()
        stdio = null
      }
      finally {
        await stdio?.close().catch(() => {})
        await mcpAdmin?.close().catch(() => {})
        await mcpRead?.close().catch(() => {})
        await srv?.stop()
      }
    })

    it('S6: Public share link read-only collaboration, UTM filtering, rotation, and revocation', async () => {
      let srv: PulseServer | null = null
      let browser: Awaited<ReturnType<typeof BrowserE2eHelper.launchBrowser>> | null = null
      let ctx: Awaited<ReturnType<NonNullable<typeof browser>['newContext']>> | null = null
      try {
        srv = await startPulseServer()
        browser = await BrowserE2eHelper.launchBrowser()
        ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
        const admin = srv.adminClient()
        const site = (await admin.post('/v1/websites', { name: 'S6ShareSite', domain: 's6.example', timezone: 'UTC' })).data.website
        await admin.post('/v1/collect/batch', {
          items: [
            { websiteId: site.publicId, visitorId: 's6_v1', sessionId: 's6_s1', type: 'pageview', path: '/landing', url: 'https://s6.example/landing?utm_term=s6kw', ts: clock.todayTs(3_000) },
          ],
        })
        const share1 = (await admin.post(`/v1/websites/${site.id}/share`, {})).data.shareId

        const page = await ctx.newPage()
        await page.goto(`${srv.baseUrl}/share/${share1}`, { waitUntil: 'networkidle' })
        await page.getByText('S6ShareSite').first().waitFor({ state: 'visible', timeout: 8_000 })
        const body = await page.locator('body').innerText()
        expect(body).toContain('S6ShareSite')
        expect(body).toMatch(/只读|Read-only/i)

        const apiFiltered = await srv.client().get(`/v1/share/${share1}/report?utm_term=s6kw&days=1`)
        expect(apiFiltered.status).toBe(200)
        expect(apiFiltered.data.totals.visitors).toBe(1)

        // Rotate share link -> old returns 404, new works
        const share2 = (await admin.post(`/v1/websites/${site.id}/share`, {})).data.shareId
        expect((await srv.client().get(`/v1/share/${share1}/report`)).status).toBe(404)
        expect((await srv.client().get(`/v1/share/${share2}/report`)).status).toBe(200)

        // Revoke share link -> returns 404
        await admin.delete(`/v1/websites/${site.id}/share`)
        expect((await srv.client().get(`/v1/share/${share2}/report`)).status).toBe(404)
      }
      finally {
        await ctx?.close().catch(() => {})
        await browser?.close().catch(() => {})
        await srv?.stop()
      }
    })
  })
})
