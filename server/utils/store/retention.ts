import { useSqlite } from '../db'
import { addDays, dayKeysBetween } from '../tz'
import { filterSql, hasFilters } from './filters'
import type { Filters } from './filters'

export interface RetentionDailyPoint {
  day: string
  dau: number
  wau: number
  mau: number
}

export interface RetentionCohortRow {
  cohortDay: string
  size: number
  counts: Record<number, number>
  rates: Record<number, number>
}

export interface RetentionResult {
  summary: {
    dauToday: number
    dauAvg: number
    dauPeak: number
    wau: number
    mau: number
    stickiness: number
  }
  daily: RetentionDailyPoint[]
  cohorts: RetentionCohortRow[]
  averageRates: Record<number, number>
}

function isoWeekMonday(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const dt = new Date(Date.UTC(y, m - 1, d))
  const dow = dt.getUTCDay()
  const diffToMon = dow === 0 ? -6 : 1 - dow
  dt.setUTCDate(dt.getUTCDate() + diffToMon)
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

function bumpRef(map: Map<string, number>, v: string, delta: 1 | -1) {
  const next = (map.get(v) || 0) + delta
  if (next <= 0)
    map.delete(v)
  else
    map.set(v, next)
}

export function getRetention(
  siteId: string,
  opts: {
    startDay: string
    endDay: string
    granularity?: 'day' | 'week'
    offsets?: number[]
    filters?: Filters
  },
): RetentionResult {
  const sqlite = useSqlite()
  const { startDay, endDay } = opts
  const granularity = opts.granularity === 'week' ? 'week' : 'day'
  const filters = opts.filters || {}
  const filtered = hasFilters(filters)
  const rawOffsets = opts.offsets && opts.offsets.length
    ? opts.offsets
    : (granularity === 'week' ? [0, 1, 2, 3, 4] : [0, 1, 3, 7, 14, 30])
  const offsets = [...new Set(rawOffsets.map(n => Math.trunc(n)).filter(n => Number.isFinite(n) && n >= 0 && n <= 365))]
    .sort((a, b) => a - b)

  const extStartDay = addDays(startDay, -29)
  const visitorsByDay = new Map<string, Set<string>>()
  const dailyStatsMap = new Map<string, number>()

  if (!filtered) {
    const dvRows = sqlite.prepare(`
      SELECT day, visitor_id AS v
      FROM daily_visitors
      WHERE website_id = ? AND path = '' AND event_name = '' AND day BETWEEN ? AND ?
    `).all(siteId, extStartDay, endDay) as Array<{ day: string, v: string }>
    for (const r of dvRows) {
      let set = visitorsByDay.get(r.day)
      if (!set) {
        set = new Set<string>()
        visitorsByDay.set(r.day, set)
      }
      set.add(r.v)
    }

    const dsRows = sqlite.prepare(`
      SELECT day, visitors
      FROM daily_stats
      WHERE website_id = ? AND path = '' AND event_name = '' AND day BETWEEN ? AND ?
    `).all(siteId, extStartDay, endDay) as Array<{ day: string, visitors: number }>
    for (const r of dsRows)
      dailyStatsMap.set(r.day, Number(r.visitors || 0))
  }
  else {
    const f = filterSql(filters)
    const evRows = sqlite.prepare(`
      SELECT DISTINCT day, visitor_id AS v
      FROM events
      WHERE website_id = ? AND day BETWEEN ? AND ? AND visitor_id IS NOT NULL${f.sql}
    `).all(siteId, extStartDay, endDay, ...f.args) as Array<{ day: string, v: string }>
    for (const r of evRows) {
      let set = visitorsByDay.get(r.day)
      if (!set) {
        set = new Set<string>()
        visitorsByDay.set(r.day, set)
      }
      set.add(r.v)
    }
  }

  const allDays = dayKeysBetween(extStartDay, endDay)
  const wauRef = new Map<string, number>()
  const mauRef = new Map<string, number>()
  const daily: RetentionDailyPoint[] = []

  for (let i = 0; i < allDays.length; i++) {
    const d = allDays[i]!
    const dayVisitors = visitorsByDay.get(d)
    if (dayVisitors) {
      for (const v of dayVisitors) {
        bumpRef(wauRef, v, 1)
        bumpRef(mauRef, v, 1)
      }
    }
    if (i >= 7) {
      const oldWau = visitorsByDay.get(allDays[i - 7]!)
      if (oldWau) {
        for (const v of oldWau)
          bumpRef(wauRef, v, -1)
      }
    }
    if (i >= 30) {
      const oldMau = visitorsByDay.get(allDays[i - 30]!)
      if (oldMau) {
        for (const v of oldMau)
          bumpRef(mauRef, v, -1)
      }
    }

    if (d >= startDay) {
      const setSize = dayVisitors?.size || 0
      const dau = !filtered ? Math.max(setSize, dailyStatsMap.get(d) || 0) : setSize
      daily.push({
        day: d,
        dau,
        wau: wauRef.size,
        mau: mauRef.size,
      })
    }
  }

  const lastPoint = daily[daily.length - 1]
  const dauToday = lastPoint?.dau ?? 0
  const dauPeak = daily.reduce((m, p) => Math.max(m, p.dau), 0)
  const dauAvg = daily.length > 0 ? daily.reduce((s, p) => s + p.dau, 0) / daily.length : 0
  const wau = lastPoint?.wau ?? 0
  const mau = lastPoint?.mau ?? 0
  const stickiness = mau > 0 ? dauToday / mau : 0

  // Cohort retention from prune-safe visitor_cohorts
  const cohortRows = sqlite.prepare(`
    SELECT visitor_id AS v, first_day AS firstDay
    FROM visitor_cohorts
    WHERE website_id = ? AND first_day BETWEEN ? AND ?
    ORDER BY first_day ASC
  `).all(siteId, startDay, endDay) as Array<{ v: string, firstDay: string }>

  let activeFilteredVisitors: Set<string> | null = null
  if (filtered) {
    activeFilteredVisitors = new Set<string>()
    for (const d of dayKeysBetween(startDay, endDay)) {
      const set = visitorsByDay.get(d)
      if (set) {
        for (const v of set)
          activeFilteredVisitors.add(v)
      }
    }
  }

  const cohortMap = new Map<string, string[]>()
  for (const r of cohortRows) {
    if (activeFilteredVisitors && !activeFilteredVisitors.has(r.v))
      continue
    const key = granularity === 'week' ? isoWeekMonday(r.firstDay) : r.firstDay
    const list = cohortMap.get(key)
    if (list)
      list.push(r.v)
    else
      cohortMap.set(key, [r.v])
  }

  const sortedCohortKeys = [...cohortMap.keys()].sort()
  const cohorts: RetentionCohortRow[] = []
  const avgNum = new Map<number, number>()
  const avgDen = new Map<number, number>()

  for (const cohortKey of sortedCohortKeys) {
    const members = cohortMap.get(cohortKey)!
    const size = members.length
    if (size === 0)
      continue
    const counts: Record<number, number> = {}
    const rates: Record<number, number> = {}

    for (const offset of offsets) {
      if (granularity === 'day') {
        const targetDay = addDays(cohortKey, offset)
        if (targetDay > endDay)
          continue
        let count = 0
        if (offset === 0 && !filtered) {
          count = size
        }
        else {
          const active = visitorsByDay.get(targetDay)
          if (active) {
            for (const v of members) {
              if (active.has(v))
                count++
            }
          }
        }
        counts[offset] = count
        rates[offset] = size > 0 ? count / size : 0
        avgNum.set(offset, (avgNum.get(offset) || 0) + count)
        avgDen.set(offset, (avgDen.get(offset) || 0) + size)
      }
      else {
        const targetWeekStart = addDays(cohortKey, offset * 7)
        if (targetWeekStart > endDay)
          continue
        let count = 0
        if (offset === 0 && !filtered) {
          count = size
        }
        else {
          const weekEnd = addDays(targetWeekStart, 6)
          const cappedEnd = weekEnd < endDay ? weekEnd : endDay
          const weekDays = dayKeysBetween(targetWeekStart, cappedEnd)
          const union = new Set<string>()
          for (const wd of weekDays) {
            const active = visitorsByDay.get(wd)
            if (active) {
              for (const v of active)
                union.add(v)
            }
          }
          for (const v of members) {
            if (union.has(v))
              count++
          }
        }
        counts[offset] = count
        rates[offset] = size > 0 ? count / size : 0
        avgNum.set(offset, (avgNum.get(offset) || 0) + count)
        avgDen.set(offset, (avgDen.get(offset) || 0) + size)
      }
    }

    cohorts.push({
      cohortDay: cohortKey,
      size,
      counts,
      rates,
    })
  }

  const averageRates: Record<number, number> = {}
  for (const offset of offsets) {
    const den = avgDen.get(offset) || 0
    averageRates[offset] = den > 0 ? (avgNum.get(offset) || 0) / den : 0
  }

  return {
    summary: {
      dauToday,
      dauAvg,
      dauPeak,
      wau,
      mau,
      stickiness,
    },
    daily,
    cohorts,
    averageRates,
  }
}
