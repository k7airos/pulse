import { useSqlite } from '../db'
import { escapeLike } from '../http'
import { newId } from '../ids'
import { isValidDay, SERVER_TZ, tzDayKey } from '../tz'

export const VOC_SOURCES = ['x', 'github', 'discord', 'wechat', 'appstore', 'support', 'telegram', 'other'] as const
export const VOC_SENTIMENTS = ['positive', 'neutral', 'negative'] as const
export const VOC_CATEGORIES = ['bug', 'feature', 'ux', 'pricing', 'praise', 'question', 'performance', 'feedback', 'other'] as const
export const VOC_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const
export const VOC_STATUSES = ['new', 'triaged', 'planned', 'in_progress', 'resolved', 'ignored'] as const

export type VocSource = (typeof VOC_SOURCES)[number]
export type VocSentiment = (typeof VOC_SENTIMENTS)[number]
export type VocCategory = (typeof VOC_CATEGORIES)[number]
export type VocPriority = (typeof VOC_PRIORITIES)[number]
export type VocStatus = (typeof VOC_STATUSES)[number]

export interface VocItemRecord {
  id: string
  scopeId: string
  websiteId: string | null
  externalId: string | null
  source: string
  author: string | null
  title: string | null
  content: string
  url: string | null
  sentiment: VocSentiment
  category: VocCategory
  priority: VocPriority
  status: VocStatus
  tags: string[]
  day: string
  createdAt: number
  updatedAt: number
}

interface RawVocRow {
  id: string
  scopeId: string
  websiteId: string | null
  externalId: string | null
  source: string
  author: string | null
  title: string | null
  content: string
  url: string | null
  sentiment: string
  category: string
  priority: string
  status: string
  tagsJson: string
  day: string
  createdAt: number
  updatedAt: number
}

const VOC_SELECT = `
  SELECT id,
         scope_id AS scopeId,
         website_id AS websiteId,
         external_id AS externalId,
         source,
         author,
         title,
         content,
         url,
         sentiment,
         category,
         priority,
         status,
         tags_json AS tagsJson,
         day,
         created_at AS createdAt,
         updated_at AS updatedAt
  FROM voc_feedback
`

function rowToVoc(r: RawVocRow): VocItemRecord {
  let tags: string[] = []
  try {
    const parsed = JSON.parse(r.tagsJson)
    if (Array.isArray(parsed))
      tags = parsed.filter((t): t is string => typeof t === 'string')
  }
  catch { /* ignore */ }
  return {
    id: r.id,
    scopeId: r.scopeId,
    websiteId: r.websiteId,
    externalId: r.externalId,
    source: r.source,
    author: r.author,
    title: r.title,
    content: r.content,
    url: r.url,
    sentiment: r.sentiment as VocSentiment,
    category: r.category as VocCategory,
    priority: r.priority as VocPriority,
    status: r.status as VocStatus,
    tags,
    day: r.day,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }
}

export function normalizeVocTags(raw: string[] | undefined): string[] {
  if (!Array.isArray(raw))
    return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const t of raw) {
    const s = String(t).trim().toLowerCase().slice(0, 48)
    if (!s || seen.has(s))
      continue
    seen.add(s)
    out.push(s)
    if (out.length >= 20)
      break
  }
  return out
}

export function getVocById(id: string): VocItemRecord | null {
  const row = useSqlite().prepare(`${VOC_SELECT} WHERE id = ? LIMIT 1`).get(id) as RawVocRow | undefined
  return row ? rowToVoc(row) : null
}

export interface VocInsertInput {
  scopeId: string
  externalId?: string | null
  source: VocSource
  author?: string | null
  title?: string | null
  content: string
  url?: string | null
  sentiment?: VocSentiment
  category?: VocCategory
  priority?: VocPriority
  status?: VocStatus
  tags?: string[]
  day?: string
  createdAt?: number
}

export function upsertVocItems(items: VocInsertInput[]): VocItemRecord[] {
  const sqlite = useSqlite()
  const now = Date.now()
  const results: VocItemRecord[] = []

  const upsertExt = sqlite.prepare(`
    INSERT INTO voc_feedback (
      id, scope_id, website_id, external_id, source, author, title, content, url,
      sentiment, category, priority, status, tags_json, day, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope_id, source, external_id) WHERE external_id IS NOT NULL DO UPDATE SET
      author = COALESCE(excluded.author, voc_feedback.author),
      title = COALESCE(excluded.title, voc_feedback.title),
      content = excluded.content,
      url = COALESCE(excluded.url, voc_feedback.url),
      sentiment = excluded.sentiment,
      category = excluded.category,
      priority = excluded.priority,
      tags_json = excluded.tags_json,
      day = excluded.day,
      updated_at = excluded.updated_at
  `)

  const insertPlain = sqlite.prepare(`
    INSERT INTO voc_feedback (
      id, scope_id, website_id, external_id, source, author, title, content, url,
      sentiment, category, priority, status, tags_json, day, created_at, updated_at
    ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const findExt = sqlite.prepare(`
    SELECT id FROM voc_feedback WHERE scope_id = ? AND source = ? AND external_id = ? LIMIT 1
  `)

  const findExtRow = sqlite.prepare(`
    ${VOC_SELECT} WHERE scope_id = ? AND source = ? AND external_id = ? LIMIT 1
  `)

  const tx = sqlite.transaction(() => {
    for (const item of items) {
      const id = newId('voc')
      const websiteId = item.scopeId === '__global__' ? null : item.scopeId
      const externalId = item.externalId?.trim() || null
      const existing = externalId
        ? (findExtRow.get(item.scopeId, item.source, externalId) as RawVocRow | undefined)
        : undefined
      const createdAt = typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
        ? Math.trunc(item.createdAt)
        : now
      const day = item.day || (item.createdAt === undefined && existing ? existing.day : tzDayKey(createdAt, SERVER_TZ))
      const tagsJson = item.tags !== undefined
        ? JSON.stringify(normalizeVocTags(item.tags))
        : (existing?.tagsJson ?? '[]')
      const sentiment = item.sentiment !== undefined ? item.sentiment : (existing?.sentiment ?? 'neutral')
      const category = item.category !== undefined ? item.category : (existing?.category ?? 'feedback')
      const priority = item.priority !== undefined ? item.priority : (existing?.priority ?? 'medium')
      const status = item.status || 'new'

      if (externalId) {
        upsertExt.run(
          id,
          item.scopeId,
          websiteId,
          externalId,
          item.source,
          item.author ?? null,
          item.title ?? null,
          item.content,
          item.url ?? null,
          sentiment,
          category,
          priority,
          status,
          tagsJson,
          day,
          createdAt,
          now,
        )
        const saved = findExt.get(item.scopeId, item.source, externalId) as { id: string }
        results.push(getVocById(saved.id)!)
      }
      else {
        insertPlain.run(
          id,
          item.scopeId,
          websiteId,
          item.source,
          item.author ?? null,
          item.title ?? null,
          item.content,
          item.url ?? null,
          sentiment,
          category,
          priority,
          status,
          tagsJson,
          day,
          createdAt,
          now,
        )
        results.push(getVocById(id)!)
      }
    }
  })
  tx()
  return results
}

export function updateVocItem(
  id: string,
  patch: {
    title?: string | null
    content?: string
    sentiment?: VocSentiment
    category?: VocCategory
    priority?: VocPriority
    status?: VocStatus
    tags?: string[]
  },
): VocItemRecord | null {
  const existing = getVocById(id)
  if (!existing)
    return null
  const now = Date.now()
  useSqlite().prepare(`
    UPDATE voc_feedback SET
      title = ?,
      content = ?,
      sentiment = ?,
      category = ?,
      priority = ?,
      status = ?,
      tags_json = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    patch.title === undefined ? existing.title : patch.title,
    patch.content ?? existing.content,
    patch.sentiment ?? existing.sentiment,
    patch.category ?? existing.category,
    patch.priority ?? existing.priority,
    patch.status ?? existing.status,
    patch.tags !== undefined ? JSON.stringify(normalizeVocTags(patch.tags)) : JSON.stringify(existing.tags),
    now,
    id,
  )
  return getVocById(id)
}

export function deleteVocItem(id: string): boolean {
  return useSqlite().prepare('DELETE FROM voc_feedback WHERE id = ?').run(id).changes > 0
}

export function queryVoc(opts: {
  scopeId?: string | null
  source?: string | null
  sentiment?: string | null
  category?: string | null
  status?: string | null
  priority?: string | null
  tag?: string | null
  q?: string | null
  startDay?: string | null
  endDay?: string | null
  limit?: number
  offset?: number
}) {
  if (opts.startDay && !isValidDay(opts.startDay))
    throw createError({ statusCode: 400, statusMessage: 'Invalid startDay (expected valid YYYY-MM-DD)' })
  if (opts.endDay && !isValidDay(opts.endDay))
    throw createError({ statusCode: 400, statusMessage: 'Invalid endDay (expected valid YYYY-MM-DD)' })
  if (opts.startDay && opts.endDay && opts.startDay > opts.endDay)
    throw createError({ statusCode: 400, statusMessage: 'startDay must be <= endDay' })

  const sqlite = useSqlite()
  const where: string[] = []
  const args: Array<string | number> = []

  if (opts.scopeId) {
    where.push('scope_id = ?')
    args.push(opts.scopeId)
  }
  if (opts.source) {
    where.push('source = ?')
    args.push(opts.source)
  }
  if (opts.sentiment) {
    where.push('sentiment = ?')
    args.push(opts.sentiment)
  }
  if (opts.category) {
    where.push('category = ?')
    args.push(opts.category)
  }
  if (opts.status) {
    where.push('status = ?')
    args.push(opts.status)
  }
  if (opts.priority) {
    where.push('priority = ?')
    args.push(opts.priority)
  }
  if (opts.tag) {
    where.push('EXISTS (SELECT 1 FROM json_each(tags_json) WHERE value = ?)')
    args.push(opts.tag.trim().toLowerCase())
  }
  if (opts.q) {
    const pattern = `%${escapeLike(opts.q)}%`
    where.push(`(title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR author LIKE ? ESCAPE '\\' OR external_id LIKE ? ESCAPE '\\')`)
    args.push(pattern, pattern, pattern, pattern)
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
  const limit = Math.min(200, Math.max(1, Math.trunc(opts.limit ?? 50)))
  const offset = Math.min(100_000, Math.max(0, Math.trunc(opts.offset ?? 0)))

  const totalRow = sqlite.prepare(`SELECT COUNT(*) AS c FROM voc_feedback${sqlWhere}`).get(...args) as { c: number }
  const total = Number(totalRow?.c || 0)

  const rows = sqlite.prepare(`
    ${VOC_SELECT}${sqlWhere}
    ORDER BY created_at DESC, id DESC
    LIMIT ? OFFSET ?
  `).all(...args, limit, offset) as RawVocRow[]

  const rollup = (col: string) => {
    const grpRows = sqlite.prepare(`SELECT ${col} AS k, COUNT(*) AS c FROM voc_feedback${sqlWhere} GROUP BY ${col}`).all(...args) as Array<{ k: string, c: number }>
    return Object.fromEntries(grpRows.map(r => [r.k, Number(r.c || 0)]))
  }

  return {
    items: rows.map(rowToVoc),
    total,
    limit,
    offset,
    summary: {
      bySentiment: rollup('sentiment'),
      bySource: rollup('source'),
      byCategory: rollup('category'),
      byStatus: rollup('status'),
    },
  }
}
