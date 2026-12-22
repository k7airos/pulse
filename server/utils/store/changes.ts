import { z } from 'zod'
import { useSqlite } from '../db'
import { parseOptionalStringParam } from '../http'
import { newId } from '../ids'
import { describeChange, parseLang, segmentLabel } from '../insightText'
import type { SiteRow } from '../siteRequest'
import { fisherP } from '../stats'
import { addDays, diffDays, isValidDay, siteTz, tzDayKey } from '../tz'
import { DIMS, DIM_KEYS, listChangeRows, loadSessions, pickGoal, shifted, totalsOf } from './insights'
import type { Change, Dim, SegmentRef, Session } from './insights'

/** Shared by the REST body and the MCP tool input. */
export const changeSchema = z.object({
  title: z.string().trim().min(1).max(200),
  day: z.string().refine(isValidDay, 'day must be a valid YYYY-MM-DD calendar date').optional(),
  segment: z.object({
    dim: z.enum(DIM_KEYS as [Dim, ...Dim[]]),
    value: z.string().trim().min(1).max(512),
  }).nullable().optional(),
})

const MAX_CHANGES = 500
/** Older changes are listed without a comparison, so a list never has to load years of hits. */
const COMPARE_DAYS = 120

export function addChange(site: SiteRow, input: z.infer<typeof changeSchema>): Change {
  const today = tzDayKey(Date.now(), siteTz(site))
  const day = input.day ?? today
  if (day > today)
    throw createError({ statusCode: 400, statusMessage: 'day must not be in the future' })
  const db = useSqlite()
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM site_changes WHERE website_id = ?').get(site.id) as { n: number }
  if (n >= MAX_CHANGES)
    throw createError({ statusCode: 400, statusMessage: `Change limit (${MAX_CHANGES}) reached` })
  const change: Change = { id: newId('chg'), day, title: input.title, segment: input.segment ?? null, createdAt: Date.now() }
  db.prepare('INSERT INTO site_changes (id, website_id, day, title, dim, value, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(change.id, site.id, day, change.title, change.segment?.dim ?? null, change.segment?.value ?? null, change.createdAt)
  return change
}

export function deleteChange(siteId: string, id: string) {
  return useSqlite().prepare('DELETE FROM site_changes WHERE id = ? AND website_id = ?').run(id, siteId).changes > 0
}

const inSegment = (s: Session, { dim, value }: SegmentRef) => {
  const d: { key: (s: Session) => string | null, only?: (s: Session) => boolean } = DIMS[dim]
  return (!d.only || d.only(s)) && d.key(s) === value
}

type Totals = ReturnType<typeof totalsOf>

export interface ChangeResult {
  /** waiting: less than a full week since; no_baseline: not tracked long enough before; old: too long ago to compare. */
  status: 'waiting' | 'no_baseline' | 'old' | 'ready'
  readyOn?: string
  days?: number
  before?: Totals
  after?: Totals
  /** Everyone outside the segment over the same days: shows what would have happened anyway. */
  others?: { before: Totals, after: Totals } | null
  visitors?: 'up' | 'down' | 'same'
  rate?: 'up' | 'down' | 'same' | 'unknown'
}

/** Equal numbers of whole weeks before and after the change; the day itself counts for neither. */
function compare(c: Change, today: string, firstDay: string | null, visits: Session[], hasGoal: boolean): ChangeResult {
  if (diffDays(c.day, today) > COMPARE_DAYS)
    return { status: 'old' }
  const weeks = Math.min(4, Math.floor((diffDays(c.day, today) - 1) / 7))
  if (weeks < 1)
    return { status: 'waiting', readyOn: addDays(c.day, 8) }
  const room = firstDay ? Math.floor(diffDays(firstDay, c.day) / 7) : 0
  const days = Math.min(weeks, room) * 7
  if (!days)
    return { status: 'no_baseline' }

  const within = (from: string, to: string) => visits.filter(s => s.day >= from && s.day <= to)
  const old = within(addDays(c.day, -days), addDays(c.day, -1))
  const now = within(addDays(c.day, 1), addDays(c.day, days))
  const { segment } = c
  const pick = (list: Session[], mine: boolean) => totalsOf(segment ? list.filter(s => inSegment(s, segment) === mine) : list)
  const before = pick(old, true)
  const after = pick(now, true)
  const p = fisherP(after.converted, after.visitors, before.converted, before.visitors)
  return {
    status: 'ready',
    days,
    before,
    after,
    others: segment ? { before: pick(old, false), after: pick(now, false) } : null,
    visitors: shifted(after.visitors, before.visitors) ? (after.visitors > before.visitors ? 'up' : 'down') : 'same',
    rate: !hasGoal || before.converted + after.converted < 10 ? 'unknown' : p >= 0.05 ? 'same' : after.rate > before.rate ? 'up' : 'down',
  }
}

/** Recorded changes, newest first, each with what happened to its target before and after. */
export function listChanges(site: SiteRow, q: Record<string, unknown>) {
  const lang = parseLang(q)
  const today = tzDayKey(Date.now(), siteTz(site))
  const rows = listChangeRows(site.id)
  const { goal } = pickGoal(site, addDays(today, -27), today, parseOptionalStringParam(q.goalId, 'goalId'))
  const { firstDay } = useSqlite().prepare('SELECT MIN(day) AS firstDay FROM events WHERE website_id = ?').get(site.id) as { firstDay: string | null }
  const oldest = rows.map(r => r.day).filter(d => diffDays(d, today) <= COMPARE_DAYS && diffDays(d, today) > 7).sort()[0]
  const visits = oldest ? loadSessions(site.id, addDays(oldest, -28), today, goal).visits : []
  return {
    goal,
    changes: rows.map((c) => {
      const result = compare(c, today, firstDay, visits, !!goal)
      return {
        ...c,
        label: c.segment && segmentLabel(lang, c.segment.dim, c.segment.value),
        result,
        summary: describeChange(lang, result, goal?.name ?? ''),
      }
    }),
  }
}
