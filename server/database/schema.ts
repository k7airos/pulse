import { sql } from 'drizzle-orm'
import { sqliteTable, text, integer, real, index, uniqueIndex } from 'drizzle-orm/sqlite-core'

export const websites = sqliteTable('websites', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  domain: text('domain'),
  publicId: text('public_id').notNull().unique(),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
  timezone: text('timezone'), // IANA; null = server zone
  shareId: text('share_id').unique(), // public read-only link token; null = not shared
  retentionDays: integer('retention_days'), // null = global default (PULSE_RETENTION_DAYS); 0 = keep forever
  prunedBefore: integer('pruned_before', { mode: 'number' }), // raw events older than this were deleted
})

export const apiKeys = sqliteTable('api_keys', {
  id: text('id').primaryKey(),
  websiteId: text('website_id'), // null = global (admin)
  name: text('name').notNull(),
  keyPrefix: text('key_prefix').notNull(),
  keyHash: text('key_hash').notNull().unique(),
  scopes: text('scopes').notNull(), // comma: collect,read,admin
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
  revokedAt: integer('revoked_at', { mode: 'number' }),
  lastUsedAt: integer('last_used_at', { mode: 'number' }),
}, table => [
  index('api_keys_website_idx').on(table.websiteId),
])

export const events = sqliteTable('events', {
  id: text('id').primaryKey(),
  websiteId: text('website_id').notNull(),
  type: text('type').notNull(), // pageview | event
  name: text('name'), // event name; null for pageview
  path: text('path'),
  url: text('url'),
  referrer: text('referrer'),
  props: text('props'), // JSON string
  sessionId: text('session_id'),
  visitorId: text('visitor_id'),
  ts: integer('ts', { mode: 'number' }).notNull(),
  day: text('day'), // YYYY-MM-DD in the site's timezone at ingest
  referrerHost: text('referrer_host'), // session entry referrer (null = internal/none)
  channel: text('channel'), // direct|organic_search|ai|social|referral|email|paid|campaign
  utmSource: text('utm_source'),
  utmMedium: text('utm_medium'),
  utmCampaign: text('utm_campaign'),
  utmTerm: text('utm_term'),
  utmContent: text('utm_content'),
  country: text('country'),
  browser: text('browser'),
  os: text('os'),
  device: text('device'),
  language: text('language'),
}, table => [
  index('events_website_ts_idx').on(table.websiteId, table.ts),
  index('events_website_name_idx').on(table.websiteId, table.name),
  index('events_website_path_idx').on(table.websiteId, table.path),
])

/** Daily aggregates for fast stats / interest */
export const dailyStats = sqliteTable('daily_stats', {
  id: text('id').primaryKey(),
  websiteId: text('website_id').notNull(),
  day: text('day').notNull(), // YYYY-MM-DD
  path: text('path').notNull().default(''), // empty = site-wide rollup
  eventName: text('event_name').notNull().default(''), // empty = pageviews rollup
  pageviews: integer('pageviews').notNull().default(0),
  events: integer('events').notNull().default(0),
  visitors: integer('visitors').notNull().default(0), // approximate unique visitors that day for this key
}, table => [
  uniqueIndex('daily_stats_uniq').on(table.websiteId, table.day, table.path, table.eventName),
  index('daily_stats_website_day_idx').on(table.websiteId, table.day),
])

/** Track unique visitors per day bucket (for accurate visitor counts on aggregates) */
export const dailyVisitors = sqliteTable('daily_visitors', {
  id: text('id').primaryKey(),
  websiteId: text('website_id').notNull(),
  day: text('day').notNull(),
  path: text('path').notNull().default(''),
  eventName: text('event_name').notNull().default(''),
  visitorId: text('visitor_id').notNull(),
}, table => [
  uniqueIndex('daily_visitors_uniq').on(
    table.websiteId,
    table.day,
    table.path,
    table.eventName,
    table.visitorId,
  ),
])

export const goals = sqliteTable('goals', {
  id: text('id').primaryKey(),
  websiteId: text('website_id').notNull(),
  name: text('name').notNull(),
  type: text('type').notNull(), // path | event
  value: text('value').notNull(), // path (trailing * = prefix) or event name
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
})

export const funnels = sqliteTable('funnels', {
  id: text('id').primaryKey(),
  websiteId: text('website_id').notNull(),
  name: text('name').notNull(),
  steps: text('steps').notNull(), // JSON [{type,value}]
  windowMinutes: integer('window_minutes').notNull().default(1440),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
})

export const siteChanges = sqliteTable('site_changes', {
  id: text('id').primaryKey(),
  websiteId: text('website_id').notNull(),
  day: text('day').notNull(),
  title: text('title').notNull(),
  dim: text('dim'), // the group it targets, see DIMS in store/insights.ts; null = whole site
  value: text('value'),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
}, table => [
  index('site_changes_site_day_idx').on(table.websiteId, table.day),
])

export const adminUsers = sqliteTable('admin_users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  email: text('email'),
  passwordHash: text('password_hash').notNull(),
  mustChangePassword: integer('must_change_password').notNull().default(0),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  lastLoginAt: integer('last_login_at', { mode: 'number' }),
})

export const adminSessions = sqliteTable('admin_sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => adminUsers.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  csrfToken: text('csrf_token').notNull(),
  deviceLabel: text('device_label'),
  rememberMe: integer('remember_me').notNull().default(0),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
  lastSeenAt: integer('last_seen_at', { mode: 'number' }).notNull(),
  expiresAt: integer('expires_at', { mode: 'number' }).notNull(),
  revokedAt: integer('revoked_at', { mode: 'number' }),
}, table => [
  index('admin_sessions_user_revoked_idx').on(table.userId, table.revokedAt),
  index('admin_sessions_expires_idx').on(table.expiresAt),
])

export const systemMeta = sqliteTable('system_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
})

export const visitorCohorts = sqliteTable('visitor_cohorts', {
  id: text('id').primaryKey(),
  websiteId: text('website_id').notNull(),
  visitorId: text('visitor_id').notNull(),
  firstSeenAt: integer('first_seen_at', { mode: 'number' }).notNull(),
  firstDay: text('first_day').notNull(),
  firstChannel: text('first_channel'),
  firstUtmSource: text('first_utm_source'),
  firstUtmCampaign: text('first_utm_campaign'),
}, table => [
  uniqueIndex('visitor_cohorts_uniq').on(table.websiteId, table.visitorId),
  index('visitor_cohorts_site_day_idx').on(table.websiteId, table.firstDay),
])

export const channelConnectors = sqliteTable('channel_connectors', {
  id: text('id').primaryKey(),
  scopeId: text('scope_id').notNull().default('__global__'),
  websiteId: text('website_id'),
  channel: text('channel').notNull(),
  name: text('name').notNull(),
  sourceKey: text('source_key').notNull().default('default'),
  lagDays: integer('lag_days').notNull().default(0),
  webhookSecretHash: text('webhook_secret_hash'),
  webhookSecretEnc: text('webhook_secret_enc'),
  configJson: text('config_json').notNull().default('{}'),
  enabled: integer('enabled').notNull().default(1),
  lastIngestAt: integer('last_ingest_at', { mode: 'number' }),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
}, table => [
  uniqueIndex('channel_connectors_uniq').on(table.scopeId, table.channel, table.sourceKey),
  index('channel_connectors_scope_idx').on(table.scopeId, table.channel),
])

export const externalMetricsDaily = sqliteTable('external_metrics_daily', {
  id: text('id').primaryKey(),
  scopeId: text('scope_id').notNull().default('__global__'),
  websiteId: text('website_id'),
  connectorId: text('connector_id'),
  channel: text('channel').notNull(),
  sourceKey: text('source_key').notNull().default('default'),
  day: text('day').notNull(),
  lagDays: integer('lag_days').notNull().default(0),
  metricsJson: text('metrics_json').notNull().default('{}'),
  dimensionsJson: text('dimensions_json').notNull().default('{}'),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
}, table => [
  uniqueIndex('external_metrics_daily_uniq').on(table.scopeId, table.channel, table.sourceKey, table.day),
  index('external_metrics_daily_query_idx').on(table.scopeId, table.channel, table.day),
])

export const externalSnapshots = sqliteTable('external_snapshots', {
  id: text('id').primaryKey(),
  scopeId: text('scope_id').notNull().default('__global__'),
  websiteId: text('website_id'),
  connectorId: text('connector_id'),
  channel: text('channel').notNull(),
  sourceKey: text('source_key').notNull().default('default'),
  snapshotAt: integer('snapshot_at', { mode: 'number' }).notNull(),
  status: text('status').notNull().default('ok'),
  summaryJson: text('summary_json').notNull().default('{}'),
  itemsJson: text('items_json').notNull().default('[]'),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
}, table => [
  uniqueIndex('external_snapshots_uniq').on(table.scopeId, table.channel, table.sourceKey, table.snapshotAt),
  index('external_snapshots_latest_idx').on(table.scopeId, table.channel, table.snapshotAt),
])

export const experiments = sqliteTable('experiments', {
  id: text('id').primaryKey(),
  scopeId: text('scope_id').notNull().default('__global__'),
  websiteId: text('website_id'),
  name: text('name').notNull(),
  hypothesis: text('hypothesis'),
  channel: text('channel').notNull().default('web'),
  status: text('status').notNull().default('draft'),
  controlVariant: text('control_variant').notNull().default('control'),
  variantsJson: text('variants_json').notNull().default('[]'),
  targetMetric: text('target_metric').notNull().default('conversion'),
  goalId: text('goal_id'),
  goalType: text('goal_type'),
  goalValue: text('goal_value'),
  startDay: text('start_day'),
  endDay: text('end_day'),
  startedAt: integer('started_at', { mode: 'number' }),
  endedAt: integer('ended_at', { mode: 'number' }),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
}, table => [
  index('experiments_scope_status_idx').on(table.scopeId, table.status),
])

export const experimentMetrics = sqliteTable('experiment_metrics', {
  id: text('id').primaryKey(),
  experimentId: text('experiment_id').notNull().references(() => experiments.id, { onDelete: 'cascade' }),
  day: text('day').notNull(),
  variantKey: text('variant_key').notNull(),
  exposures: integer('exposures').notNull().default(0),
  impressions: integer('impressions').notNull().default(0),
  clicks: integer('clicks').notNull().default(0),
  conversions: integer('conversions').notNull().default(0),
  value: real('value').notNull().default(0),
  notes: text('notes'),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
}, table => [
  uniqueIndex('experiment_metrics_uniq').on(table.experimentId, table.day, table.variantKey),
])

export const vocFeedback = sqliteTable('voc_feedback', {
  id: text('id').primaryKey(),
  scopeId: text('scope_id').notNull().default('__global__'),
  websiteId: text('website_id'),
  externalId: text('external_id'),
  source: text('source').notNull(),
  author: text('author'),
  title: text('title'),
  content: text('content').notNull(),
  url: text('url'),
  sentiment: text('sentiment').notNull().default('neutral'),
  category: text('category').notNull().default('feedback'),
  priority: text('priority').notNull().default('medium'),
  status: text('status').notNull().default('new'),
  tagsJson: text('tags_json').notNull().default('[]'),
  day: text('day').notNull(),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
}, table => [
  uniqueIndex('voc_feedback_ext_uniq').on(table.scopeId, table.source, table.externalId).where(sql`external_id IS NOT NULL`),
  index('voc_feedback_scope_day_idx').on(table.scopeId, table.day),
  index('voc_feedback_status_idx').on(table.scopeId, table.status, table.sentiment),
])

export type Website = typeof websites.$inferSelect
export type ApiKey = typeof apiKeys.$inferSelect
export type EventRow = typeof events.$inferSelect
export type AdminUser = typeof adminUsers.$inferSelect
export type AdminSession = typeof adminSessions.$inferSelect
export type SystemMeta = typeof systemMeta.$inferSelect
export type VisitorCohort = typeof visitorCohorts.$inferSelect
export type ChannelConnector = typeof channelConnectors.$inferSelect
export type ExternalMetricDaily = typeof externalMetricsDaily.$inferSelect
export type ExternalSnapshot = typeof externalSnapshots.$inferSelect
export type Experiment = typeof experiments.$inferSelect
export type ExperimentMetric = typeof experimentMetrics.$inferSelect
export type VocFeedback = typeof vocFeedback.$inferSelect
