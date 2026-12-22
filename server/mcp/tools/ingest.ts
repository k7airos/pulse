import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  assertWebsiteAccess,
  resolveWebsiteById,
  resolveWebsiteByPublicId,
} from '../../utils/auth/apiKey'
import type { AuthContext } from '../../utils/auth/apiKey'
import { assertResourceScope, resolveWriteScope } from '../../utils/auth/scope'
import { collectItemSchema } from '../../utils/collectParse'
import { normLanguage } from '../../utils/enrich'
import { EXTERNAL_CHANNELS, SOURCE_KEY_MAX, ingestChannelData } from '../../utils/store/channels'
import { ingestEvent } from '../../utils/store/events'
import { getExperimentById, upsertExperimentMetrics } from '../../utils/store/experiments'
import {
  VOC_CATEGORIES,
  VOC_PRIORITIES,
  VOC_SENTIMENTS,
  VOC_SOURCES,
  VOC_STATUSES,
  upsertVocItems,
} from '../../utils/store/voc'
import type { VocInsertInput } from '../../utils/store/voc'
import { daySchema, guardTool } from '../shared'

const channelDailyRecordSchema = z.object({
  day: daySchema,
  lagDays: z.number().int().min(0).max(30).optional(),
  metrics: z.record(z.string(), z.unknown()),
  dimensions: z.record(z.string(), z.unknown()).optional(),
})

const snapshotSchema = z.object({
  snapshotAt: z.number().finite().optional(),
  status: z.string().trim().min(1).max(64).optional(),
  summary: z.record(z.string(), z.unknown()).optional(),
  items: z.array(z.unknown()).max(1000).optional(),
})

const experimentMetricRecordSchema = z.object({
  day: daySchema,
  variant: z.string().trim().min(1).max(64).optional(),
  variantKey: z.string().trim().min(1).max(64).optional(),
  exposures: z.number().int().min(0).max(100_000_000).optional(),
  impressions: z.number().int().min(0).max(100_000_000).optional(),
  clicks: z.number().int().min(0).max(100_000_000).optional(),
  conversions: z.number().int().min(0).max(100_000_000).optional(),
  value: z.number().min(0).max(1e12).optional(),
  notes: z.string().trim().max(512).nullable().optional(),
  mode: z.enum(['replace', 'increment']).optional(),
})

const vocItemSchema = z.object({
  websiteId: z.string().trim().max(64).nullable().optional(),
  externalId: z.string().trim().max(256).nullable().optional(),
  source: z.enum(VOC_SOURCES),
  author: z.string().trim().max(128).nullable().optional(),
  title: z.string().trim().max(256).nullable().optional(),
  content: z.string().trim().min(1).max(10_000),
  url: z.string().trim().max(1024).nullable().optional(),
  sentiment: z.enum(VOC_SENTIMENTS).optional(),
  category: z.enum(VOC_CATEGORIES).optional(),
  priority: z.enum(VOC_PRIORITIES).optional(),
  status: z.enum(VOC_STATUSES).optional(),
  tags: z.array(z.string().trim().min(1).max(48)).max(20).optional(),
  day: daySchema.optional(),
  createdAt: z.number().finite().optional(),
})

async function resolveSiteForCollect(auth: AuthContext, websiteIdOrPublicId: string) {
  const site = (await resolveWebsiteByPublicId(websiteIdOrPublicId)) || (await resolveWebsiteById(websiteIdOrPublicId))
  if (!site)
    throw createError({ statusCode: 404, statusMessage: 'Unknown websiteId' })
  assertWebsiteAccess(auth, site.id)
  return site
}

export function registerIngestTools(server: McpServer, auth: AuthContext) {
  server.registerTool(
    'collect_event',
    {
      description: 'Ingest a single pageview or custom event (accepts website publicId ws_... or internal id).',
      inputSchema: z.object(collectItemSchema.shape),
    },
    guardTool(auth, 'collect', async (args: z.infer<typeof collectItemSchema>) => {
      const site = await resolveSiteForCollect(auth, args.websiteId)
      if (args.type === 'event' && !args.name)
        throw createError({ statusCode: 400, statusMessage: 'event name required' })

      const r = await ingestEvent({
        website: site,
        type: args.type,
        name: args.name,
        path: args.path,
        url: args.url,
        referrer: args.referrer,
        props: args.props,
        sessionId: args.sessionId,
        visitorId: args.visitorId,
        ts: args.ts,
        env: {
          browser: args.browser ?? undefined,
          os: args.os ?? undefined,
          device: args.device ?? undefined,
          country: args.country?.toUpperCase(),
          language: normLanguage(args.language),
        },
      })
      return { ok: true, accepted: 1, id: r.id, ts: r.ts }
    }),
  )

  server.registerTool(
    'collect_batch',
    {
      description: 'Ingest a batch of up to 100 pageview/event records.',
      inputSchema: z.object({
        items: z.array(collectItemSchema).min(1).max(100),
      }),
    },
    guardTool(auth, 'collect', async (args: { items: Array<z.infer<typeof collectItemSchema>> }) => {
      const resolved = []
      for (const item of args.items) {
        const site = await resolveSiteForCollect(auth, item.websiteId)
        if (item.type === 'event' && !item.name)
          throw createError({ statusCode: 400, statusMessage: 'event name required' })
        resolved.push({ item, site })
      }
      const ids: string[] = []
      for (const { item, site } of resolved) {
        const r = await ingestEvent({
          website: site,
          type: item.type,
          name: item.name,
          path: item.path,
          url: item.url,
          referrer: item.referrer,
          props: item.props,
          sessionId: item.sessionId,
          visitorId: item.visitorId,
          ts: item.ts,
          env: {
            browser: item.browser ?? undefined,
            os: item.os ?? undefined,
            device: item.device ?? undefined,
            country: item.country?.toUpperCase(),
            language: normLanguage(item.language),
          },
        })
        ids.push(r.id)
      }
      return { ok: true, accepted: ids.length, ids }
    }),
  )

  server.registerTool(
    'ingest_channel_metrics',
    {
      description: 'Idempotently upsert external channel daily metrics or snapshots (App Store, GitHub, X, Relay, ads, custom). For ad spend use channel "ads", sourceKey = the campaign as diagnose_acquisition writes it ("utm_source / utm_medium / utm_campaign") and metrics { "spend": 120 } per day, in one currency for all campaigns.',
      inputSchema: z.object({
        websiteId: z.string().trim().max(64).nullable().optional(),
        channel: z.enum(EXTERNAL_CHANNELS),
        sourceKey: z.string().trim().min(1).max(SOURCE_KEY_MAX).optional(),
        mode: z.enum(['daily', 'snapshot']).optional(),
        day: daySchema.optional(),
        lagDays: z.number().int().min(0).max(30).optional(),
        metrics: z.record(z.string(), z.unknown()).optional(),
        dimensions: z.record(z.string(), z.unknown()).optional(),
        records: z.array(channelDailyRecordSchema).min(1).max(1000).optional(),
        snapshot: snapshotSchema.optional(),
      }),
    },
    guardTool(auth, 'collect', async (args: {
      websiteId?: string | null
      channel: (typeof EXTERNAL_CHANNELS)[number]
      sourceKey?: string
      mode?: 'daily' | 'snapshot'
      day?: string
      lagDays?: number
      metrics?: Record<string, unknown>
      dimensions?: Record<string, unknown>
      records?: Array<z.infer<typeof channelDailyRecordSchema>>
      snapshot?: z.infer<typeof snapshotSchema>
    }) => {
      const scopeId = await resolveWriteScope(auth, args.websiteId)
      const mode = args.mode || (args.snapshot ? 'snapshot' : 'daily')

      if (mode === 'snapshot') {
        if (!args.snapshot)
          throw createError({ statusCode: 400, statusMessage: 'snapshot payload required for snapshot mode' })
        return ingestChannelData({
          scopeId,
          channel: args.channel,
          sourceKey: args.sourceKey,
          mode: 'snapshot',
          snapshot: args.snapshot,
        })
      }

      const records = args.records || (args.day && args.metrics
        ? [{ day: args.day, lagDays: args.lagDays, metrics: args.metrics, dimensions: args.dimensions }]
        : null)
      if (!records)
        throw createError({ statusCode: 400, statusMessage: 'Provide records[] or day + metrics' })

      return ingestChannelData({
        scopeId,
        channel: args.channel,
        sourceKey: args.sourceKey,
        mode: 'daily',
        lagDays: args.lagDays,
        records,
      })
    }),
  )

  server.registerTool(
    'record_experiment_metrics',
    {
      description: 'Record or increment daily exposure/impression/click/conversion metrics for an experiment.',
      inputSchema: z.object({
        expId: z.string().trim().min(1).max(64),
        records: z.array(experimentMetricRecordSchema).min(1).max(366).optional(),
        day: daySchema.optional(),
        variant: z.string().trim().min(1).max(64).optional(),
        variantKey: z.string().trim().min(1).max(64).optional(),
        exposures: z.number().int().min(0).max(100_000_000).optional(),
        impressions: z.number().int().min(0).max(100_000_000).optional(),
        clicks: z.number().int().min(0).max(100_000_000).optional(),
        conversions: z.number().int().min(0).max(100_000_000).optional(),
        value: z.number().min(0).max(1e12).optional(),
        notes: z.string().trim().max(512).nullable().optional(),
        mode: z.enum(['replace', 'increment']).optional(),
      }),
    },
    guardTool(auth, 'collect', (args: {
      expId: string
      records?: Array<z.infer<typeof experimentMetricRecordSchema>>
      day?: string
      variant?: string
      variantKey?: string
      exposures?: number
      impressions?: number
      clicks?: number
      conversions?: number
      value?: number
      notes?: string | null
      mode?: 'replace' | 'increment'
    }) => {
      const exp = getExperimentById(args.expId)
      if (!exp)
        throw createError({ statusCode: 404, statusMessage: 'Experiment not found' })
      assertResourceScope(auth, exp.scopeId)

      const rawList = args.records || (args.day
        ? [{
            day: args.day,
            variant: args.variant,
            variantKey: args.variantKey,
            exposures: args.exposures,
            impressions: args.impressions,
            clicks: args.clicks,
            conversions: args.conversions,
            value: args.value,
            notes: args.notes,
            mode: args.mode,
          }]
        : null)

      if (!rawList)
        throw createError({ statusCode: 400, statusMessage: 'Provide records[] or day + variant' })

      const normalized = rawList.map((r) => {
        const variant = r.variant || r.variantKey
        if (!variant)
          throw createError({ statusCode: 400, statusMessage: 'variant or variantKey is required' })
        return {
          day: r.day,
          variant,
          exposures: r.exposures,
          impressions: r.impressions,
          clicks: r.clicks,
          conversions: r.conversions,
          value: r.value,
          notes: r.notes,
          mode: r.mode,
        }
      })

      return upsertExperimentMetrics(exp, normalized)
    }),
  )

  server.registerTool(
    'create_voc',
    {
      description: 'Ingest a single VOC feedback item or a batch of up to 200 items.',
      inputSchema: z.object({
        websiteId: z.string().trim().max(64).nullable().optional(),
        items: z.array(vocItemSchema).min(1).max(200).optional(),
        externalId: z.string().trim().max(256).nullable().optional(),
        source: z.enum(VOC_SOURCES).optional(),
        author: z.string().trim().max(128).nullable().optional(),
        title: z.string().trim().max(256).nullable().optional(),
        content: z.string().trim().min(1).max(10_000).optional(),
        url: z.string().trim().max(1024).nullable().optional(),
        sentiment: z.enum(VOC_SENTIMENTS).optional(),
        category: z.enum(VOC_CATEGORIES).optional(),
        priority: z.enum(VOC_PRIORITIES).optional(),
        status: z.enum(VOC_STATUSES).optional(),
        tags: z.array(z.string().trim().min(1).max(48)).max(20).optional(),
        day: daySchema.optional(),
        createdAt: z.number().finite().optional(),
      }),
    },
    guardTool(auth, 'collect', async (args: {
      websiteId?: string | null
      items?: Array<z.infer<typeof vocItemSchema>>
      externalId?: string | null
      source?: (typeof VOC_SOURCES)[number]
      author?: string | null
      title?: string | null
      content?: string
      url?: string | null
      sentiment?: (typeof VOC_SENTIMENTS)[number]
      category?: (typeof VOC_CATEGORIES)[number]
      priority?: (typeof VOC_PRIORITIES)[number]
      status?: (typeof VOC_STATUSES)[number]
      tags?: string[]
      day?: string
      createdAt?: number
    }) => {
      const isBatch = Array.isArray(args.items)
      let rawItems: Array<z.infer<typeof vocItemSchema>>
      if (isBatch) {
        rawItems = args.items!
      }
      else {
        if (!args.source || !args.content)
          throw createError({ statusCode: 400, statusMessage: 'Provide items[] or source + content' })
        rawItems = [{
          websiteId: args.websiteId,
          externalId: args.externalId,
          source: args.source,
          author: args.author,
          title: args.title,
          content: args.content,
          url: args.url,
          sentiment: args.sentiment,
          category: args.category,
          priority: args.priority,
          status: args.status,
          tags: args.tags,
          day: args.day,
          createdAt: args.createdAt,
        }]
      }

      const scopeCache = new Map<string, string>()
      const resolved: VocInsertInput[] = []
      for (const item of rawItems) {
        const rawSite = item.websiteId !== undefined ? item.websiteId : args.websiteId
        const cacheKey = rawSite ? rawSite.trim() : '__global__'
        let scopeId = scopeCache.get(cacheKey)
        if (!scopeId) {
          scopeId = await resolveWriteScope(auth, rawSite)
          scopeCache.set(cacheKey, scopeId)
        }
        resolved.push({
          scopeId,
          externalId: item.externalId,
          source: item.source,
          author: item.author,
          title: item.title,
          content: item.content,
          url: item.url,
          sentiment: item.sentiment,
          category: item.category,
          priority: item.priority,
          status: item.status,
          tags: item.tags,
          day: item.day,
          createdAt: item.createdAt,
        })
      }

      const saved = upsertVocItems(resolved)
      return isBatch
        ? { items: saved, count: saved.length }
        : { item: saved[0], items: saved, count: saved.length }
    }),
  )
}
