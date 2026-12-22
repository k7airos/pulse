import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { websites } from '../../database/schema'
import {
  assertGlobalAdmin,
  assertWebsiteAccess,
  createApiKey,
  getKeyById,
  listKeys,
  resolveWebsiteById,
  revokeKey,
} from '../../utils/auth/apiKey'
import type { AuthContext, Scope } from '../../utils/auth/apiKey'
import { assertResourceScope, resolveWriteScope } from '../../utils/auth/scope'
import { useDb, useSqlite } from '../../utils/db'
import { newId, newPublicId, newShareId } from '../../utils/ids'
import { EXTERNAL_CHANNELS, SOURCE_KEY_MAX, ingestChannelData, parseChannelCsv, upsertConnector } from '../../utils/store/channels'
import {
  createExperiment,
  deleteExperiment,
  getExperimentById,
  updateExperiment,
} from '../../utils/store/experiments'
import {
  createFunnel,
  deleteFunnel,
  listFunnels,
  updateFunnel,
} from '../../utils/store/funnels'
import { createGoal, deleteGoal, listGoals } from '../../utils/store/goals'
import { deleteSite, effectiveRetentionDays, pruneSite, rebuildAggregates } from '../../utils/store/maintenance'
import {
  VOC_CATEGORIES,
  VOC_PRIORITIES,
  VOC_SENTIMENTS,
  VOC_STATUSES,
  deleteVocItem,
  getVocById,
  updateVocItem,
} from '../../utils/store/voc'
import { isValidTz, siteTz } from '../../utils/tz'
import { daySchema, guardTool, loadSiteForMcp } from '../shared'

const funnelStepSchema = z.object({
  type: z.enum(['path', 'event']),
  value: z.string().trim().min(1).max(256),
})

const jsonChannelRecordSchema = z.object({
  day: daySchema,
  lagDays: z.number().int().min(0).max(30).optional(),
  metrics: z.record(z.string(), z.unknown()),
  dimensions: z.record(z.string(), z.unknown()).optional(),
})

const experimentVariantSchema = z.union([
  z.string().trim().min(1).max(64),
  z.object({
    key: z.string().trim().min(1).max(64),
    label: z.string().trim().max(128).optional(),
    description: z.string().trim().max(512).optional(),
  }),
])

function validateFunnelSteps(steps: Array<{ type: 'path' | 'event'; value: string }>) {
  for (const s of steps) {
    if (s.type === 'path' && !s.value.startsWith('/'))
      throw createError({ statusCode: 400, statusMessage: 'path steps must start with "/"' })
  }
}

export function registerAdminTools(server: McpServer, auth: AuthContext) {
  server.registerTool(
    'create_website',
    {
      description: 'Create a new website (global admin only). Optionally generates collect & read API keys.',
      inputSchema: z.object({
        name: z.string().min(1).max(128),
        domain: z.string().max(256).nullable().optional(),
        timezone: z.string().nullable().optional(),
        withKeys: z.boolean().optional().default(true),
      }),
    },
    guardTool(auth, 'admin', async (args: {
      name: string
      domain?: string | null
      timezone?: string | null
      withKeys?: boolean
    }) => {
      assertGlobalAdmin(auth)
      if (args.timezone && !isValidTz(args.timezone))
        throw createError({ statusCode: 400, statusMessage: 'Invalid timezone (IANA name expected)' })

      const id = newId('site')
      const publicId = newPublicId()
      const now = Date.now()
      const db = useDb()

      await db.insert(websites).values({
        id,
        name: args.name,
        domain: args.domain || null,
        publicId,
        createdAt: now,
        timezone: args.timezone || null,
      })

      let keys: Awaited<ReturnType<typeof createApiKey>>[] = []
      if (args.withKeys !== false) {
        const collect = await createApiKey({
          websiteId: id,
          name: `${args.name}-collect`,
          scopes: ['collect'],
        })
        const read = await createApiKey({
          websiteId: id,
          name: `${args.name}-read`,
          scopes: ['read'],
        })
        keys = [collect, read]
      }

      return {
        website: {
          id,
          name: args.name,
          domain: args.domain || null,
          publicId,
          createdAt: now,
          timezone: args.timezone || null,
        },
        keys,
      }
    }),
  )

  server.registerTool(
    'update_website',
    {
      description: 'Update website settings (name, domain, timezone, retentionDays). Rebuilds aggregates when timezone changes.',
      inputSchema: z.object({
        websiteId: z.string().trim().min(1).max(64),
        name: z.string().trim().min(1).max(128).optional(),
        domain: z.string().trim().max(256).nullable().optional(),
        timezone: z.string().nullable().optional(),
        retentionDays: z.number().int().min(0).max(3650).nullable().optional(),
      }),
    },
    guardTool(auth, 'admin', async (args: {
      websiteId: string
      name?: string
      domain?: string | null
      timezone?: string | null
      retentionDays?: number | null
    }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      if (args.timezone && !isValidTz(args.timezone))
        throw createError({ statusCode: 400, statusMessage: 'Invalid timezone (IANA name expected)' })

      const sqlite = useSqlite()
      const oldTz = siteTz(site)
      const next = {
        name: args.name ?? site.name,
        domain: args.domain === undefined ? site.domain : (args.domain || null),
        timezone: args.timezone === undefined ? site.timezone : (args.timezone || null),
        retentionDays: args.retentionDays === undefined ? site.retentionDays : args.retentionDays,
      }
      sqlite.prepare('UPDATE websites SET name = ?, domain = ?, timezone = ?, retention_days = ? WHERE id = ?')
        .run(next.name, next.domain, next.timezone, next.retentionDays, site.id)

      const newTz = siteTz(next)
      if (newTz !== oldTz)
        rebuildAggregates(site.id, oldTz, newTz)

      return { website: { ...site, ...next }, timezoneChanged: newTz !== oldTz }
    }),
  )

  server.registerTool(
    'delete_website',
    {
      description: 'Permanently delete a website and all associated events, rollups, goals, funnels, keys, and growth data (global admin only).',
      inputSchema: z.object({
        websiteId: z.string().trim().min(1).max(64),
      }),
    },
    guardTool(auth, 'admin', async (args: { websiteId: string }) => {
      assertGlobalAdmin(auth)
      const site = await resolveWebsiteById(args.websiteId)
      if (!site)
        throw createError({ statusCode: 404, statusMessage: 'Website not found' })
      deleteSite(site.id)
      return { ok: true, id: site.id }
    }),
  )

  server.registerTool(
    'manage_goal',
    {
      description: 'List, create, or delete conversion goals for a website (admin scope).',
      inputSchema: z.object({
        action: z.enum(['list', 'create', 'delete']),
        websiteId: z.string().trim().min(1).max(64),
        goalId: z.string().trim().min(1).max(64).optional(),
        name: z.string().trim().min(1).max(128).optional(),
        type: z.enum(['path', 'event']).optional(),
        value: z.string().trim().min(1).max(256).optional(),
      }),
    },
    guardTool(auth, 'admin', async (args: {
      action: 'list' | 'create' | 'delete'
      websiteId: string
      goalId?: string
      name?: string
      type?: 'path' | 'event'
      value?: string
    }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      if (args.action === 'list')
        return { goals: listGoals(site.id) }

      if (args.action === 'create') {
        if (!args.name || !args.type || !args.value)
          throw createError({ statusCode: 400, statusMessage: 'name, type, and value are required to create a goal' })
        if (args.type === 'path' && !args.value.startsWith('/'))
          throw createError({ statusCode: 400, statusMessage: 'path goals must start with "/" (end with * for a prefix)' })
        if (listGoals(site.id).length >= 50)
          throw createError({ statusCode: 400, statusMessage: 'Goal limit (50) reached' })
        return { goal: createGoal(site.id, { name: args.name, type: args.type, value: args.value }) }
      }

      if (!args.goalId)
        throw createError({ statusCode: 400, statusMessage: 'goalId is required to delete a goal' })
      if (!deleteGoal(site.id, args.goalId))
        throw createError({ statusCode: 404, statusMessage: 'Goal not found' })
      return { ok: true }
    }),
  )

  server.registerTool(
    'manage_funnel',
    {
      description: 'List, create, update, or delete conversion funnels for a website (admin scope).',
      inputSchema: z.object({
        action: z.enum(['list', 'create', 'update', 'delete']),
        websiteId: z.string().trim().min(1).max(64),
        funnelId: z.string().trim().min(1).max(64).optional(),
        name: z.string().trim().min(1).max(128).optional(),
        steps: z.array(funnelStepSchema).min(2).max(8).optional(),
        windowMinutes: z.number().int().min(1).max(10080).optional(),
      }),
    },
    guardTool(auth, 'admin', async (args: {
      action: 'list' | 'create' | 'update' | 'delete'
      websiteId: string
      funnelId?: string
      name?: string
      steps?: Array<{ type: 'path' | 'event'; value: string }>
      windowMinutes?: number
    }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      if (args.action === 'list')
        return { funnels: listFunnels(site.id) }

      if (args.action === 'create') {
        if (!args.name || !args.steps)
          throw createError({ statusCode: 400, statusMessage: 'name and steps are required to create a funnel' })
        validateFunnelSteps(args.steps)
        if (listFunnels(site.id).length >= 20)
          throw createError({ statusCode: 400, statusMessage: 'Funnel limit (20) reached' })
        return {
          funnel: createFunnel(site.id, {
            name: args.name,
            steps: args.steps,
            windowMinutes: args.windowMinutes ?? 1440,
          }),
        }
      }

      if (!args.funnelId)
        throw createError({ statusCode: 400, statusMessage: 'funnelId is required' })

      if (args.action === 'update') {
        if (args.name === undefined && args.steps === undefined && args.windowMinutes === undefined)
          throw createError({ statusCode: 400, statusMessage: 'At least one field (name, steps, windowMinutes) must be provided' })
        if (args.steps)
          validateFunnelSteps(args.steps)
        const funnel = updateFunnel(site.id, args.funnelId, {
          name: args.name,
          steps: args.steps,
          windowMinutes: args.windowMinutes,
        })
        if (!funnel)
          throw createError({ statusCode: 404, statusMessage: 'Funnel not found' })
        return { funnel }
      }

      if (!deleteFunnel(site.id, args.funnelId))
        throw createError({ statusCode: 404, statusMessage: 'Funnel not found' })
      return { ok: true }
    }),
  )

  server.registerTool(
    'manage_share',
    {
      description: 'Create, rotate, or revoke a public read-only share link for a website.',
      inputSchema: z.object({
        action: z.enum(['create', 'rotate', 'revoke']),
        websiteId: z.string().trim().min(1).max(64),
      }),
    },
    guardTool(auth, 'admin', async (args: {
      action: 'create' | 'rotate' | 'revoke'
      websiteId: string
    }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      if (args.action === 'revoke') {
        useSqlite().prepare('UPDATE websites SET share_id = NULL WHERE id = ?').run(site.id)
        return { ok: true }
      }
      const shareId = newShareId()
      useSqlite().prepare('UPDATE websites SET share_id = ? WHERE id = ?').run(shareId, site.id)
      return { shareId, path: `/share/${shareId}` }
    }),
  )

  server.registerTool(
    'manage_api_keys',
    {
      description: 'List, create, or revoke API keys (site-scoped or global admin).',
      inputSchema: z.object({
        action: z.enum(['list', 'create', 'revoke']),
        websiteId: z.string().trim().min(1).max(64).nullable().optional(),
        keyId: z.string().trim().min(1).max(64).optional(),
        name: z.string().trim().min(1).max(128).optional(),
        scopes: z.array(z.enum(['collect', 'read', 'admin'])).min(1).optional(),
      }),
    },
    guardTool(auth, 'admin', async (args: {
      action: 'list' | 'create' | 'revoke'
      websiteId?: string | null
      keyId?: string
      name?: string
      scopes?: Scope[]
    }) => {
      if (args.action === 'list') {
        if (args.websiteId) {
          const site = await loadSiteForMcp(auth, args.websiteId)
          return { keys: await listKeys(site.id) }
        }
        assertGlobalAdmin(auth)
        return { keys: await listKeys() }
      }

      if (args.action === 'create') {
        if (!args.name || !args.scopes?.length)
          throw createError({ statusCode: 400, statusMessage: 'name and scopes are required to create a key' })
        if (args.websiteId) {
          const site = await loadSiteForMcp(auth, args.websiteId)
          return { key: await createApiKey({ websiteId: site.id, name: args.name, scopes: args.scopes }) }
        }
        assertGlobalAdmin(auth)
        return { key: await createApiKey({ websiteId: null, name: args.name, scopes: args.scopes }) }
      }

      if (!args.keyId)
        throw createError({ statusCode: 400, statusMessage: 'keyId is required to revoke a key' })
      const existing = await getKeyById(args.keyId)
      if (!existing)
        throw createError({ statusCode: 404, statusMessage: 'Key not found' })
      if (existing.websiteId)
        assertWebsiteAccess(auth, existing.websiteId)
      else
        assertGlobalAdmin(auth)
      return await revokeKey(args.keyId)
    }),
  )

  server.registerTool(
    'manage_channel_connector',
    {
      description: 'Create or update an external channel connector (App Store, GitHub, X, Relay, custom).',
      inputSchema: z.object({
        websiteId: z.string().trim().max(64).nullable().optional(),
        channel: z.enum(EXTERNAL_CHANNELS),
        name: z.string().trim().min(1).max(128),
        sourceKey: z.string().trim().min(1).max(SOURCE_KEY_MAX).optional(),
        lagDays: z.number().int().min(0).max(30).optional(),
        webhookSecret: z.string().trim().min(8).max(256).nullable().optional(),
        config: z.record(z.string(), z.unknown()).optional(),
        enabled: z.boolean().optional(),
      }),
    },
    guardTool(auth, 'admin', async (args: {
      websiteId?: string | null
      channel: (typeof EXTERNAL_CHANNELS)[number]
      name: string
      sourceKey?: string
      lagDays?: number
      webhookSecret?: string | null
      config?: Record<string, unknown>
      enabled?: boolean
    }) => {
      const scopeId = await resolveWriteScope(auth, args.websiteId)
      const connector = upsertConnector({
        scopeId,
        channel: args.channel,
        name: args.name,
        sourceKey: args.sourceKey,
        lagDays: args.lagDays,
        webhookSecret: args.webhookSecret,
        config: args.config,
        enabled: args.enabled,
      })
      return { connector }
    }),
  )

  server.registerTool(
    'import_channel_data',
    {
      description: 'Bulk import external channel daily metrics in JSON or CSV format (up to 1000 rows).',
      inputSchema: z.object({
        websiteId: z.string().trim().max(64).nullable().optional(),
        channel: z.enum(EXTERNAL_CHANNELS),
        sourceKey: z.string().trim().min(1).max(SOURCE_KEY_MAX).optional(),
        lagDays: z.number().int().min(0).max(30).optional(),
        format: z.enum(['json', 'csv']),
        data: z.union([z.string().min(1), z.array(jsonChannelRecordSchema).min(1).max(1000)]),
      }),
    },
    guardTool(auth, 'admin', async (args: {
      websiteId?: string | null
      channel: (typeof EXTERNAL_CHANNELS)[number]
      sourceKey?: string
      lagDays?: number
      format: 'json' | 'csv'
      data: string | Array<z.infer<typeof jsonChannelRecordSchema>>
    }) => {
      const scopeId = await resolveWriteScope(auth, args.websiteId)
      let records
      if (args.format === 'csv') {
        if (typeof args.data !== 'string')
          throw createError({ statusCode: 400, statusMessage: 'csv format requires string data' })
        records = parseChannelCsv(args.data)
      }
      else {
        if (!Array.isArray(args.data))
          throw createError({ statusCode: 400, statusMessage: 'json format requires array data' })
        records = args.data
      }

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
    'manage_experiment',
    {
      description: 'Create, update, or delete an A/B or marketing experiment.',
      inputSchema: z.object({
        action: z.enum(['create', 'update', 'delete']),
        expId: z.string().trim().min(1).max(64).optional(),
        websiteId: z.string().trim().max(64).nullable().optional(),
        name: z.string().trim().min(1).max(128).optional(),
        hypothesis: z.string().trim().max(1000).nullable().optional(),
        channel: z.string().trim().min(1).max(64).optional(),
        status: z.enum(['draft', 'running', 'paused', 'completed']).optional(),
        controlVariant: z.string().trim().min(1).max(64).optional(),
        variants: z.array(experimentVariantSchema).min(2).max(16).optional(),
        targetMetric: z.string().trim().min(1).max(64).optional(),
        goalId: z.string().trim().max(64).nullable().optional(),
        goalType: z.enum(['path', 'event']).nullable().optional(),
        goalValue: z.string().trim().max(256).nullable().optional(),
        startDay: daySchema.nullable().optional(),
        endDay: daySchema.nullable().optional(),
      }),
    },
    guardTool(auth, 'admin', async (args: {
      action: 'create' | 'update' | 'delete'
      expId?: string
      websiteId?: string | null
      name?: string
      hypothesis?: string | null
      channel?: string
      status?: 'draft' | 'running' | 'paused' | 'completed'
      controlVariant?: string
      variants?: Array<z.infer<typeof experimentVariantSchema>>
      targetMetric?: string
      goalId?: string | null
      goalType?: 'path' | 'event' | null
      goalValue?: string | null
      startDay?: string | null
      endDay?: string | null
    }) => {
      if (args.action === 'create') {
        const scopeId = await resolveWriteScope(auth, args.websiteId)
        if (!args.name || !args.variants)
          throw createError({ statusCode: 400, statusMessage: 'name and variants are required to create an experiment' })
        const experiment = createExperiment({
          scopeId,
          name: args.name,
          hypothesis: args.hypothesis,
          channel: args.channel,
          status: args.status,
          controlVariant: args.controlVariant,
          variants: args.variants,
          targetMetric: args.targetMetric,
          goalId: args.goalId,
          goalType: args.goalType,
          goalValue: args.goalValue,
          startDay: args.startDay,
          endDay: args.endDay,
        })
        return { experiment }
      }

      if (!args.expId)
        throw createError({ statusCode: 400, statusMessage: 'expId is required' })
      const exp = getExperimentById(args.expId)
      if (!exp)
        throw createError({ statusCode: 404, statusMessage: 'Experiment not found' })
      assertResourceScope(auth, exp.scopeId)

      if (args.action === 'update') {
        const experiment = updateExperiment(exp, {
          name: args.name,
          hypothesis: args.hypothesis,
          channel: args.channel,
          status: args.status,
          controlVariant: args.controlVariant,
          variants: args.variants,
          targetMetric: args.targetMetric,
          goalId: args.goalId,
          goalType: args.goalType,
          goalValue: args.goalValue,
          startDay: args.startDay,
          endDay: args.endDay,
        })
        return { experiment }
      }

      deleteExperiment(exp.id)
      return { ok: true }
    }),
  )

  server.registerTool(
    'manage_voc',
    {
      description: 'Triage/update or delete a VOC feedback item.',
      inputSchema: z.object({
        action: z.enum(['update', 'delete']),
        vocId: z.string().trim().min(1).max(64),
        title: z.string().trim().max(256).nullable().optional(),
        content: z.string().trim().min(1).max(10_000).optional(),
        sentiment: z.enum(VOC_SENTIMENTS).optional(),
        category: z.enum(VOC_CATEGORIES).optional(),
        priority: z.enum(VOC_PRIORITIES).optional(),
        status: z.enum(VOC_STATUSES).optional(),
        tags: z.array(z.string().trim().min(1).max(48)).max(20).optional(),
      }),
    },
    guardTool(auth, 'admin', (args: {
      action: 'update' | 'delete'
      vocId: string
      title?: string | null
      content?: string
      sentiment?: (typeof VOC_SENTIMENTS)[number]
      category?: (typeof VOC_CATEGORIES)[number]
      priority?: (typeof VOC_PRIORITIES)[number]
      status?: (typeof VOC_STATUSES)[number]
      tags?: string[]
    }) => {
      const existing = getVocById(args.vocId)
      if (!existing)
        throw createError({ statusCode: 404, statusMessage: 'VOC feedback not found' })
      assertResourceScope(auth, existing.scopeId)

      if (args.action === 'delete') {
        deleteVocItem(args.vocId)
        return { ok: true }
      }

      if (
        args.title === undefined
        && args.content === undefined
        && args.sentiment === undefined
        && args.category === undefined
        && args.priority === undefined
        && args.status === undefined
        && args.tags === undefined
      ) {
        throw createError({ statusCode: 400, statusMessage: 'At least one field must be provided' })
      }

      return {
        item: updateVocItem(args.vocId, {
          title: args.title,
          content: args.content,
          sentiment: args.sentiment,
          category: args.category,
          priority: args.priority,
          status: args.status,
          tags: args.tags,
        }),
      }
    }),
  )

  server.registerTool(
    'prune_website',
    {
      description: 'Delete raw events older than `days` (or website retentionDays) while keeping daily rollups.',
      inputSchema: z.object({
        websiteId: z.string().trim().min(1).max(64),
        days: z.number().int().min(1).max(3650).optional(),
      }),
    },
    guardTool(auth, 'admin', async (args: { websiteId: string; days?: number }) => {
      const site = await loadSiteForMcp(auth, args.websiteId)
      const days = args.days ?? effectiveRetentionDays(site)
      if (!days)
        throw createError({ statusCode: 400, statusMessage: 'No retention configured; pass days' })
      const row = useSqlite().prepare('SELECT id, timezone, retention_days, pruned_before FROM websites WHERE id = ?')
        .get(site.id) as Parameters<typeof pruneSite>[0]
      return { days, ...pruneSite(row, days) }
    }),
  )
}
