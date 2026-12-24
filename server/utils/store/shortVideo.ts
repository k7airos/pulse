import { useSqlite } from '../db'
import { safeJsonArr, safeJsonObj } from './channels'

/** Where the sync script puts short-video data inside the `custom` channel. */
const DAILY_ALL = 'short_video_all'
const DAILY_PLATFORM = 'short_video:'
const POSTS = 'short_video_posts'

const HOUR = 3_600_000

/** Percentages are 0–100, as the creator dashboards show them. */
export const SHORT_VIDEO_RULES = {
  windowFromHours: 24,
  windowToHours: 72,
  leaveAbove: 50,
  finishBelow: 10,
  viewsBelow: 200,
} as const

export type ShortVideoSignal = 'stuck' | 'leave' | 'finish'

export interface ShortVideoPost {
  platform: string
  postId: string
  film: string
  title: string
  url: string | null
  kind: string
  publishedAt: number | null
  capturedAt: number | null
  /** Full hours since publishing, now and when the numbers were taken. */
  hours: number | null
  capturedHours: number | null
  inWindow: boolean
  views: number | null
  likes: number | null
  comments: number | null
  shares: number | null
  collects: number | null
  follows: number | null
  finish: number | null
  leave: number | null
  seen: number | null
  progress: number | null
  clickBeats: number | null
  signals: ShortVideoSignal[]
  /** `early`: under 24 h of data. `partial`: the platform gives no watch data, only views were checked. */
  verdict: 'flagged' | 'early' | 'partial' | 'ok'
}

/** A value the platform does not report stays null instead of becoming 0. */
function optNum(v: unknown): number | null {
  if (typeof v !== 'number' && (typeof v !== 'string' || !v.trim()))
    return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function text(v: unknown): string {
  return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''
}

/** ISO string, or a timestamp in milliseconds or seconds. */
function time(v: unknown): number | null {
  const n = optNum(v)
  if (n !== null)
    return n > 0 ? (n < 1e11 ? n * 1000 : n) : null
  const t = typeof v === 'string' ? Date.parse(v) : Number.NaN
  return Number.isFinite(t) ? t : null
}

function toPost(raw: unknown, snapshotAt: number, now: number): ShortVideoPost | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return null
  const r = raw as Record<string, unknown>
  const platform = text(r.platform)
  if (!platform)
    return null

  const publishedAt = time(r.publishedAt)
  const capturedAt = time(r.capturedAt) ?? snapshotAt
  const age = (at: number) => publishedAt === null ? null : Math.max(0, Math.floor((at - publishedAt) / HOUR))
  const hours = age(now)
  const capturedHours = age(capturedAt)

  const views = optNum(r.views)
  const finish = optNum(r.finish)
  const leave = optNum(r.leave)
  const progress = optNum(r.progress)
  const R = SHORT_VIDEO_RULES

  // Judged by the age of the numbers, not of the post: 90 views read after 5 hours say nothing about hour 30.
  const settled = capturedHours !== null && capturedHours >= R.windowFromHours
  const signals: ShortVideoSignal[] = []
  if (settled && views !== null && views < R.viewsBelow)
    signals.push('stuck')
  if (leave !== null && leave > R.leaveAbove)
    signals.push('leave')
  if (finish !== null && finish < R.finishBelow)
    signals.push('finish')

  return {
    platform,
    postId: text(r.postId),
    film: text(r.film),
    title: text(r.title),
    url: text(r.url) || null,
    kind: text(r.kind),
    publishedAt,
    capturedAt,
    hours,
    capturedHours,
    inWindow: publishedAt !== null && now - publishedAt >= R.windowFromHours * HOUR && now - publishedAt <= R.windowToHours * HOUR,
    views,
    likes: optNum(r.likes),
    comments: optNum(r.comments),
    shares: optNum(r.shares),
    collects: optNum(r.collects),
    follows: optNum(r.follows),
    finish,
    leave,
    seen: optNum(r.seen),
    progress,
    clickBeats: optNum(r.clickBeats),
    signals,
    verdict: signals.length
      ? 'flagged'
      : !settled
          ? 'early'
          : finish === null && leave === null && progress === null ? 'partial' : 'ok',
  }
}

/** Latest snapshot of every post, newest first, with what looks wrong about each. */
export function getShortVideoPosts(scopeId: string, now: number) {
  const row = useSqlite().prepare(`
    SELECT snapshot_at AS snapshotAt, items_json AS itemsJson
    FROM external_snapshots
    WHERE scope_id = ? AND channel = 'custom' AND source_key = ?
    ORDER BY snapshot_at DESC LIMIT 1
  `).get(scopeId, POSTS) as { snapshotAt: number, itemsJson: string } | undefined

  const posts = row
    ? safeJsonArr(row.itemsJson)
        .map(i => toPost(i, row.snapshotAt, now))
        .filter(p => p !== null)
        .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0) || a.platform.localeCompare(b.platform))
    : []

  return {
    snapshotAt: row?.snapshotAt ?? null,
    rules: SHORT_VIDEO_RULES,
    // Counted here rather than taken from snapshot.summary: posts leave the window while the snapshot stays the same.
    summary: {
      totalPosts: posts.length,
      inWindow: posts.filter(p => p.inWindow).length,
      flagged: posts.filter(p => p.verdict === 'flagged').length,
      totalViews: posts.reduce((sum, p) => sum + (p.views ?? 0), 0),
    },
    posts,
  }
}

/** Views and engagements gained per day. Platform rows are added up only on days without a total. */
export function getShortVideoDaily(scopeId: string, startDay: string, endDay: string) {
  const rows = useSqlite().prepare(`
    SELECT day, source_key AS sourceKey, metrics_json AS metricsJson
    FROM external_metrics_daily
    WHERE scope_id = ? AND channel = 'custom' AND day BETWEEN ? AND ?
      AND (source_key = ? OR source_key GLOB ?)
  `).all(scopeId, startDay, endDay, DAILY_ALL, `${DAILY_PLATFORM}*`) as Array<{ day: string, sourceKey: string, metricsJson: string }>

  const withTotal = new Set(rows.filter(r => r.sourceKey === DAILY_ALL).map(r => r.day))
  const byDay = new Map<string, { views: number, engagements: number }>()
  for (const r of rows) {
    if (r.sourceKey !== DAILY_ALL && withTotal.has(r.day))
      continue
    const m = safeJsonObj(r.metricsJson)
    const n = (k: string) => optNum(m[k]) ?? 0
    const cur = byDay.get(r.day) || { views: 0, engagements: 0 }
    cur.views += n('views')
    cur.engagements += optNum(m.engagements) ?? n('likes') + n('comments') + n('shares') + n('collects')
    byDay.set(r.day, cur)
  }
  return byDay
}
