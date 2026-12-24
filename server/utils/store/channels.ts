import { useSqlite } from '../db'
import { encryptWebhookSecret, hashWebhookSecret } from '../auth/webhookSecret'
import { newId } from '../ids'
import { isValidDay } from '../tz'

/** `ads` holds ad cost: metrics.spend per day, sourceKey = "utm_source / utm_medium / utm_campaign". */
export const EXTERNAL_CHANNELS = ['appstore', 'github', 'x', 'relay', 'ads', 'custom'] as const
export type ExternalChannel = (typeof EXTERNAL_CHANNELS)[number]
/** Room for a campaign: three UTM values of up to 128 characters. */
export const SOURCE_KEY_MAX = 400
const FORBIDDEN_CSV_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export interface ConnectorRecord {
  id: string
  scopeId: string
  websiteId: string | null
  channel: ExternalChannel
  name: string
  sourceKey: string
  lagDays: number
  hasWebhookSecret: boolean
  config: Record<string, unknown>
  enabled: boolean
  lastIngestAt: number | null
  createdAt: number
  updatedAt: number
}

export interface ConnectorSecretRow {
  id: string
  scopeId: string
  channel: ExternalChannel
  sourceKey: string
  lagDays: number
  webhookSecretHash: string | null
  webhookSecretEnc: string | null
  enabled: boolean
}

export function safeJsonObj(raw: string | null | undefined): Record<string, unknown> {
  if (!raw)
    return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  }
  catch {
    return {}
  }
}

export function safeJsonArr(raw: string | null | undefined): unknown[] {
  if (!raw)
    return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  }
  catch {
    return []
  }
}

interface RawConnectorRow {
  id: string
  scopeId: string
  websiteId: string | null
  channel: string
  name: string
  sourceKey: string
  lagDays: number
  webhookSecretHash: string | null
  webhookSecretEnc: string | null
  configJson: string
  enabled: number
  lastIngestAt: number | null
  createdAt: number
  updatedAt: number
}

function toPublicConnector(r: RawConnectorRow): ConnectorRecord {
  return {
    id: r.id,
    scopeId: r.scopeId,
    websiteId: r.websiteId,
    channel: r.channel as ExternalChannel,
    name: r.name,
    sourceKey: r.sourceKey,
    lagDays: Number(r.lagDays || 0),
    hasWebhookSecret: Boolean(r.webhookSecretEnc || r.webhookSecretHash),
    config: safeJsonObj(r.configJson),
    enabled: Boolean(r.enabled),
    lastIngestAt: r.lastIngestAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }
}

const CONNECTOR_SELECT = `
  SELECT id,
         scope_id AS scopeId,
         website_id AS websiteId,
         channel,
         name,
         source_key AS sourceKey,
         lag_days AS lagDays,
         webhook_secret_hash AS webhookSecretHash,
         webhook_secret_enc AS webhookSecretEnc,
         config_json AS configJson,
         enabled,
         last_ingest_at AS lastIngestAt,
         created_at AS createdAt,
         updated_at AS updatedAt
  FROM channel_connectors
`

export function listConnectorsAndSummary(scopeId: string | null) {
  const sqlite = useSqlite()
  const where = scopeId ? ' WHERE scope_id = ?' : ''
  const args = scopeId ? [scopeId] : []

  const rows = sqlite.prepare(`${CONNECTOR_SELECT}${where} ORDER BY created_at DESC`).all(...args) as RawConnectorRow[]
  const connectors = rows.map(toPublicConnector)

  const dailyCounts = sqlite.prepare(`
    SELECT channel, COUNT(*) AS rows, MAX(day) AS latestDay
    FROM external_metrics_daily${where}
    GROUP BY channel
  `).all(...args) as Array<{ channel: string, rows: number, latestDay: string | null }>

  const snapCounts = sqlite.prepare(`
    SELECT channel, COUNT(*) AS snapshots, MAX(snapshot_at) AS latestSnapshotAt
    FROM external_snapshots${where}
    GROUP BY channel
  `).all(...args) as Array<{ channel: string, snapshots: number, latestSnapshotAt: number | null }>

  const dailyMap = new Map(dailyCounts.map(d => [d.channel, d]))
  const snapMap = new Map(snapCounts.map(s => [s.channel, s]))

  const summary = Object.fromEntries(EXTERNAL_CHANNELS.map((ch) => {
    const chConns = connectors.filter(c => c.channel === ch)
    const d = dailyMap.get(ch)
    const s = snapMap.get(ch)
    return [ch, {
      connectors: chConns.length,
      dailyRecords: Number(d?.rows || 0),
      latestDay: d?.latestDay || null,
      snapshots: Number(s?.snapshots || 0),
      latestSnapshotAt: s?.latestSnapshotAt || null,
    }]
  }))

  const scopeRows = sqlite.prepare(`
    SELECT scopeId, channel, MAX(lastAt) AS lastAt
    FROM (
      SELECT scope_id AS scopeId, channel, MAX(updated_at) AS lastAt
      FROM external_metrics_daily${where}
      GROUP BY scope_id, channel
      UNION ALL
      SELECT scope_id AS scopeId, channel, MAX(snapshot_at) AS lastAt
      FROM external_snapshots${where}
      GROUP BY scope_id, channel
    )
    GROUP BY scopeId, channel
    ORDER BY lastAt DESC
  `).all(...args, ...args) as Array<{ scopeId: string, channel: ExternalChannel, lastAt: number }>

  const scopeMap = new Map<string, { scopeId: string, channels: ExternalChannel[], lastAt: number }>()
  for (const r of scopeRows) {
    if (!EXTERNAL_CHANNELS.includes(r.channel))
      continue
    const entry = scopeMap.get(r.scopeId) || { scopeId: r.scopeId, channels: [], lastAt: 0 }
    if (!entry.channels.includes(r.channel))
      entry.channels.push(r.channel)
    if (Number(r.lastAt || 0) > entry.lastAt)
      entry.lastAt = Number(r.lastAt || 0)
    scopeMap.set(r.scopeId, entry)
  }

  return { connectors, summary, scopes: [...scopeMap.values()] }
}

export function upsertConnector(input: {
  scopeId: string
  channel: ExternalChannel
  name: string
  sourceKey?: string
  lagDays?: number
  webhookSecret?: string | null
  config?: Record<string, unknown>
  enabled?: boolean
}): ConnectorRecord {
  const sqlite = useSqlite()
  const now = Date.now()
  const sourceKey = (input.sourceKey || 'default').trim() || 'default'
  const websiteId = input.scopeId === '__global__' ? null : input.scopeId
  const lagDays = Math.max(0, Math.min(30, Math.trunc(input.lagDays ?? 0)))
  const enabled = input.enabled === false ? 0 : 1
  const configJson = JSON.stringify(input.config || {})

  const existing = sqlite.prepare(`${CONNECTOR_SELECT} WHERE scope_id = ? AND channel = ? AND source_key = ? LIMIT 1`)
    .get(input.scopeId, input.channel, sourceKey) as RawConnectorRow | undefined

  let secretHash: string | null = existing?.webhookSecretHash ?? null
  let secretEnc: string | null = existing?.webhookSecretEnc ?? null

  if (input.webhookSecret === null) {
    secretHash = null
    secretEnc = null
  }
  else if (typeof input.webhookSecret === 'string' && input.webhookSecret.trim()) {
    const clean = input.webhookSecret.trim()
    secretHash = hashWebhookSecret(clean)
    secretEnc = encryptWebhookSecret(clean)
  }

  const id = existing?.id || newId('conn')
  sqlite.prepare(`
    INSERT INTO channel_connectors (
      id, scope_id, website_id, channel, name, source_key, lag_days,
      webhook_secret_hash, webhook_secret_enc, config_json, enabled, last_ingest_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope_id, channel, source_key) DO UPDATE SET
      name = excluded.name,
      lag_days = excluded.lag_days,
      webhook_secret_hash = excluded.webhook_secret_hash,
      webhook_secret_enc = excluded.webhook_secret_enc,
      config_json = excluded.config_json,
      enabled = excluded.enabled,
      updated_at = excluded.updated_at
  `).run(
    id,
    input.scopeId,
    websiteId,
    input.channel,
    input.name,
    sourceKey,
    lagDays,
    secretHash,
    secretEnc,
    configJson,
    enabled,
    existing?.lastIngestAt ?? null,
    existing?.createdAt ?? now,
    now,
  )

  const saved = sqlite.prepare(`${CONNECTOR_SELECT} WHERE id = ? LIMIT 1`).get(id) as RawConnectorRow
  return toPublicConnector(saved)
}

export function findWebhookConnector(scopeId: string, provider: ExternalChannel, explicitSourceKey?: string): ConnectorSecretRow | null {
  const sqlite = useSqlite()
  if (explicitSourceKey) {
    const row = sqlite.prepare(`
      ${CONNECTOR_SELECT}
      WHERE scope_id = ? AND channel = ? AND source_key = ? AND enabled = 1
      LIMIT 1
    `).get(scopeId, provider, explicitSourceKey) as RawConnectorRow | undefined
    if (!row)
      return null
    return {
      id: row.id,
      scopeId: row.scopeId,
      channel: row.channel as ExternalChannel,
      sourceKey: row.sourceKey,
      lagDays: Number(row.lagDays || 0),
      webhookSecretHash: row.webhookSecretHash,
      webhookSecretEnc: row.webhookSecretEnc,
      enabled: Boolean(row.enabled),
    }
  }

  // Try 'default' first, then fall back to unique enabled connector with a webhook secret
  const defRow = sqlite.prepare(`
    ${CONNECTOR_SELECT}
    WHERE scope_id = ? AND channel = ? AND source_key = 'default' AND enabled = 1
    LIMIT 1
  `).get(scopeId, provider) as RawConnectorRow | undefined
  if (defRow?.webhookSecretEnc) {
    return {
      id: defRow.id,
      scopeId: defRow.scopeId,
      channel: defRow.channel as ExternalChannel,
      sourceKey: defRow.sourceKey,
      lagDays: Number(defRow.lagDays || 0),
      webhookSecretHash: defRow.webhookSecretHash,
      webhookSecretEnc: defRow.webhookSecretEnc,
      enabled: Boolean(defRow.enabled),
    }
  }

  const candidates = sqlite.prepare(`
    ${CONNECTOR_SELECT}
    WHERE scope_id = ? AND channel = ? AND enabled = 1 AND webhook_secret_enc IS NOT NULL
  `).all(scopeId, provider) as RawConnectorRow[]

  if (candidates.length === 1) {
    const r = candidates[0]!
    return {
      id: r.id,
      scopeId: r.scopeId,
      channel: r.channel as ExternalChannel,
      sourceKey: r.sourceKey,
      lagDays: Number(r.lagDays || 0),
      webhookSecretHash: r.webhookSecretHash,
      webhookSecretEnc: r.webhookSecretEnc,
      enabled: Boolean(r.enabled),
    }
  }
  return null
}

export interface DailyIngestRecord {
  day: string
  lagDays?: number
  metrics: Record<string, unknown>
  dimensions?: Record<string, unknown>
}

export interface SnapshotIngestInput {
  snapshotAt?: number
  status?: string
  summary?: Record<string, unknown>
  items?: unknown[]
}

export function ingestChannelData(input: {
  scopeId: string
  channel: ExternalChannel
  sourceKey?: string
  mode?: 'daily' | 'snapshot'
  lagDays?: number
  records?: DailyIngestRecord[]
  snapshot?: SnapshotIngestInput
}) {
  const sqlite = useSqlite()
  const now = Date.now()
  const websiteId = input.scopeId === '__global__' ? null : input.scopeId
  const sourceKey = (input.sourceKey || 'default').trim() || 'default'
  const mode = input.mode || 'daily'

  const conn = sqlite.prepare(`
    SELECT id, lag_days AS lagDays FROM channel_connectors
    WHERE scope_id = ? AND channel = ? AND source_key = ? LIMIT 1
  `).get(input.scopeId, input.channel, sourceKey) as { id: string, lagDays: number } | undefined

  if (mode === 'snapshot') {
    const snap = input.snapshot || {}
    const snapshotAt = typeof snap.snapshotAt === 'number' && Number.isFinite(snap.snapshotAt)
      ? Math.trunc(snap.snapshotAt)
      : now
    const status = (snap.status || 'ok').trim() || 'ok'
    const summaryJson = JSON.stringify(snap.summary || {})
    const itemsJson = JSON.stringify(snap.items || [])
    const id = newId('snap')

    const tx = sqlite.transaction(() => {
      sqlite.prepare(`
        INSERT INTO external_snapshots (
          id, scope_id, website_id, connector_id, channel, source_key, snapshot_at, status, summary_json, items_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(scope_id, channel, source_key, snapshot_at) DO UPDATE SET
          connector_id = COALESCE(excluded.connector_id, external_snapshots.connector_id),
          status = excluded.status,
          summary_json = excluded.summary_json,
          items_json = excluded.items_json
      `).run(id, input.scopeId, websiteId, conn?.id ?? null, input.channel, sourceKey, snapshotAt, status, summaryJson, itemsJson, now)

      if (conn) {
        sqlite.prepare('UPDATE channel_connectors SET last_ingest_at = ?, updated_at = ? WHERE id = ?')
          .run(now, now, conn.id)
      }
    })
    tx()

    return { ok: true, mode: 'snapshot' as const, accepted: 1, snapshotAt }
  }

  const records = input.records || []
  for (const r of records) {
    if (!isValidDay(r.day))
      throw createError({ statusCode: 400, statusMessage: `Invalid day format (expected YYYY-MM-DD): ${r.day}` })
  }

  const defaultLag = input.lagDays ?? conn?.lagDays ?? 0
  const upsertDaily = sqlite.prepare(`
    INSERT INTO external_metrics_daily (
      id, scope_id, website_id, connector_id, channel, source_key, day, lag_days, metrics_json, dimensions_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope_id, channel, source_key, day) DO UPDATE SET
      connector_id = COALESCE(excluded.connector_id, external_metrics_daily.connector_id),
      lag_days = excluded.lag_days,
      metrics_json = excluded.metrics_json,
      dimensions_json = excluded.dimensions_json,
      updated_at = excluded.updated_at
  `)

  const tx = sqlite.transaction(() => {
    for (const r of records) {
      const lag = Math.max(0, Math.min(30, Math.trunc(r.lagDays ?? defaultLag)))
      upsertDaily.run(
        newId('emd'),
        input.scopeId,
        websiteId,
        conn?.id ?? null,
        input.channel,
        sourceKey,
        r.day,
        lag,
        JSON.stringify(r.metrics || {}),
        JSON.stringify(r.dimensions || {}),
        now,
        now,
      )
    }
    if (conn) {
      sqlite.prepare('UPDATE channel_connectors SET last_ingest_at = ?, updated_at = ? WHERE id = ?')
        .run(now, now, conn.id)
    }
  })
  tx()

  return { ok: true, mode: 'daily' as const, accepted: records.length }
}

/** RFC-4180 CSV parser returning DailyIngestRecord[]. */
export function parseChannelCsv(csvRaw: string): DailyIngestRecord[] {
  const text = csvRaw.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        }
        else {
          inQuotes = false
        }
      }
      else {
        field += ch
      }
    }
    else {
      if (ch === '"') {
        inQuotes = true
      }
      else if (ch === ',') {
        row.push(field)
        field = ''
      }
      else if (ch === '\r') {
        if (text[i + 1] === '\n')
          i++
        row.push(field)
        rows.push(row)
        row = []
        field = ''
      }
      else if (ch === '\n') {
        row.push(field)
        rows.push(row)
        row = []
        field = ''
      }
      else {
        field += ch
      }
    }
  }
  if (inQuotes)
    throw createError({ statusCode: 400, statusMessage: 'Malformed CSV: unclosed quote' })

  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  // Drop empty trailing/blank lines
  const nonEmpty = rows.filter(r => r.some(cell => cell.trim() !== ''))
  if (nonEmpty.length < 2)
    throw createError({ statusCode: 400, statusMessage: 'CSV must include header row and at least one data row' })

  const headers = nonEmpty[0]!.map(h => h.trim())
  for (const col of headers) {
    if (FORBIDDEN_CSV_KEYS.has(col))
      throw createError({ statusCode: 400, statusMessage: `Forbidden CSV header column: ${col}` })
  }
  const dayIdx = headers.indexOf('day')
  if (dayIdx === -1)
    throw createError({ statusCode: 400, statusMessage: 'CSV header must include a "day" column' })

  const dataRows = nonEmpty.slice(1)
  if (dataRows.length > 1000)
    throw createError({ statusCode: 400, statusMessage: 'CSV exceeds maximum 1000 records' })

  const records: DailyIngestRecord[] = []
  for (let rIdx = 0; rIdx < dataRows.length; rIdx++) {
    const cells = dataRows[rIdx]!
    if (cells.length !== headers.length)
      throw createError({ statusCode: 400, statusMessage: `CSV row ${rIdx + 2} column count mismatch` })

    const day = (cells[dayIdx] || '').trim()
    if (!isValidDay(day))
      throw createError({ statusCode: 400, statusMessage: `Invalid day on row ${rIdx + 2}: ${day}` })

    const metrics: Record<string, number | string> = {}
    for (let cIdx = 0; cIdx < headers.length; cIdx++) {
      if (cIdx === dayIdx)
        continue
      const col = headers[cIdx]!
      if (!col)
        continue
      const rawVal = (cells[cIdx] || '').trim()
      if (rawVal === '')
        continue
      if (/^-?\d[\d,]*(\.\d+)?$/.test(rawVal)) {
        const num = Number(rawVal.replace(/,/g, ''))
        if (Number.isFinite(num)) {
          metrics[col] = num
          continue
        }
      }
      metrics[col] = rawVal
    }
    records.push({ day, metrics })
  }

  return records
}

export function queryChannelMetrics(opts: {
  scopeId?: string | null
  channel?: string | null
  sourceKey?: string | null
  startDay?: string | null
  endDay?: string | null
  includeSnapshots?: boolean
}) {
  if (opts.startDay && !isValidDay(opts.startDay))
    throw createError({ statusCode: 400, statusMessage: 'Invalid startDay (expected valid YYYY-MM-DD)' })
  if (opts.endDay && !isValidDay(opts.endDay))
    throw createError({ statusCode: 400, statusMessage: 'Invalid endDay (expected valid YYYY-MM-DD)' })
  if (opts.startDay && opts.endDay && opts.startDay > opts.endDay)
    throw createError({ statusCode: 400, statusMessage: 'startDay must be <= endDay' })

  const sqlite = useSqlite()
  const where: string[] = []
  const args: string[] = []

  if (opts.scopeId) {
    where.push('scope_id = ?')
    args.push(opts.scopeId)
  }
  if (opts.channel) {
    where.push('channel = ?')
    args.push(opts.channel)
  }
  if (opts.sourceKey) {
    where.push('source_key = ?')
    args.push(opts.sourceKey)
  }
  if (opts.startDay) {
    where.push('day >= ?')
    args.push(opts.startDay)
  }
  if (opts.endDay) {
    where.push('day <= ?')
    args.push(opts.endDay)
  }

  const sqlWhere = where.length ? ` WHERE ${where.join(' AND ')}` : ''
  const rows = sqlite.prepare(`
    SELECT id,
           scope_id AS scopeId,
           website_id AS websiteId,
           connector_id AS connectorId,
           channel,
           source_key AS sourceKey,
           day,
           lag_days AS lagDays,
           metrics_json AS metricsJson,
           dimensions_json AS dimensionsJson,
           created_at AS createdAt,
           updated_at AS updatedAt
    FROM external_metrics_daily${sqlWhere}
    ORDER BY day ASC, channel ASC, source_key ASC
    LIMIT 2000
  `).all(...args) as Array<{
    id: string
    scopeId: string
    websiteId: string | null
    connectorId: string | null
    channel: string
    sourceKey: string
    day: string
    lagDays: number
    metricsJson: string
    dimensionsJson: string
    createdAt: number
    updatedAt: number
  }>

  const records = rows.map(r => ({
    id: r.id,
    scopeId: r.scopeId,
    websiteId: r.websiteId,
    connectorId: r.connectorId,
    channel: r.channel,
    sourceKey: r.sourceKey,
    day: r.day,
    lagDays: r.lagDays,
    metrics: safeJsonObj(r.metricsJson),
    dimensions: safeJsonObj(r.dimensionsJson),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }))

  if (!opts.includeSnapshots)
    return { records }

  const snapWhere: string[] = []
  const snapArgs: string[] = []
  if (opts.scopeId) {
    snapWhere.push('scope_id = ?')
    snapArgs.push(opts.scopeId)
  }
  if (opts.channel) {
    snapWhere.push('channel = ?')
    snapArgs.push(opts.channel)
  }
  if (opts.sourceKey) {
    snapWhere.push('source_key = ?')
    snapArgs.push(opts.sourceKey)
  }
  const snapSqlWhere = snapWhere.length ? ` WHERE ${snapWhere.join(' AND ')}` : ''
  const snapRows = sqlite.prepare(`
    SELECT id,
           scope_id AS scopeId,
           website_id AS websiteId,
           connector_id AS connectorId,
           channel,
           source_key AS sourceKey,
           snapshot_at AS snapshotAt,
           status,
           summary_json AS summaryJson,
           items_json AS itemsJson,
           created_at AS createdAt
    FROM external_snapshots${snapSqlWhere}
    ORDER BY snapshot_at DESC
    LIMIT 100
  `).all(...snapArgs) as Array<{
    id: string
    scopeId: string
    websiteId: string | null
    connectorId: string | null
    channel: string
    sourceKey: string
    snapshotAt: number
    status: string
    summaryJson: string
    itemsJson: string
    createdAt: number
  }>

  const snapshots = snapRows.map(s => ({
    id: s.id,
    scopeId: s.scopeId,
    websiteId: s.websiteId,
    connectorId: s.connectorId,
    channel: s.channel,
    sourceKey: s.sourceKey,
    snapshotAt: s.snapshotAt,
    status: s.status,
    summary: safeJsonObj(s.summaryJson),
    items: safeJsonArr(s.itemsJson),
    createdAt: s.createdAt,
  }))

  return { records, snapshots }
}
