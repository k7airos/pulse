import { spawnSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { eq } from 'drizzle-orm'
import { createApp, createRouter, toNodeListener } from 'h3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import corsCollect from '../../server/middleware/cors-collect'
import securityHeaders from '../../server/middleware/security-headers'
import authLogin from '../../server/routes/v1/auth/login.post'
import authSetup from '../../server/routes/v1/auth/setup.post'
import mcpRoute from '../../server/routes/v1/mcp'
import { createApiKey, revokeKey } from '../../server/utils/auth/apiKey'
import { useDb, useSqlite } from '../../server/utils/db'
import { websites } from '../../server/database/schema'
import { newId, newPublicId } from '../../server/utils/ids'
import { getExperimentResults } from '../../server/utils/store/experiments'
import { buildCockpit } from '../../server/utils/store/cockpit'
import { extractSessionCookie, useIsolatedPulseEnv } from '../helpers/testEnv'

function parseToolJson(res: Awaited<ReturnType<Client['callTool']>>) {
  const first = (res.content as Array<{ type: string; text?: string }>)[0]
  return JSON.parse(first?.text || '{}')
}

async function startMcpServer() {
  const app = createApp()
  app.use(securityHeaders)
  app.use(corsCollect)

  const router = createRouter()
  router.post('/v1/auth/setup', authSetup)
  router.post('/v1/auth/login', authLogin)
  router.use('/v1/mcp', mcpRoute)
  app.use(router)

  const server: Server = createServer(toNodeListener(app))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const addr = server.address() as { port: number }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())),
  }
}

async function createSite(name: string, domain: string) {
  const id = newId('site')
  const publicId = newPublicId()
  await useDb().insert(websites).values({
    id,
    name,
    domain,
    publicId,
    createdAt: Date.now(),
    timezone: 'UTC',
  })
  return { id, publicId }
}

describe('F21: Scoped MCP Server (Streamable HTTP & Stdio)', () => {
  useIsolatedPulseEnv()

  let srv: Awaited<ReturnType<typeof startMcpServer>>

  beforeEach(async () => {
    srv = await startMcpServer()
  })

  afterEach(async () => {
    await srv.close()
  })

  it('enforces HTTP auth, WWW-Authenticate, scope, CSRF, method, and payload limits on /v1/mcp', async () => {
    const mcpUrl = `${srv.baseUrl}/v1/mcp`

    // 1. Unauthenticated -> 401 + WWW-Authenticate
    const unauth = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    })
    expect(unauth.status).toBe(401)
    expect(unauth.headers.get('www-authenticate')).toBe('Bearer realm="pulse-mcp"')

    // 2. Invalid & revoked key -> 401
    const badKey = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'x-api-key': 'pk_live_invalid_key_123456', 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    })
    expect(badKey.status).toBe(401)

    const revocable = await createApiKey({ websiteId: null, name: 'rev', scopes: ['read'] })
    await revokeKey(revocable.id)
    const revRes = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'authorization': `Bearer ${revocable.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    })
    expect(revRes.status).toBe(401)

    // 3. collect-only key -> 403
    const collectOnly = await createApiKey({ websiteId: null, name: 'col', scopes: ['collect'] })
    const colRes = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'x-api-key': collectOnly.key, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    })
    expect(colRes.status).toBe(403)

    // 4. Unsupported HTTP method -> 405 + Allow
    const putRes = await fetch(mcpUrl, { method: 'PUT' })
    expect(putRes.status).toBe(405)
    expect(putRes.headers.get('allow')).toBe('GET, POST, DELETE')

    // 5. Malformed JSON & oversized (>512KB) -> 400 / 413 (with valid read key)
    const readKey = await createApiKey({ websiteId: null, name: 'reader', scopes: ['read'] })
    const badJson = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'x-api-key': readKey.key, 'content-type': 'application/json' },
      body: '{not valid json',
    })
    expect(badJson.status).toBe(400)

    const oversized = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'x-api-key': readKey.key, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { pad: 'x'.repeat(600 * 1024) } }),
    })
    expect(oversized.status).toBe(413)

    // 6. Cookie session CSRF protection
    process.env.PULSE_ALLOW_OPEN_SETUP = '1'
    const setupRes = await fetch(`${srv.baseUrl}/v1/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'owner',
        email: 'owner@pulse.test',
        password: 'super-secret-password-123',
      }),
    })
    expect(setupRes.status).toBe(200)
    const cookie = extractSessionCookie(setupRes)
    const { csrfToken } = (await setupRes.json()) as { csrfToken: string }

    const noCsrf = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'cookie': cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    })
    expect(noCsrf.status).toBe(403)

    // Cookie + CSRF works with real MCP StreamableHTTPClientTransport
    const cookieClient = new Client({ name: 'cookie-client', version: '1.0.0' })
    const cookieTransport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: {
        headers: {
          'cookie': cookie,
          'x-csrf-token': csrfToken,
          'origin': srv.baseUrl,
        },
      },
    })
    await cookieClient.connect(cookieTransport)
    const toolsRes = await cookieClient.listTools()
    expect(toolsRes.tools.length).toBeGreaterThanOrEqual(35)
    await cookieClient.close()
  })

  it('connects via StreamableHTTPClientTransport and executes end-to-end analytics, growth, ingest, and admin workflows with SQLite parity', async () => {
    const adminKey = await createApiKey({ websiteId: null, name: 'global-admin', scopes: ['admin', 'read', 'collect'] })
    const client = new Client({ name: 'e2e-http-client', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(`${srv.baseUrl}/v1/mcp`), {
      requestInit: { headers: { 'x-api-key': adminKey.key } },
    })

    await client.connect(transport)
    const listed = await client.listTools()
    const toolNames = listed.tools.map(t => t.name)

    const expectedNames = [
      'list_websites', 'get_overview', 'get_website_overview', 'get_report', 'get_breakdown',
      'get_timeseries', 'list_events', 'get_interest', 'get_retention', 'get_attribution',
      'get_funnels', 'list_goals', 'get_cockpit', 'list_channels', 'query_channel_metrics',
      'list_experiments', 'get_experiment_results', 'query_voc', 'collect_event', 'collect_batch',
      'ingest_channel_metrics', 'record_experiment_metrics', 'create_voc', 'create_website',
      'update_website', 'delete_website', 'manage_goal', 'manage_funnel', 'manage_share',
      'manage_api_keys', 'manage_channel_connector', 'import_channel_data', 'manage_experiment',
      'manage_voc', 'prune_website',
      'diagnose_acquisition', 'diagnose_seo_geo', 'diagnose_conversion', 'list_changes', 'log_change',
    ]
    for (const name of expectedNames)
      expect(toolNames).toContain(name)
    for (const t of listed.tools)
      expect(t.inputSchema?.type).toBe('object')

    // 1. Create website
    const createdSite = parseToolJson(await client.callTool({
      name: 'create_website',
      arguments: { name: 'Pulse App', domain: 'pulse.example', timezone: 'UTC', withKeys: true },
    }))
    expect(createdSite.website.id).toMatch(/^site_/)
    const siteId = createdSite.website.id as string
    const publicId = createdSite.website.publicId as string

    // 2. Manage goal & funnel
    const createdGoal = parseToolJson(await client.callTool({
      name: 'manage_goal',
      arguments: { action: 'create', websiteId: siteId, name: 'Signup', type: 'event', value: 'signup' },
    }))
    expect(createdGoal.goal.id).toMatch(/^goal_/)

    const goalsList = parseToolJson(await client.callTool({
      name: 'list_goals',
      arguments: { websiteId: siteId },
    }))
    expect(goalsList.goals).toHaveLength(1)

    const createdFunnel = parseToolJson(await client.callTool({
      name: 'manage_funnel',
      arguments: {
        action: 'create',
        websiteId: siteId,
        name: 'LP -> Signup',
        steps: [{ type: 'path', value: '/lp' }, { type: 'event', value: 'signup' }],
        windowMinutes: 60,
      },
    }))
    expect(createdFunnel.funnel.id).toMatch(/^fun_/)

    // 3. Collect events (pageview + conversion)
    const today = new Date().toISOString().slice(0, 10)
    const ev1 = parseToolJson(await client.callTool({
      name: 'collect_event',
      arguments: {
        websiteId: publicId,
        type: 'pageview',
        path: '/lp',
        url: 'https://pulse.example/lp?utm_source=x&utm_campaign=launch',
        referrer: 'https://t.co/abc',
        visitorId: 'v_1',
        sessionId: 's_1',
      },
    }))
    expect(ev1.accepted).toBe(1)

    const ev2 = parseToolJson(await client.callTool({
      name: 'collect_event',
      arguments: {
        websiteId: publicId,
        type: 'event',
        name: 'signup',
        path: '/lp',
        visitorId: 'v_1',
        sessionId: 's_1',
      },
    }))
    expect(ev2.accepted).toBe(1)

    // 4. Ingest external channel metrics & VOC
    const chIngest = parseToolJson(await client.callTool({
      name: 'ingest_channel_metrics',
      arguments: {
        websiteId: siteId,
        channel: 'appstore',
        sourceKey: 'ios',
        mode: 'daily',
        records: [{ day: today, lagDays: 0, metrics: { downloads: 80, impressions: 1000 } }],
      },
    }))
    expect(chIngest.accepted).toBe(1)

    const vocRes = parseToolJson(await client.callTool({
      name: 'create_voc',
      arguments: {
        websiteId: siteId,
        source: 'x',
        author: '@builder',
        content: 'MCP integration works great!',
        sentiment: 'positive',
        category: 'praise',
        tags: ['mcp'],
      },
    }))
    expect(vocRes.count).toBe(1)

    // 5. Create experiment, record metrics, read results
    const expCreated = parseToolJson(await client.callTool({
      name: 'manage_experiment',
      arguments: {
        action: 'create',
        websiteId: siteId,
        name: 'Hero CTA',
        status: 'running',
        controlVariant: 'A',
        variants: ['A', 'B'],
      },
    }))
    const expId = expCreated.experiment.id as string

    await client.callTool({
      name: 'record_experiment_metrics',
      arguments: {
        expId,
        records: [
          { day: today, variant: 'A', exposures: 100, conversions: 10 },
          { day: today, variant: 'B', exposures: 100, conversions: 30 },
        ],
      },
    })

    // 6. Verify analytical read tools match SQLite store outputs
    const report = parseToolJson(await client.callTool({
      name: 'get_report',
      arguments: { websiteId: siteId, days: 7 },
    }))
    expect(report.totals.pageviews).toBe(1)
    expect(report.totals.events).toBe(1)
    expect(report.totals.visitors).toBe(1)

    const retention = parseToolJson(await client.callTool({
      name: 'get_retention',
      arguments: { websiteId: siteId, days: 7 },
    }))
    expect(retention.summary.dauToday).toBe(1)

    const attribution = parseToolJson(await client.callTool({
      name: 'get_attribution',
      arguments: { websiteId: siteId, days: 14, goalId: createdGoal.goal.id },
    }))
    expect(attribution.channels.length).toBeGreaterThanOrEqual(1)

    const cockpit = parseToolJson(await client.callTool({
      name: 'get_cockpit',
      arguments: { websiteId: siteId, days: 7 },
    }))
    const expectedCockpit = buildCockpit({ scopeId: siteId, domain: 'pulse.example', timezone: 'UTC', title: 'Pulse App — Growth Cockpit', days: 7 })
    expect(cockpit.kpis.appstore.downloads).toBe(expectedCockpit.kpis.appstore.downloads)
    expect(cockpit.vocSummary.total).toBe(1)

    const expResults = parseToolJson(await client.callTool({
      name: 'get_experiment_results',
      arguments: { expId },
    }))
    const expectedExp = getExperimentResults(expCreated.experiment)
    expect(expResults.totals).toEqual(expectedExp.totals)
    expect(expResults.variants[1].significant95).toBe(true)

    const vocQuery = parseToolJson(await client.callTool({
      name: 'query_voc',
      arguments: { websiteId: siteId, sentiment: 'positive' },
    }))
    expect(vocQuery.total).toBe(1)

    await client.close()
  })

  it('enforces read-only and site-bound scope isolation on MCP tool calls', async () => {
    const siteA = await createSite('Site A', 'a.example')
    const siteB = await createSite('Site B', 'b.example')
    const siteAShareId = 'share_site_a_secret'
    await useDb().update(websites).set({ shareId: siteAShareId }).where(eq(websites.id, siteA.id))

    const readKeyA = await createApiKey({ websiteId: siteA.id, name: 'read-a', scopes: ['read'] })
    const adminKeyA = await createApiKey({ websiteId: siteA.id, name: 'admin-a', scopes: ['admin'] })

    // 1. Read-only key on Site A
    const readClient = new Client({ name: 'read-a-client', version: '1.0.0' })
    await readClient.connect(new StreamableHTTPClientTransport(new URL(`${srv.baseUrl}/v1/mcp`), {
      requestInit: { headers: { 'x-api-key': readKeyA.key } },
    }))

    // Own site read succeeds and redacts shareId
    const ownList = parseToolJson(await readClient.callTool({ name: 'list_websites', arguments: {} }))
    expect(ownList.websites).toHaveLength(1)
    expect(ownList.websites[0].shareId).toBeNull()

    const ownOverview = parseToolJson(await readClient.callTool({ name: 'get_overview', arguments: {} }))
    expect(ownOverview.sites).toHaveLength(1)
    expect(ownOverview.sites[0].id).toBe(siteA.id)
    expect(ownOverview.sites[0].shareId).toBeNull()

    const ownReport = await readClient.callTool({ name: 'get_report', arguments: { websiteId: siteA.id } })
    expect(ownReport.isError).toBeFalsy()
    const ownGoals = await readClient.callTool({ name: 'list_goals', arguments: { websiteId: siteA.id } })
    expect(ownGoals.isError).toBeFalsy()

    // Cross-site read fails
    const crossReport = await readClient.callTool({ name: 'get_report', arguments: { websiteId: siteB.id } })
    expect(crossReport.isError).toBe(true)
    expect(parseToolJson(crossReport).statusCode).toBe(403)

    const crossCockpit = await readClient.callTool({ name: 'get_cockpit', arguments: { websiteId: siteB.id } })
    expect(crossCockpit.isError).toBe(true)
    expect(parseToolJson(crossCockpit).statusCode).toBe(403)

    const globalVoc = await readClient.callTool({ name: 'query_voc', arguments: { websiteId: '__global__' } })
    expect(globalVoc.isError).toBe(true)
    expect(parseToolJson(globalVoc).statusCode).toBe(403)

    // Write / admin tools are neither offered nor callable
    const offered = (await readClient.listTools()).tools.map(t => t.name)
    expect(offered).toEqual(expect.arrayContaining(['diagnose_acquisition', 'diagnose_seo_geo', 'diagnose_conversion', 'list_changes', 'get_report']))
    for (const call of [
      { name: 'collect_event', arguments: { websiteId: siteA.publicId, type: 'pageview', path: '/' } },
      { name: 'ingest_channel_metrics', arguments: { websiteId: siteA.id, channel: 'x', day: '2026-12-01', metrics: { followers: 10 } } },
      { name: 'create_voc', arguments: { websiteId: siteA.id, source: 'x', content: 'blocked' } },
      { name: 'manage_goal', arguments: { action: 'create', websiteId: siteA.id, name: 'G', type: 'event', value: 'g' } },
      { name: 'create_website', arguments: { name: 'Blocked' } },
      { name: 'log_change', arguments: { title: 'Blocked' } },
    ]) {
      expect(offered).not.toContain(call.name)
      expect((await readClient.callTool(call)).isError).toBe(true)
    }
    for (const table of ['events', 'external_metrics_daily', 'voc_feedback', 'goals', 'site_changes'])
      expect(useSqlite().prepare(`SELECT COUNT(*) AS c FROM ${table}`).get(), table).toEqual({ c: 0 })

    // Unknown tool & invalid Zod args -> isError: true
    const unknownRes = await readClient.callTool({ name: 'nonexistent_tool', arguments: {} })
    expect(unknownRes.isError).toBe(true)
    const badArgs = await readClient.callTool({ name: 'get_breakdown', arguments: { websiteId: siteA.id, by: 'not_a_dim' } })
    expect(badArgs.isError).toBe(true)

    await readClient.close()

    // 2. Site-bound admin key on Site A
    const adminClientA = new Client({ name: 'admin-a-client', version: '1.0.0' })
    await adminClientA.connect(new StreamableHTTPClientTransport(new URL(`${srv.baseUrl}/v1/mcp`), {
      requestInit: { headers: { 'x-api-key': adminKeyA.key } },
    }))

    // Own site admin sees shareId in get_overview and mutations succeed
    const adminOverview = parseToolJson(await adminClientA.callTool({ name: 'get_overview', arguments: { websiteId: siteA.id } }))
    expect(adminOverview.sites).toHaveLength(1)
    expect(adminOverview.sites[0].shareId).toBe(siteAShareId)

    // Own site mutations succeed
    const goalA = await adminClientA.callTool({
      name: 'manage_goal',
      arguments: { action: 'create', websiteId: siteA.id, name: 'Signup', type: 'event', value: 'signup' },
    })
    expect(goalA.isError).toBeFalsy()

    const collectA = await adminClientA.callTool({
      name: 'collect_event',
      arguments: { websiteId: siteA.publicId, type: 'pageview', path: '/' },
    })
    expect(collectA.isError).toBeFalsy()

    // Cross-site & global admin operations are rejected
    for (const call of [
      { name: 'manage_goal', arguments: { action: 'create', websiteId: siteB.id, name: 'X', type: 'event', value: 'x' } },
      { name: 'collect_event', arguments: { websiteId: siteB.publicId, type: 'pageview', path: '/' } },
      { name: 'create_website', arguments: { name: 'Unauthorized' } },
      { name: 'delete_website', arguments: { websiteId: siteA.id } },
      { name: 'manage_api_keys', arguments: { action: 'list' } },
      { name: 'manage_channel_connector', arguments: { channel: 'github', name: 'Global GH' } },
    ]) {
      const r = await adminClientA.callTool(call)
      expect(r.isError).toBe(true)
      expect(parseToolJson(r).statusCode).toBe(403)
    }

    await adminClientA.close()
  })

  it('runs stdio.ts via StdioClientTransport with PULSE_MCP_API_KEY and --admin, and fails closed without auth', async () => {
    const dataDir = process.env.PULSE_DATA_DIR!
    const site = await createSite('Stdio Site', 'stdio.example')
    const key = await createApiKey({ websiteId: site.id, name: 'stdio-read', scopes: ['read'] })

    // 1. Fails closed without key or --admin
    const noAuthRun = spawnSync('node', ['server/mcp/stdio.ts'], {
      cwd: process.cwd(),
      env: { ...process.env, PULSE_DATA_DIR: dataDir, PULSE_MCP_API_KEY: '' },
      encoding: 'utf8',
    })
    expect(noAuthRun.status).not.toBe(0)
    expect(noAuthRun.stdout).toBe('')

    // 2. Fails closed with invalid key
    const badKeyRun = spawnSync('node', ['server/mcp/stdio.ts'], {
      cwd: process.cwd(),
      env: { ...process.env, PULSE_DATA_DIR: dataDir, PULSE_MCP_API_KEY: 'pk_live_wrong_key' },
      encoding: 'utf8',
    })
    expect(badKeyRun.status).not.toBe(0)
    expect(badKeyRun.stdout).toBe('')

    // 3. Connects via StdioClientTransport using PULSE_MCP_API_KEY
    const keyClient = new Client({ name: 'stdio-key-client', version: '1.0.0' })
    const keyTransport = new StdioClientTransport({
      command: 'node',
      args: ['server/mcp/stdio.ts'],
      cwd: process.cwd(),
      env: { ...process.env, PULSE_DATA_DIR: dataDir, PULSE_MCP_API_KEY: key.key } as Record<string, string>,
    })
    await keyClient.connect(keyTransport)
    const sites = parseToolJson(await keyClient.callTool({ name: 'list_websites', arguments: {} }))
    expect(sites.websites).toHaveLength(1)
    expect(sites.websites[0].id).toBe(site.id)
    // Read key cannot write
    const blocked = await keyClient.callTool({ name: 'create_website', arguments: { name: 'Blocked' } })
    expect(blocked.isError).toBe(true)
    await keyClient.close()

    // 4. Connects via StdioClientTransport using --admin
    const adminClient = new Client({ name: 'stdio-admin-client', version: '1.0.0' })
    const adminTransport = new StdioClientTransport({
      command: 'node',
      args: ['server/mcp/stdio.ts', '--admin'],
      cwd: process.cwd(),
      env: { ...process.env, PULSE_DATA_DIR: dataDir, PULSE_MCP_API_KEY: '' } as Record<string, string>,
    })
    await adminClient.connect(adminTransport)
    const created = parseToolJson(await adminClient.callTool({
      name: 'create_website',
      arguments: { name: 'Created Via Stdio', domain: 'created.example', withKeys: false },
    }))
    expect(created.website.id).toMatch(/^site_/)
    await adminClient.close()
  })

  it('Tier 5: GET/DELETE /v1/mcp match OpenAPI status codes (406/200 SSE/200 DELETE) and reject invalid calendar dates (2026-02-30)', async () => {
    const readKey = await createApiKey({ websiteId: null, name: 'mcp-http-methods', scopes: ['read'] })
    const mcpUrl = `${srv.baseUrl}/v1/mcp`

    // GET without Accept: text/event-stream -> 406
    const get406 = await fetch(mcpUrl, {
      method: 'GET',
      headers: { 'x-api-key': readKey.key, 'accept': 'application/json' },
    })
    expect(get406.status).toBe(406)

    // GET with Accept: text/event-stream -> 200 text/event-stream
    const ac = new AbortController()
    const get200 = await fetch(mcpUrl, {
      method: 'GET',
      headers: { 'x-api-key': readKey.key, 'accept': 'text/event-stream' },
      signal: ac.signal,
    })
    expect(get200.status).toBe(200)
    expect(get200.headers.get('content-type')).toContain('text/event-stream')
    ac.abort()
    await get200.body?.cancel().catch(() => {})

    // DELETE -> 200
    const del200 = await fetch(mcpUrl, {
      method: 'DELETE',
      headers: { 'x-api-key': readKey.key },
    })
    expect(del200.status).toBe(200)

    // MCP tool rejects non-existent calendar date 2026-02-30
    const adminKey = await createApiKey({ websiteId: null, name: 'mcp-date-admin', scopes: ['admin', 'read', 'collect'] })
    const client = new Client({ name: 'date-check', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: { headers: { 'x-api-key': adminKey.key } },
    }))
    const badDateRes = await client.callTool({
      name: 'get_cockpit',
      arguments: { startDay: '2026-02-30', endDay: '2026-03-03' },
    })
    expect(badDateRes.isError).toBe(true)
    await client.close()
  })

  it('Tier 5 (Iter 2): MCP analytics & growth tools honor single-sided ranges and reject inverted / future / >366d ranges with isError', async () => {
    const adminKey = await createApiKey({ websiteId: null, name: 'mcp-iter2-admin', scopes: ['admin', 'read', 'collect'] })
    const site = await createSite('McpIter2Site', 'iter2.example')
    const mcpUrl = `${srv.baseUrl}/v1/mcp`

    const client = new Client({ name: 'iter2-check', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: { headers: { 'x-api-key': adminKey.key } },
    }))

    // Create experiment with explicit startDay/endDay for partial range inversion checks
    const nowMs = Date.now()
    const today = new Date(nowMs).toISOString().slice(0, 10)
    const expRes = parseToolJson(await client.callTool({
      name: 'manage_experiment',
      arguments: {
        action: 'create',
        websiteId: site.id,
        name: 'Iter2Exp',
        variants: ['A', 'B'],
        startDay: '2026-11-10',
        endDay: '2026-11-20',
      },
    }))
    const expId = expRes.experiment.id as string

    // 1. Single-sided startDay honored on get_timeseries, get_report, get_retention, get_attribution, get_funnels, list_goals
    const d5 = new Date(nowMs - 5 * 86_400_000).toISOString().slice(0, 10)
    const tsSingle = parseToolJson(await client.callTool({
      name: 'get_timeseries',
      arguments: { websiteId: site.id, startDay: d5 },
    }))
    expect(tsSingle.startDay).toBe(d5)
    expect(tsSingle.endDay).toBe(today)

    const d10 = new Date(nowMs - 10 * 86_400_000).toISOString().slice(0, 10)
    const repEndOnly = parseToolJson(await client.callTool({
      name: 'get_report',
      arguments: { websiteId: site.id, endDay: d10 },
    }))
    expect(repEndOnly.range.endDay).toBe(d10)
    expect(repEndOnly.range.startDay).toBe(new Date(nowMs - 16 * 86_400_000).toISOString().slice(0, 10))

    // 2. Future single-sided startDay & inverted startDay > endDay rejected across all resolveRange MCP tools
    for (const [toolName, extraArgs] of [
      ['get_report', {}],
      ['get_breakdown', { by: 'path' }],
      ['get_timeseries', {}],
      ['get_retention', {}],
      ['get_attribution', {}],
      ['get_funnels', {}],
      ['list_goals', {}],
    ] as const) {
      const futureRes = await client.callTool({
        name: toolName,
        arguments: { websiteId: site.id, startDay: '2099-01-01', ...extraArgs },
      })
      expect(futureRes.isError, `${toolName} future startDay`).toBe(true)
      expect(parseToolJson(futureRes).statusCode).toBe(400)

      const invRes = await client.callTool({
        name: toolName,
        arguments: { websiteId: site.id, startDay: '2026-12-10', endDay: '2026-12-01', ...extraArgs },
      })
      expect(invRes.isError, `${toolName} inverted`).toBe(true)
      expect(parseToolJson(invRes).statusCode).toBe(400)
    }

    // 3. Inverted startDay > endDay on query_channel_metrics, query_voc, get_experiment_results (and partial endDay < exp.startDay)
    for (const call of [
      { name: 'query_channel_metrics', arguments: { startDay: '2026-12-10', endDay: '2026-12-01' } },
      { name: 'query_voc', arguments: { startDay: '2026-12-10', endDay: '2026-12-01' } },
      { name: 'get_experiment_results', arguments: { expId, startDay: '2026-12-10', endDay: '2026-12-01' } },
      { name: 'get_experiment_results', arguments: { expId, endDay: '2026-11-01' } },
      { name: 'get_experiment_results', arguments: { expId, startDay: '2026-11-25' } },
    ]) {
      const res = await client.callTool(call)
      expect(res.isError, `${call.name} ${JSON.stringify(call.arguments)}`).toBe(true)
      expect(parseToolJson(res).statusCode).toBe(400)
    }

    // 4. get_cockpit >366d span returns isError: true (statusCode: 400)
    const longCockpit = await client.callTool({
      name: 'get_cockpit',
      arguments: { startDay: '2020-01-01', endDay: today },
    })
    expect(longCockpit.isError).toBe(true)
    expect(parseToolJson(longCockpit).statusCode).toBe(400)

    await client.close()
  })
})
