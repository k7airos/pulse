import { useSqlite } from '../db'
import { newId } from '../ids'
import { isValidDay, tzDayKey, SERVER_TZ } from '../tz'
import { matchSql } from './goals'

export type ExperimentStatus = 'draft' | 'running' | 'paused' | 'completed'

export interface ExperimentVariant {
  key: string
  label?: string
  description?: string
}

export interface ExperimentRecord {
  id: string
  scopeId: string
  websiteId: string | null
  name: string
  hypothesis: string | null
  channel: string
  status: ExperimentStatus
  controlVariant: string
  variants: ExperimentVariant[]
  targetMetric: string
  goalId: string | null
  goalType: 'path' | 'event' | null
  goalValue: string | null
  startDay: string | null
  endDay: string | null
  startedAt: number | null
  endedAt: number | null
  createdAt: number
  updatedAt: number
}

export interface ExperimentVariantResult {
  key: string
  label?: string
  description?: string
  isControl: boolean
  exposures: number
  impressions: number
  clicks: number
  conversions: number
  manual: { exposures: number, impressions: number, clicks: number, conversions: number }
  auto: { exposures: number, impressions: number, clicks: number, conversions: number }
  ctr: number
  conversionRate: number
  liftPct: number | null
  pValue: number | null
  significant95: boolean
  lowSample: boolean
}

export interface ExperimentResults {
  experiment: ExperimentRecord
  range: { startDay: string, endDay: string }
  variants: ExperimentVariantResult[]
  totals: { exposures: number, impressions: number, clicks: number, conversions: number }
}

interface RawExpRow {
  id: string
  scopeId: string
  websiteId: string | null
  name: string
  hypothesis: string | null
  channel: string
  status: string
  controlVariant: string
  variantsJson: string
  targetMetric: string
  goalId: string | null
  goalType: string | null
  goalValue: string | null
  startDay: string | null
  endDay: string | null
  startedAt: number | null
  endedAt: number | null
  createdAt: number
  updatedAt: number
}

function rowToExperiment(r: RawExpRow): ExperimentRecord {
  let variants: ExperimentVariant[] = []
  try {
    const parsed = JSON.parse(r.variantsJson)
    if (Array.isArray(parsed))
      variants = parsed
  }
  catch { /* ignore */ }
  return {
    id: r.id,
    scopeId: r.scopeId,
    websiteId: r.websiteId,
    name: r.name,
    hypothesis: r.hypothesis,
    channel: r.channel,
    status: r.status as ExperimentStatus,
    controlVariant: r.controlVariant,
    variants,
    targetMetric: r.targetMetric,
    goalId: r.goalId,
    goalType: (r.goalType as 'path' | 'event' | null) || null,
    goalValue: r.goalValue,
    startDay: r.startDay,
    endDay: r.endDay,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }
}

export function normalizeVariants(raw: Array<string | { key: string, label?: string, description?: string }>): ExperimentVariant[] {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 16)
    throw createError({ statusCode: 400, statusMessage: 'Experiment must have between 2 and 16 variants' })

  const out: ExperimentVariant[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const key = (typeof item === 'string' ? item : item?.key || '').trim()
    if (!key || key.length > 64)
      throw createError({ statusCode: 400, statusMessage: 'Variant key must be 1..64 characters' })
    if (seen.has(key))
      throw createError({ statusCode: 400, statusMessage: `Duplicate variant key: ${key}` })
    seen.add(key)
    if (typeof item === 'string') {
      out.push({ key })
    }
    else {
      out.push({
        key,
        ...(item.label?.trim() ? { label: item.label.trim().slice(0, 128) } : {}),
        ...(item.description?.trim() ? { description: item.description.trim().slice(0, 512) } : {}),
      })
    }
  }
  return out
}

const EXP_SELECT = `
  SELECT id,
         scope_id AS scopeId,
         website_id AS websiteId,
         name,
         hypothesis,
         channel,
         status,
         control_variant AS controlVariant,
         variants_json AS variantsJson,
         target_metric AS targetMetric,
         goal_id AS goalId,
         goal_type AS goalType,
         goal_value AS goalValue,
         start_day AS startDay,
         end_day AS endDay,
         started_at AS startedAt,
         ended_at AS endedAt,
         created_at AS createdAt,
         updated_at AS updatedAt
  FROM experiments
`

export function listExperiments(opts: { scopeId?: string | null, status?: string | null, channel?: string | null }): ExperimentRecord[] {
  const where: string[] = []
  const args: string[] = []
  if (opts.scopeId) {
    where.push('scope_id = ?')
    args.push(opts.scopeId)
  }
  if (opts.status) {
    where.push('status = ?')
    args.push(opts.status)
  }
  if (opts.channel) {
    where.push('channel = ?')
    args.push(opts.channel)
  }
  const sqlWhere = where.length ? ` WHERE ${where.join(' AND ')}` : ''
  const rows = useSqlite().prepare(`${EXP_SELECT}${sqlWhere} ORDER BY created_at DESC`).all(...args) as RawExpRow[]
  return rows.map(rowToExperiment)
}

export function getExperimentById(id: string): ExperimentRecord | null {
  const row = useSqlite().prepare(`${EXP_SELECT} WHERE id = ? LIMIT 1`).get(id) as RawExpRow | undefined
  return row ? rowToExperiment(row) : null
}

function validateGoalBinding(scopeId: string, goalId: string | null | undefined) {
  if (!goalId)
    return
  if (scopeId === '__global__')
    throw createError({ statusCode: 400, statusMessage: 'goalId requires a website-scoped experiment' })
  const found = useSqlite().prepare('SELECT id FROM goals WHERE id = ? AND website_id = ? LIMIT 1').get(goalId, scopeId)
  if (!found)
    throw createError({ statusCode: 400, statusMessage: 'Invalid goalId for this website' })
}

export function createExperiment(input: {
  scopeId: string
  name: string
  hypothesis?: string | null
  channel?: string
  status?: ExperimentStatus
  controlVariant?: string
  variants: Array<string | { key: string, label?: string, description?: string }>
  targetMetric?: string
  goalId?: string | null
  goalType?: 'path' | 'event' | null
  goalValue?: string | null
  startDay?: string | null
  endDay?: string | null
}): ExperimentRecord {
  const variants = normalizeVariants(input.variants)
  const controlVariant = input.controlVariant?.trim() || variants[0]!.key
  if (!variants.some(v => v.key === controlVariant))
    throw createError({ statusCode: 400, statusMessage: `controlVariant "${controlVariant}" must exist in variants` })

  validateGoalBinding(input.scopeId, input.goalId)
  if (input.startDay && input.endDay && input.startDay > input.endDay)
    throw createError({ statusCode: 400, statusMessage: 'startDay must be <= endDay' })

  const now = Date.now()
  const status: ExperimentStatus = input.status || 'draft'
  const id = newId('exp')
  const websiteId = input.scopeId === '__global__' ? null : input.scopeId
  const startedAt = status === 'running' ? now : null
  const endedAt = status === 'completed' ? now : null

  useSqlite().prepare(`
    INSERT INTO experiments (
      id, scope_id, website_id, name, hypothesis, channel, status, control_variant, variants_json,
      target_metric, goal_id, goal_type, goal_value, start_day, end_day, started_at, ended_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.scopeId,
    websiteId,
    input.name,
    input.hypothesis ?? null,
    input.channel || 'web',
    status,
    controlVariant,
    JSON.stringify(variants),
    input.targetMetric || 'conversion',
    input.goalId ?? null,
    input.goalType ?? null,
    input.goalValue ?? null,
    input.startDay ?? null,
    input.endDay ?? null,
    startedAt,
    endedAt,
    now,
    now,
  )

  return getExperimentById(id)!
}

export function updateExperiment(
  existing: ExperimentRecord,
  patch: {
    name?: string
    hypothesis?: string | null
    channel?: string
    status?: ExperimentStatus
    controlVariant?: string
    variants?: Array<string | { key: string, label?: string, description?: string }>
    targetMetric?: string
    goalId?: string | null
    goalType?: 'path' | 'event' | null
    goalValue?: string | null
    startDay?: string | null
    endDay?: string | null
  },
): ExperimentRecord {
  const variants = patch.variants ? normalizeVariants(patch.variants) : existing.variants
  const controlVariant = patch.controlVariant?.trim() || existing.controlVariant
  if (!variants.some(v => v.key === controlVariant))
    throw createError({ statusCode: 400, statusMessage: `controlVariant "${controlVariant}" must exist in variants` })

  const goalId = patch.goalId === undefined ? existing.goalId : patch.goalId
  validateGoalBinding(existing.scopeId, goalId)
  const nextStartDay = patch.startDay === undefined ? existing.startDay : patch.startDay
  const nextEndDay = patch.endDay === undefined ? existing.endDay : patch.endDay
  if (nextStartDay && nextEndDay && nextStartDay > nextEndDay)
    throw createError({ statusCode: 400, statusMessage: 'startDay must be <= endDay' })

  const now = Date.now()
  const nextStatus = patch.status ?? existing.status
  let startedAt = existing.startedAt
  let endedAt = existing.endedAt
  if (nextStatus === 'running' && !startedAt)
    startedAt = now
  if (nextStatus === 'completed' && !endedAt)
    endedAt = now

  useSqlite().prepare(`
    UPDATE experiments SET
      name = ?,
      hypothesis = ?,
      channel = ?,
      status = ?,
      control_variant = ?,
      variants_json = ?,
      target_metric = ?,
      goal_id = ?,
      goal_type = ?,
      goal_value = ?,
      start_day = ?,
      end_day = ?,
      started_at = ?,
      ended_at = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    patch.name ?? existing.name,
    patch.hypothesis === undefined ? existing.hypothesis : patch.hypothesis,
    patch.channel ?? existing.channel,
    nextStatus,
    controlVariant,
    JSON.stringify(variants),
    patch.targetMetric ?? existing.targetMetric,
    goalId,
    patch.goalType === undefined ? existing.goalType : patch.goalType,
    patch.goalValue === undefined ? existing.goalValue : patch.goalValue,
    patch.startDay === undefined ? existing.startDay : patch.startDay,
    patch.endDay === undefined ? existing.endDay : patch.endDay,
    startedAt,
    endedAt,
    now,
    existing.id,
  )

  return getExperimentById(existing.id)!
}

export function deleteExperiment(id: string): boolean {
  return useSqlite().prepare('DELETE FROM experiments WHERE id = ?').run(id).changes > 0
}

export interface ExperimentMetricInput {
  day: string
  variant: string
  exposures?: number
  impressions?: number
  clicks?: number
  conversions?: number
  value?: number
  notes?: string | null
  mode?: 'replace' | 'increment'
}

export function upsertExperimentMetrics(exp: ExperimentRecord, records: ExperimentMetricInput[]) {
  const validKeys = new Set(exp.variants.map(v => v.key))
  for (const r of records) {
    if (!validKeys.has(r.variant))
      throw createError({ statusCode: 400, statusMessage: `Unknown variant: ${r.variant}` })
  }

  const sqlite = useSqlite()
  const now = Date.now()
  const replaceStmt = sqlite.prepare(`
    INSERT INTO experiment_metrics (
      id, experiment_id, day, variant_key, exposures, impressions, clicks, conversions, value, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(experiment_id, day, variant_key) DO UPDATE SET
      exposures = excluded.exposures,
      impressions = excluded.impressions,
      clicks = excluded.clicks,
      conversions = excluded.conversions,
      value = excluded.value,
      notes = COALESCE(excluded.notes, experiment_metrics.notes),
      updated_at = excluded.updated_at
  `)
  const incStmt = sqlite.prepare(`
    INSERT INTO experiment_metrics (
      id, experiment_id, day, variant_key, exposures, impressions, clicks, conversions, value, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(experiment_id, day, variant_key) DO UPDATE SET
      exposures = experiment_metrics.exposures + excluded.exposures,
      impressions = experiment_metrics.impressions + excluded.impressions,
      clicks = experiment_metrics.clicks + excluded.clicks,
      conversions = experiment_metrics.conversions + excluded.conversions,
      value = experiment_metrics.value + excluded.value,
      notes = COALESCE(excluded.notes, experiment_metrics.notes),
      updated_at = excluded.updated_at
  `)

  const tx = sqlite.transaction(() => {
    for (const r of records) {
      const stmt = r.mode === 'increment' ? incStmt : replaceStmt
      stmt.run(
        newId('em'),
        exp.id,
        r.day,
        r.variant,
        r.exposures ?? 0,
        r.impressions ?? 0,
        r.clicks ?? 0,
        r.conversions ?? 0,
        r.value ?? 0,
        r.notes ?? null,
        now,
        now,
      )
    }
  })
  tx()
  return { ok: true, count: records.length }
}

/** Abramowitz & Stegun 7.1.26 error function approximation (max error ~1.5e-7). */
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1
  const ax = Math.abs(x)
  const t = 1 / (1 + 0.3275911 * ax)
  const poly = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t
  return sign * (1 - poly * Math.exp(-ax * ax))
}

function normalCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2))
}

export function getExperimentResults(
  exp: ExperimentRecord,
  opts?: { startDay?: string, endDay?: string, includeAutoEvents?: boolean },
): ExperimentResults {
  const sqlite = useSqlite()
  const today = tzDayKey(Date.now(), SERVER_TZ)
  if (opts?.startDay && !isValidDay(opts.startDay))
    throw createError({ statusCode: 400, statusMessage: 'Invalid startDay (expected valid YYYY-MM-DD)' })
  if (opts?.endDay && !isValidDay(opts.endDay))
    throw createError({ statusCode: 400, statusMessage: 'Invalid endDay (expected valid YYYY-MM-DD)' })
  const startDay = opts?.startDay || exp.startDay || '2000-01-01'
  const endDay = opts?.endDay || exp.endDay || today
  if (startDay && endDay && startDay > endDay)
    throw createError({ statusCode: 400, statusMessage: 'startDay must be <= endDay' })

  const manualRows = sqlite.prepare(`
    SELECT variant_key AS variantKey,
           SUM(exposures) AS exposures,
           SUM(impressions) AS impressions,
           SUM(clicks) AS clicks,
           SUM(conversions) AS conversions
    FROM experiment_metrics
    WHERE experiment_id = ? AND day BETWEEN ? AND ?
    GROUP BY variant_key
  `).all(exp.id, startDay, endDay) as Array<{
    variantKey: string
    exposures: number
    impressions: number
    clicks: number
    conversions: number
  }>

  const manualMap = new Map(manualRows.map(r => [r.variantKey, {
    exposures: Number(r.exposures || 0),
    impressions: Number(r.impressions || 0),
    clicks: Number(r.clicks || 0),
    conversions: Number(r.conversions || 0),
  }]))

  const autoMap = new Map<string, { exposures: number, impressions: number, clicks: number, conversions: number }>()

  if (exp.scopeId !== '__global__' && opts?.includeAutoEvents !== false) {
    const taggedRows = sqlite.prepare(`
      SELECT id,
             type,
             name,
             path,
             visitor_id AS visitorId,
             ts,
             CAST(json_extract(props, '$.variant') AS TEXT) AS variantKey
      FROM events
      WHERE website_id = ?
        AND day BETWEEN ? AND ?
        AND json_valid(props) = 1
        AND (
          json_extract(props, '$.experiment') IN (?, ?)
          OR json_extract(props, '$.experimentId') IN (?, ?)
        )
        AND json_extract(props, '$.variant') IS NOT NULL
      ORDER BY ts ASC
    `).all(exp.scopeId, startDay, endDay, exp.id, exp.name, exp.id, exp.name) as Array<{
      id: string
      type: string
      name: string | null
      path: string | null
      visitorId: string | null
      ts: number
      variantKey: string
    }>

    const expVisitorsByVariant = new Map<string, Map<string, number>>() // variant -> (visitorId -> firstTs)
    const expDistinctExposureIds = new Map<string, Set<string>>()
    const impressionCounts = new Map<string, number>()
    const clickCounts = new Map<string, number>()
    const directConvIds = new Map<string, Set<string>>()

    for (const r of taggedRows) {
      const vk = r.variantKey
      if (!vk)
        continue
      const expKey = r.visitorId || r.id
      let expSet = expDistinctExposureIds.get(vk)
      if (!expSet) {
        expSet = new Set<string>()
        expDistinctExposureIds.set(vk, expSet)
      }
      expSet.add(expKey)

      if (r.visitorId) {
        let vm = expVisitorsByVariant.get(vk)
        if (!vm) {
          vm = new Map<string, number>()
          expVisitorsByVariant.set(vk, vm)
        }
        const prevTs = vm.get(r.visitorId)
        if (prevTs === undefined || r.ts < prevTs)
          vm.set(r.visitorId, r.ts)
      }

      if (r.type === 'pageview' || (r.name && ['exposure', 'impression', 'experiment_view'].includes(r.name)))
        impressionCounts.set(vk, (impressionCounts.get(vk) || 0) + 1)

      if (r.type === 'event' && r.name && ['click', 'cta_click', 'link_click'].includes(r.name))
        clickCounts.set(vk, (clickCounts.get(vk) || 0) + 1)

      if (
        r.type === 'event'
        && r.name
        && (r.name === exp.targetMetric || ['conversion', 'convert', 'signup', 'purchase'].includes(r.name))
      ) {
        let cs = directConvIds.get(vk)
        if (!cs) {
          cs = new Set<string>()
          directConvIds.set(vk, cs)
        }
        cs.add(expKey)
      }
    }

    let resolvedGoal: { type: 'path' | 'event', value: string } | null = null
    if (exp.goalId) {
      const g = sqlite.prepare('SELECT type, value FROM goals WHERE id = ? AND website_id = ? LIMIT 1')
        .get(exp.goalId, exp.scopeId) as { type: 'path' | 'event', value: string } | undefined
      if (g)
        resolvedGoal = g
    }
    else if (exp.goalType && exp.goalValue) {
      resolvedGoal = { type: exp.goalType, value: exp.goalValue }
    }

    const goalConvCounts = new Map<string, number>()
    if (resolvedGoal) {
      const m = matchSql(resolvedGoal.type, resolvedGoal.value)
      const goalEvents = sqlite.prepare(`
        SELECT id, visitor_id AS visitorId, ts,
               CASE
                 WHEN json_valid(props) = 1 THEN CAST(json_extract(props, '$.variant') AS TEXT)
                 ELSE NULL
               END AS variantKey
        FROM events
        WHERE website_id = ? AND day BETWEEN ? AND ? AND ${m.sql}
      `).all(exp.scopeId, startDay, endDay, ...m.args) as Array<{
        id: string
        visitorId: string | null
        ts: number
        variantKey: string | null
      }>

      const visitorGoalMaxTs = new Map<string, number>()
      const anonGoalByVariant = new Map<string, Set<string>>()
      for (const ge of goalEvents) {
        if (ge.visitorId) {
          const prev = visitorGoalMaxTs.get(ge.visitorId)
          if (prev === undefined || ge.ts > prev)
            visitorGoalMaxTs.set(ge.visitorId, ge.ts)
        }
        else if (ge.variantKey) {
          let s = anonGoalByVariant.get(ge.variantKey)
          if (!s) {
            s = new Set<string>()
            anonGoalByVariant.set(ge.variantKey, s)
          }
          s.add(ge.id)
        }
      }

      for (const v of exp.variants) {
        const vm = expVisitorsByVariant.get(v.key)
        let cnt = anonGoalByVariant.get(v.key)?.size || 0
        if (vm) {
          for (const [vid, firstExposureTs] of vm) {
            const maxGoalTs = visitorGoalMaxTs.get(vid)
            if (maxGoalTs !== undefined && maxGoalTs >= firstExposureTs)
              cnt++
          }
        }
        goalConvCounts.set(v.key, cnt)
      }
    }

    for (const v of exp.variants) {
      autoMap.set(v.key, {
        exposures: expDistinctExposureIds.get(v.key)?.size || 0,
        impressions: impressionCounts.get(v.key) || 0,
        clicks: clickCounts.get(v.key) || 0,
        conversions: resolvedGoal ? (goalConvCounts.get(v.key) || 0) : (directConvIds.get(v.key)?.size || 0),
      })
    }
  }

  const combined = exp.variants.map((v) => {
    const manual = manualMap.get(v.key) || { exposures: 0, impressions: 0, clicks: 0, conversions: 0 }
    const auto = autoMap.get(v.key) || { exposures: 0, impressions: 0, clicks: 0, conversions: 0 }
    const exposures = manual.exposures + auto.exposures
    const impressions = manual.impressions + auto.impressions
    const clicks = manual.clicks + auto.clicks
    const conversions = manual.conversions + auto.conversions
    const denom = exposures > 0 ? exposures : impressions
    const ctr = impressions > 0 ? clicks / impressions : 0
    const conversionRate = denom > 0 ? conversions / denom : 0
    return {
      variant: v,
      manual,
      auto,
      exposures,
      impressions,
      clicks,
      conversions,
      denom,
      ctr,
      conversionRate,
    }
  })

  const ctrl = combined.find(c => c.variant.key === exp.controlVariant) || combined[0]!
  const n1 = ctrl.denom
  const x1 = ctrl.conversions
  const ctrlRate = ctrl.conversionRate

  const variants: ExperimentVariantResult[] = combined.map((c) => {
    const isControl = c.variant.key === ctrl.variant.key
    const n2 = c.denom
    const x2 = c.conversions

    let liftPct: number | null = 0
    if (!isControl) {
      if (ctrlRate > 0)
        liftPct = (c.conversionRate - ctrlRate) / ctrlRate
      else
        liftPct = c.conversionRate > 0 ? null : 0
    }

    let pValue: number | null = null
    let significant95 = false
    if (!isControl && n1 > 0 && n2 > 0) {
      const p1 = Math.min(1, Math.max(0, x1 / n1))
      const p2 = Math.min(1, Math.max(0, x2 / n2))
      const pPool = Math.min(1, Math.max(0, (x1 + x2) / (n1 + n2)))
      const se = Math.sqrt(pPool * (1 - pPool) * (1 / n1 + 1 / n2))
      if (se === 0) {
        pValue = 1
        significant95 = false
      }
      else {
        const z = (p2 - p1) / se
        pValue = Math.min(1, Math.max(0, 2 * (1 - normalCdf(Math.abs(z)))))
        significant95 = pValue < 0.05
      }
    }

    return {
      key: c.variant.key,
      ...(c.variant.label ? { label: c.variant.label } : {}),
      ...(c.variant.description ? { description: c.variant.description } : {}),
      isControl,
      exposures: c.exposures,
      impressions: c.impressions,
      clicks: c.clicks,
      conversions: c.conversions,
      manual: c.manual,
      auto: c.auto,
      ctr: c.ctr,
      conversionRate: c.conversionRate,
      liftPct,
      pValue,
      significant95,
      lowSample: n1 < 30 || n2 < 30,
    }
  })

  const totals = variants.reduce(
    (acc, v) => ({
      exposures: acc.exposures + v.exposures,
      impressions: acc.impressions + v.impressions,
      clicks: acc.clicks + v.clicks,
      conversions: acc.conversions + v.conversions,
    }),
    { exposures: 0, impressions: 0, clicks: 0, conversions: 0 },
  )

  return {
    experiment: exp,
    range: { startDay, endDay },
    variants,
    totals,
  }
}
