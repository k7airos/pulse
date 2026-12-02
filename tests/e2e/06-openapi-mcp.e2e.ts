import http from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { UtcClock } from './fixtures'
import { McpE2eClient, startPulseServer, type PulseClient, type PulseServer } from './harness'

describe('Area 6: OpenAPI Spec (zh & en) & Scoped MCP Server (F20, F21)', () => {
  let srv: PulseServer
  let admin: PulseClient
  let siteAId: string
  let siteAPublicId: string
  let siteBId: string
  let siteAReadKey: string
  let siteAAdminKey: string
  const clock = new UtcClock()

  beforeAll(async () => {
    srv = await startPulseServer()
    admin = srv.adminClient()

    const siteA = (await admin.post('/v1/websites', { name: 'McpSiteA', domain: 'mcpa.example', timezone: 'UTC' })).data
    const siteB = (await admin.post('/v1/websites', { name: 'McpSiteB', domain: 'mcpb.example', timezone: 'UTC' })).data
    siteAId = siteA.website.id
    siteAPublicId = siteA.website.publicId
    siteBId = siteB.website.id

    siteAReadKey = (siteA.keys as Array<{ key: string; scopes: string[] }>)
      .find(k => k.scopes.includes('read') && !k.scopes.includes('admin'))!.key
    const siteAAdminRes = await admin.post(`/v1/websites/${siteAId}/keys`, {
      name: 'mcp-siteA-admin',
      scopes: ['admin', 'read', 'collect'],
    })
    siteAAdminKey = siteAAdminRes.data.key.key

    await admin.post('/v1/collect/batch', {
      items: [
        { websiteId: siteAPublicId, visitorId: 'mcp_v1', sessionId: 'mcp_s1', type: 'pageview', path: '/mcp-home', ts: clock.todayTs(3_000) },
      ],
    })
  })

  afterAll(async () => {
    await srv.stop()
  })

  // Tier 1
  it('T1-API-01: /v1/openapi.json (zh & en) covers all M1–M4 paths and security schemes', async () => {
    for (const langQuery of ['', '?lang=en']) {
      const res = await srv.client().get(`/v1/openapi.json${langQuery}`)
      expect(res.status).toBe(200)
      const doc = res.data
      expect(doc.openapi).toMatch(/^3\.0\./)

      const paths = Object.keys(doc.paths || {})
      const requiredPaths = [
        '/v1/auth/status',
        '/v1/auth/setup',
        '/v1/auth/login',
        '/v1/auth/logout',
        '/v1/auth/me',
        '/v1/auth/password',
        '/v1/auth/sessions',
        '/v1/websites/{id}/retention',
        '/v1/websites/{id}/attribution',
        '/v1/websites/{id}/cockpit',
        '/v1/websites/{id}/funnels/{funnelId}',
        '/v1/channels',
        '/v1/channels/connectors',
        '/v1/channels/ingest',
        '/v1/channels/import',
        '/v1/channels/webhook/{provider}',
        '/v1/channels/metrics',
        '/v1/cockpit',
        '/v1/experiments',
        '/v1/experiments/{expId}',
        '/v1/experiments/{expId}/metrics',
        '/v1/experiments/{expId}/results',
        '/v1/voc',
        '/v1/voc/{vocId}',
        '/v1/share/{shareId}/breakdown',
        '/v1/share/{shareId}/funnels',
        '/v1/mcp',
      ]
      for (const p of requiredPaths)
        expect(paths, `Missing OpenAPI path ${p} for ${langQuery || 'zh'}`).toContain(p)

      const schemes = Object.keys(doc.components?.securitySchemes || {})
      expect(schemes).toContain('ApiKeyAuth')
      expect(schemes).toContain('BearerAuth')
      expect(schemes).toContain('CookieAuth')
    }
  })

  it('T1-MCP-01: Streamable HTTP /v1/mcp completes initialize + tools/list with read, ingest, and admin tools', async () => {
    const mcp = McpE2eClient.connectHttp(srv.baseUrl, { apiKey: srv.bootstrapKey })
    try {
      const init = await mcp.initialize()
      expect(init.error).toBeUndefined()
      expect(init.result?.serverInfo?.name).toBeTruthy()

      const tools = await mcp.listTools()
      const names = tools.map(t => t.name)
      expect(names).toContain('get_cockpit')
      expect(names).toContain('get_report')
      expect(names).toContain('get_retention')
      expect(names).toContain('get_attribution')
      expect(names).toContain('query_voc')
      expect(names).toContain('collect_event')
      expect(names).toContain('ingest_channel_metrics')
      expect(names).toContain('create_voc')
      expect(names).toContain('create_website')
      expect(names).toContain('manage_goal')

      for (const t of tools)
        expect(t.inputSchema?.type).toBe('object')
    }
    finally {
      await mcp.close()
    }
  })

  it('T1-MCP-02: unauthenticated and invalid/revoked API keys are rejected (401) on /v1/mcp', async () => {
    const anonMcp = McpE2eClient.connectHttp(srv.baseUrl)
    const rAnon = await anonMcp.rawHttpPost({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'x', version: '1' } },
    })
    expect(rAnon.status).toBe(401)

    // Create & immediately revoke a key
    const kRes = await admin.post(`/v1/websites/${siteAId}/keys`, { name: 'mcp-revoked', scopes: ['read'] })
    const keyVal = kRes.data.key.key
    await admin.delete(`/v1/keys/${kRes.data.key.id}`)

    const revMcp = McpE2eClient.connectHttp(srv.baseUrl, { apiKey: keyVal })
    const rRev = await revMcp.rawHttpPost({
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'x', version: '1' } },
    })
    expect(rRev.status).toBe(401)
  })

  it('T1-MCP-03: read-only key allows MCP read tools and blocks write/ingest/admin tools', async () => {
    const mcp = McpE2eClient.connectHttp(srv.baseUrl, { apiKey: siteAReadKey })
    try {
      await mcp.initialize()

      const rep = await mcp.callTool('get_report', { websiteId: siteAId, days: 7 })
      expect(rep.isError).toBe(false)
      expect(rep.parsed?.totals?.pageviews).toBeGreaterThanOrEqual(1)

      const ret = await mcp.callTool('get_retention', { websiteId: siteAId, range: '7d' })
      expect(ret.isError).toBe(false)

      const attr = await mcp.callTool('get_attribution', { websiteId: siteAId, days: 14 })
      expect(attr.isError).toBe(false)

      const cock = await mcp.callTool('get_cockpit', { websiteId: siteAId, days: 7 })
      expect(cock.isError).toBe(false)

      const voc = await mcp.callTool('query_voc', { websiteId: siteAId })
      expect(voc.isError).toBe(false)

      // Forbidden write tools
      const w1 = await mcp.callTool('collect_event', { websiteId: siteAPublicId, type: 'pageview', path: '/nope' })
      expect(w1.isError).toBe(true)

      const w2 = await mcp.callTool('ingest_channel_metrics', {
        websiteId: siteAId,
        channel: 'appstore',
        sourceKey: 'x',
        day: clock.dayKey(0),
        metrics: { downloads: 1 },
      })
      expect(w2.isError).toBe(true)

      const w3 = await mcp.callTool('manage_goal', { action: 'create', websiteId: siteAId, name: 'G', type: 'path', value: '/g' })
      expect(w3.isError).toBe(true)

      const w4 = await mcp.callTool('create_website', { name: 'ForbiddenSite' })
      expect(w4.isError).toBe(true)
    }
    finally {
      await mcp.close()
    }
  })

  it('T1-MCP-04: site-bound admin key allows own site mutations but fails cross-site and global create_website', async () => {
    const mcp = McpE2eClient.connectHttp(srv.baseUrl, { apiKey: siteAAdminKey })
    try {
      await mcp.initialize()

      const ownReport = await mcp.callTool('get_report', { websiteId: siteAId, days: 7 })
      expect(ownReport.isError).toBe(false)

      const ownGoal = await mcp.callTool('manage_goal', {
        action: 'create',
        websiteId: siteAId,
        name: 'MCP SiteA Goal',
        type: 'path',
        value: '/mcp-home',
      })
      expect(ownGoal.isError).toBe(false)

      const otherSite = await mcp.callTool('get_report', { websiteId: siteBId, days: 7 })
      expect(otherSite.isError).toBe(true)

      const globalCreate = await mcp.callTool('create_website', { name: 'GlobalNotAllowed' })
      expect(globalCreate.isError).toBe(true)
    }
    finally {
      await mcp.close()
    }
  })

  it('T1-MCP-05: global admin E2E read/write via HTTP MCP & local stdio server/mcp/stdio.ts', async () => {
    const mcp = McpE2eClient.connectHttp(srv.baseUrl, { apiKey: srv.bootstrapKey })
    try {
      await mcp.initialize()

      const created = await mcp.callTool('create_website', { name: 'McpCreatedSite', domain: 'mcp-created.example', timezone: 'UTC' })
      expect(created.isError).toBe(false)
      const createdSiteId = created.parsed.website.id

      const ingest = await mcp.callTool('ingest_channel_metrics', {
        websiteId: createdSiteId,
        channel: 'appstore',
        sourceKey: 'mcp.app',
        day: clock.dayKey(-2),
        lagDays: 2,
        metrics: { downloads: 88, impressions: 1200 },
      })
      expect(ingest.isError).toBe(false)

      const voc = await mcp.callTool('create_voc', {
        websiteId: createdSiteId,
        source: 'discord',
        author: 'agent-tester',
        content: 'MCP created feedback item',
        sentiment: 'positive',
        category: 'feature',
      })
      expect(voc.isError).toBe(false)

      // Verify persisted via REST
      const restCockpit = await admin.get(`/v1/websites/${createdSiteId}/cockpit?days=7`)
      expect(restCockpit.status).toBe(200)
      expect(restCockpit.data.kpis.appstore.downloads).toBe(88)

      const restVoc = await admin.get(`/v1/voc?websiteId=${createdSiteId}`)
      expect(restVoc.status).toBe(200)
      expect(restVoc.data.total).toBe(1)
    }
    finally {
      await mcp.close()
    }

    // Stdio entrypoint verification
    if (!srv.attached && srv.dataDir) {
      const stdioMcp = await McpE2eClient.connectStdio({
        dataDir: srv.dataDir,
        apiKey: srv.bootstrapKey,
      })
      try {
        const init = await stdioMcp.initialize()
        expect(init.error).toBeUndefined()
        const tools = await stdioMcp.listTools()
        expect(tools.some(t => t.name === 'get_cockpit')).toBe(true)

        const cock = await stdioMcp.callTool('get_cockpit', { days: 7 })
        expect(cock.isError).toBe(false)
      }
      finally {
        await stdioMcp.close()
      }
    }
  })

  // Tier 2 Boundaries
  it('T2-MCP-01: unknown MCP tool name returns proper JSON-RPC / MCP error (not 500)', async () => {
    const mcp = McpE2eClient.connectHttp(srv.baseUrl, { apiKey: srv.bootstrapKey })
    try {
      await mcp.initialize()
      const res = await mcp.callTool('nonexistent_pulse_tool_xyz', {})
      expect(res.isError).toBe(true)
    }
    finally {
      await mcp.close()
    }
  })

  it('T2-MCP-02: invalid Zod arguments or unknown websiteId in MCP tools returns clean isError=true', async () => {
    const mcp = McpE2eClient.connectHttp(srv.baseUrl, { apiKey: srv.bootstrapKey })
    try {
      await mcp.initialize()
      const badId = await mcp.callTool('get_report', { websiteId: 'site_does_not_exist_999', days: 7 })
      expect(badId.isError).toBe(true)

      const badArgs = await mcp.callTool('collect_event', { websiteId: siteAPublicId, type: 'invalid_type' })
      expect(badArgs.isError).toBe(true)
    }
    finally {
      await mcp.close()
    }
  })

  it('T2-MCP-03: malformed JSON or oversized body to POST /v1/mcp returns 400 or 413 cleanly', async () => {
    const mcp = McpE2eClient.connectHttp(srv.baseUrl, { apiKey: srv.bootstrapKey })
    const malformed = await mcp.rawHttpPost('{not valid json')
    expect([400, 413]).toContain(malformed.status)

    const huge = `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"pad":"${'a'.repeat(600 * 1024)}"}}`
    const oversized = await mcp.rawHttpPost(huge)
    expect([400, 413]).toContain(oversized.status)
  })

  it('T2-API-01: GET /v1/openapi.json?lang=en has zero leftover Chinese characters in new M1–M4 summaries', async () => {
    const res = await srv.client().get('/v1/openapi.json?lang=en')
    expect(res.status).toBe(200)
    const paths = res.data.paths as Record<string, Record<string, { summary?: string; description?: string }>>
    const newPrefixes = ['/v1/auth/', '/v1/cockpit', '/v1/channels', '/v1/experiments', '/v1/voc', '/v1/mcp']
    const cjkRe = /[\u4e00-\u9fff]/
    for (const [pathKey, methods] of Object.entries(paths)) {
      if (!newPrefixes.some(p => pathKey.startsWith(p)))
        continue
      for (const [method, op] of Object.entries(methods)) {
        if (op?.summary)
          expect(cjkRe.test(op.summary), `Untranslated Chinese summary on ${method.toUpperCase()} ${pathKey}: ${op.summary}`).toBe(false)
      }
    }
  })

  it('T2-API-02: GET /v1/openapi.json respects X-Forwarded-Proto and Host headers when setting servers[0].url', async () => {
    const baseline = await srv.client().get('/v1/openapi.json')
    expect(baseline.status).toBe(200)
    expect(baseline.data.servers?.[0]?.url).toBe(srv.baseUrl)

    const target = new URL(srv.baseUrl)
    const specHttps = await new Promise<{ status: number; data: any }>((resolveReq, rejectReq) => {
      const req = http.request(
        {
          hostname: target.hostname,
          port: Number(target.port || (target.protocol === 'https:' ? 443 : 80)),
          path: '/v1/openapi.json',
          method: 'GET',
          headers: {
            host: 'analytics.example.org',
            'x-forwarded-proto': 'https',
          },
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', d => chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)))
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8')
            resolveReq({
              status: res.statusCode ?? 0,
              data: JSON.parse(text),
            })
          })
        },
      )
      req.on('error', rejectReq)
      req.end()
    })

    expect(specHttps.status).toBe(200)
    expect(specHttps.data.servers?.[0]?.url).toBe('https://analytics.example.org')
  })
})
