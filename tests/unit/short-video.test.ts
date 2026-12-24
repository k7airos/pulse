import { describe, expect, it } from 'vitest'
import { ingestChannelData, listConnectorsAndSummary } from '../../server/utils/store/channels'
import { buildCockpit } from '../../server/utils/store/cockpit'
import { ingestEvent } from '../../server/utils/store/events'
import { useIsolatedPulseEnv } from '../helpers/testEnv'
import { createTestSite } from '../helpers/visits'

const HOUR = 3_600_000
const NOW = Date.parse('2026-12-24T12:00:00+08:00')
const ago = (h: number) => new Date(NOW - h * HOUR + 8 * HOUR).toISOString().slice(0, 19) + '+08:00'

const post = (o: Record<string, unknown>) => ({
  platform: 'channels', postId: '1', film: 'a', title: 'A', url: null, kind: 'video', publishedAt: ago(40), capturedAt: ago(1),
  views: 900, likes: 1, comments: 0, shares: 0, collects: 0, follows: null, finish: 30, leave: 20, seen: 5, progress: null, clickBeats: null, ...o,
})

function pushPosts(scopeId: string, items: unknown[], snapshotAt = NOW - HOUR) {
  ingestChannelData({ scopeId, channel: 'custom', mode: 'snapshot', sourceKey: 'short_video_posts', snapshot: { snapshotAt, summary: {}, items } })
}
function pushDaily(scopeId: string, sourceKey: string, day: string, metrics: Record<string, unknown>) {
  ingestChannelData({ scopeId, channel: 'custom', mode: 'daily', sourceKey, records: [{ day, metrics }] })
}
const cockpit = (scopeId: string | null) => buildCockpit({ scopeId, days: 7, endDay: '2026-12-24', now: NOW })

describe('Short videos in the cockpit', () => {
  useIsolatedPulseEnv()

  it('is empty without data, and other custom sources do not count as short videos', async () => {
    const site = await createTestSite()
    pushDaily(site.id, 'newsletter', '2026-12-23', { views: 999 })
    pushPosts('__global__', [post({})])
    const c = cockpit(site.id)
    expect(c.shortVideo).toMatchObject({ snapshotAt: null, posts: [], summary: { totalPosts: 0, inWindow: 0, flagged: 0, totalViews: 0 } })
    expect(c.charts.resonanceDaily.every(d => d.videoViews === 0 && d.videoEngagements === 0 && d.downloadClicks === 0)).toBe(true)
  })

  it('takes the total per day and adds up platforms only where there is none', async () => {
    const site = await createTestSite()
    pushDaily(site.id, 'short_video_all', '2026-12-22', { views: 500, engagements: 40, likes: 1 })
    pushDaily(site.id, 'short_video:bilibili', '2026-12-22', { views: 300, engagements: 30 })
    pushDaily(site.id, 'short_video:bilibili', '2026-12-23', { views: 100, engagements: 9 })
    pushDaily(site.id, 'short_video:douyin', '2026-12-23', { views: 20, likes: 2, shares: 1, collects: 1 })
    const day = (d: string) => cockpit(site.id).charts.resonanceDaily.find(r => r.day === d)
    expect(day('2026-12-22')).toMatchObject({ videoViews: 500, videoEngagements: 40 })
    expect(day('2026-12-23')).toMatchObject({ videoViews: 120, videoEngagements: 13 })
    expect(day('2026-12-24')).toMatchObject({ videoViews: 0, videoEngagements: 0 })
  })

  it('counts download_click events per day, for one site and for all', async () => {
    const site = await createTestSite()
    const other = await createTestSite()
    const ts = Date.now() - 1000
    for (const website of [site, site, other])
      await ingestEvent({ website, type: 'event', name: 'download_click', path: '/', ts })
    await ingestEvent({ website: site, type: 'event', name: 'signup', path: '/', ts })
    const clicks = (scopeId: string | null) => buildCockpit({ scopeId, days: 2 }).charts.resonanceDaily.reduce((n, d) => n + d.downloadClicks, 0)
    expect(clicks(site.id)).toBe(2)
    expect(clicks(null)).toBe(3)
  })

  it('flags weak posts, keeps missing numbers missing and judges views by the age of the numbers', async () => {
    const site = await createTestSite()
    pushPosts(site.id, [post({ postId: 'old' })], NOW - 30 * HOUR)
    pushPosts(site.id, [
      post({ postId: 'ok' }),
      post({ postId: 'edge', views: 200, leave: 50, finish: 10 }),
      post({ postId: 'bad', views: 199, leave: 50.1, finish: 9.9 }),
      post({ postId: 'fresh', publishedAt: ago(5), views: 12 }),
      // Published 30 hours ago, but the numbers were read after 10
      post({ postId: 'stale', publishedAt: ago(30), capturedAt: ago(20), views: 12 }),
      post({ postId: 'xhs', platform: 'xiaohongshu', publishedAt: ago(100), finish: null, leave: undefined, seen: undefined }),
      'garbage', null, { title: 'no platform' },
    ])
    const { posts, summary, snapshotAt } = cockpit(site.id).shortVideo
    const by = Object.fromEntries(posts.map(p => [p.postId, p]))
    expect(snapshotAt).toBe(NOW - HOUR)
    expect(by.ok).toMatchObject({ hours: 40, capturedHours: 39, inWindow: true, signals: [], verdict: 'ok', follows: null, url: null })
    expect(by.edge).toMatchObject({ signals: [], verdict: 'ok' })
    expect(by.bad).toMatchObject({ signals: ['stuck', 'leave', 'finish'], verdict: 'flagged' })
    expect(by.fresh).toMatchObject({ inWindow: false, signals: [], verdict: 'early' })
    expect(by.stale).toMatchObject({ hours: 30, capturedHours: 10, inWindow: true, signals: [], verdict: 'early' })
    expect(by.xhs).toMatchObject({ inWindow: false, finish: null, leave: null, verdict: 'partial' })
    expect(summary).toEqual({ totalPosts: 6, inWindow: 4, flagged: 1, totalViews: 900 + 200 + 199 + 12 + 12 + 900 })
    expect(posts[0]!.postId).toBe('fresh')
    expect(posts.at(-1)!.postId).toBe('xhs')
  })

  it('treats hours 24 and 72 as inside the window and reads timestamps in seconds or milliseconds', async () => {
    const site = await createTestSite()
    pushPosts(site.id, [
      post({ postId: 'from', publishedAt: NOW - 24 * HOUR }),
      post({ postId: 'to', publishedAt: (NOW - 72 * HOUR) / 1000 }),
      post({ postId: 'after', publishedAt: ago(73) }),
      post({ postId: 'unknown', publishedAt: 'soon' }),
    ])
    const by = Object.fromEntries(cockpit(site.id).shortVideo.posts.map(p => [p.postId, p]))
    expect([by.from!.inWindow, by.to!.inWindow, by.after!.inWindow, by.unknown!.inWindow]).toEqual([true, true, false, false])
    expect(by.unknown).toMatchObject({ publishedAt: null, hours: null })
  })

  it('lists per-scope active channels for default cockpit site selection while respecting site-scope filter', async () => {
    const emptySite = await createTestSite()
    const pastePlus = await createTestSite()
    pushDaily(pastePlus.id, 'short_video_all', '2026-12-23', { views: 234, engagements: 6 })
    ingestChannelData({ scopeId: pastePlus.id, channel: 'github', sourceKey: 'k7airos/PastePlus', records: [{ day: '2026-12-23', metrics: { visitors: 33, stars: 258 } }] })

    const all = listConnectorsAndSummary(null)
    const pasteScope = all.scopes.find(s => s.scopeId === pastePlus.id)
    expect(pasteScope).toBeTruthy()
    expect(pasteScope!.channels.sort()).toEqual(['custom', 'github'])
    expect(all.scopes.find(s => s.scopeId === emptySite.id)).toBeUndefined()

    const scoped = listConnectorsAndSummary(emptySite.id)
    expect(scoped.scopes).toEqual([])
  })
})
