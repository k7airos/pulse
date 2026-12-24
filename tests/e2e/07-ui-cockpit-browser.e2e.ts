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
import { BrowserE2eHelper, McpE2eClient, startPulseServer, type PulseClient, type PulseServer } from './harness'

describe('Area 7A: SSR & Static Asset HTTP Verification (F12, F19)', () => {
  let srv: PulseServer
  let admin: PulseClient
  let shareId: string
  let siteId: string

  beforeAll(async () => {
    srv = await startPulseServer()
    admin = srv.adminClient()
    const siteRes = await admin.post('/v1/websites', { name: 'SsrSite', domain: 'ssr.example', timezone: 'UTC' })
    siteId = siteRes.data.website.id
    const shareRes = await admin.post(`/v1/websites/${siteId}/share`, {})
    shareId = shareRes.data.shareId
  })

  afterAll(async () => {
    await srv.stop()
  })

  it('SSR-01: /, /docs, /cockpit, /websites/:id, /share/:shareId, and /script.js return 200 with hardened headers', async () => {
    for (const path of ['/', '/docs', '/cockpit', `/websites/${siteId}`, `/share/${shareId}`]) {
      const res = await BrowserE2eHelper.fetchHtmlWithHeaders(srv.baseUrl, path)
      expect(res.status, `GET ${path} status`).toBe(200)
      expect(res.html.toLowerCase()).toContain('<!doctype html')
      expect(res.html).not.toContain('__nuxt_error')
      expect(res.headers.get('x-content-type-options')).toBe('nosniff')
      expect(res.headers.get('x-frame-options')).toBe('DENY')
      const csp = res.headers.get('content-security-policy') || ''
      expect(csp).toContain("default-src 'self'")
      expect(csp).toContain("frame-ancestors 'none'")
    }

    const tracker = await BrowserE2eHelper.fetchHtmlWithHeaders(srv.baseUrl, '/script.js')
    expect(tracker.status).toBe(200)
    expect(tracker.html).toContain('/v1/collect')
  })
})

describe('Area 7B: Playwright Browser UI — Auth, Growth Cockpit, i18n & Themes (F12, F19)', () => {
  let srv: PulseServer
  let admin: PulseClient
  let browser: any
  let siteId: string
  let publicId: string
  let shareId: string
  const clock = new UtcClock()
  const adminUser = 'ui_owner'
  const adminPassV1 = 'UiOwnerPass#2026'
  const adminPassV2 = 'UiOwnerPassRotated#2026'

  async function loginViaUi(page: any, identifier: string, password: string, baseUrl = srv.baseUrl) {
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
    const userInput = page.locator('input[autocomplete="username"]').first()
    const passInput = page.locator('input[autocomplete="current-password"]').first()
    await userInput.waitFor({ state: 'visible' })
    await passInput.waitFor({ state: 'visible' })
    await userInput.fill(identifier)
    await passInput.fill(password)
    await page.locator('button[type="submit"]').first().click()
    const logoutBtn = page.getByRole('button', { name: /退出登录|退出|Log\s*out|Sign out/i }).first()
    await logoutBtn.waitFor({ state: 'visible' })
    await page.waitForLoadState('networkidle')
  }

  async function setupViaUi(page: any, opts: { bootstrapKey: string; username: string; password: string; baseUrl?: string }) {
    await page.goto(`${opts.baseUrl ?? srv.baseUrl}/`, { waitUntil: 'networkidle' })
    const keyInput = page.locator('input[autocomplete="off"][placeholder*="pk_live"]').first()
    await keyInput.waitFor({ state: 'visible' })
    await keyInput.fill(opts.bootstrapKey)

    const userInput = page.locator('input[autocomplete="username"]').first()
    await userInput.waitFor({ state: 'visible' })
    await userInput.fill(opts.username)

    const newPwFields = page.locator('input[autocomplete="new-password"]')
    await newPwFields.first().waitFor({ state: 'visible' })
    expect(await newPwFields.count()).toBe(2)
    await newPwFields.nth(0).fill(opts.password)
    await newPwFields.nth(1).fill(opts.password)

    await page.locator('button[type="submit"]').first().click()
    const logoutBtn = page.getByRole('button', { name: /退出登录|退出|Log\s*out|Sign out/i }).first()
    await logoutBtn.waitFor({ state: 'visible' })
    expect(await logoutBtn.isVisible()).toBe(true)
    await page.waitForLoadState('networkidle')
  }

  beforeAll(async () => {
    srv = await startPulseServer()
    admin = srv.adminClient()
    browser = await BrowserE2eHelper.launchBrowser()

    const setupRes = await srv.client().setup({
      username: adminUser,
      password: adminPassV2,
      bootstrapKey: srv.bootstrapKey,
    })
    expect(setupRes.status).toBe(200)

    const siteRes = await admin.post('/v1/websites', { name: 'CockpitUiSite', domain: 'ui.example', timezone: 'UTC' })
    siteId = siteRes.data.website.id
    publicId = siteRes.data.website.publicId
    shareId = (await admin.post(`/v1/websites/${siteId}/share`, {})).data.shareId

    const healthRes = await admin.get('/v1/health')
    const serverClock = new TzClock(healthRes.data?.timezone || 'UTC')

    // Seed Fixtures 1-6 so Cockpit & Site tabs display rich real data
    const f1 = buildFixture1Funnel(publicId, clock)
    const f2 = buildFixture2Retention(publicId, clock)
    const f3 = buildFixture3Attribution(publicId, clock)
    const f4 = buildFixture4Experiments(serverClock)
    const f5 = buildFixture5Cockpit(serverClock)
    const f6 = buildFixture6Voc(serverClock)

    await admin.post('/v1/collect/batch', { items: [...f1.items, ...f2.items, ...f3.modelItems] })
    await admin.post(`/v1/websites/${siteId}/goals`, { name: 'Purchase', type: 'event', value: 'purchase' })
    await admin.post(`/v1/websites/${siteId}/funnels`, { name: 'Main Funnel', steps: f1.steps, windowMinutes: 30 })

    await admin.post('/v1/channels/connectors', { channel: 'appstore', name: 'App Store', sourceKey: 'app.pulse.demo', lagDays: 2 })
    await admin.post('/v1/channels/connectors', { channel: 'github', name: 'GitHub', sourceKey: 'k7airos/pulse' })
    await admin.post('/v1/channels/connectors', { channel: 'relay', name: 'Relay', sourceKey: 'global-pool' })
    await admin.post('/v1/channels/ingest', { channel: 'appstore', sourceKey: 'app.pulse.demo', mode: 'daily', lagDays: 2, records: f5.appstoreRecords })
    await admin.post('/v1/channels/ingest', { channel: 'github', sourceKey: 'k7airos/pulse', mode: 'daily', records: f5.githubRecords })
    await admin.post('/v1/channels/ingest', { channel: 'relay', sourceKey: 'global-pool', mode: 'daily', records: f5.relayDaily })
    await admin.post('/v1/channels/ingest', { channel: 'relay', sourceKey: 'global-pool', mode: 'snapshot', snapshot: f5.relaySnapshot })

    const expRes = await admin.post('/v1/experiments', {
      name: f4.significant.name,
      channel: 'x',
      status: 'running',
      variants: f4.significant.variants.map(v => ({ key: v.key, label: v.label })),
    })
    await admin.post(`/v1/experiments/${expRes.data.experiment.id}/metrics`, {
      records: f4.significant.variants.map(v => ({ variantKey: v.key, ...v.metrics })),
    })

    await admin.post('/v1/voc', { items: f6.items })
  })

  afterAll(async () => {
    if (browser)
      await browser.close()
    await srv.stop()
  })

  // Tier 1
  it('T1-UI-01: browser setup/login sets HttpOnly cookie, stores no secret in localStorage, persists on reload, and logs out', async () => {
    const authSrv = await startPulseServer()
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', (e: Error) => pageErrors.push(e.message))

    try {
      const siteRes = await authSrv.adminClient().post('/v1/websites', { name: 'CockpitUiSite', domain: 'ui.example', timezone: 'UTC' })
      expect(siteRes.status).toBe(200)

      await setupViaUi(page, {
        bootstrapKey: authSrv.bootstrapKey,
        username: adminUser,
        password: adminPassV1,
        baseUrl: authSrv.baseUrl,
      })

      // Verify dashboard visible & no raw admin key in localStorage
      await page.getByText('CockpitUiSite').first().waitFor({ state: 'visible' })
      expect(await page.getByText('CockpitUiSite').first().isVisible()).toBe(true)
      const lsKey = await page.evaluate(() => window.localStorage.getItem('pulse_admin_key'))
      expect(lsKey).toBeNull()

      // Reload persists session via HttpOnly cookie
      await page.reload({ waitUntil: 'networkidle' })
      await page.getByText('CockpitUiSite').first().waitFor({ state: 'visible' })
      expect(await page.getByText('CockpitUiSite').first().isVisible()).toBe(true)

      // Second independent incognito context logs in with username + password, then logs out cleanly
      const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      try {
        const pageB = await ctxB.newPage()
        await loginViaUi(pageB, adminUser, adminPassV1, authSrv.baseUrl)
        await pageB.getByText('CockpitUiSite').first().waitFor({ state: 'visible' })
        expect(await pageB.getByText('CockpitUiSite').first().isVisible()).toBe(true)
        const lsB = await pageB.evaluate(() => window.localStorage.getItem('pulse_admin_key'))
        expect(lsB).toBeNull()

        const logoutB = pageB.getByRole('button', { name: /退出登录|退出|Log\s*out|Sign out/i }).first()
        await logoutB.click()
        const loginPwB = pageB.locator('input[autocomplete="current-password"]').first()
        await loginPwB.waitFor({ state: 'visible' })
        expect(await loginPwB.isVisible()).toBe(true)
      }
      finally {
        await ctxB.close()
      }

      // Logout Device A clears session
      const logoutBtn = page.getByRole('button', { name: /退出登录|退出|Log\s*out|Sign out/i }).first()
      await logoutBtn.click()
      const loginPwA = page.locator('input[autocomplete="current-password"]').first()
      await loginPwA.waitFor({ state: 'visible' })
      expect(await loginPwA.isVisible()).toBe(true)
      expect(pageErrors).toEqual([])
    }
    finally {
      await ctx.close()
      await authSrv.stop()
    }
  })

  it('T1-UI-02: Account/Sessions modal revokes another device session and supports password change', async () => {
    const authSrv = await startPulseServer()
    const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const ctxB = await browser.newContext({
      viewport: { width: 390, height: 844 },
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    })
    try {
      const siteRes = await authSrv.adminClient().post('/v1/websites', { name: 'CockpitUiSite', domain: 'ui.example', timezone: 'UTC' })
      expect(siteRes.status).toBe(200)
      const setupRes = await authSrv.client().setup({
        username: adminUser,
        password: adminPassV1,
        bootstrapKey: authSrv.bootstrapKey,
      })
      expect(setupRes.status).toBe(200)

      const pageA = await ctxA.newPage()
      const pageB = await ctxB.newPage()
      await loginViaUi(pageA, adminUser, adminPassV1, authSrv.baseUrl)
      await loginViaUi(pageB, adminUser, adminPassV1, authSrv.baseUrl)
      await pageB.getByText('CockpitUiSite').first().waitFor({ state: 'visible' })

      // Open Account/Sessions modal on Device A
      await pageA.getByRole('button', { name: /账号与会话|Account & sessions/i }).click()
      const dialog = pageA.getByRole('dialog')
      await dialog.waitFor({ state: 'visible' })
      expect(await dialog.isVisible()).toBe(true)

      // Unconditionally locate and revoke Device B's session row
      const sessionsSection = dialog.locator('section').filter({ hasText: /已登录设备|Active & recent devices/i })
      await sessionsSection.waitFor({ state: 'visible' })
      const deviceBRow = sessionsSection.locator('.divide-y > div')
        .filter({ hasText: 'Safari · iOS · mobile' })
        .filter({ hasNotText: /当前设备|Current device|已吊销|revoked/i })
        .first()
      await deviceBRow.waitFor({ state: 'visible' })
      expect(await deviceBRow.isVisible()).toBe(true)

      await deviceBRow.getByRole('button', { name: /^(吊销|Revoke)$/i }).click()
      const revokedBadge = sessionsSection.locator('.divide-y > div')
        .filter({ hasText: 'Safari · iOS · mobile' })
        .first()
        .getByText(/已吊销|revoked/i)
        .first()
      await revokedBadge.waitFor({ state: 'visible' })
      expect(await revokedBadge.isVisible()).toBe(true)

      // Verify Device B is kicked out while Device A remains active
      await pageB.reload({ waitUntil: 'networkidle' })
      const pageBLoginPw = pageB.locator('input[autocomplete="current-password"]').first()
      await pageBLoginPw.waitFor({ state: 'visible' })
      expect(await pageBLoginPw.isVisible()).toBe(true)
      expect(await pageA.getByText('CockpitUiSite').first().isVisible()).toBe(true)

      // Unconditionally change password via AccountModal UI
      const curPwInput = dialog.locator('input[autocomplete="current-password"]')
      await curPwInput.waitFor({ state: 'visible' })
      await curPwInput.fill(adminPassV1)

      const newPwFields = dialog.locator('input[autocomplete="new-password"]')
      expect(await newPwFields.count()).toBe(2)
      await newPwFields.nth(0).fill(adminPassV2)
      await newPwFields.nth(1).fill(adminPassV2)

      await dialog.getByRole('button', { name: /^(修改密码|Change password)$/i }).click()
      await pageA.waitForFunction(
        () => {
          const el = document.querySelector('[role="dialog"] input[autocomplete="current-password"]') as HTMLInputElement | null
          return Boolean(el && el.value === '')
        },
        { timeout: 10_000 },
      )
      expect(await curPwInput.inputValue()).toBe('')

      // Verify old password fails (401) and new password succeeds via UI in fresh context
      expect((await authSrv.client().login({ identifier: adminUser, password: adminPassV1 })).status).toBe(401)
      const verifyNewCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      try {
        const verifyPage = await verifyNewCtx.newPage()
        await verifyPage.goto(`${authSrv.baseUrl}/`, { waitUntil: 'networkidle' })
        await verifyPage.evaluate(() => window.localStorage.setItem('pulse_admin_key', 'legacy_root_secret_should_be_scrubbed'))
        await verifyPage.reload({ waitUntil: 'networkidle' })
        expect(await verifyPage.evaluate(() => window.localStorage.getItem('pulse_admin_key'))).toBeNull()
        await verifyPage.evaluate(() => window.localStorage.setItem('pulse_admin_key', 'legacy_root_secret_should_be_scrubbed'))
        await loginViaUi(verifyPage, adminUser, adminPassV2, authSrv.baseUrl)
        expect(await verifyPage.evaluate(() => window.localStorage.getItem('pulse_admin_key'))).toBeNull()
        await verifyPage.getByText('CockpitUiSite').first().waitFor({ state: 'visible' })
        expect(await verifyPage.getByText('CockpitUiSite').first().isVisible()).toBe(true)
      }
      finally {
        await verifyNewCtx.close()
      }
    }
    finally {
      await ctxA.close()
      await ctxB.close()
      await authSrv.stop()
    }
  })

  it('T1-UI-03: /cockpit displays status strip, 4 sub-tabs, 2x2 KPI grid (524, 351u, 3.86x, 204), and ASC lag notice', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    page.on('console', (m: any) => {
      if (m.type() === 'error')
        consoleErrors.push(m.text())
    })
    page.on('pageerror', (e: Error) => pageErrors.push(e.message))

    try {
      await loginViaUi(page, adminUser, adminPassV2)
      await page.goto(`${srv.baseUrl}/cockpit`, { waitUntil: 'networkidle' })

      const bodyText = await page.locator('body').innerText()
      expect(bodyText).toContain('10/10')
      expect(bodyText).toContain('Pool v1.8.1')
      expect(bodyText).toContain('524')
      expect(bodyText).toContain('351u')
      expect(bodyText).toContain('3.86x')
      expect(bodyText).toContain('204')
      expect(bodyText).toMatch(/ASC 滞后 2 天|ASC 2d lag/i)

      // 4 sub-tabs exist and are clickable
      for (const tabLabel of [/中继节点|Relay Nodes/i, /全漏斗转化|Full-Funnel/i, /X 实测与实验|Experiments/i, /双社群与 VOC|VOC/i]) {
        const tab = page.getByRole('tab', { name: tabLabel }).or(page.getByRole('button', { name: tabLabel })).first()
        expect(await tab.count()).toBeGreaterThan(0)
        await tab.click()
        await page.waitForTimeout(150)
      }

      expect(pageErrors).toEqual([])
      expect(consoleErrors).toEqual([])
    }
    finally {
      await ctx.close()
    }
  })

  it('T1-UI-04: switching SVG chart pills updates DualAxisChart SVG elements cleanly', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    try {
      await loginViaUi(page, adminUser, adminPassV2)
      await page.goto(`${srv.baseUrl}/cockpit`, { waitUntil: 'networkidle' })

      const funnelTab = page.getByRole('button', { name: /全漏斗转化|Full-Funnel/i }).first()
      await funnelTab.waitFor({ state: 'visible' })
      await funnelTab.click()

      const chartSvgs = page.locator('main svg').filter({
        has: page.locator('rect, path, polyline, circle'),
      })
      const seenHtmls: string[] = []

      for (const pill of [/ASC 下载\/曝光|ASC Downloads/i, /GitHub 访客\/Stars|GitHub Visitors/i, /各端走势|All sources/i]) {
        const btn = page.getByRole('button', { name: pill }).first()
        await btn.waitFor({ state: 'visible' })
        await btn.click()
        await page.waitForTimeout(150)

        const chartInfo = await chartSvgs.evaluateAll((els: SVGSVGElement[]) =>
          els
            .map((el) => {
              const rect = el.getBoundingClientRect()
              const geomCount = el.querySelectorAll('rect, path, polyline, circle').length
              return { width: rect.width, height: rect.height, geomCount, outerHTML: el.outerHTML }
            })
            .filter(item => item.width >= 200 && item.height >= 80),
        )
        expect(chartInfo.length).toBeGreaterThan(0)
        expect(chartInfo[0]!.geomCount).toBeGreaterThan(2)
        seenHtmls.push(chartInfo[0]!.outerHTML)
      }
      expect(new Set(seenHtmls).size).toBe(3)
    }
    finally {
      await ctx.close()
    }
  })

  it('T1-UI-05: /websites/:id renders Retention, Attribution, Experiments and VOC panels; /cockpit scoped to the site ingests into it', async () => {
    // Seed site-scoped experiment and VOC feedback on siteId
    const siteExpRes = await admin.post('/v1/experiments', {
      websiteId: siteId,
      name: 'SiteUiExp',
      channel: 'web',
      status: 'running',
      variants: [
        { key: 'control', label: 'Control' },
        { key: 'treatment', label: 'Treatment' },
      ],
    })
    expect(siteExpRes.status).toBe(200)
    const siteExpId = siteExpRes.data.experiment.id
    const siteExpMetricsRes = await admin.post(`/v1/experiments/${siteExpId}/metrics`, {
      records: [
        { variantKey: 'control', day: clock.dayKey(-1), exposures: 100, impressions: 100, clicks: 10, conversions: 10 },
        { variantKey: 'treatment', day: clock.dayKey(-1), exposures: 100, impressions: 100, clicks: 25, conversions: 25 },
      ],
    })
    expect(siteExpMetricsRes.status).toBe(200)

    const siteVocRes = await admin.post('/v1/voc', {
      websiteId: siteId,
      source: 'github',
      author: 'site-user',
      title: 'SiteUiVocItem',
      content: 'Site-scoped VOC feedback',
      sentiment: 'positive',
      category: 'ux',
    })
    expect(siteVocRes.status).toBe(200)

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', (e: Error) => pageErrors.push(e.message))

    try {
      await loginViaUi(page, adminUser, adminPassV2)
      await page.goto(`${srv.baseUrl}/websites/${siteId}`, { waitUntil: 'networkidle' })
      await page.getByText('CockpitUiSite').first().waitFor({ state: 'visible' })
      expect(await page.locator('body').innerText()).toContain('CockpitUiSite')

      // 1. Retention tab
      const retTab = page.getByRole('tab', { name: /留存|Retention/i })
        .or(page.getByRole('button', { name: /留存|Retention/i }))
        .first()
      await retTab.waitFor({ state: 'visible' })
      await retTab.click()
      await page.waitForFunction(() => /WAU/i.test(document.body.innerText), { timeout: 10_000 })
      const retText = await page.locator('body').innerText()
      expect(retText).toMatch(/DAU/i)
      expect(retText).toMatch(/WAU/i)
      expect(retText).toMatch(/MAU/i)
      expect(retText).toMatch(/100%|50%/)

      // 2. Attribution tab
      const attrTab = page.getByRole('tab', { name: /归因|Attribution/i })
        .or(page.getByRole('button', { name: /归因|Attribution/i }))
        .first()
      await attrTab.waitFor({ state: 'visible' })
      await attrTab.click()
      await page.waitForFunction(
        () => /零链接|Zero-link|first_touch|last_non_direct|首次触点|末次非直接/i.test(document.body.innerText),
        { timeout: 10_000 },
      )
      const attrText = await page.locator('body').innerText()
      expect(attrText).toMatch(/零链接|Zero-link/i)
      expect(attrText).toMatch(/launch|Social|社交媒体|x/i)

      // 3. Experiments tab
      const expTab = page.getByRole('tab', { name: /实验|Experiments/i })
        .or(page.getByRole('button', { name: /实验|Experiments/i }))
        .first()
      await expTab.waitFor({ state: 'visible' })
      await expTab.click()
      await page.getByText('SiteUiExp').first().waitFor({ state: 'visible' })
      await page.getByText(/Treatment|Control/i).first().waitFor({ state: 'visible' })
      const expText = await page.locator('body').innerText()
      expect(expText).toContain('SiteUiExp')
      expect(expText).toMatch(/Treatment|Control/i)

      // 4. VOC tab + Tier 5 regression: failed POST /v1/voc renders error inside [role="dialog"] and clears on reopen
      const vocTab = page.getByRole('tab', { name: /VOC|反馈/i })
        .or(page.getByRole('button', { name: /VOC|反馈/i }))
        .first()
      await vocTab.waitFor({ state: 'visible' })
      await vocTab.click()
      await page.getByText('SiteUiVocItem').first().waitFor({ state: 'visible' })
      const vocText = await page.locator('body').innerText()
      expect(vocText).toContain('SiteUiVocItem')
      expect(vocText).toContain('Site-scoped VOC feedback')

      const addVocBtn = page.getByRole('button', { name: /新增反馈|Add\s*feedback/i }).first()
      await addVocBtn.waitFor({ state: 'visible' })
      await addVocBtn.click()
      const vocDialog = page.getByRole('dialog')
      await vocDialog.waitFor({ state: 'visible' })
      await page.route('**/v1/voc', async (route: any) => {
        if (route.request().method() === 'POST') {
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({ statusMessage: 'VOC modal error probe' }),
          })
          return
        }
        await route.continue()
      })
      await vocDialog.locator('textarea').first().fill('Trigger modal error check')
      await vocDialog.getByRole('button', { name: /保存|Save/i }).click()
      await vocDialog.getByText('VOC modal error probe').waitFor({ state: 'visible' })
      expect(await vocDialog.isVisible()).toBe(true)
      await page.unroute('**/v1/voc')
      await vocDialog.getByRole('button', { name: /取消|Cancel/i }).click()
      await vocDialog.waitFor({ state: 'hidden' })
      await addVocBtn.click()
      await vocDialog.waitFor({ state: 'visible' })
      expect(await vocDialog.getByText('VOC modal error probe').count()).toBe(0)
      await vocDialog.getByRole('button', { name: /取消|Cancel/i }).click()
      await vocDialog.waitFor({ state: 'hidden' })

      // 5. ChannelIngestModal on /cockpit, scoped to this site:
      //    (a) Tier 5 regression: invalid lagDays (99) entered in daily mode must NOT block snapshot mode submission
      //    (b) Submit site-scoped appstore metric (downloads: 123), verify persisted
      await page.goto(`${srv.baseUrl}/cockpit`, { waitUntil: 'networkidle' })
      await page.getByRole('combobox', { name: /分析范围|Scope/i }).first().click()
      await page.getByRole('option', { name: 'CockpitUiSite' }).first().click()
      const ingestBtn = page.getByRole('button', { name: /外部接入|接入数据|导入指标|导入|Ingest|Import/i }).first()
      await ingestBtn.waitFor({ state: 'visible' })
      expect(await ingestBtn.isVisible()).toBe(true)
      await ingestBtn.click()

      const ingestDialog = page.getByRole('dialog')
      await ingestDialog.waitFor({ state: 'visible' })
      expect(await ingestDialog.isVisible()).toBe(true)
      expect(await ingestDialog.getByText(/appstore|App\s*Store/i).first().isVisible()).toBe(true)

      const lagInput = ingestDialog.locator('input[name="lagDays"]').first()
      await lagInput.waitFor({ state: 'visible' })
      await lagInput.fill('99')

      const snapshotModeBtn = ingestDialog.getByRole('button', { name: /节点快照|Snapshot/i }).first()
      await snapshotModeBtn.waitFor({ state: 'visible' })
      await snapshotModeBtn.click()
      const submitSnapBtn = ingestDialog.getByRole('button', { name: /提交|导入|确认|保存|Submit|Import|Save/i }).last()
      await submitSnapBtn.click()
      await ingestDialog.waitFor({ state: 'hidden' })
      expect(await ingestDialog.isVisible()).toBe(false)

      await ingestBtn.click()
      await ingestDialog.waitFor({ state: 'visible' })
      const dailyModeBtn = ingestDialog.getByRole('button', { name: /每日指标|Daily\s*Metrics/i }).first()
      await dailyModeBtn.click()
      await ingestDialog.locator('input[name="lagDays"]').first().fill('0')

      const dayInput = ingestDialog.getByLabel(/日期|Day|Date/i)
        .or(ingestDialog.locator('input[name="day"], input[placeholder*="YYYY-MM-DD"]'))
        .first()
      await dayInput.waitFor({ state: 'visible' })
      await dayInput.fill(clock.dayKey(-2))

      const downloadsInput = ingestDialog.getByLabel(/下载|Downloads/i)
        .or(ingestDialog.locator('input[name="downloads"], input[placeholder*="downloads"]'))
        .first()
      await downloadsInput.waitFor({ state: 'visible' })
      await downloadsInput.fill('123')

      const submitIngestBtn = ingestDialog.getByRole('button', { name: /提交|导入|确认|保存|Submit|Import|Save/i }).last()
      await submitIngestBtn.waitFor({ state: 'visible' })
      await submitIngestBtn.click()
      await ingestDialog.waitFor({ state: 'hidden' })
      expect(await ingestDialog.isVisible()).toBe(false)

      const metricsRes = await admin.get(`/v1/channels/metrics?websiteId=${siteId}&channel=appstore`)
      expect(metricsRes.status).toBe(200)
      expect(JSON.stringify(metricsRes.data)).toContain('123')

      const siteCockpitRes = await admin.get(`/v1/websites/${siteId}/cockpit?days=7`)
      expect(siteCockpitRes.status).toBe(200)
      expect(siteCockpitRes.data.kpis.appstore.downloads).toBe(123)

      expect(pageErrors).toEqual([])
    }
    finally {
      await ctx.close()
    }
  })

  it('T1-UI-06: zh-CN / en locale switching and light / dark theme toggle (html.dark)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    try {
      await loginViaUi(page, adminUser, adminPassV2)
      await page.goto(`${srv.baseUrl}/cockpit`, { waitUntil: 'networkidle' })

      // Toggle language to English unconditionally
      const langBtn = page.getByRole('button', { name: /^(语言|Language|中文|English)$/i }).first()
      await langBtn.waitFor({ state: 'visible' })
      expect(await langBtn.isVisible()).toBe(true)
      await langBtn.click()

      const enOption = page.getByRole('menuitemcheckbox', { name: /English/i }).first()
      await enOption.waitFor({ state: 'visible' })
      expect(await enOption.isVisible()).toBe(true)
      await enOption.click()

      await page.waitForFunction(() => document.documentElement.lang === 'en', { timeout: 10_000 })
      expect(await page.evaluate(() => document.documentElement.lang)).toBe('en')

      const enText = await page.locator('body').innerText()
      expect(enText).toMatch(/Relay Nodes|Full-Funnel|API Docs/i)
      expect(enText).not.toMatch(/\bcockpit\.(title|kpis|tabs)\b/)

      // Toggle theme dark/light and verify html.dark class changes
      const darkBefore = await page.evaluate(() => document.documentElement.classList.contains('dark'))
      const themeBtn = page.getByRole('button', { name: /深色模式|浅色模式|Switch to (dark|light) mode/i }).first()
      await themeBtn.waitFor({ state: 'visible' })
      expect(await themeBtn.isVisible()).toBe(true)
      await themeBtn.click()
      await page.waitForFunction(
        (expectedDark: boolean) => document.documentElement.classList.contains('dark') === expectedDark,
        !darkBefore,
        { timeout: 10_000 },
      )
      const darkAfter = await page.evaluate(() => document.documentElement.classList.contains('dark'))
      expect(darkAfter).toBe(!darkBefore)

      // Restore zh-CN cleanly
      const langBtnEn = page.getByRole('button', { name: /^(语言|Language|中文|English)$/i }).first()
      await langBtnEn.waitFor({ state: 'visible' })
      await langBtnEn.click()
      const zhOption = page.getByRole('menuitemcheckbox', { name: /中文/i }).first()
      await zhOption.waitFor({ state: 'visible' })
      await zhOption.click()
      await page.waitForFunction(() => document.documentElement.lang === 'zh-CN', { timeout: 10_000 })
      expect(await page.evaluate(() => document.documentElement.lang)).toBe('zh-CN')
    }
    finally {
      await ctx.close()
    }
  })

  it('T1-UI-07: a new site opens Connect; its command lets an AI client in, and the link the AI returns shows the same finding', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', (e: Error) => pageErrors.push(e.message))
    let newSiteId = ''
    try {
      await loginViaUi(page, adminUser, adminPassV2)
      await page.getByRole('button', { name: /^(创建站点|Create website)$/i }).first().click()
      const createDialog = page.getByRole('dialog')
      await createDialog.locator('input').first().fill('LoopSite')
      await createDialog.getByRole('button', { name: /^(创建|Create)$/i }).click()

      // 1. Lands on Connect with the tracking code of this site and no data yet
      await page.waitForURL(/\/websites\/[^/]+\?tab=connect$/)
      newSiteId = new URL(page.url()).pathname.split('/').pop()!
      const { website } = (await admin.get(`/v1/websites/${newSiteId}`)).data
      await page.locator('pre').filter({ hasText: website.publicId }).waitFor({ state: 'visible' })
      await page.getByText(/还没有收到数据|No data received yet/i).first().waitFor({ state: 'visible' })

      // 2. The command for Claude Code carries a key limited to this site
      await page.getByRole('button', { name: 'Claude Code', exact: true }).click()
      await page.getByRole('button', { name: /^(生成命令|Create command)$/i }).click()
      const command = await page.locator('pre').filter({ hasText: 'claude mcp add' }).innerText()
      expect(command).toContain(`--transport http pulse ${srv.baseUrl}/v1/mcp --header`)
      const key = command.match(/Bearer (pk_[^"]+)"/)![1]!

      // 3. Clearly different campaigns, then the AI asks where to spend
      const visits = [
        ...Array.from({ length: 60 }, (_, i) => ({ campaign: 'weekly', source: 'newsletter', medium: 'email', i, signup: i < 30 })),
        ...Array.from({ length: 200 }, (_, i) => ({ campaign: 'generic', source: 'google', medium: 'cpc', i, signup: i < 2 })),
      ].flatMap(({ campaign, source, medium, i, signup }) => {
        const base = { websiteId: website.publicId, visitorId: `${campaign}-${i}`, sessionId: `${campaign}-${i}`, path: '/', url: `https://loop.example/?utm_source=${source}&utm_medium=${medium}&utm_campaign=${campaign}` }
        return [
          { ...base, type: 'pageview', ts: clock.tsAt(-2, 10, 0) },
          ...(signup ? [{ ...base, type: 'event', name: 'signup', ts: clock.tsAt(-2, 10, 1) }] : []),
        ]
      })
      for (let i = 0; i < visits.length; i += 100)
        expect((await admin.post('/v1/collect/batch', { items: visits.slice(i, i + 100) })).status).toBe(202)
      await admin.post(`/v1/websites/${newSiteId}/goals`, { name: 'Signup', type: 'event', value: 'signup' })

      const ai = McpE2eClient.connectHttp(srv.baseUrl, { bearerToken: key })
      await ai.initialize()
      const tools = (await ai.listTools()).map(t => t.name)
      expect(tools).toEqual(expect.arrayContaining(['diagnose_acquisition', 'diagnose_seo_geo', 'diagnose_conversion', 'log_change']))
      expect(tools).not.toContain('delete_website')
      const answer = (await ai.callTool('diagnose_acquisition', { lang: 'zh' })).parsed
      expect(answer.website.id).toBe(newSiteId)
      expect(answer.findings[0]).toMatchObject({ kind: 'campaign_strong', segment: { dim: 'campaign', value: 'newsletter / email / weekly' } })

      // 4. The page notices both on its own
      await page.getByText(/Claude Code 已经连上|Claude Code is connected/i).waitFor({ state: 'visible', timeout: 12_000 })
      await page.getByText(/正在接收数据|Receiving data/i).first().waitFor({ state: 'visible', timeout: 12_000 })

      // 5. The link in the answer opens the same conclusion
      expect(answer.url.startsWith(`${srv.baseUrl}/websites/${newSiteId}?tab=insights`)).toBe(true)
      await page.goto(answer.url, { waitUntil: 'networkidle' })
      for (const f of answer.findings)
        await page.getByText(f.title).first().waitFor({ state: 'visible' })

      // 6. Copying it for an AI also works where the browser has no clipboard API (plain http on a LAN)
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
      await page.getByRole('button', { name: /^(复制诊断给 AI|Copy diagnosis for AI)$/i }).click()
      await page.getByText(/^(已复制，粘贴给你的 AI|Copied\. Paste it into your AI)$/).first().waitFor({ state: 'visible' })
      await ctx.grantPermissions(['clipboard-read'])
      const reader = await ctx.newPage()
      await reader.goto(srv.baseUrl)
      expect(await reader.evaluate(() => navigator.clipboard.readText())).toContain(answer.findings[0].title)
      expect(pageErrors).toEqual([])
    }
    finally {
      await ctx.close()
      if (newSiteId)
        await admin.delete(`/v1/websites/${newSiteId}`)
    }
  })

  // Tier 2 Boundaries
  it('T2-UI-01: empty-state rendering on /cockpit & empty website shows no NaN or JS errors', async () => {
    const emptySrv = await startPulseServer({ env: { PULSE_ALLOW_OPEN_SETUP: '1' } })
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    const errors: string[] = []
    page.on('pageerror', (e: Error) => errors.push(e.message))

    try {
      const c = emptySrv.client()
      await c.setup({ username: 'empty_ui', password: 'StrongPassword#2026' })
      const site = (await c.post('/v1/websites', { name: 'EmptyUiSite' })).data.website

      await page.goto(`${emptySrv.baseUrl}/`, { waitUntil: 'networkidle' })
      await page.locator('input[autocomplete="username"]').first().waitFor({ state: 'visible' })
      await page.locator('input[autocomplete="username"]').first().fill('empty_ui')
      await page.locator('input[autocomplete="current-password"]').first().fill('StrongPassword#2026')
      await page.locator('button[type="submit"]').first().click()
      await page.getByRole('button', { name: /退出登录|退出|Log\s*out|Sign out/i }).first().waitFor({ state: 'visible' })
      await page.waitForLoadState('networkidle')

      await page.goto(`${emptySrv.baseUrl}/cockpit`, { waitUntil: 'networkidle' })
      expect(await page.locator('body').innerText()).not.toContain('NaN')

      await page.goto(`${emptySrv.baseUrl}/websites/${site.id}`, { waitUntil: 'networkidle' })
      expect(await page.locator('body').innerText()).not.toContain('NaN')
      expect(errors).toEqual([])
    }
    finally {
      await ctx.close()
      await emptySrv.stop()
    }
  })

  async function assertNoHorizontalOverflow(page: any, label: string) {
    const m = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      innerWidth: window.innerWidth,
    }))
    expect(m.scrollWidth, `${label}: scrollWidth (${m.scrollWidth}) <= innerWidth (${m.innerWidth})`).toBeLessThanOrEqual(m.innerWidth)
    expect(m.scrollWidth, `${label}: scrollWidth (${m.scrollWidth}) <= clientWidth (${m.clientWidth})`).toBeLessThanOrEqual(m.clientWidth)
  }

  it('T1-UI-SV: social diagnostics tab, active nav, smart default site selection + memory, and sticky desktop header', async () => {
    const plainSite = (await admin.post('/v1/websites', { name: 'PlainSite', domain: 'plain.example', timezone: 'UTC' })).data.website
    const site = (await admin.post('/v1/websites', { name: 'PastePlus', domain: 'pasteplus.example', timezone: 'UTC' })).data.website
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()
    const base = { film: 'cat-film', kind: 'video', capturedAt: hoursAgo(1), likes: 3, comments: 0, shares: 1, collects: 2 }
    const pageErrors: string[] = []

    try {
      // Seed external channel data (custom + github => 2 channels, outranking single-channel sites) on PastePlus
      // First verify empty state on PlainSite via explicit ?websiteId= query
      const ctxDesktop = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      try {
        const page = await ctxDesktop.newPage()
        page.on('pageerror', (e: Error) => pageErrors.push(e.message))
        await loginViaUi(page, adminUser, adminPassV2)

        await page.goto(`${srv.baseUrl}/cockpit?websiteId=${plainSite.id}`, { waitUntil: 'networkidle' })
        // 1. Top nav "增长驾驶舱" button has aria-current="page" and distinct active brand color
        const cockpitNav = page.locator('header a[aria-current="page"]').filter({ hasText: /增长驾驶舱|Growth Cockpit/i })
        await cockpitNav.waitFor({ state: 'visible' })
        const navColors = await page.evaluate(() => {
          const activeEl = document.querySelector('header a[aria-current="page"]') as HTMLElement | null
          const docsEl = Array.from(document.querySelectorAll('header a')).find(a => a.getAttribute('href') === '/docs') as HTMLElement | null
          return {
            activeColor: activeEl ? getComputedStyle(activeEl).color : '',
            activeBg: activeEl ? getComputedStyle(activeEl).backgroundColor : '',
            inactiveColor: docsEl ? getComputedStyle(docsEl).color : '',
          }
        })
        expect(navColors.activeColor).not.toBe('')
        expect(navColors.activeColor).not.toBe(navColors.inactiveColor)

        await page.getByRole('button', { name: /自媒体诊断|Social Diagnostics/i }).click()
        const panel = page.getByTestId('short-video-panel')
        await panel.getByText('short_video_posts').waitFor({ state: 'visible' })
        expect(await page.locator('body').innerText()).not.toMatch(/诊病|check-up/i)
      }
      finally {
        await ctxDesktop.close()
      }

      // Now seed PastePlus with custom daily + 24 posts snapshot + github daily so table scrolls well past viewport
      const day = new Date().toISOString().slice(0, 10)
      await admin.post('/v1/channels/ingest', { websiteId: site.id, channel: 'github', mode: 'daily', sourceKey: 'k7airos/PastePlus', records: [{ day, metrics: { visitors: 88, stars: 260 } }] })
      await admin.post('/v1/channels/ingest', { websiteId: site.id, channel: 'custom', mode: 'daily', sourceKey: 'short_video_all', day, metrics: { views: 640, engagements: 12 } })
      const extraPosts = Array.from({ length: 22 }, (_, idx) => ({
        ...base,
        film: `archive-film-${idx}`,
        platform: idx % 2 === 0 ? 'bilibili' : 'douyin',
        postId: `arch-${idx}`,
        title: `Archive Post #${idx + 1}`,
        publishedAt: hoursAgo(100 + idx * 4),
        views: 450 + idx * 10,
        finish: 22,
        leave: 31,
        url: null,
      }))
      await admin.post('/v1/channels/ingest', {
        websiteId: site.id,
        channel: 'custom',
        mode: 'snapshot',
        sourceKey: 'short_video_posts',
        snapshot: {
          items: [
            { ...base, platform: 'channels', postId: 'c1', title: 'Cat film', publishedAt: hoursAgo(40), views: 120, finish: 4.5, leave: 61, url: null },
            { ...base, platform: 'xiaohongshu', postId: 'x1', title: 'Cat film XHS', publishedAt: hoursAgo(200), views: 520, url: 'https://www.xiaohongshu.com/explore/x1' },
            ...extraPosts,
          ],
        },
      })

      const viewports = [{ width: 1440, height: 900 }, { width: 375, height: 812 }]
      for (const [i, viewport] of viewports.entries()) {
        const ctx = await browser.newContext({ viewport })
        const page = await ctx.newPage()
        page.on('pageerror', (e: Error) => pageErrors.push(e.message))
        const panel = page.getByTestId('short-video-panel')
        try {
          await loginViaUi(page, adminUser, adminPassV2)

          // Fresh visit to /cockpit (no query, no localStorage) auto-selects PastePlus and syncs ?websiteId=
          await page.goto(`${srv.baseUrl}/cockpit`, { waitUntil: 'networkidle' })
          await page.waitForFunction((expectedId: string) => window.location.search.includes(`websiteId=${expectedId}`), site.id)
          await page.getByTestId('cockpit-active-scope').filter({ hasText: 'PastePlus' }).waitFor({ state: 'visible' })
          expect(await page.evaluate(() => window.localStorage.getItem('pulse_cockpit_scope'))).toBe(site.id)

          await page.getByRole('button', { name: /自媒体诊断|Social Diagnostics/i }).click()
          await panel.waitFor({ state: 'visible' })

          const bodyText = await page.locator('body').innerText()
          expect(bodyText).toContain('自媒体诊断')
          expect(bodyText).not.toMatch(/诊病|check-up/i)
          expect(await panel.getByText(/疑似卡池|Likely stuck/).filter({ visible: true }).count()).toBe(1)
          expect(await panel.getByText(/3 秒跳出超 50%|over 50% exit in 3s/).filter({ visible: true }).count()).toBe(1)
          expect(await panel.getByText(/完播不到 10%|Few finish/).filter({ visible: true }).count()).toBe(1)
          expect(await panel.innerText()).not.toMatch(/NaN|undefined|null|video\./)
          await assertNoHorizontalOverflow(page, `/cockpit social diagnostics (${viewport.width})`)

          if (i === 0) {
            // Desktop: verify sticky thead stays pinned at top during vertical scroll in light & dark mode without transparency
            const scrollCheck = await page.evaluate(() => {
              const scroller = document.querySelector('[data-testid="short-video-scroll"]') as HTMLElement | null
              const thead = scroller?.querySelector('thead') as HTMLElement | null
              const th = thead?.querySelector('th') as HTMLElement | null
              if (!scroller || !thead || !th)
                return null
              const topBefore = th.getBoundingClientRect().top
              const theadTopBefore = thead.getBoundingClientRect().top
              const scrollerTop = scroller.getBoundingClientRect().top
              scroller.scrollTop = 320
              const thRect = th.getBoundingClientRect()
              const topAfter = thRect.top
              const theadTopAfter = thead.getBoundingClientRect().top
              const hit = document.elementFromPoint(thRect.left + thRect.width / 2, thRect.top + thRect.height / 2)
              const style = getComputedStyle(th)
              return {
                scrollHeight: scroller.scrollHeight,
                clientHeight: scroller.clientHeight,
                scrollTop: scroller.scrollTop,
                scrollerTop,
                topBefore,
                topAfter,
                theadTopBefore,
                theadTopAfter,
                bg: style.backgroundColor,
                position: style.position,
                hitTag: hit?.tagName || '',
              }
            })
            expect(scrollCheck).not.toBeNull()
            expect(scrollCheck!.scrollHeight).toBeGreaterThan(scrollCheck!.clientHeight + 150)
            expect(scrollCheck!.scrollTop).toBeGreaterThanOrEqual(150)
            expect(scrollCheck!.position).toBe('sticky')
            expect(Math.abs(scrollCheck!.topAfter - scrollCheck!.topBefore)).toBeLessThanOrEqual(1)
            expect(Math.abs(scrollCheck!.theadTopAfter - scrollCheck!.theadTopBefore)).toBeLessThanOrEqual(1)
            expect(Math.abs(scrollCheck!.topAfter - scrollCheck!.scrollerTop)).toBeLessThanOrEqual(1)
            expect(scrollCheck!.bg).toMatch(/^rgb\(/)
            expect(scrollCheck!.hitTag).toBe('TH')

            // Toggle theme (light <-> dark) and verify opposite mode sticky header opacity too
            const darkBefore = await page.evaluate(() => document.documentElement.classList.contains('dark'))
            const themeBtn = page.getByRole('button', { name: /深色模式|浅色模式|Switch to (dark|light) mode/i }).first()
            await themeBtn.click()
            await page.waitForFunction((exp: boolean) => document.documentElement.classList.contains('dark') === exp, !darkBefore)
            const toggledBg = await page.evaluate(() => {
              const th = document.querySelector('[data-testid="short-video-scroll"] thead th') as HTMLElement
              const r = th.getBoundingClientRect()
              const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
              return { bg: getComputedStyle(th).backgroundColor, hitTag: hit?.tagName || '' }
            })
            expect(toggledBg.bg).toMatch(/^rgb\(/)
            expect(toggledBg.bg).not.toBe(scrollCheck!.bg)
            expect(toggledBg.hitTag).toBe('TH')
            await themeBtn.click()
            await page.waitForFunction((exp: boolean) => document.documentElement.classList.contains('dark') === exp, darkBefore)
          }
          else {
            // Mobile: desktop scroll container stays hidden, card layout renders cleanly
            expect(await page.getByTestId('short-video-scroll').isVisible()).toBe(false)
          }

          await panel.getByRole('button', { name: /诊断窗口|diagnostic/i }).click()
          const windowRows = panel.getByText(/^(视频号|WeChat Channels|小红书|Xiaohongshu|B 站|Bilibili|抖音|Douyin)$/).filter({ visible: true })
          expect(await windowRows.count()).toBe(1)

          await page.getByRole('button', { name: /全漏斗转化|Full-Funnel/i }).click()
          await page.getByRole('button', { name: /各端走势|All sources/i }).click()
          await page.locator('svg[data-chart-mode="resonance"]').waitFor({ state: 'visible', timeout: 8_000 })
          expect(await page.getByText(/短视频播放|Short-video views/).count()).toBeGreaterThan(0)
          await assertNoHorizontalOverflow(page, `/cockpit resonance with short video (${viewport.width})`)

          if (i === 0) {
            // Verify localStorage remembers user switching scope when navigating away and clicking top nav back to /cockpit
            await page.getByRole('combobox', { name: /分析范围|Scope/i }).first().click()
            await page.getByRole('option', { name: 'PlainSite' }).click()
            await page.waitForFunction((expectedId: string) => window.location.search.includes(`websiteId=${expectedId}`), plainSite.id, { timeout: 8_000 })
            await page.goto(`${srv.baseUrl}/`, { waitUntil: 'networkidle' })
            await page.getByRole('link', { name: /增长驾驶舱|Growth Cockpit/i }).click()
            await page.waitForFunction((expectedId: string) => window.location.search.includes(`websiteId=${expectedId}`), plainSite.id, { timeout: 8_000 })
            await page.getByTestId('cockpit-active-scope').filter({ hasText: 'PlainSite' }).waitFor({ state: 'visible', timeout: 8_000 })
          }
        }
        finally {
          await ctx.close()
        }
      }
      expect(pageErrors).toEqual([])
    }
    finally {
      await admin.delete(`/v1/websites/${plainSite.id}`)
      expect((await admin.delete(`/v1/websites/${site.id}`)).status).toBe(200)
    }
  })

  it('T2-UI-02: mobile 375x812 viewport renders /cockpit and /websites/:id across all sub-tabs without horizontal overflow', async () => {
    const tempSiteRes = await admin.post('/v1/websites', {
      name: 'MobileOverflowAuditSite_LongName_ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789',
      domain: 'mobile-audit.example',
      timezone: 'UTC',
    })
    expect(tempSiteRes.status).toBe(200)
    const tempSiteId = tempSiteRes.data.website.id as string
    const tempPublicId = tempSiteRes.data.website.publicId as string

    let tempExpId = ''
    let tempVocId = ''

    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } })
    const page = await ctx.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', (e: Error) => pageErrors.push(e.message))

    try {
      const batchRes = await admin.post('/v1/collect/batch', {
        items: [
          {
            websiteId: tempPublicId,
            visitorId: 'm_v1',
            sessionId: 'm_s1',
            type: 'pageview',
            path: '/lp',
            referrer: 'https://t.co/mobile-audit',
            ts: clock.tsAt(-1, 10, 0),
          },
          {
            websiteId: tempPublicId,
            visitorId: 'm_v1',
            sessionId: 'm_s1',
            type: 'event',
            name: 'signup',
            path: '/lp',
            ts: clock.tsAt(-1, 10, 5),
          },
        ],
      })
      expect(batchRes.status).toBe(202)

      const longGoalName = 'VeryLongGoalNameWithoutSpacesToCheckMobileWrappingBehavior123456'
      expect((await admin.post(`/v1/websites/${tempSiteId}/goals`, {
        name: 'MobileSignupGoal',
        type: 'event',
        value: 'signup',
      })).status).toBe(200)
      expect((await admin.post(`/v1/websites/${tempSiteId}/goals`, {
        name: longGoalName,
        type: 'event',
        value: 'signup',
      })).status).toBe(200)

      const tempShareRes = await admin.post(`/v1/websites/${tempSiteId}/share`, {})
      expect(tempShareRes.status).toBe(200)
      const tempShareId = tempShareRes.data.shareId as string

      expect((await admin.post(`/v1/websites/${tempSiteId}/funnels`, {
        name: 'Mobile Audit Funnel',
        steps: [{ type: 'path', value: '/lp' }, { type: 'event', value: 'signup' }],
        windowMinutes: 60,
      })).status).toBe(200)

      const expRes = await admin.post('/v1/experiments', {
        websiteId: tempSiteId,
        name: 'MobileSiteExp',
        hypothesis: 'Hypothesis copy with enough length to verify wrapping on 375px mobile viewport',
        channel: 'x',
        status: 'running',
        variants: [
          { key: 'control', label: 'Control' },
          { key: 'treatment', label: 'Treatment' },
        ],
      })
      expect(expRes.status).toBe(200)
      tempExpId = expRes.data.experiment.id
      expect((await admin.post(`/v1/experiments/${tempExpId}/metrics`, {
        records: [
          { variantKey: 'control', day: clock.dayKey(-1), exposures: 100, impressions: 100, clicks: 10, conversions: 10 },
          { variantKey: 'treatment', day: clock.dayKey(-1), exposures: 100, impressions: 100, clicks: 25, conversions: 25 },
        ],
      })).status).toBe(200)

      const vocRes = await admin.post('/v1/voc', {
        websiteId: tempSiteId,
        source: 'x',
        author: 'mobile-tester',
        title: 'MobileVocTitle',
        content: 'Long-token check https://example.com/very/long/path/segment/to/verify/mobile/wrapping/behavior',
        sentiment: 'positive',
        category: 'ux',
      })
      expect(vocRes.status).toBe(200)
      tempVocId = vocRes.data.items[0].id

      // Seed site-scoped relay snapshot with 47-char unbroken poolVersion on tempSiteId only (leaves global /cockpit untouched)
      const longPoolVersion = `v1.8.1_${'V'.repeat(40)}`
      expect((await admin.post('/v1/channels/ingest', {
        websiteId: tempSiteId,
        channel: 'relay',
        sourceKey: 'mobile-site-pool',
        mode: 'snapshot',
        snapshot: {
          snapshotAt: clock.todayTs(2_000),
          status: 'ok',
          summary: {
            nodesOnline: 2,
            nodesTotal: 2,
            dauDedup: 42,
            dauPeak: 42,
            alertsCritical: 0,
            poolVersion: longPoolVersion,
          },
          items: [
            { nodeId: 'site-relay-01', region: 'ap-east', status: 'online', dau: 42, latencyMs: 12 },
          ],
        },
      })).status).toBe(200)

      await loginViaUi(page, adminUser, adminPassV2)

      // 1. /cockpit across all 4 sub-tabs + chart toggles (global scope fixture)
      await page.goto(`${srv.baseUrl}/cockpit?websiteId=__global__`, { waitUntil: 'networkidle' })
      await page.getByText('524').first().waitFor({ state: 'visible', timeout: 8_000 })
      await assertNoHorizontalOverflow(page, '/cockpit full-funnel (asc)')

      for (const [label, pill] of [
        ['github', /GitHub 访客\/Stars|GitHub Visitors/i],
        ['resonance', /各端走势|All sources/i],
      ] as const) {
        const btn = page.getByRole('button', { name: pill }).first()
        await btn.waitFor({ state: 'visible', timeout: 8_000 })
        await btn.click()
        await page.waitForTimeout(150)
        await assertNoHorizontalOverflow(page, `/cockpit full-funnel (${label})`)
      }

      const relayTab = page.getByRole('button', { name: /中继节点|Relay Nodes/i }).first()
      await relayTab.click()
      await page.getByText('ap-east').first().waitFor({ state: 'visible', timeout: 8_000 })
      await assertNoHorizontalOverflow(page, '/cockpit relay')

      const cockpitExpTab = page.getByRole('button', { name: /X 实测与实验|Experiments/i }).first()
      await cockpitExpTab.click()
      await page.locator('table.dt').first().waitFor({ state: 'visible', timeout: 8_000 })
      await assertNoHorizontalOverflow(page, '/cockpit experiments')

      const cockpitVocTab = page.getByRole('button', { name: /双社群与 VOC|Community & VOC|VOC/i }).first()
      await cockpitVocTab.click()
      await page.getByText('Love the new Growth Cockpit').first().waitFor({ state: 'visible', timeout: 8_000 })
      await assertNoHorizontalOverflow(page, '/cockpit voc')

      // 2. /websites/:siteId (CockpitUiSite overview)
      await page.goto(`${srv.baseUrl}/websites/${siteId}`, { waitUntil: 'networkidle' })
      await page.getByText('Main Funnel').first().waitFor({ state: 'visible', timeout: 8_000 })
      await assertNoHorizontalOverflow(page, '/websites/:siteId overview')

      // 3. /websites/:tempSiteId (long-name site overview + FunnelsPanel groupBy + all sub-tabs + SiteSettingsModal)
      await page.goto(`${srv.baseUrl}/websites/${tempSiteId}`, { waitUntil: 'networkidle' })
      await page.getByText('Mobile Audit Funnel').first().waitFor({ state: 'visible', timeout: 8_000 })
      await page.getByText(longGoalName).first().waitFor({ state: 'visible', timeout: 8_000 })
      await assertNoHorizontalOverflow(page, '/websites/:tempSiteId overview')

      const groupByCombo = page.getByRole('combobox', { name: /分组维度|Group by/i }).first()
      await groupByCombo.waitFor({ state: 'visible', timeout: 8_000 })
      await groupByCombo.click()
      const channelOption = page.getByRole('option', { name: /^(渠道|Channel)$/i }).first()
      await channelOption.waitFor({ state: 'visible', timeout: 8_000 })
      await channelOption.click()
      await page.locator('table.dt').filter({ hasText: /social|社交媒体/i }).first().waitFor({ state: 'visible', timeout: 8_000 })
      await assertNoHorizontalOverflow(page, '/websites/:tempSiteId overview (funnel groupBy=channel)')

      const siteRetTab = page.getByRole('button', { name: /留存分析|留存|Retention/i }).first()
      await siteRetTab.click()
      await page.waitForFunction(() => /WAU/i.test(document.body.innerText), { timeout: 8_000 })
      await assertNoHorizontalOverflow(page, '/websites/:tempSiteId retention')

      const siteAttrTab = page.getByRole('button', { name: /归因分析|归因|Attribution/i }).first()
      await siteAttrTab.click()
      await page.waitForFunction(() => /零链接|Zero-link/i.test(document.body.innerText), { timeout: 8_000 })
      await assertNoHorizontalOverflow(page, '/websites/:tempSiteId attribution')

      const siteExpTab = page.getByRole('button', { name: /^实验$|^Experiments$/i }).first()
      await siteExpTab.click()
      await page.locator('table.dt').first().waitFor({ state: 'visible', timeout: 8_000 })
      await assertNoHorizontalOverflow(page, '/websites/:tempSiteId experiments')

      const siteVocTab = page.getByRole('button', { name: /VOC 反馈|VOC/i }).first()
      await siteVocTab.click()
      await page.getByText('MobileVocTitle').first().waitFor({ state: 'visible', timeout: 8_000 })
      await assertNoHorizontalOverflow(page, '/websites/:tempSiteId voc')

      for (const [tab, ready] of [
        [/^(诊断|Diagnosis)$/, page.getByRole('button', { name: /^(改动记录|Changes)$/ })],
        [/^(接入|Connect)$/, page.locator('pre')],
      ] as const) {
        await page.getByRole('button', { name: tab }).first().click()
        await ready.first().waitFor({ state: 'visible', timeout: 8_000 })
        await assertNoHorizontalOverflow(page, `/websites/:tempSiteId ${tab}`)
      }

      // Open AccountModal at 375x812 on current page and verify zero dialog horizontal scroll overflow
      await page.getByRole('button', { name: /账号与会话|Account & sessions/i }).click()
      const siteAccountDialog = page.getByRole('dialog')
      await siteAccountDialog.waitFor({ state: 'visible', timeout: 8_000 })
      const siteAccountMetrics = await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]') as HTMLElement | null
        if (!dlg)
          return null
        const body = dlg.querySelector('.overflow-y-auto') as HTMLElement | null
        return {
          dlgScrollWidth: dlg.scrollWidth,
          dlgClientWidth: dlg.clientWidth,
          bodyScrollWidth: body ? body.scrollWidth : dlg.scrollWidth,
          bodyClientWidth: body ? body.clientWidth : dlg.clientWidth,
        }
      })
      expect(siteAccountMetrics).not.toBeNull()
      expect(siteAccountMetrics!.dlgScrollWidth).toBeLessThanOrEqual(siteAccountMetrics!.dlgClientWidth)
      expect(siteAccountMetrics!.bodyScrollWidth).toBeLessThanOrEqual(siteAccountMetrics!.bodyClientWidth)
      await siteAccountDialog.getByRole('button', { name: /^(关闭|Close)$/i }).last().click()
      await siteAccountDialog.waitFor({ state: 'hidden', timeout: 8_000 })

      // Open SiteSettingsModal at 375x812 and assert dialog header/body text fits inside dialog & viewport
      await page.getByRole('button', { name: /^(设置|Settings)$/i }).click()
      const settingsDialog = page.getByRole('dialog')
      await settingsDialog.waitFor({ state: 'visible', timeout: 8_000 })
      await settingsDialog.getByText(
        'MobileOverflowAuditSite_LongName_ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789',
      ).first().waitFor({ state: 'visible', timeout: 8_000 })
      await assertNoHorizontalOverflow(page, '/websites/:tempSiteId settings modal')

      const modalBounds = await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]')
        if (!dlg)
          return null
        const dlgRect = dlg.getBoundingClientRect()
        const textRects = Array.from(dlg.querySelectorAll('h2, p')).map((el) => {
          const r = el.getBoundingClientRect()
          return {
            tag: el.tagName,
            text: (el.textContent || '').trim().slice(0, 40),
            left: r.left,
            right: r.right,
            width: r.width,
          }
        })
        return {
          dlgRect: { left: dlgRect.left, right: dlgRect.right, width: dlgRect.width },
          textRects,
        }
      })
      expect(modalBounds).not.toBeNull()
      expect(modalBounds!.textRects.length).toBeGreaterThanOrEqual(2)
      for (const rect of modalBounds!.textRects) {
        expect(rect.left, `${rect.tag} (${rect.text}) left >= 0`).toBeGreaterThanOrEqual(0)
        expect(rect.right, `${rect.tag} (${rect.text}) right <= 375`).toBeLessThanOrEqual(375)
        expect(rect.right, `${rect.tag} (${rect.text}) right <= dlgRect.right + 1`).toBeLessThanOrEqual(modalBounds!.dlgRect.right + 1)
      }

      await settingsDialog.getByRole('button', { name: /^(取消|Cancel)$/i }).click()
      await settingsDialog.waitFor({ state: 'hidden', timeout: 8_000 })

      // /cockpit scoped to a site that only has relay data: long poolVersion wraps, unconnected sources stay away
      await page.goto(`${srv.baseUrl}/cockpit`, { waitUntil: 'networkidle' })
      await page.getByRole('combobox', { name: /分析范围|Scope/i }).first().click()
      await page.getByRole('option', { name: /^MobileOverflowAuditSite/ }).first().click()
      await page.getByText(longPoolVersion).first().waitFor({ state: 'visible', timeout: 8_000 })
      await assertNoHorizontalOverflow(page, '/cockpit scoped to :tempSiteId (long poolVersion)')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
      expect(await page.locator('main').innerText()).not.toMatch(/App Store|GitHub/i)

      // 4. /share/:tempShareId (incognito 375x812 with long site name & long unbroken goal name)
      const shareCtx = await browser.newContext({ viewport: { width: 375, height: 812 } })
      try {
        const sharePage = await shareCtx.newPage()
        sharePage.on('pageerror', (e: Error) => pageErrors.push(e.message))
        await sharePage.goto(`${srv.baseUrl}/share/${tempShareId}`, { waitUntil: 'networkidle' })
        await sharePage.getByText(longGoalName).first().waitFor({ state: 'visible', timeout: 8_000 })
        await assertNoHorizontalOverflow(sharePage, '/share/:tempShareId')
      }
      finally {
        await shareCtx.close()
      }

      // 5. AccountModal at 375x812 with schema-valid 64-char username and 113-char email
      const longUserSrv = await startPulseServer({ env: { PULSE_ALLOW_OPEN_SETUP: '1' } })
      let longUserCtx: Awaited<ReturnType<typeof browser.newContext>> | null = null
      try {
        longUserCtx = await browser.newContext({ viewport: { width: 375, height: 812 } })
        const longUsername = 'AdminUser_ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789_UnderMaxLen_0123'
        const longEmail = `${'a'.repeat(60)}@${'b'.repeat(48)}.com`
        expect(longUsername.length).toBe(64)
        expect(longEmail.length).toBe(113)
        expect((await longUserSrv.client().setup({
          username: longUsername,
          email: longEmail,
          password: 'StrongPassword#2026',
        })).status).toBe(200)

        const longUserPage = await longUserCtx.newPage()
        longUserPage.on('pageerror', (e: Error) => pageErrors.push(e.message))
        await loginViaUi(longUserPage, longUsername, 'StrongPassword#2026', longUserSrv.baseUrl)

        await longUserPage.getByRole('button', { name: /账号与会话|Account & sessions/i }).click()
        const accountDialog = longUserPage.getByRole('dialog')
        await accountDialog.waitFor({ state: 'visible', timeout: 8_000 })
        await accountDialog.getByText(longUsername).first().waitFor({ state: 'visible', timeout: 8_000 })
        await accountDialog.getByText(longEmail).first().waitFor({ state: 'visible', timeout: 8_000 })
        await assertNoHorizontalOverflow(longUserPage, 'AccountModal long username/email (375x812)')

        const accountModalCheck = await longUserPage.evaluate(() => {
          const dlg = document.querySelector('[role="dialog"]') as HTMLElement | null
          if (!dlg)
            return null
          const dlgRect = dlg.getBoundingClientRect()
          const body = dlg.querySelector('.overflow-y-auto') as HTMLElement | null
          const overflowContainers = Array.from(dlg.querySelectorAll('div')).filter((el) => {
            return el.scrollWidth > el.clientWidth + 1
          }).map(el => ({
            cls: el.className,
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
          }))
          return {
            dlgScrollWidth: dlg.scrollWidth,
            dlgClientWidth: dlg.clientWidth,
            dlgRight: dlgRect.right,
            bodyScrollWidth: body ? body.scrollWidth : dlg.scrollWidth,
            bodyClientWidth: body ? body.clientWidth : dlg.clientWidth,
            overflowContainers,
          }
        })
        expect(accountModalCheck).not.toBeNull()
        expect(accountModalCheck!.dlgScrollWidth).toBeLessThanOrEqual(accountModalCheck!.dlgClientWidth)
        expect(accountModalCheck!.bodyScrollWidth).toBeLessThanOrEqual(accountModalCheck!.bodyClientWidth)
        expect(accountModalCheck!.dlgRight).toBeLessThanOrEqual(375)
        expect(accountModalCheck!.overflowContainers).toEqual([])
      }
      finally {
        await longUserCtx?.close().catch(() => {})
        await longUserSrv.stop()
      }

      expect(pageErrors).toEqual([])
    }
    finally {
      await ctx.close()
      if (tempExpId)
        await admin.delete(`/v1/experiments/${tempExpId}`)
      if (tempVocId)
        await admin.delete(`/v1/voc/${tempVocId}`)
      await admin.delete(`/v1/websites/${tempSiteId}`)
    }
  })

  it('T2-UI-03: 2-click safety guards prevent single-click key revocation or wrong-name site deletion', async () => {
    const guardKeyRes = await admin.post(`/v1/websites/${siteId}/keys`, {
      name: 't2-ui-03-guard-key',
      scopes: ['read'],
    })
    expect(guardKeyRes.status).toBe(200)
    const guardKeyVal = guardKeyRes.data.key.key as string
    expect((await srv.client().setApiKey(guardKeyVal).get(`/v1/websites/${siteId}/report`)).status).toBe(200)

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    try {
      await loginViaUi(page, adminUser, adminPassV2)
      await page.goto(`${srv.baseUrl}/websites/${siteId}?tab=connect`, { waitUntil: 'networkidle' })

      const keyRow = page.locator('table.dt tbody tr').filter({ hasText: 't2-ui-03-guard-key' }).first()
      await keyRow.waitFor({ state: 'visible' })
      expect(await keyRow.isVisible()).toBe(true)

      const revokeBtn = keyRow.getByRole('button', { name: /^(吊销|Revoke)$/i })
      await revokeBtn.waitFor({ state: 'visible' })
      expect(await revokeBtn.isVisible()).toBe(true)

      // 1st click arms confirmation; dedicated site key stays active (200)
      await revokeBtn.click()
      const confirmBtn = keyRow.getByRole('button', { name: /^(确认吊销|Confirm revoke)$/i })
      await confirmBtn.waitFor({ state: 'visible' })
      expect(await confirmBtn.isVisible()).toBe(true)
      expect((await srv.client().setApiKey(guardKeyVal).get(`/v1/websites/${siteId}/report`)).status).toBe(200)

      // 2nd click revokes key -> revoked status & 401
      await confirmBtn.click()
      const revokedStatus = keyRow.getByText(/已吊销|revoked/i).first()
      await revokedStatus.waitFor({ state: 'visible' })
      expect(await revokedStatus.isVisible()).toBe(true)
      expect((await srv.client().setApiKey(guardKeyVal).get(`/v1/websites/${siteId}/report`)).status).toBe(401)

      // Wrong-name site deletion guard in SiteSettingsModal
      await page.getByRole('button', { name: /^(设置|Settings)$/i }).click()
      const settingsDialog = page.getByRole('dialog')
      await settingsDialog.waitFor({ state: 'visible' })
      expect(await settingsDialog.isVisible()).toBe(true)

      const confirmInput = settingsDialog.locator('input[placeholder="CockpitUiSite"]')
      await confirmInput.waitFor({ state: 'visible' })
      const deleteBtn = settingsDialog.getByRole('button', { name: /^(删除站点|Delete site)$/i })
      await deleteBtn.waitFor({ state: 'visible' })

      expect(await deleteBtn.isDisabled()).toBe(true)
      await confirmInput.fill('WrongSiteName')
      expect(await deleteBtn.isDisabled()).toBe(true)
      await confirmInput.fill('CockpitUiSite')
      expect(await deleteBtn.isEnabled()).toBe(true)

      await settingsDialog.getByRole('button', { name: /^(取消|Cancel)$/i }).click()
      await settingsDialog.waitFor({ state: 'hidden' })
      expect((await admin.get(`/v1/websites/${siteId}`)).status).toBe(200)
    }
    finally {
      await ctx.close()
    }
  })

  it('T2-UI-04: public /share/:shareId hides write/admin controls and shows Read-only badge', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    try {
      await page.goto(`${srv.baseUrl}/share/${shareId}`, { waitUntil: 'networkidle' })
      const text = await page.locator('body').innerText()
      expect(text).toContain('CockpitUiSite')
      expect(text).toMatch(/只读|Read-only/i)
      expect(await page.getByRole('button', { name: /删除站点|Delete site|创建目标|Add goal/i }).count()).toBe(0)
    }
    finally {
      await ctx.close()
    }
  })

  it('T2-UI-06: clicking a day in the trend narrows the page to it; clicking again, Back and reload behave', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    const day = clock.dayKey(-2)
    const query = () => new URL(page.url()).search
    const dates = () => page.locator('input[type="date"]').evaluateAll((els: HTMLInputElement[]) => els.map(e => e.value))
    const bar = page.getByRole('button', { name: new RegExp(`^${day} `) })
    try {
      await page.goto(`${srv.baseUrl}/share/${shareId}`, { waitUntil: 'networkidle' })
      await bar.click()
      await page.waitForFunction(() => document.querySelectorAll('input[type="date"]').length === 2)
      await page.locator('button[aria-pressed="true"]').waitFor({ state: 'visible' })
      expect(await dates()).toEqual([day, day])
      expect(query()).toBe(`?start=${day}&end=${day}`)
      // the days around it stay visible
      expect(await page.getByRole('button', { name: /^20\d\d-\d\d-\d\d / }).count()).toBe(7)

      await page.reload({ waitUntil: 'networkidle' })
      expect(await dates()).toEqual([day, day])

      await bar.click()
      await page.waitForFunction(() => !document.querySelector('input[type="date"]'))
      expect(query()).toBe('')

      await page.goBack()
      await page.waitForFunction(() => document.querySelectorAll('input[type="date"]').length === 2)
      expect(await dates()).toEqual([day, day])
    }
    finally {
      await ctx.close()
    }
  })

  it('T2-UI-05: unauthenticated visit to /cockpit or /websites/:id redirects or prompts login without leaking site data', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    try {
      for (const path of ['/cockpit', `/websites/${siteId}`]) {
        await page.goto(`${srv.baseUrl}${path}`, { waitUntil: 'networkidle' })
        const hasPassInput = await page.locator('input[autocomplete="current-password"], input[type="password"]').count() > 0
        const body = await page.locator('body').innerText()
        const hasLoginPrompt = /登录|去登录|Sign in|Login/i.test(body)
        expect(hasPassInput || hasLoginPrompt).toBe(true)
        expect(body).not.toContain('20,121')
        expect(body).not.toContain('CockpitUiSite')
      }
    }
    finally {
      await ctx.close()
    }
  })
})
