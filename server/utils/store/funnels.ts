import { useSqlite } from '../db'
import { newId } from '../ids'
import { filterSql } from './filters'
import type { Filters } from './filters'
import { matchSql } from './goals'

export interface FunnelStep {
  type: 'path' | 'event'
  value: string
}

export interface Funnel {
  id: string
  name: string
  steps: FunnelStep[]
  windowMinutes: number
  createdAt: number
}

export const FUNNEL_GROUP_BY = ['channel', 'utm_source', 'device', 'country', 'experiment'] as const
export type FunnelGroupBy = (typeof FUNNEL_GROUP_BY)[number]

export interface FunnelStepResult extends FunnelStep {
  visitors: number
  fromPrevious: number
  fromFirst: number
}

export interface FunnelGroupResult {
  key: string
  truncated: boolean
  steps: FunnelStepResult[]
}

export interface FunnelRunResult {
  truncated: boolean
  steps: FunnelStepResult[]
  groups?: FunnelGroupResult[]
}

const DEFAULT_MAX_ROWS = 300_000

function rowToFunnel(r: { id: string, name: string, steps: string, windowMinutes: number, createdAt: number }): Funnel {
  let steps: FunnelStep[] = []
  try {
    steps = JSON.parse(r.steps)
  }
  catch { /* corrupt row → no steps */ }
  return { id: r.id, name: r.name, steps, windowMinutes: r.windowMinutes, createdAt: r.createdAt }
}

export function listFunnels(siteId: string): Funnel[] {
  return (useSqlite().prepare(`
    SELECT id, name, steps, window_minutes AS windowMinutes, created_at AS createdAt
    FROM funnels WHERE website_id = ? ORDER BY created_at ASC
  `).all(siteId) as Parameters<typeof rowToFunnel>[0][]).map(rowToFunnel)
}

export function getFunnel(siteId: string, id: string): Funnel | null {
  const row = useSqlite().prepare(`
    SELECT id, name, steps, window_minutes AS windowMinutes, created_at AS createdAt
    FROM funnels WHERE id = ? AND website_id = ? LIMIT 1
  `).get(id, siteId) as Parameters<typeof rowToFunnel>[0] | undefined
  return row ? rowToFunnel(row) : null
}

export function createFunnel(siteId: string, f: Pick<Funnel, 'name' | 'steps' | 'windowMinutes'>): Funnel {
  const funnel = { id: newId('fun'), ...f, createdAt: Date.now() }
  useSqlite().prepare(`
    INSERT INTO funnels (id, website_id, name, steps, window_minutes, created_at) VALUES (?, ?, ?, ?, ?, ?)
  `).run(funnel.id, siteId, funnel.name, JSON.stringify(funnel.steps), funnel.windowMinutes, funnel.createdAt)
  return funnel
}

export function updateFunnel(
  siteId: string,
  id: string,
  patch: Partial<Pick<Funnel, 'name' | 'steps' | 'windowMinutes'>>,
): Funnel | null {
  const existing = getFunnel(siteId, id)
  if (!existing)
    return null
  const next: Funnel = {
    ...existing,
    name: patch.name ?? existing.name,
    steps: patch.steps ?? existing.steps,
    windowMinutes: patch.windowMinutes ?? existing.windowMinutes,
  }
  useSqlite().prepare(`
    UPDATE funnels SET name = ?, steps = ?, window_minutes = ? WHERE id = ? AND website_id = ?
  `).run(next.name, JSON.stringify(next.steps), next.windowMinutes, id, siteId)
  return next
}

export function deleteFunnel(siteId: string, id: string) {
  return useSqlite().prepare('DELETE FROM funnels WHERE id = ? AND website_id = ?').run(id, siteId).changes > 0
}

function stepMatches(step: FunnelStep, row: { type: string, name: string | null, path: string | null }) {
  if (step.type === 'event')
    return row.type === 'event' && row.name === step.value
  if (row.type !== 'pageview' || row.path === null)
    return false
  return step.value.endsWith('*') ? row.path.startsWith(step.value.slice(0, -1)) : row.path === step.value
}

function groupSqlExpr(groupBy: FunnelGroupBy): string {
  switch (groupBy) {
    case 'channel':
      return `COALESCE(NULLIF(channel, ''), 'direct')`
    case 'utm_source':
      return `COALESCE(NULLIF(utm_source, ''), '(none)')`
    case 'device':
      return `COALESCE(NULLIF(device, ''), 'unknown')`
    case 'country':
      return `COALESCE(NULLIF(country, ''), 'unknown')`
    case 'experiment':
      return `CASE
        WHEN json_valid(props)
          AND COALESCE(json_extract(props, '$.experiment'), json_extract(props, '$.experimentId')) IS NOT NULL
          AND json_extract(props, '$.variant') IS NOT NULL
          THEN CAST(COALESCE(json_extract(props, '$.experiment'), json_extract(props, '$.experimentId')) AS TEXT) || ':' || CAST(json_extract(props, '$.variant') AS TEXT)
        WHEN json_valid(props)
          THEN COALESCE(
            CAST(json_extract(props, '$.experiment') AS TEXT),
            CAST(json_extract(props, '$.experimentId') AS TEXT),
            CAST(json_extract(props, '$.variant') AS TEXT),
            'unassigned'
          )
        ELSE 'unassigned'
      END`
  }
}

function formatStepResults(steps: FunnelStep[], reached: number[]): FunnelStepResult[] {
  const first = reached[0] || 0
  return steps.map((s, k) => ({
    ...s,
    visitors: reached[k]!,
    fromPrevious: k === 0 ? 1 : (reached[k - 1]! > 0 ? reached[k]! / reached[k - 1]! : 0),
    fromFirst: first > 0 ? reached[k]! / first : 0,
  }))
}

/**
 * Visitors reaching each step in order, each step within `windowMinutes` of the previous one.
 * Reads at most `maxRows` matching hits; `truncated` says if the range had more.
 */
export function runFunnel(
  siteId: string,
  funnel: Funnel,
  startDay: string,
  endDay: string,
  filters: Filters,
  opts?: { groupBy?: FunnelGroupBy, maxRows?: number },
): FunnelRunResult {
  const steps = funnel.steps
  const matchers = steps.map(s => matchSql(s.type, s.value))
  const f = filterSql(filters)
  const maxRows = Math.max(1, Math.min(DEFAULT_MAX_ROWS, opts?.maxRows ?? DEFAULT_MAX_ROWS))
  const groupBy = opts?.groupBy
  const grpSelect = groupBy ? `, ${groupSqlExpr(groupBy)} AS grp` : ''

  const rows = useSqlite().prepare(`
    SELECT visitor_id AS v, type, name, path, ts${grpSelect}
    FROM events
    WHERE website_id = ? AND day BETWEEN ? AND ? AND visitor_id IS NOT NULL
      AND (${matchers.map(m => m.sql).join(' OR ')})${f.sql}
    ORDER BY visitor_id, ts
    LIMIT ?
  `).all(siteId, startDay, endDay, ...matchers.flatMap(m => m.args), ...f.args, maxRows + 1) as Array<{
    v: string
    type: string
    name: string | null
    path: string | null
    ts: number
    grp?: string
  }>

  const truncated = rows.length > maxRows
  if (truncated)
    rows.pop()

  const windowMs = funnel.windowMinutes * 60_000
  const reached = new Array(steps.length).fill(0) as number[]
  const groupReached = new Map<string, number[]>()

  let i = 0
  while (i < rows.length) {
    const visitor = rows[i]!.v
    const startIdx = i
    let progress = 0
    let furthest = 0 // count each visitor once per step even if they restart
    let lastTs = 0

    let visitorGrp: string | null = null
    if (groupBy) {
      let firstStep0Grp: string | null = null
      let firstNonUnassigned: string | null = null
      for (let j = startIdx; j < rows.length && rows[j]!.v === visitor; j++) {
        const r = rows[j]!
        const g = r.grp || 'unknown'
        if (!firstNonUnassigned && g !== 'unassigned')
          firstNonUnassigned = g
        if (!firstStep0Grp && stepMatches(steps[0]!, r))
          firstStep0Grp = g
      }
      visitorGrp = groupBy === 'experiment'
        ? (firstNonUnassigned || firstStep0Grp || rows[startIdx]!.grp || 'unassigned')
        : (firstStep0Grp || rows[startIdx]!.grp || 'unknown')
    }

    for (; i < rows.length && rows[i]!.v === visitor; i++) {
      const row = rows[i]!
      if (progress > 0 && row.ts - lastTs > windowMs)
        progress = 0 // too slow: this visitor starts over
      if (progress < steps.length && stepMatches(steps[progress]!, row)) {
        progress++
        lastTs = row.ts
        if (progress > furthest) {
          furthest = progress
          reached[progress - 1]!++
        }
      }
      else if (progress === 1 && stepMatches(steps[0]!, row)) {
        lastTs = row.ts
      }
    }

    if (groupBy && visitorGrp !== null && furthest > 0) {
      let arr = groupReached.get(visitorGrp)
      if (!arr) {
        arr = new Array(steps.length).fill(0) as number[]
        groupReached.set(visitorGrp, arr)
      }
      for (let k = 0; k < furthest; k++)
        arr[k]!++
    }
  }

  const out: FunnelRunResult = {
    truncated,
    steps: formatStepResults(steps, reached),
  }

  if (groupBy) {
    out.groups = [...groupReached.entries()]
      .map(([key, arr]) => ({
        key,
        truncated,
        steps: formatStepResults(steps, arr),
      }))
      .sort((a, b) => (b.steps[0]?.visitors || 0) - (a.steps[0]?.visitors || 0) || a.key.localeCompare(b.key))
  }

  return out
}
