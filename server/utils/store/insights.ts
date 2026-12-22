import { useSqlite } from '../db'
import { aiEngineOf } from '../enrich'
import { parseOptionalStringParam } from '../http'
import { describeFinding, parseLang, segmentLabel } from '../insightText'
import { compareRange, resolveRange } from '../siteRequest'
import type { SiteRow } from '../siteRequest'
import { bhCutoff, binomialP, fisherP, wilson } from '../stats'
import { diffDays, tzDayKey } from '../tz'
import { listFunnels, runFunnel } from './funnels'
import { goalStats, listGoals, matchSql } from './goals'
import type { Goal } from './goals'

export interface Session {
  visitor: string
  day: string
  prev: boolean
  first: number
  last: number
  landing: string | null
  exit: string | null
  pages: Set<string>
  views: number
  acted: boolean
  converted: boolean
  channel: string
  /** "source / medium / campaign" of tagged visits. */
  campaign: string | null
  engine: string | null
  /** The other website that linked here. */
  host: string | null
  device: string | null
  browser: string | null
  country: string | null
}

/**
 * One table drives every comparison, finding and recorded change: which visits count (`only`)
 * and which group each falls into (`key`).
 */
export const DIMS = {
  channel: { key: s => s.channel },
  campaign: { key: s => s.campaign },
  referrer: { key: s => s.host },
  country: { key: s => s.country },
  device: { key: s => s.device },
  browser: { key: s => s.browser && s.device && `${s.device}/${s.browser}` },
  landing: { key: s => s.landing },
  search_landing: { key: s => s.landing, only: s => s.channel === 'organic_search' },
  ai_landing: { key: s => s.landing, only: s => s.channel === 'ai' },
  ai_engine: { key: s => s.engine, only: s => s.channel === 'ai' },
} satisfies Record<string, {
  key: (s: Session) => string | null
  only?: (s: Session) => boolean
}>

export type Dim = keyof typeof DIMS
export const DIM_KEYS = Object.keys(DIMS) as Dim[]
export interface SegmentRef { dim: Dim, value: string }

export type Area = 'data' | 'acquisition' | 'search' | 'ai' | 'conversion'

export interface SegmentRow {
  value: string
  label: string
  visitors: number
  previousVisitors: number | null
  converted: number
  rate: number
  low: number
  high: number
  /** Share of visits that saw one page and did nothing else. */
  bounceRate: number
  verdict: 'strong' | 'weak' | 'average' | 'unknown'
  /** Extra visitors needed before this group can be judged. */
  need: number
}

export interface CampaignRow extends SegmentRow {
  /** Ad cost entered for this period; null when unknown. */
  spend: number | null
  costPer: number | null
}

export interface Finding {
  id: string
  area: Area
  kind: string
  /** high: holds after correcting for all comparisons; medium: a lead to verify. */
  confidence: 'high' | 'medium'
  title: string
  evidence: string
  action: string
  segment: SegmentRef | null
  /** Display name of the segment. */
  label: string | null
  /** Rough extra conversions over the same number of days: closing the gap, or half as much traffic again for a strong group. */
  impact: number | null
  data: Record<string, unknown>
}

export interface Change {
  id: string
  day: string
  title: string
  /** The group the change was meant to move, e.g. one landing page; null = the whole site. */
  segment: SegmentRef | null
  createdAt: number
}

const HOME = new Set(['/', '/index.html', '/zh', '/en', '/zh-cn', '/en-us'])
const isHome = (path: string) => HOME.has(path.toLowerCase().replace(/(?<=.)\/$/, ''))
const MIN_VISITORS = 20
const MIN_CONVERTED = 5
/** Smallest relative gap worth acting on, however certain. */
const MIN_GAP = 0.3
const LIKELY_GOAL = /sign|regist|subscri|trial|demo|checkout|order|purchase|pay|buy|download|install|contact|lead|submit|success|thank|complete|注册|购买|下单|支付|订阅|下载|咨询|提交/i

/**
 * Hits of a day range folded into visits. Numbers match the reports: a visit belongs to
 * the channel stored on its hits, and converts when the goal happens inside it.
 * Conversions reported by a backend often come without a page view: they go to the visit that
 * visitor made before, or are counted as `unlinked`. Left as visits of their own they would convert at
 * 100% and make every real source look bad.
 * shortcut: reads every hit in the range, about 1.2 s per 500k and blocking meanwhile; aggregate in SQL beyond that.
 */
export function loadSessions(siteId: string, startDay: string, endDay: string, goal: Goal | null, currentFrom = startDay) {
  const hit = goal ? matchSql(goal.type, goal.value) : { sql: '0', args: [] }
  const rows = useSqlite().prepare(`
    SELECT COALESCE(session_id, CASE type WHEN 'pageview' THEN COALESCE(visitor_id, id) END) AS sid,
      COALESCE(visitor_id, session_id, id) AS vid, type, path, ts, day,
      COALESCE(NULLIF(channel, ''), 'direct') AS channel, referrer_host AS host,
      utm_source AS source, utm_medium AS medium, utm_campaign AS campaign, device, browser, country, ${hit.sql} AS hit
    FROM events WHERE website_id = ? AND day BETWEEN ? AND ?
  `).iterate(...hit.args, siteId, startDay, endDay) as IterableIterator<{
    sid: string | null, vid: string, type: string, path: string | null, ts: number, day: string, channel: string
    host: string | null, source: string | null, medium: string | null, campaign: string | null
    device: string | null, browser: string | null, country: string | null, hit: number
  }>

  const sessions = new Map<string, Session>()
  const actions: Array<{ key: string, visitor: string, prev: boolean, ts: number }> = []
  for (const r of rows) {
    const prev = r.day < currentFrom
    const key = r.sid ? (prev ? `p:${r.sid}` : r.sid) : ''
    if (r.hit && r.type !== 'pageview')
      actions.push({ key, visitor: r.vid, prev, ts: r.ts })
    if (!key)
      continue
    let s = sessions.get(key)
    if (!s) {
      s = {
        visitor: r.vid,
        day: r.day,
        prev,
        first: Infinity,
        last: -Infinity,
        landing: null,
        exit: null,
        pages: new Set(),
        views: 0,
        acted: false,
        converted: false,
        channel: r.channel,
        campaign: r.source || r.medium || r.campaign ? [r.source, r.medium, r.campaign].map(v => v || '-').join(' / ') : null,
        engine: r.channel === 'ai' ? aiEngineOf(r.source) || aiEngineOf(r.host) : null,
        host: r.channel === 'referral' || r.channel === 'social' ? r.host : null,
        device: r.device,
        browser: r.browser,
        country: r.country,
      }
      sessions.set(key, s)
    }
    if (r.day < s.day)
      s.day = r.day
    if (r.type !== 'pageview') {
      s.acted = true
      continue
    }
    s.views++
    if (r.hit)
      s.converted = true
    if (!r.path)
      continue
    s.pages.add(r.path)
    if (r.ts < s.first) {
      s.first = r.ts
      s.landing = r.path
    }
    if (r.ts >= s.last) {
      s.last = r.ts
      s.exit = r.path
    }
  }

  let visits = [...sessions.values()]
  const paged = visits.some(s => s.views)
  if (paged) // sites that only send events keep them as visits
    visits = visits.filter(s => s.views)
  let byVisitor: Map<string, Session[]> | undefined
  const unlinked = new Set<string>()
  for (const a of actions) {
    const own = sessions.get(a.key)
    if (own && (own.views || !paged)) {
      own.converted = true
      continue
    }
    byVisitor ??= Map.groupBy(visits, s => s.visitor)
    const earlier = byVisitor.get(a.visitor)?.filter(s => s.prev === a.prev && s.first <= a.ts) ?? []
    if (earlier.length)
      earlier.reduce((x, y) => y.first > x.first ? y : x).converted = true
    else if (!a.prev)
      unlinked.add(a.visitor)
  }
  return { visits, unlinked: unlinked.size }
}

interface Tally { visitors: Set<string>, converted: Set<string>, sessions: number, bounced: number }

function emptyTally(): Tally {
  return { visitors: new Set(), converted: new Set(), sessions: 0, bounced: 0 }
}

function add(t: Tally, s: Session) {
  t.visitors.add(s.visitor)
  if (s.converted)
    t.converted.add(s.visitor)
  t.sessions++
  if (s.views <= 1 && !s.acted)
    t.bounced++
}

export function tally(sessions: Session[], dim: Dim) {
  const { key, only }: { key: (s: Session) => string | null, only?: (s: Session) => boolean } = DIMS[dim]
  const out = new Map<string, Tally>()
  for (const s of sessions) {
    if (only && !only(s))
      continue
    const k = key(s) || ''
    let t = out.get(k)
    if (!t)
      out.set(k, t = emptyTally())
    add(t, s)
  }
  return out
}

export function totalsOf(sessions: Session[]) {
  const t = emptyTally()
  for (const s of sessions)
    add(t, s)
  const visitors = t.visitors.size
  const converted = t.converted.size
  return { visitors, converted, rate: visitors ? converted / visitors : 0 }
}

/** The goal the diagnosis is about: the requested one, else the real action (event) reached by most visitors. */
export function pickGoal(site: SiteRow, startDay: string, endDay: string, goalId?: string) {
  const goals = listGoals(site.id)
    .map(g => ({ ...g, visitors: goalStats(site.id, g, startDay, endDay, {}, 0).visitors }))
    .sort((a, b) => Number(b.type === 'event') - Number(a.type === 'event') || b.visitors - a.visitors)
  if (goalId && !goals.some(g => g.id === goalId))
    throw createError({ statusCode: 404, statusMessage: 'Goal not found' })
  return { goals, goal: (goalId ? goals.find(g => g.id === goalId) : goals[0]) ?? null }
}

type Count = { visitors: number, converted: number }

/** Does a group convert clearly better or worse than its peers, by enough people and a wide enough gap to act on? */
function judge(own: Count, rest: Count) {
  const p = fisherP(own.converted, own.visitors, rest.converted, rest.visitors)
  const rate = own.converted / own.visitors
  const restRate = rest.converted / rest.visitors
  const verdict = p >= 0.01 || own.visitors < MIN_VISITORS ? null
    : rate >= restRate * (1 + MIN_GAP) && own.converted >= MIN_CONVERTED ? 'strong' as const
      : rate <= restRate * (1 - MIN_GAP) ? 'weak' as const : null
  return { p, verdict }
}

/** Poisson comparison of two visitor counts; about 99% confidence at 2.6. */
export const shifted = (now: number, before: number) => Math.abs(now - before) / Math.sqrt(now + before || 1) >= 2.6

export function buildInsights(site: SiteRow, q: Record<string, unknown>) {
  const lang = parseLang(q)
  const hasRange = q.days || q.range || q.startDay || q.endDay
  const { startDay, endDay, tz } = resolveRange(site, hasRange ? q : { days: 28 })
  const days = diffDays(startDay, endDay) + 1
  const before = compareRange(startDay, endDay, 'prev')
  const firstDay = (useSqlite().prepare('SELECT MIN(day) AS d FROM events WHERE website_id = ?').get(site.id) as { d: string | null }).d
  const previous = firstDay && firstDay <= before.startDay ? before : null

  const { goals, goal } = pickGoal(site, startDay, endDay, parseOptionalStringParam(q.goalId, 'goalId'))
  const { visits, unlinked } = loadSessions(site.id, previous?.startDay ?? startDay, endDay, goal, startDay)
  const cur = visits.filter(s => !s.prev)
  const prev = visits.filter(s => s.prev)
  const totals = totalsOf(cur)
  const prevTotals = previous ? totalsOf(prev) : null

  const raw: Array<Omit<Finding, 'id' | 'label' | 'title' | 'evidence' | 'action'>> = []
  const find = (f: { area: Area, kind: string } & Partial<Finding>) =>
    raw.push({ confidence: 'high', segment: null, impact: null, data: {}, ...f })

  // --- compare every group with the rest of its peers ---
  const tested: Array<{ dim: Dim, row: SegmentRow, p: number, rest: { visitors: number, converted: number, rate: number, bounceRate: number } }> = []
  const tallies = new Map<Dim, Map<string, Tally>>()
  // Browsers are compared on the same kind of device; "no value" only counts as a peer where most visits have none.
  const peerOf = (dim: Dim, value: string) => dim === 'browser' ? value.split('/')[0]! : ''

  function segments(dim: Dim, limit: number): SegmentRow[] {
    const now = tally(cur, dim)
    const old = previous ? tally(prev, dim) : null
    if (dim !== 'campaign' && dim !== 'referrer')
      now.delete('')
    tallies.set(dim, now)
    const peers = new Map<string, { visitors: number, converted: number, sessions: number, bounced: number }>()
    for (const [value, t] of now) {
      const g = peers.get(peerOf(dim, value)) || { visitors: 0, converted: 0, sessions: 0, bounced: 0 }
      g.visitors += t.visitors.size
      g.converted += t.converted.size
      g.sessions += t.sessions
      g.bounced += t.bounced
      peers.set(peerOf(dim, value), g)
    }
    return [...now.entries()].filter(([value]) => value).map(([value, t]) => {
      const visitors = t.visitors.size
      const converted = t.converted.size
      const g = peers.get(peerOf(dim, value))!
      const rest = {
        visitors: g.visitors - visitors,
        converted: g.converted - converted,
        sessions: g.sessions - t.sessions,
        bounced: g.bounced - t.bounced,
      }
      const rate = visitors ? converted / visitors : 0
      const restRate = rest.visitors ? rest.converted / rest.visitors : 0
      const row: SegmentRow = {
        value,
        label: segmentLabel(lang, dim, value),
        visitors,
        previousVisitors: old ? old.get(value)?.visitors.size ?? 0 : null,
        converted,
        rate,
        ...wilson(converted, visitors),
        bounceRate: t.sessions ? t.bounced / t.sessions : 0,
        verdict: 'unknown',
        need: 0,
      }
      if (goal && rest.visitors) {
        const { p, verdict } = judge({ visitors, converted }, rest)
        row.need = verdict ? 0 : Math.max(0, Math.ceil(MIN_CONVERTED / (restRate || rate || 1)) - visitors)
        row.verdict = verdict ?? (row.need > 0 || !restRate ? 'unknown' : 'average')
        // Long tails of tiny groups can never pass, and would only raise the bar for the others.
        if (visitors >= MIN_VISITORS && !dim.startsWith('ai_'))
          tested.push({ dim, row, p, rest: { ...rest, rate: restRate, bounceRate: rest.sessions ? rest.bounced / rest.sessions : 0 } })
      }
      return row
    }).sort((a, b) => b.visitors - a.visitors).slice(0, limit)
  }

  const channels = segments('channel', 12)
  const spend = adSpend(site.id, startDay, endDay)
  const allCampaigns: CampaignRow[] = segments('campaign', Infinity).map((row) => {
    const cost = spend.get(campaignKey(row.value))?.spend ?? null
    return { ...row, spend: cost, costPer: cost && row.converted ? cost / row.converted : null }
  })
  const campaigns = allCampaigns.filter((c, i) => i < 15 || c.spend)
  const referrers = segments('referrer', 10)
  const countries = segments('country', 8)
  const devices = segments('device', 4)
  const browsers = segments('browser', 8)
  const landings = segments('landing', 12)
  const searchLandings = segments('search_landing', 12)
  const engines = segments('ai_engine', 12)
  const aiLandings = segments('ai_landing', 12)

  // --- can the data support conclusions at all? ---
  const events = goals.length ? [] : goalCandidates(site.id, startDay, endDay)
  if (!cur.length)
    find({ area: 'data', kind: 'no_data' })
  else if (!goal)
    find({ area: 'data', kind: 'no_goal', data: { candidates: events } })
  else if (totals.converted < MIN_VISITORS)
    find({ area: 'data', kind: 'low_sample', data: { converted: totals.converted } })
  if (unlinked >= MIN_CONVERTED && unlinked >= totals.converted * 0.25)
    find({ area: 'data', kind: 'unlinked', data: { unlinked, converted: totals.converted } })

  // --- what the ad money buys ---
  const paid = campaigns.filter(c => c.spend)
  const costOf = (rows: CampaignRow[]) => {
    const converted = rows.reduce((n, c) => n + c.converted, 0)
    return converted ? rows.reduce((n, c) => n + c.spend!, 0) / converted : null
  }
  const seen = new Set(campaigns.map(c => campaignKey(c.value)))
  for (const [key, { campaign, spend: cost }] of spend) {
    if (!seen.has(key))
      find({ area: 'acquisition', kind: 'spend_unmatched', segment: { dim: 'campaign', value: campaign }, data: { spend: cost } })
  }
  const byCost = [...paid].sort((a, b) => (a.costPer ?? Infinity) - (b.costPer ?? Infinity) || a.spend! - b.spend!)
  const best = byCost.find(c => c.converted >= MIN_CONVERTED)
  const worst = byCost.at(-1)
  let shift: { from: CampaignRow, to: CampaignRow } | null = null
  if (goal && best && worst && best !== worst && (worst.costPer ?? Infinity) >= best.costPer! * (1 + MIN_GAP)) {
    const p = binomialP(worst.converted, worst.converted + best.converted, worst.spend! / (worst.spend! + best.spend!))
    // Best and worst are picked out of every pair, so the bar rises with the number of pairs.
    if (p * paid.length * (paid.length - 1) / 2 < 0.05) {
      shift = { from: worst, to: best }
      // At most half of it, and never more than doubling the cheap one: cost per conversion rises with scale.
      const moved = Math.min(worst.spend! / 2, best.spend!)
      const side = (c: CampaignRow) => ({ value: c.value, spend: c.spend, converted: c.converted, costPer: c.costPer })
      find({
        area: 'acquisition',
        kind: 'budget_shift',
        segment: { dim: 'campaign', value: worst.value },
        impact: Math.round(moved / best.costPer! - worst.converted * moved / worst.spend!),
        data: { from: side(worst), to: side(best), pValue: Number(p.toPrecision(2)) },
      })
    }
  }

  // --- groups that clearly beat or trail their peers ---
  const cutoff = bhCutoff(tested.map(t => t.p))
  const areaOf = (dim: Dim, value: string): Area =>
    dim === 'channel' && value === 'ai' ? 'ai'
      : dim === 'search_landing' ? 'search'
        : dim === 'channel' || dim === 'campaign' || dim === 'referrer' || dim === 'country' ? 'acquisition' : 'conversion'
  const onGoalPage = (path: string) => goal?.type === 'path' && (goal.value.endsWith('*') ? path.startsWith(goal.value.slice(0, -1)) : path === goal.value)
  // Groups overlap: a good newsletter makes the page it links to look good as well. Tell the clearest
  // one first, take its people out, and only tell the next if the difference is still there without them.
  const explained = new Set<string>()
  const verdictWithoutExplained = (dim: Dim, value: string) => {
    const own = { visitors: 0, converted: 0 }
    const rest = { visitors: 0, converted: 0 }
    for (const [other, t] of tallies.get(dim)!) {
      if (peerOf(dim, other) !== peerOf(dim, value))
        continue
      const side = other === value ? own : rest
      for (const v of t.visitors)
        side.visitors += Number(!explained.has(v))
      for (const v of t.converted)
        side.converted += Number(!explained.has(v))
    }
    return judge(own, rest).verdict
  }
  /** Taken into account, but nothing to say about it: nobody can buy "direct", and the goal page always converts. */
  const silent = (dim: Dim, value: string) => (dim === 'channel' && value === 'direct')
    || (dim.endsWith('landing') && onGoalPage(value))
    || (dim === 'campaign' && (value === shift?.from.value || value === shift?.to.value))
  // Groups made of the same people tie on p: name the one that is easiest to act on.
  const PRIORITY: Dim[] = ['campaign', 'referrer', 'channel', 'landing', 'search_landing', 'country', 'device', 'browser']
  const flagged = tested
    .filter(t => t.row.verdict === 'weak' || (t.row.verdict === 'strong' && t.dim !== 'device' && t.dim !== 'browser'))
    .map(t => ({ ...t, silent: silent(t.dim, t.row.value), order: Number(t.p.toPrecision(6)) }))
    .sort((a, b) => a.order - b.order || Number(a.silent) - Number(b.silent) || PRIORITY.indexOf(a.dim) - PRIORITY.indexOf(b.dim))
  for (const { dim, row, rest, p, silent } of flagged) {
    const { value, verdict } = row
    if (explained.size && verdictWithoutExplained(dim, value) !== verdict)
      continue
    for (const v of tallies.get(dim)!.get(value)!.visitors)
      explained.add(v)
    if (silent)
      continue
    const own = campaigns.find(c => dim === 'campaign' && c.value === value && c.spend)
    find({
      area: areaOf(dim, value),
      kind: `${dim}_${verdict}`,
      confidence: p <= cutoff ? 'high' : 'medium',
      segment: { dim, value },
      impact: Math.round(verdict === 'weak' ? (rest.rate - row.rate) * row.visitors : row.converted / 2),
      data: {
        visitors: row.visitors,
        converted: row.converted,
        rate: row.rate,
        restRate: rest.rate,
        bounceRate: row.bounceRate,
        restBounceRate: rest.bounceRate,
        pValue: Number(p.toPrecision(2)),
        ...(dim === 'campaign' || dim === 'referrer' || dim === 'channel' ? { landing: topLanding(cur, dim, value) } : {}),
        ...(own && paid.length > 1 ? { costPer: own.costPer, otherCostPer: costOf(paid.filter(c => c !== own)) } : {}),
      },
    })
  }

  // --- overall trend ---
  const changes = listChangeRows(site.id, previous?.startDay ?? startDay, endDay)
  if (goal && prevTotals && prevTotals.converted >= MIN_VISITORS) {
    const p = fisherP(totals.converted, totals.visitors, prevTotals.converted, prevTotals.visitors)
    if (p < 0.01 && totals.rate < prevTotals.rate * 0.85) {
      find({
        area: 'conversion',
        kind: 'rate_down',
        impact: Math.round((prevTotals.rate - totals.rate) * totals.visitors),
        data: { rate: totals.rate, previousRate: prevTotals.rate, pValue: Number(p.toPrecision(2)), changes },
      })
    }
  }

  // --- where the money and the risk sit ---
  const top = [...channels].sort((a, b) => b.converted - a.converted)[0]
  if (top && top.value !== 'direct' && totals.converted >= MIN_VISITORS && top.converted / totals.converted >= 0.7) {
    const next = channels.filter(c => c !== top && c.value !== 'direct').sort((a, b) => b.rate - a.rate)[0]
    find({ area: 'acquisition', kind: 'single_source', data: { label: top.label, share: top.converted / totals.converted, converted: top.converted, next: next?.label ?? null } })
  }
  const untagged = totalsOf(cur.filter(s => s.channel === 'direct' && s.landing && !isHome(s.landing)))
  if (untagged.visitors >= 50 && untagged.visitors / totals.visitors >= 0.2)
    find({ area: 'acquisition', kind: 'untagged', data: { visitors: untagged.visitors, share: untagged.visitors / totals.visitors } })

  // --- search ---
  const search = totalsOf(cur.filter(s => s.channel === 'organic_search'))
  const searchPrev = previous ? totalsOf(prev.filter(s => s.channel === 'organic_search')) : null
  if (searchPrev) {
    const now = tally(cur, 'search_landing')
    const old = tally(prev, 'search_landing')
    const moves = [...new Set([...now.keys(), ...old.keys()])].filter(Boolean).map(path => ({
      path,
      before: old.get(path)?.visitors.size ?? 0,
      now: now.get(path)?.visitors.size ?? 0,
    })).filter(m => shifted(m.now, m.before)).sort((a, b) => Math.abs(b.now - b.before) - Math.abs(a.now - a.before))
    const lost = (m: { now: number, before: number }) => Math.round((m.before - m.now) * searchPrev.rate) || null
    const down = moves.filter(m => m.before >= MIN_VISITORS && m.now <= m.before * 0.7)
    const total = { before: searchPrev.visitors, now: search.visitors }
    // When search as a whole drops, one finding beats a list of pages that all say the same.
    if (total.before >= 50 && total.now <= total.before * 0.75 && shifted(total.now, total.before)) {
      find({ area: 'search', kind: 'search_down', impact: lost(total), data: { ...total, pages: down.slice(0, 3), changes } })
    }
    else {
      for (const m of down.slice(0, 3))
        find({ area: 'search', kind: 'search_page_down', segment: { dim: 'search_landing', value: m.path }, impact: lost(m), data: { ...m, changes: changes.filter(c => !c.segment || c.segment.value === m.path) } })
    }
    for (const m of moves.filter(m => m.before >= 5 && m.now >= MIN_VISITORS && m.now >= m.before * 1.5).slice(0, 2))
      find({ area: 'search', kind: 'search_page_up', segment: { dim: 'search_landing', value: m.path }, data: m })
  }
  const homeSearch = searchLandings.filter(r => isHome(r.value)).reduce((n, r) => n + r.visitors, 0)
  if (search.visitors >= 50 && homeSearch / search.visitors >= 0.7)
    find({ area: 'search', kind: 'search_home_only', data: { visitors: search.visitors, share: homeSearch / search.visitors } })

  // --- AI assistants ---
  const ai = totalsOf(cur.filter(s => s.channel === 'ai'))
  const aiPrev = previous ? totalsOf(prev.filter(s => s.channel === 'ai')) : null
  if (!ai.visitors && totals.visitors >= 300)
    find({ area: 'ai', kind: 'ai_none', data: { visitors: totals.visitors } })
  const cited = aiLandings.filter(r => r.visitors >= 3)
  if (cited.length)
    find({ area: 'ai', kind: 'ai_pages', data: { visitors: ai.visitors, pages: cited.slice(0, 3).map(r => ({ path: r.value, visitors: r.visitors })) } })
  // Pages that would have ≥4 AI visitors at the site's usual AI-to-search ratio, but have none (≤2% by chance).
  // Not the homepage: people reach it by searching for the name.
  const uncited = searchLandings.filter(r => !isHome(r.value) && search.visitors && ai.visitors * r.visitors / search.visitors >= 4 && !aiLandings.some(a => a.value === r.value))
  if (uncited.length)
    find({ area: 'ai', kind: 'ai_gap', confidence: 'medium', data: { pages: uncited.slice(0, 3).map(r => ({ path: r.value, searchVisitors: r.visitors })) } })

  // --- where people leave ---
  const exits = exitPages(cur, onGoalPage)
  for (const e of exits.slice(0, 2)) {
    if (e.significant)
      find({ area: 'conversion', kind: 'exit_page', data: { path: e.path, seen: e.seen, left: e.left, rate: e.rate, averageRate: e.averageRate } })
  }

  const funnels = listFunnels(site.id).slice(0, 5).map((f) => {
    const { steps, groups = [] } = runFunnel(site.id, f, startDay, endDay, {}, { groupBy: 'device' })
    let worst = 0
    for (let i = 1; i < steps.length; i++) {
      if (!worst || steps[i - 1]!.visitors - steps[i]!.visitors > steps[worst - 1]!.visitors - steps[worst]!.visitors)
        worst = i
    }
    const from = steps[worst - 1]
    const to = steps[worst]
    if (from && to && from.visitors >= 30 && to.visitors < from.visitors) {
      find({
        area: 'conversion',
        kind: 'funnel_step',
        confidence: from.visitors >= 100 ? 'high' : 'medium',
        data: {
          funnel: f.name,
          step: worst + 1,
          from: { value: from.value, visitors: from.visitors },
          to: { value: to.value, visitors: to.visitors },
          rate: to.fromPrevious,
          byDevice: groups
            .filter(g => g.steps[worst - 1]!.visitors >= MIN_VISITORS)
            .map(g => ({ device: segmentLabel(lang, 'device', g.key), rate: g.steps[worst]!.fromPrevious })),
        },
      })
    }
    return { id: f.id, name: f.name, steps }
  })
  // Works before any funnel is defined: arrived → looked further → reached the goal.
  const engaged = totalsOf(cur.filter(s => s.views > 1 || s.acted)).visitors

  const rank = (f: { area: Area, kind: string, confidence: string, impact: number | null }) =>
    (f.area === 'data' ? 0 : f.confidence === 'high' ? 1 : 2) * 1e6 - (f.impact ?? 0)
  const findings: Finding[] = raw.sort((a, b) => rank(a) - rank(b)).map(f => ({
    ...f,
    id: [f.kind, f.segment?.value ?? (f.data.path || f.data.funnel)].filter(Boolean).join(':'),
    label: f.segment && segmentLabel(lang, f.segment.dim, f.segment.value),
    ...describeFinding(lang, f, { days, goal: goal?.name ?? '', period: endDay === tzDayKey(Date.now(), tz) ? null : `${startDay} – ${endDay}` }),
  }))

  return {
    website: { id: site.id, name: site.name, domain: site.domain },
    range: { startDay, endDay, days },
    previous,
    goal,
    goals,
    goalCandidates: events,
    totals: { ...totals, unlinked, previous: prevTotals },
    findings,
    acquisition: { channels, campaigns, referrers, countries, spend: paid.length ? { total: paid.reduce((n, c) => n + c.spend!, 0), costPer: costOf(paid) } : null },
    search: { ...search, previous: searchPrev, landings: searchLandings },
    ai: { ...ai, previous: aiPrev, engines, landings: aiLandings },
    conversion: {
      journey: { visitors: totals.visitors, engaged, converted: totals.converted },
      funnels,
      devices,
      browsers,
      landings,
      exits: exits.slice(0, 8).map(({ significant: _, ...e }) => e),
    },
    changes,
  }
}

export type Insights = ReturnType<typeof buildInsights>

export function listChangeRows(siteId: string, startDay = '0000', endDay = '9999', limit = 50): Change[] {
  const rows = useSqlite().prepare(`
    SELECT id, day, title, dim, value, created_at AS createdAt FROM site_changes
    WHERE website_id = ? AND day BETWEEN ? AND ? ORDER BY day DESC, created_at DESC LIMIT ?
  `).all(siteId, startDay, endDay, limit) as Array<Omit<Change, 'segment'> & { dim: SegmentRef['dim'] | null, value: string | null }>
  return rows.map(({ dim, value, ...r }) => ({ ...r, segment: dim && value ? { dim, value } : null }))
}

/** Tags are stored in lower case; people type the slashes with or without spaces. */
const campaignKey = (campaign: string) => campaign.toLowerCase().replace(/\s*\/\s*/g, '/')

/** Ad cost entered for the period, by campaign. */
function adSpend(siteId: string, startDay: string, endDay: string) {
  const rows = useSqlite().prepare(`
    SELECT source_key AS campaign, SUM(CAST(json_extract(metrics_json, '$.spend') AS REAL)) AS spend
    FROM external_metrics_daily WHERE scope_id = ? AND channel = 'ads' AND day BETWEEN ? AND ?
    GROUP BY source_key HAVING spend > 0
  `).all(siteId, startDay, endDay) as Array<{ campaign: string, spend: number }>
  const out = new Map<string, { campaign: string, spend: number }>()
  for (const r of rows)
    out.set(campaignKey(r.campaign), { campaign: r.campaign, spend: r.spend + (out.get(campaignKey(r.campaign))?.spend ?? 0) })
  return out
}

/** The page most visits of a group start on: the one to open and fix. */
function topLanding(sessions: Session[], dim: Dim, value: string) {
  const entries = [...tally(sessions.filter(s => DIMS[dim].key(s) === value), 'landing').entries()]
  return entries.filter(([path]) => path).sort((a, b) => b[1].sessions - a[1].sessions)[0]?.[0] ?? null
}

/** Pages where visits of more than one page end without converting, against the average page. */
function exitPages(sessions: Session[], skip: (path: string) => boolean) {
  const seen = new Map<string, number>()
  const left = new Map<string, number>()
  for (const s of sessions) {
    if (s.converted || s.pages.size < 2 || !s.exit)
      continue
    for (const p of s.pages)
      seen.set(p, (seen.get(p) || 0) + 1)
    left.set(s.exit, (left.get(s.exit) || 0) + 1)
  }
  const allSeen = [...seen.values()].reduce((a, b) => a + b, 0)
  const allLeft = [...left.values()].reduce((a, b) => a + b, 0)
  return [...seen.entries()].filter(([path]) => !skip(path)).map(([path, n]) => {
    const l = left.get(path) || 0
    const rate = l / n
    const averageRate = allSeen > n ? (allLeft - l) / (allSeen - n) : 0
    return {
      path,
      seen: n,
      left: l,
      rate,
      averageRate,
      significant: n >= 50 && rate >= averageRate * (1 + MIN_GAP) && fisherP(l, n, allLeft - l, allSeen - n) < 0.001,
    }
  }).sort((a, b) => Number(b.significant) - Number(a.significant) || b.left - a.left)
}

/** Events and pages that look like a conversion, for sites without a goal yet. */
function goalCandidates(siteId: string, startDay: string, endDay: string) {
  const rows = useSqlite().prepare(`
    SELECT type, CASE type WHEN 'event' THEN name ELSE path END AS value, COUNT(DISTINCT visitor_id) AS visitors
    FROM events WHERE website_id = ? AND day BETWEEN ? AND ?
    GROUP BY 1, 2 HAVING value IS NOT NULL ORDER BY visitors DESC LIMIT 200
  `).all(siteId, startDay, endDay) as Array<{ type: 'event' | 'pageview', value: string, visitors: number }>
  return rows
    .filter(r => r.type === 'event' || LIKELY_GOAL.test(r.value))
    .sort((a, b) => Number(LIKELY_GOAL.test(b.value)) - Number(LIKELY_GOAL.test(a.value)) || b.visitors - a.visitors)
    .slice(0, 6)
    .map(r => ({ type: r.type === 'event' ? 'event' as const : 'path' as const, value: r.value, visitors: r.visitors }))
}
