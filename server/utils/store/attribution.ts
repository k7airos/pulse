import { useSqlite } from '../db'
import { SEARCH, SOCIAL, hostOf, isSelfHost } from '../enrich'
import { dayKeysBetween, diffDays } from '../tz'
import { filterSql } from './filters'
import type { Filters } from './filters'
import { listGoals, matchSql } from './goals'

export type AttributionModel = 'session' | 'first_touch' | 'last_non_direct'
export type ZeroLinkSource = 'site' | 'github' | 'combined'

export interface ChannelAttributionRow {
  channel: string
  visitors: number
  sessions: number
  pageviews: number
  conversions: number
  convertingVisitors: number
  conversionRate: number
  visitorConversionRate: number
}

export interface UtmCampaignRow {
  utmSource: string | null
  utmMedium: string | null
  utmCampaign: string | null
  utmTerm: string | null
  utmContent: string | null
  visitors: number
  sessions: number
  pageviews: number
  conversions: number
  convertingVisitors: number
  conversionRate: number
  visitorConversionRate: number
}

export interface ZeroLinkDailyPoint {
  day: string
  numerator: number
  denominator: number
  multiplier: number | null
}

export interface ZeroLinkResult {
  days: number
  source: ZeroLinkSource
  formula: string
  numerator: number
  denominator: number
  multiplier: number | null
  breakdown: {
    officialAndSearch: number
    socialLink: number
    direct: number
    organicSearch: number
    tCo: number
  }
  daily: ZeroLinkDailyPoint[]
}

export type AttributionGoalMode = 'none' | 'single' | 'all'

export interface AttributionGoalInfo {
  id: string
  name: string
  type: 'path' | 'event'
  value: string
}

export interface AttributionResult {
  model: AttributionModel
  goalMode: AttributionGoalMode
  goal: AttributionGoalInfo | null
  totalConversions: number
  totalConvertingVisitors: number
  channels: ChannelAttributionRow[]
  utmCampaigns: UtmCampaignRow[]
  zeroLink: ZeroLinkResult
}

interface BucketCounts {
  direct: number
  organicSearch: number
  tCo: number
  social: number
  referral: number
  email: number
  paid: number
  campaign: number
}

function emptyBuckets(): BucketCounts {
  return {
    direct: 0,
    organicSearch: 0,
    tCo: 0,
    social: 0,
    referral: 0,
    email: 0,
    paid: 0,
    campaign: 0,
  }
}

function sumTokens(b: BucketCounts, tokens: string[]): number {
  let total = 0
  const seen = new Set<string>()
  for (const raw of tokens) {
    const t = raw.trim().toLowerCase()
    if (!t || seen.has(t))
      continue
    seen.add(t)
    if (t === 'direct')
      total += b.direct
    else if (t === 'organic_search' || t === 'organicsearch' || t === 'search')
      total += b.organicSearch
    else if (t === 't.co' || t === 'tco')
      total += b.tCo
    else if (t === 'social')
      total += b.social
    else if (t === 'referral')
      total += b.referral
    else if (t === 'email')
      total += b.email
    else if (t === 'paid')
      total += b.paid
    else if (t === 'campaign')
      total += b.campaign
    else if (t === 'official_and_search' || t === 'officialandsearch')
      total += b.direct + b.organicSearch
    else if (t === 'social_link' || t === 'sociallink')
      total += b.tCo
  }
  return total
}

function classifyGithubReferrer(refRaw: string, domain: string | null | undefined, uniques: number, out: BucketCounts) {
  const trimmed = refRaw.trim().toLowerCase()
  if (!trimmed || !(uniques > 0))
    return
  const ref = hostOf(trimmed.includes('://') ? trimmed : `https://${trimmed}`) || trimmed
  if (ref === 't.co' || ref === 'x.com' || ref === 'twitter.com') {
    out.tCo += uniques
    out.social += uniques
  }
  else if (SEARCH.test(ref)) {
    out.organicSearch += uniques
  }
  else if (domain && isSelfHost(ref, domain)) {
    out.direct += uniques
  }
  else if (!domain && ref !== 'github.com' && !SOCIAL.test(ref)) {
    out.direct += uniques
  }
  else if (SOCIAL.test(ref)) {
    out.social += uniques
  }
  else {
    out.referral += uniques
  }
}

interface GithubRefItem {
  referrer?: string
  uniques?: number
}

function parseGithubReferrers(dimensionsJson: string | null | undefined): GithubRefItem[] {
  if (!dimensionsJson)
    return []
  try {
    const parsed = JSON.parse(dimensionsJson) as { referrers?: unknown }
    return Array.isArray(parsed?.referrers) ? (parsed.referrers as GithubRefItem[]) : []
  }
  catch {
    return []
  }
}

export function computeZeroLink(opts: {
  scopeId: string
  domain?: string | null
  startDay: string
  endDay: string
  source?: ZeroLinkSource
  filters?: Filters
  zeroLinkNumerator?: string[]
  zeroLinkDenominator?: string[]
}): ZeroLinkResult {
  const sqlite = useSqlite()
  const source: ZeroLinkSource = opts.source || 'site'
  const numTokens = opts.zeroLinkNumerator?.length ? opts.zeroLinkNumerator : ['direct', 'organic_search']
  const denTokens = opts.zeroLinkDenominator?.length ? opts.zeroLinkDenominator : ['t.co']
  const formula = `(${numTokens.join(' + ')}) / ${denTokens.join(' + ')}`
  const daysList = dayKeysBetween(opts.startDay, opts.endDay)
  const days = Math.max(1, diffDays(opts.startDay, opts.endDay) + 1)

  const siteTotals = emptyBuckets()
  const siteDaily = new Map<string, BucketCounts>()
  for (const d of daysList)
    siteDaily.set(d, emptyBuckets())

  if (source === 'site' || source === 'combined') {
    const isGlobal = opts.scopeId === '__global__'
    const f = filterSql(opts.filters || {})
    const scopeSql = isGlobal ? '' : 'website_id = ? AND '
    const scopeArgs = isGlobal ? [] : [opts.scopeId]
    const distinctExpr = isGlobal
      ? `website_id || ':' || COALESCE(session_id, visitor_id, id)`
      : `COALESCE(session_id, visitor_id, id)`

    const chRows = sqlite.prepare(`
      SELECT COALESCE(NULLIF(channel, ''), 'direct') AS ch,
             COUNT(DISTINCT ${distinctExpr}) AS cnt
      FROM events
      WHERE ${scopeSql}day BETWEEN ? AND ?${f.sql}
      GROUP BY ch
    `).all(...scopeArgs, opts.startDay, opts.endDay, ...f.args) as Array<{ ch: string, cnt: number }>

    for (const r of chRows) {
      const cnt = Number(r.cnt || 0)
      if (r.ch === 'direct')
        siteTotals.direct += cnt
      else if (r.ch === 'organic_search')
        siteTotals.organicSearch += cnt
      else if (r.ch === 'social')
        siteTotals.social += cnt
      else if (r.ch === 'referral')
        siteTotals.referral += cnt
      else if (r.ch === 'email')
        siteTotals.email += cnt
      else if (r.ch === 'paid')
        siteTotals.paid += cnt
      else if (r.ch === 'campaign')
        siteTotals.campaign += cnt
    }

    const tcoRow = sqlite.prepare(`
      SELECT COUNT(DISTINCT ${distinctExpr}) AS cnt
      FROM events
      WHERE ${scopeSql}day BETWEEN ? AND ? AND LOWER(referrer_host) = 't.co'${f.sql}
    `).get(...scopeArgs, opts.startDay, opts.endDay, ...f.args) as { cnt: number }
    siteTotals.tCo = Number(tcoRow?.cnt || 0)

    const dailyChRows = sqlite.prepare(`
      SELECT day,
             COALESCE(NULLIF(channel, ''), 'direct') AS ch,
             COUNT(DISTINCT ${distinctExpr}) AS cnt
      FROM events
      WHERE ${scopeSql}day BETWEEN ? AND ?${f.sql}
      GROUP BY day, ch
    `).all(...scopeArgs, opts.startDay, opts.endDay, ...f.args) as Array<{ day: string, ch: string, cnt: number }>

    for (const r of dailyChRows) {
      const b = siteDaily.get(r.day)
      if (!b)
        continue
      const cnt = Number(r.cnt || 0)
      if (r.ch === 'direct')
        b.direct += cnt
      else if (r.ch === 'organic_search')
        b.organicSearch += cnt
      else if (r.ch === 'social')
        b.social += cnt
      else if (r.ch === 'referral')
        b.referral += cnt
      else if (r.ch === 'email')
        b.email += cnt
      else if (r.ch === 'paid')
        b.paid += cnt
      else if (r.ch === 'campaign')
        b.campaign += cnt
    }

    const dailyTcoRows = sqlite.prepare(`
      SELECT day, COUNT(DISTINCT ${distinctExpr}) AS cnt
      FROM events
      WHERE ${scopeSql}day BETWEEN ? AND ? AND LOWER(referrer_host) = 't.co'${f.sql}
      GROUP BY day
    `).all(...scopeArgs, opts.startDay, opts.endDay, ...f.args) as Array<{ day: string, cnt: number }>

    for (const r of dailyTcoRows) {
      const b = siteDaily.get(r.day)
      if (b)
        b.tCo = Number(r.cnt || 0)
    }
  }

  const ghTotals = emptyBuckets()
  const ghDaily = new Map<string, BucketCounts>()
  for (const d of daysList)
    ghDaily.set(d, emptyBuckets())

  if (source === 'github' || source === 'combined') {
    const ghRows = sqlite.prepare(`
      SELECT source_key AS sourceKey, day, dimensions_json AS dimensionsJson
      FROM external_metrics_daily
      WHERE scope_id = ? AND channel = 'github' AND day BETWEEN ? AND ?
      ORDER BY day DESC, updated_at DESC
    `).all(opts.scopeId, opts.startDay, opts.endDay) as Array<{
      sourceKey: string
      day: string
      dimensionsJson: string
    }>

    const seenSource = new Set<string>()
    for (const r of ghRows) {
      const refs = parseGithubReferrers(r.dimensionsJson)
      if (!refs.length)
        continue

      const dayBucket = ghDaily.get(r.day)
      if (dayBucket) {
        for (const item of refs) {
          if (typeof item.referrer === 'string' && Number(item.uniques) > 0)
            classifyGithubReferrer(item.referrer, opts.domain, Number(item.uniques), dayBucket)
        }
      }

      if (!seenSource.has(r.sourceKey)) {
        seenSource.add(r.sourceKey)
        for (const item of refs) {
          if (typeof item.referrer === 'string' && Number(item.uniques) > 0)
            classifyGithubReferrer(item.referrer, opts.domain, Number(item.uniques), ghTotals)
        }
      }
    }
  }

  const combinedTotals: BucketCounts = {
    direct: siteTotals.direct + ghTotals.direct,
    organicSearch: siteTotals.organicSearch + ghTotals.organicSearch,
    tCo: siteTotals.tCo + ghTotals.tCo,
    social: siteTotals.social + ghTotals.social,
    referral: siteTotals.referral + ghTotals.referral,
    email: siteTotals.email + ghTotals.email,
    paid: siteTotals.paid + ghTotals.paid,
    campaign: siteTotals.campaign + ghTotals.campaign,
  }

  const numerator = sumTokens(combinedTotals, numTokens)
  const denominator = sumTokens(combinedTotals, denTokens)
  const multiplier = denominator > 0 ? numerator / denominator : null

  const daily: ZeroLinkDailyPoint[] = daysList.map((d) => {
    const sb = siteDaily.get(d)!
    const gb = ghDaily.get(d)!
    const b: BucketCounts = {
      direct: sb.direct + gb.direct,
      organicSearch: sb.organicSearch + gb.organicSearch,
      tCo: sb.tCo + gb.tCo,
      social: sb.social + gb.social,
      referral: sb.referral + gb.referral,
      email: sb.email + gb.email,
      paid: sb.paid + gb.paid,
      campaign: sb.campaign + gb.campaign,
    }
    const num = sumTokens(b, numTokens)
    const den = sumTokens(b, denTokens)
    return {
      day: d,
      numerator: num,
      denominator: den,
      multiplier: den > 0 ? num / den : null,
    }
  })

  return {
    days,
    source,
    formula,
    numerator,
    denominator,
    multiplier,
    breakdown: {
      officialAndSearch: combinedTotals.direct + combinedTotals.organicSearch,
      socialLink: combinedTotals.tCo,
      direct: combinedTotals.direct,
      organicSearch: combinedTotals.organicSearch,
      tCo: combinedTotals.tCo,
    },
    daily,
  }
}

export function getAttribution(
  site: { id: string, domain: string | null },
  opts: {
    startDay: string
    endDay: string
    model?: AttributionModel
    goalId?: string
    allGoals?: boolean
    source?: ZeroLinkSource
    filters?: Filters
    zeroLinkNumerator?: string[]
    zeroLinkDenominator?: string[]
  },
): AttributionResult {
  const sqlite = useSqlite()
  const model: AttributionModel = opts.model || 'session'
  const filters = opts.filters || {}
  const f = filterSql(filters)

  let goalMode: AttributionGoalMode = 'none'
  let goal: AttributionGoalInfo | null = null
  let matchPredicate: { sql: string, args: unknown[] } | null = null

  if (opts.goalId) {
    const row = sqlite.prepare(`
      SELECT id, name, type, value FROM goals WHERE id = ? AND website_id = ? LIMIT 1
    `).get(opts.goalId, site.id) as AttributionGoalInfo | undefined
    if (!row)
      throw createError({ statusCode: 404, statusMessage: 'Goal not found' })
    goalMode = 'single'
    goal = row
    matchPredicate = matchSql(row.type, row.value)
  }
  else if (opts.allGoals) {
    const goals = listGoals(site.id)
    if (goals.length > 0) {
      goalMode = 'all'
      const parts: string[] = []
      const args: unknown[] = []
      for (const g of goals) {
        const m = matchSql(g.type, g.value)
        parts.push(`(${m.sql})`)
        args.push(...m.args)
      }
      matchPredicate = {
        sql: `(${parts.join(' OR ')})`,
        args,
      }
    }
  }

  const trafficRows = sqlite.prepare(`
    SELECT COALESCE(NULLIF(channel, ''), 'direct') AS ch,
           COUNT(DISTINCT visitor_id) AS visitors,
           COUNT(DISTINCT session_id) AS sessions,
           SUM(type = 'pageview') AS pageviews
    FROM events
    WHERE website_id = ? AND day BETWEEN ? AND ?${f.sql}
    GROUP BY ch
  `).all(site.id, opts.startDay, opts.endDay, ...f.args) as Array<{
    ch: string
    visitors: number
    sessions: number
    pageviews: number | null
  }>

  const channelMap = new Map<string, { visitors: number, sessions: number, pageviews: number, conversions: number }>()
  for (const r of trafficRows) {
    channelMap.set(r.ch, {
      visitors: Number(r.visitors || 0),
      sessions: Number(r.sessions || 0),
      pageviews: Number(r.pageviews || 0),
      conversions: 0,
    })
  }

  const utmConvMap = new Map<string, number>()
  const channelConvVisitors = new Map<string, Set<string>>()
  const utmConvVisitors = new Map<string, Set<string>>()
  const allConvVisitors = new Set<string>()
  let totalConversions = 0

  if (goalMode !== 'none' && matchPredicate) {
    const convRows = sqlite.prepare(`
      SELECT visitor_id AS visitorId,
             session_id AS sessionId,
             ts,
             COALESCE(NULLIF(channel, ''), 'direct') AS ch,
             utm_source AS utmSource,
             utm_medium AS utmMedium,
             utm_campaign AS utmCampaign,
             utm_term AS utmTerm,
             utm_content AS utmContent
      FROM events
      WHERE website_id = ? AND day BETWEEN ? AND ? AND ${matchPredicate.sql}${f.sql}
      ORDER BY ts ASC
    `).all(site.id, opts.startDay, opts.endDay, ...matchPredicate.args, ...f.args) as Array<{
      visitorId: string | null
      sessionId: string | null
      ts: number
      ch: string
      utmSource: string | null
      utmMedium: string | null
      utmCampaign: string | null
      utmTerm: string | null
      utmContent: string | null
    }>

    totalConversions = convRows.length

    if (convRows.length) {
      const visitorIds = [...new Set(convRows.map(r => r.visitorId).filter((v): v is string => !!v))]

      const firstChannelMap = new Map<string, { firstSeenAt: number, firstChannel: string }>()
      const visitorEventsMap = new Map<string, Array<{ ts: number, ch: string }>>()

      const BATCH_SIZE = 500
      if (model === 'first_touch' || model === 'last_non_direct') {
        for (let offset = 0; offset < visitorIds.length; offset += BATCH_SIZE) {
          const batch = visitorIds.slice(offset, offset + BATCH_SIZE)
          const ph = new Array(batch.length).fill('?').join(',')
          const vcRows = sqlite.prepare(`
            SELECT visitor_id AS visitorId,
                   first_seen_at AS firstSeenAt,
                   COALESCE(NULLIF(first_channel, ''), 'direct') AS firstChannel
            FROM visitor_cohorts
            WHERE website_id = ? AND visitor_id IN (${ph})
          `).all(site.id, ...batch) as Array<{ visitorId: string, firstSeenAt: number, firstChannel: string }>
          for (const vc of vcRows)
            firstChannelMap.set(vc.visitorId, { firstSeenAt: vc.firstSeenAt, firstChannel: vc.firstChannel })
        }
      }

      if (model === 'last_non_direct' && visitorIds.length) {
        const maxConvTs = convRows[convRows.length - 1]!.ts
        for (let offset = 0; offset < visitorIds.length; offset += BATCH_SIZE) {
          const batch = visitorIds.slice(offset, offset + BATCH_SIZE)
          const ph = new Array(batch.length).fill('?').join(',')
          const evHistory = sqlite.prepare(`
            SELECT visitor_id AS visitorId,
                   ts,
                   COALESCE(NULLIF(channel, ''), 'direct') AS ch
            FROM events
            WHERE website_id = ? AND visitor_id IN (${ph}) AND ts <= ?
            ORDER BY visitor_id ASC, ts ASC
          `).all(site.id, ...batch, maxConvTs) as Array<{ visitorId: string, ts: number, ch: string }>

          for (const e of evHistory) {
            let list = visitorEventsMap.get(e.visitorId)
            if (!list) {
              list = []
              visitorEventsMap.set(e.visitorId, list)
            }
            list.push({ ts: e.ts, ch: e.ch })
          }
        }
      }

      for (let idx = 0; idx < convRows.length; idx++) {
        const conv = convRows[idx]!
        let credit = conv.ch || 'direct'
        if (model === 'first_touch' && conv.visitorId) {
          const fc = firstChannelMap.get(conv.visitorId)
          if (fc) {
            credit = fc.firstChannel || 'direct'
          }
          else {
            const earliest = sqlite.prepare(`
              SELECT COALESCE(NULLIF(channel, ''), 'direct') AS ch
              FROM events WHERE website_id = ? AND visitor_id = ? ORDER BY ts ASC LIMIT 1
            `).get(site.id, conv.visitorId) as { ch: string } | undefined
            credit = earliest?.ch || conv.ch || 'direct'
          }
        }
        else if (model === 'last_non_direct' && conv.visitorId) {
          const history = visitorEventsMap.get(conv.visitorId) || []
          let found: string | null = null
          for (let i = history.length - 1; i >= 0; i--) {
            const item = history[i]!
            if (item.ts <= conv.ts && item.ch !== 'direct') {
              found = item.ch
              break
            }
          }
          if (!found) {
            const fc = firstChannelMap.get(conv.visitorId)
            if (fc && fc.firstSeenAt <= conv.ts && fc.firstChannel !== 'direct')
              found = fc.firstChannel
          }
          credit = found || 'direct'
        }

        const entry = channelMap.get(credit) || { visitors: 0, sessions: 0, pageviews: 0, conversions: 0 }
        entry.conversions += 1
        channelMap.set(credit, entry)

        const visitorKey = conv.visitorId || conv.sessionId || `row:${idx}`
        allConvVisitors.add(visitorKey)
        let chSet = channelConvVisitors.get(credit)
        if (!chSet) {
          chSet = new Set<string>()
          channelConvVisitors.set(credit, chSet)
        }
        chSet.add(visitorKey)

        if (conv.utmSource || conv.utmMedium || conv.utmCampaign || conv.utmTerm || conv.utmContent) {
          const key = JSON.stringify([conv.utmSource, conv.utmMedium, conv.utmCampaign, conv.utmTerm, conv.utmContent])
          utmConvMap.set(key, (utmConvMap.get(key) || 0) + 1)
          let utmSet = utmConvVisitors.get(key)
          if (!utmSet) {
            utmSet = new Set<string>()
            utmConvVisitors.set(key, utmSet)
          }
          utmSet.add(visitorKey)
        }
      }
    }
  }

  const channels: ChannelAttributionRow[] = [...channelMap.entries()]
    .map(([channel, stats]) => {
      const convertingVisitors = channelConvVisitors.get(channel)?.size || 0
      return {
        channel,
        ...stats,
        convertingVisitors,
        conversionRate: stats.visitors > 0 ? stats.conversions / stats.visitors : 0,
        visitorConversionRate: stats.visitors > 0 ? convertingVisitors / stats.visitors : 0,
      }
    })
    .sort((a, b) => b.visitors - a.visitors || b.conversions - a.conversions || a.channel.localeCompare(b.channel))

  const utmRows = sqlite.prepare(`
    SELECT utm_source AS utmSource,
           utm_medium AS utmMedium,
           utm_campaign AS utmCampaign,
           utm_term AS utmTerm,
           utm_content AS utmContent,
           COUNT(DISTINCT visitor_id) AS visitors,
           COUNT(DISTINCT session_id) AS sessions,
           SUM(type = 'pageview') AS pageviews
    FROM events
    WHERE website_id = ? AND day BETWEEN ? AND ?
      AND (utm_campaign IS NOT NULL OR utm_source IS NOT NULL OR utm_medium IS NOT NULL OR utm_term IS NOT NULL OR utm_content IS NOT NULL)${f.sql}
    GROUP BY utm_source, utm_medium, utm_campaign, utm_term, utm_content
    ORDER BY visitors DESC, pageviews DESC
    LIMIT 100
  `).all(site.id, opts.startDay, opts.endDay, ...f.args) as Array<{
    utmSource: string | null
    utmMedium: string | null
    utmCampaign: string | null
    utmTerm: string | null
    utmContent: string | null
    visitors: number
    sessions: number
    pageviews: number | null
  }>

  const utmCampaigns: UtmCampaignRow[] = utmRows.map((r) => {
    const key = JSON.stringify([r.utmSource, r.utmMedium, r.utmCampaign, r.utmTerm, r.utmContent])
    const conversions = utmConvMap.get(key) || 0
    const convertingVisitors = utmConvVisitors.get(key)?.size || 0
    const visitors = Number(r.visitors || 0)
    return {
      utmSource: r.utmSource,
      utmMedium: r.utmMedium,
      utmCampaign: r.utmCampaign,
      utmTerm: r.utmTerm,
      utmContent: r.utmContent,
      visitors,
      sessions: Number(r.sessions || 0),
      pageviews: Number(r.pageviews || 0),
      conversions,
      convertingVisitors,
      conversionRate: visitors > 0 ? conversions / visitors : 0,
      visitorConversionRate: visitors > 0 ? convertingVisitors / visitors : 0,
    }
  })

  const zeroLink = computeZeroLink({
    scopeId: site.id,
    domain: site.domain,
    startDay: opts.startDay,
    endDay: opts.endDay,
    source: opts.source || 'site',
    filters,
    zeroLinkNumerator: opts.zeroLinkNumerator,
    zeroLinkDenominator: opts.zeroLinkDenominator,
  })

  return {
    model,
    goalMode,
    goal,
    totalConversions,
    totalConvertingVisitors: allConvVisitors.size,
    channels,
    utmCampaigns,
    zeroLink,
  }
}
