import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { websites } from '../../database/schema'
import { hasScope } from '../../utils/auth/apiKey'
import type { AuthContext } from '../../utils/auth/apiKey'
import { resolveReadScopeFilter } from '../../utils/auth/scope'
import { useDb } from '../../utils/db'
import { intParam, rangeParams } from '../../utils/http'
import { resolveRange } from '../../utils/siteRequest'
import { getInterest, getTimeseries, getTotals, listEvents } from '../../utils/store/events'
import { FILTER_KEYS, parseFilters } from '../../utils/store/filters'
import { FUNNEL_GROUP_BY, getFunnel, runFunnel } from '../../utils/store/funnels'
import { goalStats, listGoals } from '../../utils/store/goals'
import { getOverviewForSites, getWebsiteOverview } from '../../utils/store/overview'
import { buildBreakdown, buildFunnels, buildReport } from '../../utils/store/report'
import { getRetention } from '../../utils/store/retention'
import { getAttribution } from '../../utils/store/attribution'
import { filterInputShape, guardTool, loadSiteForMcp, rangeInputShape } from '../shared'

export function registerAnalyticsTools(server: McpServer, auth: AuthContext) {
  server.registerTool(
    'list_websites',
    {
      description: 'List websites accessible to the current credentials (shareId is redacted unless admin).',
      inputSchema: z.object({}),
    },
    guardTool(auth, 'read', async () => {
      const db = useDb()
      const isAdmin = hasScope(auth, 'admin')
      const rows = auth.websiteId
        ? await db.select().from(websites).where(eq(websites.id, auth.websiteId))
        : await db.select().from(websites)
      return { websites: rows.map(w => ({ ...w, shareId: isAdmin ? w.shareId : null })) }
    }),
  )

  server.registerTool(
    'get_overview',
    {
      description: 'Get 1d/7d/30d multi-window stats, 14d sparkline, and 5-minute online visitors across accessible websites.',
      inputSchema: z.object({
        websiteId: z.string().trim().min(1).max(64).optional(),
      }),
    },
    guardTool(auth, 'read', async (args: { websiteId?: string }) => {
      const scope = resolveReadScopeFilter(auth, args.websiteId)
      const db = useDb()
      const isAdmin = hasScope(auth, 'admin')
      const sites = scope
        ? await db.select().from(websites).where(eq(websites.id, scope))
        : await db.select().from(websites)
      const data = getOverviewForSites(sites)
      const byId = new Map(data.map(d => [d.websiteId, d]))
      return {
        now: Date.now(),
        sites: sites.map(s => ({ ...s, shareId: isAdmin ? s.shareId : null, ...byId.get(s.id)! })),
      }
    }),
  )

  server.registerTool(
    'get_website_overview',
    {
      description: 'Get 1d/7d/30d overview with period-over-period change for a single website.',
      inputSchema: z.object({
        websiteId: z.string().trim().min(1).max(64),
      }),
    },
    guardTool(auth, 'read', async (args: { websiteId: string }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      const overview = getWebsiteOverview(site)
      return {
        websiteId: site.id,
        publicId: site.publicId,
        name: site.name,
        ...overview,
      }
    }),
  )

  server.registerTool(
    'get_report',
    {
      description: 'Get full website report: totals, daily series, optional period comparison, top panels, and goal conversions.',
      inputSchema: z.object({
        websiteId: z.string().trim().min(1).max(64),
        ...rangeInputShape,
        compare: z.enum(['prev', 'year']).optional(),
        ...filterInputShape,
      }),
    },
    guardTool(auth, 'read', async (args: Record<string, unknown> & { websiteId: string }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      return buildReport(site, args)
    }),
  )

  server.registerTool(
    'get_breakdown',
    {
      description: 'Get top rankings for a single analytics dimension (path, event, referrer, channel, utm_*, country, browser, os, device, language).',
      inputSchema: z.object({
        websiteId: z.string().trim().min(1).max(64),
        by: z.enum(FILTER_KEYS),
        ...rangeInputShape,
        limit: z.number().int().min(1).max(100).optional(),
        ...filterInputShape,
      }),
    },
    guardTool(auth, 'read', async (args: Record<string, unknown> & { websiteId: string }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      return buildBreakdown(site, args)
    }),
  )

  server.registerTool(
    'get_timeseries',
    {
      description: 'Get zero-filled daily pageviews, events, and visitors timeseries in the website timezone.',
      inputSchema: z.object({
        websiteId: z.string().trim().min(1).max(64),
        ...rangeInputShape,
        ...filterInputShape,
      }),
    },
    guardTool(auth, 'read', async (args: Record<string, unknown> & { websiteId: string }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      const { startDay, endDay } = resolveRange(site, args, 30)
      return {
        websiteId: site.id,
        startDay,
        endDay,
        series: getTimeseries(site.id, startDay, endDay, parseFilters(args)),
      }
    }),
  )

  server.registerTool(
    'list_events',
    {
      description: 'List raw pageview and custom event records for a website within a time window.',
      inputSchema: z.object({
        websiteId: z.string().trim().min(1).max(64),
        name: z.string().max(128).optional(),
        pathPrefix: z.string().max(512).optional(),
        startAt: z.number().optional(),
        endAt: z.number().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      }),
    },
    guardTool(auth, 'read', async (args: {
      websiteId: string
      name?: string
      pathPrefix?: string
      startAt?: number
      endAt?: number
      limit?: number
    }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      const { startAt, endAt } = rangeParams(args as Record<string, unknown>)
      const events = await listEvents({
        websiteId: site.id,
        name: args.name?.slice(0, 128),
        pathPrefix: args.pathPrefix?.slice(0, 512),
        startAt,
        endAt,
        limit: intParam(args.limit, 50, 1, 200),
      })
      return { websiteId: site.id, events }
    }),
  )

  server.registerTool(
    'get_interest',
    {
      description: 'Get social-proof visitor/event interest count for a pathPrefix or eventName.',
      inputSchema: z.object({
        websiteId: z.string().trim().min(1).max(64),
        pathPrefix: z.string().max(512).optional(),
        eventName: z.string().max(128).optional(),
        days: z.number().int().min(1).max(30).optional(),
      }),
    },
    guardTool(auth, 'read', async (args: {
      websiteId: string
      pathPrefix?: string
      eventName?: string
      days?: number
    }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      if (!args.pathPrefix && !args.eventName)
        throw createError({ statusCode: 400, statusMessage: 'pathPrefix or eventName required' })
      const result = await getInterest({
        websiteId: site.id,
        pathPrefix: args.pathPrefix?.slice(0, 512),
        eventName: args.eventName?.slice(0, 128),
        days: intParam(args.days, 7, 1, 30),
      })
      return { websiteId: site.id, publicId: site.publicId, ...result }
    }),
  )

  server.registerTool(
    'get_retention',
    {
      description: 'Get deduplicated DAU/WAU/MAU stickiness and cohort retention matrix.',
      inputSchema: z.object({
        websiteId: z.string().trim().min(1).max(64),
        ...rangeInputShape,
        granularity: z.enum(['day', 'week']).optional(),
        offsets: z.array(z.number().int().min(0).max(365)).max(20).optional(),
        ...filterInputShape,
      }),
    },
    guardTool(auth, 'read', async (args: Record<string, unknown> & {
      websiteId: string
      granularity?: 'day' | 'week'
      offsets?: number[]
    }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      const { startDay, endDay } = resolveRange(site, args, 30)
      const granularity = args.granularity === 'week' ? 'week' : 'day'
      return {
        startDay,
        endDay,
        granularity,
        ...getRetention(site.id, {
          startDay,
          endDay,
          granularity,
          offsets: args.offsets,
          filters: parseFilters(args),
        }),
      }
    }),
  )

  server.registerTool(
    'get_attribution',
    {
      description: 'Get omni-channel attribution (session, first_touch, last_non_direct), UTM breakdown, and zero-link attribution multiplier.',
      inputSchema: z.object({
        websiteId: z.string().trim().min(1).max(64),
        ...rangeInputShape,
        model: z.enum(['session', 'first_touch', 'last_non_direct']).optional(),
        goalId: z.string().max(64).optional(),
        source: z.enum(['site', 'github', 'combined']).optional(),
        zeroLinkNumerator: z.array(z.string().max(64)).max(16).optional(),
        zeroLinkDenominator: z.array(z.string().max(64)).max(16).optional(),
        ...filterInputShape,
      }),
    },
    guardTool(auth, 'read', async (args: Record<string, unknown> & {
      websiteId: string
      model?: 'session' | 'first_touch' | 'last_non_direct'
      goalId?: string
      source?: 'site' | 'github' | 'combined'
      zeroLinkNumerator?: string[]
      zeroLinkDenominator?: string[]
    }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      const { startDay, endDay } = resolveRange(site, args, 14)
      return {
        startDay,
        endDay,
        ...getAttribution(site, {
          startDay,
          endDay,
          model: args.model || 'session',
          goalId: args.goalId?.trim() || undefined,
          source: args.source || 'site',
          filters: parseFilters(args),
          zeroLinkNumerator: args.zeroLinkNumerator,
          zeroLinkDenominator: args.zeroLinkDenominator,
        }),
      }
    }),
  )

  server.registerTool(
    'get_funnels',
    {
      description: 'Evaluate all funnels (or a specific funnelId) with optional groupBy segmentation.',
      inputSchema: z.object({
        websiteId: z.string().trim().min(1).max(64),
        funnelId: z.string().trim().min(1).max(64).optional(),
        ...rangeInputShape,
        groupBy: z.enum(FUNNEL_GROUP_BY).optional(),
        ...filterInputShape,
      }),
    },
    guardTool(auth, 'read', async (args: Record<string, unknown> & {
      websiteId: string
      funnelId?: string
      groupBy?: (typeof FUNNEL_GROUP_BY)[number]
    }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      if (args.funnelId) {
        const funnel = getFunnel(site.id, args.funnelId)
        if (!funnel)
          throw createError({ statusCode: 404, statusMessage: 'Funnel not found' })
        const { startDay, endDay } = resolveRange(site, args)
        const result = runFunnel(site.id, funnel, startDay, endDay, parseFilters(args), {
          groupBy: args.groupBy,
        })
        return {
          funnel,
          startDay,
          endDay,
          result,
          ...(result.groups ? { groups: result.groups } : {}),
        }
      }
      return buildFunnels(site, args)
    }),
  )

  server.registerTool(
    'list_goals',
    {
      description: 'List configured goals and their conversion counts/rates for a website (read-scoped).',
      inputSchema: z.object({
        websiteId: z.string().trim().min(1).max(64),
        ...rangeInputShape,
        ...filterInputShape,
      }),
    },
    guardTool(auth, 'read', async (args: Record<string, unknown> & { websiteId: string }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      const { startDay, endDay } = resolveRange(site, args)
      const filters = parseFilters(args)
      const total = getTotals(site.id, startDay, endDay, filters).visitors
      return {
        startDay,
        endDay,
        goals: listGoals(site.id).map(g => ({
          ...g,
          ...goalStats(site.id, g, startDay, endDay, filters, total),
        })),
      }
    }),
  )
}
