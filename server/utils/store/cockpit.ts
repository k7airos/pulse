import { GLOBAL_SCOPE } from '../auth/scope'
import { useSqlite } from '../db'
import { intParam } from '../http'
import { addDays, dayKeysBetween, diffDays, isValidDay, SERVER_TZ, siteTz, tzDayKey } from '../tz'
import { computeZeroLink } from './attribution'
import { getStatsForSites } from './events'
import { listExperiments } from './experiments'
import { goalStats, listGoals, matchSql } from './goals'
import type { Goal } from './goals'
import { pctChange } from './overview'
import { getShortVideoDaily, getShortVideoPosts } from './shortVideo'
import { queryVoc } from './voc'

function safeJsonObj(raw: string | null | undefined): Record<string, unknown> {
  if (!raw)
    return {}
  try {
    const p = JSON.parse(raw)
    return p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>) : {}
  }
  catch {
    return {}
  }
}

function safeJsonArr(raw: string | null | undefined): unknown[] {
  if (!raw)
    return []
  try {
    const p = JSON.parse(raw)
    return Array.isArray(p) ? p : []
  }
  catch {
    return []
  }
}

function num(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

export interface GoalBreakdownRow {
  id: string
  /** Name of the site, when the list covers all of them. */
  site?: string
  name: string
  type: 'path' | 'event'
  value: string
  conversions: number
  visitors: number
  rate: number
}

function buildGoalsOrPredicate(goals: Goal[]) {
  const parts: string[] = []
  const args: unknown[] = []
  for (const g of goals) {
    const m = matchSql(g.type, g.value)
    parts.push(`(${m.sql})`)
    args.push(...m.args)
  }
  return {
    sql: `(${parts.join(' OR ')})`,
    args,
  }
}

function compareGoalBreakdown(a: GoalBreakdownRow, b: GoalBreakdownRow) {
  return b.conversions - a.conversions || b.visitors - a.visitors || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
}

export function buildCockpit(opts: {
  scopeId?: string | null
  domain?: string | null
  timezone?: string | null
  title?: string
  days?: unknown
  startDay?: string
  endDay?: string
  now?: number
}) {
  const sqlite = useSqlite()
  const scopeId = opts.scopeId || GLOBAL_SCOPE
  const now = opts.now ?? Date.now()
  const tz = opts.timezone ? siteTz({ timezone: opts.timezone }) : SERVER_TZ
  if (opts.startDay !== undefined && !isValidDay(opts.startDay))
    throw createError({ statusCode: 400, statusMessage: 'Invalid startDay (expected valid YYYY-MM-DD)' })
  if (opts.endDay !== undefined && !isValidDay(opts.endDay))
    throw createError({ statusCode: 400, statusMessage: 'Invalid endDay (expected valid YYYY-MM-DD)' })
  const days = intParam(opts.days, 7, 1, 90)
  const endDay = opts.endDay || tzDayKey(now, tz)
  const startDay = opts.startDay || addDays(endDay, -(days - 1))
  if (startDay > endDay)
    throw createError({ statusCode: 400, statusMessage: 'startDay must be <= endDay' })
  if (diffDays(startDay, endDay) > 365)
    throw createError({ statusCode: 400, statusMessage: 'Date range must not exceed 366 days' })
  const windowDays = Math.max(1, diffDays(startDay, endDay) + 1)

  // --- 1. App Store Connect (lag-aware window) ---
  const ascConn = sqlite.prepare(`
    SELECT lag_days AS lagDays FROM channel_connectors
    WHERE scope_id = ? AND channel = 'appstore' AND enabled = 1
    ORDER BY updated_at DESC LIMIT 1
  `).get(scopeId) as { lagDays: number } | undefined

  const ascLatest = sqlite.prepare(`
    SELECT day, lag_days AS lagDays FROM external_metrics_daily
    WHERE scope_id = ? AND channel = 'appstore'
    ORDER BY day DESC, updated_at DESC LIMIT 1
  `).get(scopeId) as { day: string, lagDays: number } | undefined

  let lagDays = 2
  if (ascConn !== undefined) {
    lagDays = Number(ascConn.lagDays || 0)
  }
  else if (ascLatest && Number(ascLatest.lagDays || 0) > 0) {
    lagDays = Number(ascLatest.lagDays)
  }
  else if (ascLatest && ascLatest.day >= addDays(endDay, -1)) {
    lagDays = 0
  }

  const ascEnd = addDays(endDay, -lagDays)
  const ascStart = addDays(ascEnd, -(windowDays - 1))
  const ascPriorEnd = addDays(ascStart, -1)
  const ascPriorStart = addDays(ascStart, -windowDays)

  const ascRows = sqlite.prepare(`
    SELECT day, metrics_json AS metricsJson
    FROM external_metrics_daily
    WHERE scope_id = ? AND channel = 'appstore' AND day BETWEEN ? AND ?
  `).all(scopeId, ascPriorStart, endDay > ascEnd ? endDay : ascEnd) as Array<{ day: string, metricsJson: string }>

  const ascByDay = new Map<string, { downloads: number, impressions: number, proceeds: number }>()
  for (const r of ascRows) {
    const m = safeJsonObj(r.metricsJson)
    const cur = ascByDay.get(r.day) || { downloads: 0, impressions: 0, proceeds: 0 }
    cur.downloads += num(m.downloads)
    cur.impressions += num(m.impressions)
    cur.proceeds += num(m.proceeds)
    ascByDay.set(r.day, cur)
  }

  let ascDownloads = 0
  let ascImpressions = 0
  let ascPriorDownloads = 0
  let ascPriorImpressions = 0

  const ascDays = dayKeysBetween(ascStart, ascEnd)
  const ascDaily = ascDays.map((d) => {
    const v = ascByDay.get(d) || { downloads: 0, impressions: 0, proceeds: 0 }
    ascDownloads += v.downloads
    ascImpressions += v.impressions
    return {
      day: d,
      downloads: v.downloads,
      impressions: v.impressions,
    }
  })

  for (const d of dayKeysBetween(ascPriorStart, ascPriorEnd)) {
    const v = ascByDay.get(d)
    if (v) {
      ascPriorDownloads += v.downloads
      ascPriorImpressions += v.impressions
    }
  }

  // --- 2. GitHub ---
  const ghStart = startDay
  const ghEnd = endDay
  const ghPriorEnd = addDays(ghStart, -1)
  const ghPriorStart = addDays(ghStart, -windowDays)

  const ghRows = sqlite.prepare(`
    SELECT day, source_key AS sourceKey, metrics_json AS metricsJson
    FROM external_metrics_daily
    WHERE scope_id = ? AND channel = 'github' AND day BETWEEN ? AND ?
    ORDER BY day ASC, updated_at ASC
  `).all(scopeId, ghPriorStart, ghEnd) as Array<{ day: string, sourceKey: string, metricsJson: string }>

  const ghByDay = new Map<string, { visitors: number, views: number, stars: number, forks: number }>()
  for (const r of ghRows) {
    const m = safeJsonObj(r.metricsJson)
    const cur = ghByDay.get(r.day) || { visitors: 0, views: 0, stars: 0, forks: 0 }
    cur.visitors += num(m.uniqueVisitors ?? m.visitors)
    cur.views += num(m.views)
    cur.stars += num(m.stars)
    cur.forks += num(m.forks)
    ghByDay.set(r.day, cur)
  }

  const ghLatestRows = sqlite.prepare(`
    SELECT source_key AS sourceKey, metrics_json AS metricsJson
    FROM external_metrics_daily
    WHERE scope_id = ? AND channel = 'github' AND day <= ?
    ORDER BY day ASC, updated_at ASC
  `).all(scopeId, ghEnd) as Array<{ sourceKey: string, metricsJson: string }>

  const latestByRepo = new Map<string, { stars: number, forks: number }>()
  for (const r of ghLatestRows) {
    const m = safeJsonObj(r.metricsJson)
    const prev = latestByRepo.get(r.sourceKey) || { stars: 0, forks: 0 }
    if (m.stars !== undefined)
      prev.stars = num(m.stars)
    if (m.forks !== undefined)
      prev.forks = num(m.forks)
    latestByRepo.set(r.sourceKey, prev)
  }

  let latestStars = 0
  let latestForks = 0
  for (const repo of latestByRepo.values()) {
    latestStars += repo.stars
    latestForks += repo.forks
  }

  let ghVisitors = 0
  let ghViews = 0
  let ghPriorVisitors = 0
  let ghPriorViews = 0

  const ghDays = dayKeysBetween(ghStart, ghEnd)
  const githubDaily = ghDays.map((d) => {
    const v = ghByDay.get(d) || { visitors: 0, views: 0, stars: 0, forks: 0 }
    ghVisitors += v.visitors
    ghViews += v.views
    return {
      day: d,
      visitors: v.visitors,
      views: v.views,
      stars: v.stars,
    }
  })

  for (const d of dayKeysBetween(ghPriorStart, ghPriorEnd)) {
    const v = ghByDay.get(d)
    if (v) {
      ghPriorVisitors += v.visitors
      ghPriorViews += v.views
    }
  }

  // --- 3. Zero-Link (14d window) ---
  const zlStart = addDays(endDay, -13)
  const siteZeroLink = computeZeroLink({
    scopeId,
    domain: opts.domain,
    startDay: zlStart,
    endDay,
    source: 'site',
  })
  const githubZeroLink = computeZeroLink({
    scopeId,
    domain: opts.domain,
    startDay: zlStart,
    endDay,
    source: 'github',
  })
  const combinedZeroLink = computeZeroLink({
    scopeId,
    domain: opts.domain,
    startDay: zlStart,
    endDay,
    source: 'combined',
  })
  const hasSiteZl = siteZeroLink.numerator + siteZeroLink.denominator > 0
  const hasGhZl = githubZeroLink.numerator + githubZeroLink.denominator > 0
  const primaryZl = hasGhZl && !hasSiteZl ? githubZeroLink : (hasSiteZl && hasGhZl ? combinedZeroLink : (hasGhZl ? githubZeroLink : siteZeroLink))

  // --- 4. Relay & Snapshots ---
  const relayStart = addDays(endDay, -windowDays)
  const relayRows = sqlite.prepare(`
    SELECT day, metrics_json AS metricsJson
    FROM external_metrics_daily
    WHERE scope_id = ? AND channel = 'relay' AND day BETWEEN ? AND ?
    ORDER BY day ASC, updated_at ASC
  `).all(scopeId, relayStart, endDay) as Array<{ day: string, metricsJson: string }>

  const relayByDay = new Map<string, { dau: number, peak: number }>()
  for (const r of relayRows) {
    const m = safeJsonObj(r.metricsJson)
    const dau = num(m.dauDedup ?? m.dau)
    const peak = num(m.dauPeak ?? dau)
    const cur = relayByDay.get(r.day) || { dau: 0, peak: 0 }
    cur.dau += dau
    cur.peak = Math.max(cur.peak, peak)
    relayByDay.set(r.day, cur)
  }

  const snapRows = sqlite.prepare(`
    SELECT id, source_key AS sourceKey, snapshot_at AS snapshotAt, status, summary_json AS summaryJson, items_json AS itemsJson
    FROM external_snapshots
    WHERE scope_id = ? AND channel = 'relay'
    ORDER BY snapshot_at DESC
    LIMIT 20
  `).all(scopeId) as Array<{
    id: string
    sourceKey: string
    snapshotAt: number
    status: string
    summaryJson: string
    itemsJson: string
  }>

  const snapshots = snapRows.map(s => ({
    id: s.id,
    sourceKey: s.sourceKey,
    snapshotAt: s.snapshotAt,
    status: s.status,
    summary: safeJsonObj(s.summaryJson),
    items: safeJsonArr(s.itemsJson),
  }))

  const latestSnapshot = snapshots[0] || null
  const compareSnapshot = snapshots[1] || null
  const latestSum = latestSnapshot?.summary || {}

  const sortedRelayDays = [...relayByDay.keys()].filter(d => d <= endDay).sort()
  const relayTodayKey = relayByDay.has(endDay) ? endDay : sortedRelayDays[sortedRelayDays.length - 1]
  const relayTodayVal = relayTodayKey ? relayByDay.get(relayTodayKey)!.dau : num(latestSum.dauDedup ?? latestSum.dau)
  const relayPrevKey = relayTodayKey ? addDays(relayTodayKey, -1) : null
  const relayPrevVal = relayPrevKey && relayByDay.has(relayPrevKey) ? relayByDay.get(relayPrevKey)!.dau : null
  const relayDauPeak = Math.max(
    relayTodayVal,
    num(latestSum.dauPeak),
    ...dayKeysBetween(startDay, endDay).map(d => relayByDay.get(d)?.peak || 0),
  )

  // --- 5. Site UV & Resonance Daily Chart ---
  const siteUvByDay = new Map<string, number>()
  const siteTotals = { pageviews: 0, events: 0, visitors: 0 }
  let goalConversions = 0
  let goalCount = 0
  let goalConvertingVisitors = 0
  let goalBreakdown: GoalBreakdownRow[] = []

  if (scopeId !== GLOBAL_SCOPE) {
    const dsRows = sqlite.prepare(`
      SELECT day, pageviews, events, visitors
      FROM daily_stats
      WHERE website_id = ? AND path = '' AND event_name = '' AND day BETWEEN ? AND ?
    `).all(scopeId, startDay, endDay) as Array<{ day: string, pageviews: number, events: number, visitors: number }>

    for (const r of dsRows) {
      siteUvByDay.set(r.day, Number(r.visitors || 0))
      siteTotals.pageviews += Number(r.pageviews || 0)
      siteTotals.events += Number(r.events || 0)
    }

    const uvRow = sqlite.prepare(`
      SELECT COUNT(DISTINCT visitor_id) AS uv
      FROM daily_visitors
      WHERE website_id = ? AND path = '' AND event_name = '' AND day BETWEEN ? AND ?
    `).get(scopeId, startDay, endDay) as { uv: number }
    siteTotals.visitors = Number(uvRow?.uv || 0)

    const goals = listGoals(scopeId)
    goalCount = goals.length
    for (const g of goals) {
      const st = goalStats(scopeId, g, startDay, endDay, {}, siteTotals.visitors)
      goalConversions += st.conversions
      goalBreakdown.push({
        id: g.id,
        name: g.name,
        type: g.type,
        value: g.value,
        conversions: st.conversions,
        visitors: st.visitors,
        rate: st.rate,
      })
    }
    if (goals.length > 0) {
      const pred = buildGoalsOrPredicate(goals)
      const convUvRow = sqlite.prepare(`
        SELECT COUNT(DISTINCT visitor_id) AS uv
        FROM events
        WHERE website_id = ? AND day BETWEEN ? AND ? AND visitor_id IS NOT NULL AND ${pred.sql}
      `).get(scopeId, startDay, endDay, ...pred.args) as { uv: number } | undefined
      goalConvertingVisitors = Number(convUvRow?.uv || 0)
    }
    goalBreakdown.sort(compareGoalBreakdown)
  }
  else {
    const dsRows = sqlite.prepare(`
      SELECT day, SUM(pageviews) AS pageviews, SUM(events) AS events
      FROM daily_stats
      WHERE path = '' AND event_name = '' AND day BETWEEN ? AND ?
      GROUP BY day
    `).all(startDay, endDay) as Array<{ day: string, pageviews: number, events: number }>

    for (const r of dsRows) {
      siteTotals.pageviews += Number(r.pageviews || 0)
      siteTotals.events += Number(r.events || 0)
    }

    const uvDailyRows = sqlite.prepare(`
      SELECT day, COUNT(DISTINCT visitor_id) AS uv
      FROM daily_visitors
      WHERE path = '' AND event_name = '' AND day BETWEEN ? AND ?
      GROUP BY day
    `).all(startDay, endDay) as Array<{ day: string, uv: number }>
    for (const r of uvDailyRows)
      siteUvByDay.set(r.day, Number(r.uv || 0))

    const uvRow = sqlite.prepare(`
      SELECT COUNT(DISTINCT visitor_id) AS uv
      FROM daily_visitors
      WHERE path = '' AND event_name = '' AND day BETWEEN ? AND ?
    `).get(startDay, endDay) as { uv: number }
    siteTotals.visitors = Number(uvRow?.uv || 0)

    const sites = sqlite.prepare('SELECT id, name FROM websites ORDER BY created_at ASC, id ASC').all() as Array<{ id: string, name: string }>
    const statsBySite = getStatsForSites(sites.map(s => s.id), startDay, endDay)
    const globalConvVisitors = new Set<string>()
    for (const { id: sid, name: site } of sites) {
      const siteUv = statsBySite.get(sid)?.visitors || 0
      const goals = listGoals(sid)
      goalCount += goals.length
      if (!goals.length)
        continue
      for (const g of goals) {
        const st = goalStats(sid, g, startDay, endDay, {}, siteUv)
        goalConversions += st.conversions
        goalBreakdown.push({
          id: g.id,
          site,
          name: g.name,
          type: g.type,
          value: g.value,
          conversions: st.conversions,
          visitors: st.visitors,
          rate: st.rate,
        })
      }
      const pred = buildGoalsOrPredicate(goals)
      const convVisitorRows = sqlite.prepare(`
        SELECT DISTINCT visitor_id AS visitorId
        FROM events
        WHERE website_id = ? AND day BETWEEN ? AND ? AND visitor_id IS NOT NULL AND ${pred.sql}
      `).all(sid, startDay, endDay, ...pred.args) as Array<{ visitorId: string }>
      for (const r of convVisitorRows)
        globalConvVisitors.add(r.visitorId)
    }
    goalConvertingVisitors = globalConvVisitors.size
    goalBreakdown = goalBreakdown
      .sort(compareGoalBreakdown)
      .slice(0, 10)
  }

  const isGlobal = scopeId === GLOBAL_SCOPE
  const downloadClicksByDay = new Map((sqlite.prepare(`
    SELECT day, SUM(events) AS clicks
    FROM daily_stats
    WHERE path = '' AND event_name = 'download_click' AND day BETWEEN ? AND ?${isGlobal ? '' : ' AND website_id = ?'}
    GROUP BY day
  `).all(startDay, endDay, ...(isGlobal ? [] : [scopeId])) as Array<{ day: string, clicks: number }>).map(r => [r.day, Number(r.clicks || 0)]))
  const videoByDay = getShortVideoDaily(scopeId, startDay, endDay)

  const resonanceDays = dayKeysBetween(startDay, endDay)
  const resonanceDaily = resonanceDays.map(d => ({
    day: d,
    siteUv: siteUvByDay.get(d) || 0,
    appstoreDownloads: ascByDay.get(d)?.downloads || 0,
    relayDau: relayByDay.get(d)?.dau || 0,
    githubVisitors: ghByDay.get(d)?.visitors || 0,
    downloadClicks: downloadClicksByDay.get(d) || 0,
    videoViews: videoByDay.get(d)?.views || 0,
    videoEngagements: videoByDay.get(d)?.engagements || 0,
  }))

  // --- 6. Experiments & VOC Summaries ---
  const exps = listExperiments({ scopeId: scopeId === GLOBAL_SCOPE ? null : scopeId })
  const experimentsSummary = {
    total: exps.length,
    running: exps.filter(e => e.status === 'running').length,
    completed: exps.filter(e => e.status === 'completed').length,
    recent: exps.slice(0, 5),
  }

  const vocData = queryVoc({
    scopeId: scopeId === GLOBAL_SCOPE ? null : scopeId,
    limit: 5,
    offset: 0,
  })
  const vocSummary = {
    total: vocData.total,
    ...vocData.summary,
  }

  // Channels that ever sent something: the page leaves out the ones that never did instead of showing zeros.
  const sources = (sqlite.prepare(`
    SELECT channel FROM external_metrics_daily WHERE scope_id = ?
    UNION SELECT channel FROM external_snapshots WHERE scope_id = ?
  `).all(scopeId, scopeId) as Array<{ channel: string }>).map(r => r.channel)

  return {
    scopeId,
    range: { days: windowDays, startDay, endDay },
    sources,
    header: {
      title: opts.title || 'Growth Cockpit',
      nodesOnline: num(latestSum.nodesOnline),
      nodesTotal: num(latestSum.nodesTotal),
      patrolStatus: latestSnapshot?.status || 'unknown',
      criticalAlerts: num(latestSum.alertsCritical ?? latestSum.criticalAlerts),
      poolVersion: typeof latestSum.poolVersion === 'string' ? latestSum.poolVersion : null,
      latestSnapshotAt: latestSnapshot?.snapshotAt ?? null,
      compareSnapshotAt: compareSnapshot?.snapshotAt ?? null,
    },
    kpis: {
      appstore: {
        windowLabel: `${ascStart} ~ ${ascEnd}`,
        startDay: ascStart,
        endDay: ascEnd,
        downloads: ascDownloads,
        downloadsDeltaPct: pctChange(ascDownloads, ascPriorDownloads),
        impressions: ascImpressions,
        impressionsDeltaPct: pctChange(ascImpressions, ascPriorImpressions),
        conversionRate: ascImpressions > 0 ? ascDownloads / ascImpressions : 0,
        lagDays,
      },
      github: {
        stars: latestStars,
        forks: latestForks,
        visitors7d: ghVisitors,
        visitorsDeltaPct: pctChange(ghVisitors, ghPriorVisitors),
        views7d: ghViews,
        viewsDeltaPct: pctChange(ghViews, ghPriorViews),
      },
      zeroLink: {
        windowLabel: '14d',
        multiplier: primaryZl.multiplier,
        formula: primaryZl.formula,
        numerator: primaryZl.numerator,
        denominator: primaryZl.denominator,
        source: primaryZl.source,
      },
      relay: {
        dauToday: relayTodayVal,
        dauDeltaPct: relayPrevVal !== null ? pctChange(relayTodayVal, relayPrevVal) : null,
        dauPeak: relayDauPeak,
        lagNotice: `App Store Connect lags ${lagDays}d (${ascStart} ~ ${ascEnd})`,
        ascLagDays: lagDays,
      },
    },
    charts: {
      ascDaily,
      githubDaily,
      resonanceDaily,
    },
    zeroLinkDetails: {
      site: siteZeroLink,
      github14d: githubZeroLink,
      combined: combinedZeroLink,
    },
    relay: {
      latestSnapshot,
      history: snapshots,
    },
    shortVideo: getShortVideoPosts(scopeId, now),
    funnelSummary: {
      externalTop: {
        appstoreImpressions: ascImpressions,
        appstoreDownloads: ascDownloads,
        githubVisitors: ghVisitors,
        githubViews: ghViews,
      },
      siteTotals,
      goalConversions,
      goalCount,
      goalConvertingVisitors,
      goalBreakdown,
    },
    experimentsSummary,
    vocSummary,
  }
}
