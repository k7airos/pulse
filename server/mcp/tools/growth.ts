import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { assertWebsiteAccess, resolveWebsiteById } from '../../utils/auth/apiKey'
import type { AuthContext } from '../../utils/auth/apiKey'
import { GLOBAL_SCOPE, assertResourceScope, resolveReadScopeFilter } from '../../utils/auth/scope'
import { EXTERNAL_CHANNELS, SOURCE_KEY_MAX, listConnectorsAndSummary, queryChannelMetrics } from '../../utils/store/channels'
import { buildCockpit } from '../../utils/store/cockpit'
import { getExperimentById, getExperimentResults, listExperiments } from '../../utils/store/experiments'
import {
  VOC_CATEGORIES,
  VOC_PRIORITIES,
  VOC_SENTIMENTS,
  VOC_SOURCES,
  VOC_STATUSES,
  queryVoc,
} from '../../utils/store/voc'
import { daySchema, guardTool } from '../shared'

export function registerGrowthTools(server: McpServer, auth: AuthContext) {
  server.registerTool(
    'get_cockpit',
    {
      description: 'Get unified Growth Cockpit view: App Store, GitHub, Zero-Link, Relay snapshots, resonance chart, short-video posts with warning signals (shortVideo), funnels, experiments, and VOC summary.',
      inputSchema: z.object({
        websiteId: z.string().trim().max(64).optional(),
        days: z.number().int().min(1).max(90).optional(),
        startDay: daySchema.optional(),
        endDay: daySchema.optional(),
      }),
    },
    guardTool(auth, 'read', async (args: {
      websiteId?: string
      days?: number
      startDay?: string
      endDay?: string
    }) => {
      const rawWebsiteId = args.websiteId?.trim() || null
      let scopeId = GLOBAL_SCOPE
      let domain: string | null = null
      let timezone: string | null = null
      let title = 'Growth Cockpit'

      if (auth.websiteId) {
        if (rawWebsiteId && rawWebsiteId !== auth.websiteId)
          throw createError({ statusCode: 403, statusMessage: 'API key not allowed for this website' })
        const site = await resolveWebsiteById(auth.websiteId)
        if (!site)
          throw createError({ statusCode: 404, statusMessage: 'Website not found' })
        scopeId = site.id
        domain = site.domain
        timezone = site.timezone
        title = `${site.name} — Growth Cockpit`
      }
      else if (rawWebsiteId && rawWebsiteId !== GLOBAL_SCOPE) {
        assertWebsiteAccess(auth, rawWebsiteId)
        const site = await resolveWebsiteById(rawWebsiteId)
        if (!site)
          throw createError({ statusCode: 404, statusMessage: 'Website not found' })
        scopeId = site.id
        domain = site.domain
        timezone = site.timezone
        title = `${site.name} — Growth Cockpit`
      }

      return buildCockpit({
        scopeId,
        domain,
        timezone,
        title,
        days: args.days,
        startDay: args.startDay,
        endDay: args.endDay,
      })
    }),
  )

  server.registerTool(
    'list_channels',
    {
      description: 'List configured external channel connectors and ingestion summaries.',
      inputSchema: z.object({
        websiteId: z.string().trim().max(64).optional(),
      }),
    },
    guardTool(auth, 'read', (args: { websiteId?: string }) => {
      const scopeId = resolveReadScopeFilter(auth, args.websiteId)
      return listConnectorsAndSummary(scopeId)
    }),
  )

  server.registerTool(
    'query_channel_metrics',
    {
      description: 'Query external channel daily metrics and optional snapshot history (App Store, GitHub, X, Relay, ads, custom).',
      inputSchema: z.object({
        websiteId: z.string().trim().max(64).optional(),
        channel: z.enum(EXTERNAL_CHANNELS).optional(),
        sourceKey: z.string().trim().max(SOURCE_KEY_MAX).optional(),
        startDay: daySchema.optional(),
        endDay: daySchema.optional(),
        includeSnapshots: z.boolean().optional(),
      }),
    },
    guardTool(auth, 'read', (args: {
      websiteId?: string
      channel?: (typeof EXTERNAL_CHANNELS)[number]
      sourceKey?: string
      startDay?: string
      endDay?: string
      includeSnapshots?: boolean
    }) => {
      const scopeId = resolveReadScopeFilter(auth, args.websiteId)
      return queryChannelMetrics({
        scopeId,
        channel: args.channel || null,
        sourceKey: args.sourceKey?.trim() || null,
        startDay: args.startDay || null,
        endDay: args.endDay || null,
        includeSnapshots: Boolean(args.includeSnapshots),
      })
    }),
  )

  server.registerTool(
    'list_experiments',
    {
      description: 'List A/B and marketing experiments visible to the current credentials.',
      inputSchema: z.object({
        websiteId: z.string().trim().max(64).optional(),
        status: z.enum(['draft', 'running', 'paused', 'completed']).optional(),
        channel: z.string().trim().max(64).optional(),
      }),
    },
    guardTool(auth, 'read', (args: {
      websiteId?: string
      status?: 'draft' | 'running' | 'paused' | 'completed'
      channel?: string
    }) => {
      const scopeId = resolveReadScopeFilter(auth, args.websiteId)
      return {
        experiments: listExperiments({
          scopeId,
          status: args.status || null,
          channel: args.channel?.trim() || null,
        }),
      }
    }),
  )

  server.registerTool(
    'get_experiment_results',
    {
      description: 'Compute A/B experiment results per variant (manual + auto-tagged events), lift, p-value, and 95% significance.',
      inputSchema: z.object({
        expId: z.string().trim().min(1).max(64),
        startDay: daySchema.optional(),
        endDay: daySchema.optional(),
        includeAutoEvents: z.boolean().optional(),
      }),
    },
    guardTool(auth, 'read', (args: {
      expId: string
      startDay?: string
      endDay?: string
      includeAutoEvents?: boolean
    }) => {
      const exp = getExperimentById(args.expId)
      if (!exp)
        throw createError({ statusCode: 404, statusMessage: 'Experiment not found' })
      assertResourceScope(auth, exp.scopeId)
      return getExperimentResults(exp, {
        startDay: args.startDay,
        endDay: args.endDay,
        includeAutoEvents: args.includeAutoEvents !== false,
      })
    }),
  )

  server.registerTool(
    'query_voc',
    {
      description: 'Query community & VOC feedback items with multi-dimensional filters and summary rollups.',
      inputSchema: z.object({
        websiteId: z.string().trim().max(64).optional(),
        source: z.enum(VOC_SOURCES).optional(),
        sentiment: z.enum(VOC_SENTIMENTS).optional(),
        category: z.enum(VOC_CATEGORIES).optional(),
        status: z.enum(VOC_STATUSES).optional(),
        priority: z.enum(VOC_PRIORITIES).optional(),
        tag: z.string().trim().max(48).optional(),
        q: z.string().trim().max(256).optional(),
        startDay: daySchema.optional(),
        endDay: daySchema.optional(),
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).max(100_000).optional(),
      }),
    },
    guardTool(auth, 'read', (args: {
      websiteId?: string
      source?: (typeof VOC_SOURCES)[number]
      sentiment?: (typeof VOC_SENTIMENTS)[number]
      category?: (typeof VOC_CATEGORIES)[number]
      status?: (typeof VOC_STATUSES)[number]
      priority?: (typeof VOC_PRIORITIES)[number]
      tag?: string
      q?: string
      startDay?: string
      endDay?: string
      limit?: number
      offset?: number
    }) => {
      const scopeId = resolveReadScopeFilter(auth, args.websiteId)
      return queryVoc({
        scopeId,
        source: args.source || null,
        sentiment: args.sentiment || null,
        category: args.category || null,
        status: args.status || null,
        priority: args.priority || null,
        tag: args.tag?.trim() || null,
        q: args.q?.trim() || null,
        startDay: args.startDay || null,
        endDay: args.endDay || null,
        limit: args.limit,
        offset: args.offset,
      })
    }),
  )
}
