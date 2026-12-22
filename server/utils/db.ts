import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import * as schema from '../database/schema'
import { backupBeforeUpgrade } from './backup'
import { classifyChannel, hostOf, isSelfHost, parseUtm } from './enrich'
import type { Utm } from './enrich'
import { siteTz, tzDayKey } from './tz'

let _db: ReturnType<typeof drizzle<typeof schema>> | null = null
let _sqlite: Database.Database | null = null

function resolveDataDir() {
  const config = useRuntimeConfig()
  if (config.pulseDataDir)
    return String(config.pulseDataDir)
  if (process.env.PULSE_DATA_DIR)
    return process.env.PULSE_DATA_DIR
  return join(process.cwd(), '.data')
}

export function getDataDir() {
  return resolveDataDir()
}

function hasColumn(sqlite: Database.Database, table: string, col: string) {
  return (sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some(c => c.name === col)
}

function addColumn(sqlite: Database.Database, table: string, col: string, ddl: string) {
  if (!hasColumn(sqlite, table, col))
    sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`)
}

function migrate(sqlite: Database.Database) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS websites (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      domain TEXT,
      public_id TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      website_id TEXT,
      name TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      scopes TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      revoked_at INTEGER,
      last_used_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS api_keys_website_idx ON api_keys(website_id);

    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      website_id TEXT NOT NULL,
      type TEXT NOT NULL,
      name TEXT,
      path TEXT,
      url TEXT,
      referrer TEXT,
      props TEXT,
      session_id TEXT,
      visitor_id TEXT,
      ts INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_website_ts_idx ON events(website_id, ts);
    CREATE INDEX IF NOT EXISTS events_website_name_idx ON events(website_id, name);
    CREATE INDEX IF NOT EXISTS events_website_path_idx ON events(website_id, path);

    CREATE TABLE IF NOT EXISTS daily_stats (
      id TEXT PRIMARY KEY,
      website_id TEXT NOT NULL,
      day TEXT NOT NULL,
      path TEXT NOT NULL DEFAULT '',
      event_name TEXT NOT NULL DEFAULT '',
      pageviews INTEGER NOT NULL DEFAULT 0,
      events INTEGER NOT NULL DEFAULT 0,
      visitors INTEGER NOT NULL DEFAULT 0
    );
    CREATE UNIQUE INDEX IF NOT EXISTS daily_stats_uniq
      ON daily_stats(website_id, day, path, event_name);
    CREATE INDEX IF NOT EXISTS daily_stats_website_day_idx
      ON daily_stats(website_id, day);

    CREATE TABLE IF NOT EXISTS daily_visitors (
      id TEXT PRIMARY KEY,
      website_id TEXT NOT NULL,
      day TEXT NOT NULL,
      path TEXT NOT NULL DEFAULT '',
      event_name TEXT NOT NULL DEFAULT '',
      visitor_id TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS daily_visitors_uniq
      ON daily_visitors(website_id, day, path, event_name, visitor_id);

    CREATE TABLE IF NOT EXISTS goals (
      id TEXT PRIMARY KEY,
      website_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      value TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS goals_website_idx ON goals(website_id);

    CREATE TABLE IF NOT EXISTS funnels (
      id TEXT PRIMARY KEY,
      website_id TEXT NOT NULL,
      name TEXT NOT NULL,
      steps TEXT NOT NULL,
      window_minutes INTEGER NOT NULL DEFAULT 1440,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS funnels_website_idx ON funnels(website_id);
  `)

  // --- additive column migrations (safe to re-run) ---
  addColumn(sqlite, 'websites', 'timezone', 'TEXT')
  addColumn(sqlite, 'websites', 'share_id', 'TEXT')
  addColumn(sqlite, 'websites', 'retention_days', 'INTEGER')
  addColumn(sqlite, 'websites', 'pruned_before', 'INTEGER')

  for (const [col, ddl] of [
    ['day', 'TEXT'],
    ['referrer_host', 'TEXT'],
    ['channel', 'TEXT'],
    ['utm_source', 'TEXT'],
    ['utm_medium', 'TEXT'],
    ['utm_campaign', 'TEXT'],
    ['utm_term', 'TEXT'],
    ['utm_content', 'TEXT'],
    ['country', 'TEXT'],
    ['browser', 'TEXT'],
    ['os', 'TEXT'],
    ['device', 'TEXT'],
    ['language', 'TEXT'],
  ] as const)
    addColumn(sqlite, 'events', col, ddl)

  sqlite.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS websites_share_idx ON websites(share_id);
    CREATE INDEX IF NOT EXISTS events_site_day_idx ON events(website_id, day);
    CREATE INDEX IF NOT EXISTS events_site_session_idx ON events(website_id, session_id);

    CREATE TABLE IF NOT EXISTS site_changes (
      id TEXT PRIMARY KEY,
      website_id TEXT NOT NULL,
      day TEXT NOT NULL,
      title TEXT NOT NULL,
      dim TEXT,
      value TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS site_changes_site_day_idx
      ON site_changes(website_id, day);

    CREATE TABLE IF NOT EXISTS admin_users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      email TEXT,
      password_hash TEXT NOT NULL,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_login_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS admin_users_username_lower_uniq
      ON admin_users(LOWER(username));
    CREATE UNIQUE INDEX IF NOT EXISTS admin_users_email_lower_uniq
      ON admin_users(LOWER(email)) WHERE email IS NOT NULL;

    CREATE TABLE IF NOT EXISTS admin_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      csrf_token TEXT NOT NULL,
      device_label TEXT,
      remember_me INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS admin_sessions_user_revoked_idx
      ON admin_sessions(user_id, revoked_at);
    CREATE INDEX IF NOT EXISTS admin_sessions_expires_idx
      ON admin_sessions(expires_at);

    CREATE TABLE IF NOT EXISTS system_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS visitor_cohorts (
      id TEXT PRIMARY KEY,
      website_id TEXT NOT NULL,
      visitor_id TEXT NOT NULL,
      first_seen_at INTEGER NOT NULL,
      first_day TEXT NOT NULL,
      first_channel TEXT,
      first_utm_source TEXT,
      first_utm_campaign TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS visitor_cohorts_uniq
      ON visitor_cohorts(website_id, visitor_id);
    CREATE INDEX IF NOT EXISTS visitor_cohorts_site_day_idx
      ON visitor_cohorts(website_id, first_day);

    CREATE TABLE IF NOT EXISTS channel_connectors (
      id TEXT PRIMARY KEY,
      scope_id TEXT NOT NULL DEFAULT '__global__',
      website_id TEXT,
      channel TEXT NOT NULL,
      name TEXT NOT NULL,
      source_key TEXT NOT NULL DEFAULT 'default',
      lag_days INTEGER NOT NULL DEFAULT 0,
      webhook_secret_hash TEXT,
      webhook_secret_enc TEXT,
      config_json TEXT NOT NULL DEFAULT '{}',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_ingest_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS channel_connectors_uniq
      ON channel_connectors(scope_id, channel, source_key);
    CREATE INDEX IF NOT EXISTS channel_connectors_scope_idx
      ON channel_connectors(scope_id, channel);

    CREATE TABLE IF NOT EXISTS external_metrics_daily (
      id TEXT PRIMARY KEY,
      scope_id TEXT NOT NULL DEFAULT '__global__',
      website_id TEXT,
      connector_id TEXT,
      channel TEXT NOT NULL,
      source_key TEXT NOT NULL DEFAULT 'default',
      day TEXT NOT NULL,
      lag_days INTEGER NOT NULL DEFAULT 0,
      metrics_json TEXT NOT NULL DEFAULT '{}',
      dimensions_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS external_metrics_daily_uniq
      ON external_metrics_daily(scope_id, channel, source_key, day);
    CREATE INDEX IF NOT EXISTS external_metrics_daily_query_idx
      ON external_metrics_daily(scope_id, channel, day);

    CREATE TABLE IF NOT EXISTS external_snapshots (
      id TEXT PRIMARY KEY,
      scope_id TEXT NOT NULL DEFAULT '__global__',
      website_id TEXT,
      connector_id TEXT,
      channel TEXT NOT NULL,
      source_key TEXT NOT NULL DEFAULT 'default',
      snapshot_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'ok',
      summary_json TEXT NOT NULL DEFAULT '{}',
      items_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS external_snapshots_uniq
      ON external_snapshots(scope_id, channel, source_key, snapshot_at);
    CREATE INDEX IF NOT EXISTS external_snapshots_latest_idx
      ON external_snapshots(scope_id, channel, snapshot_at DESC);

    CREATE TABLE IF NOT EXISTS experiments (
      id TEXT PRIMARY KEY,
      scope_id TEXT NOT NULL DEFAULT '__global__',
      website_id TEXT,
      name TEXT NOT NULL,
      hypothesis TEXT,
      channel TEXT NOT NULL DEFAULT 'web',
      status TEXT NOT NULL DEFAULT 'draft',
      control_variant TEXT NOT NULL DEFAULT 'control',
      variants_json TEXT NOT NULL DEFAULT '[]',
      target_metric TEXT NOT NULL DEFAULT 'conversion',
      goal_id TEXT,
      goal_type TEXT,
      goal_value TEXT,
      start_day TEXT,
      end_day TEXT,
      started_at INTEGER,
      ended_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS experiments_scope_status_idx
      ON experiments(scope_id, status);

    CREATE TABLE IF NOT EXISTS experiment_metrics (
      id TEXT PRIMARY KEY,
      experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      variant_key TEXT NOT NULL,
      exposures INTEGER NOT NULL DEFAULT 0,
      impressions INTEGER NOT NULL DEFAULT 0,
      clicks INTEGER NOT NULL DEFAULT 0,
      conversions INTEGER NOT NULL DEFAULT 0,
      value REAL NOT NULL DEFAULT 0,
      notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS experiment_metrics_uniq
      ON experiment_metrics(experiment_id, day, variant_key);

    CREATE TABLE IF NOT EXISTS voc_feedback (
      id TEXT PRIMARY KEY,
      scope_id TEXT NOT NULL DEFAULT '__global__',
      website_id TEXT,
      external_id TEXT,
      source TEXT NOT NULL,
      author TEXT,
      title TEXT,
      content TEXT NOT NULL,
      url TEXT,
      sentiment TEXT NOT NULL DEFAULT 'neutral',
      category TEXT NOT NULL DEFAULT 'feedback',
      priority TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'new',
      tags_json TEXT NOT NULL DEFAULT '[]',
      day TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS voc_feedback_ext_uniq
      ON voc_feedback(scope_id, source, external_id) WHERE external_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS voc_feedback_scope_day_idx
      ON voc_feedback(scope_id, day);
    CREATE INDEX IF NOT EXISTS voc_feedback_status_idx
      ON voc_feedback(scope_id, status, sentiment);
  `)

  // Backward-compatible bootstrap-once flag: if any global key (even revoked) or admin user
  // already existed prior to upgrading, mark bootstrap initialized so revoked keys never resurrect.
  const hasFlag = sqlite.prepare('SELECT 1 FROM system_meta WHERE key = ?').get('bootstrap_admin_initialized')
  if (!hasFlag) {
    const hasGlobalKey = sqlite.prepare('SELECT 1 FROM api_keys WHERE website_id IS NULL LIMIT 1').get()
    const hasAdminUser = sqlite.prepare('SELECT 1 FROM admin_users LIMIT 1').get()
    if (hasGlobalKey || hasAdminUser) {
      sqlite.prepare('INSERT OR IGNORE INTO system_meta (key, value, updated_at) VALUES (?, ?, ?)').run(
        'bootstrap_admin_initialized',
        '1',
        Date.now(),
      )
    }
  }

  backfillEvents(sqlite)
  backfillVisitorCohorts(sqlite)
  reclassifyChannels(sqlite)
}

/** One-time: AI assistants used to be stored as referral / organic_search / campaign, and ads tagged paid_social as campaign. */
function reclassifyChannels(sqlite: Database.Database) {
  if (sqlite.prepare('SELECT 1 FROM system_meta WHERE key = ?').get('channels_reclassified'))
    return

  const old = `channel IN ('referral', 'organic_search', 'campaign')`
  const sources = (sqlite.prepare(`
    SELECT DISTINCT referrer_host, utm_source, utm_medium, utm_campaign FROM events WHERE ${old}
  `).all() as Array<Pick<Utm, 'utm_source' | 'utm_medium' | 'utm_campaign'> & { referrer_host: string | null }>)
    .map(r => ({ ...r, channel: classifyChannel({ ...r, utm_term: null, utm_content: null }, r.referrer_host || '') }))
    .filter(r => r.channel === 'ai' || r.channel === 'paid')
  if (sources.length) {
    try {
      backupBeforeUpgrade(sqlite)
    }
    catch (e) {
      console.warn('[pulse] earlier visits keep their old channels until the database can be backed up: free some disk space and restart, or set PULSE_BACKUP_KEEP=0 to go on without a backup.', e)
      return
    }
  }

  const run = sqlite.transaction(() => {
    const upd = sqlite.prepare(`
      UPDATE events SET channel = ?
      WHERE ${old} AND referrer_host IS ? AND utm_source IS ? AND utm_medium IS ? AND utm_campaign IS ?
    `)
    let changed = 0
    for (const r of sources)
      changed += upd.run(r.channel, r.referrer_host, r.utm_source, r.utm_medium, r.utm_campaign).changes
    if (changed) {
      sqlite.prepare(`
        UPDATE visitor_cohorts SET first_channel = e.channel FROM events e
        WHERE first_channel IN ('referral', 'organic_search', 'campaign') AND e.channel IN ('ai', 'paid')
          AND e.website_id = visitor_cohorts.website_id AND e.ts = visitor_cohorts.first_seen_at
          AND e.visitor_id = visitor_cohorts.visitor_id
      `).run()
      console.info(`[pulse] ${changed} events reclassified as AI assistant or paid traffic`)
    }
    sqlite.prepare('INSERT OR IGNORE INTO system_meta (key, value, updated_at) VALUES (?, ?, ?)')
      .run('channels_reclassified', '1', Date.now())
  })
  run()
}

/** One-time idempotent backfill of visitor_cohorts from historical events. */
function backfillVisitorCohorts(sqlite: Database.Database) {
  const done = sqlite.prepare('SELECT 1 FROM system_meta WHERE key = ?').get('visitor_cohorts_backfilled')
  if (done)
    return

  const run = sqlite.transaction(() => {
    sqlite.prepare(`
      INSERT OR IGNORE INTO visitor_cohorts (
        id, website_id, visitor_id, first_seen_at, first_day, first_channel, first_utm_source, first_utm_campaign
      )
      SELECT
        lower(hex(randomblob(8))),
        website_id,
        visitor_id,
        MIN(ts),
        day,
        COALESCE(NULLIF(channel, ''), 'direct'),
        utm_source,
        utm_campaign
      FROM events
      WHERE visitor_id IS NOT NULL AND day IS NOT NULL
      GROUP BY website_id, visitor_id
    `).run()

    sqlite.prepare('INSERT OR IGNORE INTO system_meta (key, value, updated_at) VALUES (?, ?, ?)').run(
      'visitor_cohorts_backfilled',
      '1',
      Date.now(),
    )
  })
  run()
}

/** One-time: derive day / referrer host / channel / utm for rows written before these columns existed. */
function backfillEvents(sqlite: Database.Database) {
  const pending = sqlite.prepare('SELECT COUNT(*) AS c FROM events WHERE day IS NULL').get() as { c: number }
  if (!pending.c)
    return

  const sites = new Map(
    (sqlite.prepare('SELECT id, domain, timezone FROM websites').all() as Array<{ id: string, domain: string | null, timezone: string | null }>)
      .map(s => [s.id, s]),
  )
  const sel = sqlite.prepare('SELECT id, website_id AS siteId, url, referrer, ts FROM events WHERE day IS NULL LIMIT 5000')
  const upd = sqlite.prepare(`
    UPDATE events SET day = ?, referrer_host = ?, channel = ?,
      utm_source = ?, utm_medium = ?, utm_campaign = ?, utm_term = ?, utm_content = ?
    WHERE id = ?
  `)

  console.info(`[pulse] migrating ${pending.c} existing events…`)
  const run = sqlite.transaction((rows: Array<{ id: string, siteId: string, url: string | null, referrer: string | null, ts: number }>) => {
    for (const r of rows) {
      const site = sites.get(r.siteId)
      const tz = siteTz(site || {})
      const utm = parseUtm(r.url)
      let host = hostOf(r.referrer)
      const internal = isSelfHost(host, site?.domain)
      if (internal)
        host = ''
      const channel = internal && !utm.utm_source && !utm.utm_medium ? null : classifyChannel(utm, host)
      upd.run(
        tzDayKey(r.ts, tz),
        host || null,
        channel,
        utm.utm_source,
        utm.utm_medium,
        utm.utm_campaign,
        utm.utm_term,
        utm.utm_content,
        r.id,
      )
    }
  })
  for (;;) {
    const rows = sel.all() as Parameters<typeof run>[0]
    if (!rows.length)
      break
    run(rows)
  }
  console.info('[pulse] event migration done')
}

export function useDb() {
  if (_db)
    return _db

  const dir = resolveDataDir()
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'pulse.sqlite')
  const sqlite = new Database(file)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  // Used for bulk re-bucketing when a site's timezone changes.
  sqlite.function('pulse_day', { deterministic: true }, (ts: number, tz: string) => tzDayKey(Number(ts), String(tz)))
  migrate(sqlite)
  _sqlite = sqlite
  _db = drizzle(sqlite, { schema })
  return _db
}

export function useSqlite() {
  useDb()
  return _sqlite!
}

/** Close and reset cached SQLite/Drizzle handles for isolated Vitest runs. */
export function resetDbForTest() {
  if (_sqlite) {
    try {
      _sqlite.close()
    }
    catch { /* ignore */ }
  }
  _sqlite = null
  _db = null
}
