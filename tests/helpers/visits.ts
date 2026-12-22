import { websites } from '../../server/database/schema'
import { useDb, useSqlite } from '../../server/utils/db'
import { classifyChannel, hostOf, parseUtm } from '../../server/utils/enrich'
import { newId, newPublicId } from '../../server/utils/ids'
import { resolveWebsiteById } from '../../server/utils/auth/apiKey'
import { createGoal } from '../../server/utils/store/goals'
import { addDays, tzDayKey } from '../../server/utils/tz'

const DAY_MS = 86_400_000

export async function createTestSite(name = 'Shop', domain = 'shop.example') {
  const id = newId('site')
  await useDb().insert(websites).values({ id, name, domain, publicId: newPublicId(), createdAt: Date.now(), timezone: 'UTC' })
  return (await resolveWebsiteById(id))!
}

export interface VisitSpec {
  /** Number of visits, one visitor each. */
  n: number
  /** How many of them reach the goal event `signup`. */
  converted?: number
  referrer?: string
  utm?: string
  landing?: string
  /** Pages seen after the landing page. */
  then?: string[]
  device?: string
  browser?: string
  country?: string
  /** Days ago, spread evenly over [from, to]. */
  from?: number
  to?: number
}

let seq = 0

/** Write visits straight into `events`, classified the way ingest does it. */
export function addVisits(siteId: string, specs: VisitSpec[]) {
  const db = useSqlite()
  const ins = db.prepare(`
    INSERT INTO events (id, website_id, type, name, path, session_id, visitor_id, ts, day, referrer_host, channel,
      utm_source, utm_medium, utm_campaign, country, browser, os, device)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'x', ?)
  `)
  const today = tzDayKey(Date.now(), 'UTC')
  db.transaction(() => {
    for (const s of specs) {
      const utm = parseUtm(`https://x.example/?${s.utm || ''}`)
      const host = hostOf(s.referrer)
      const { from = 1, to = 27 } = s
      for (let i = 0; i < s.n; i++) {
        const id = `${++seq}`
        const ago = from + (i % (to - from + 1))
        const day = addDays(today, -ago)
        const ts = Date.parse(`${day}T10:00:00Z`) + i
        const hit = (type: string, name: string | null, path: string, at: number) => ins.run(
          `e${id}-${at}`, siteId, type, name, path, `s${id}`, `v${id}`, ts + at * 1000, day, host || null,
          classifyChannel(utm, host), utm.utm_source, utm.utm_medium, utm.utm_campaign,
          s.country ?? 'US', s.browser ?? 'Chrome', s.device ?? 'desktop',
        )
        const pages = [s.landing ?? '/', ...(s.then ?? [])]
        pages.forEach((p, k) => hit('pageview', null, p, k))
        if (i < (s.converted ?? 0))
          hit('event', 'signup', pages.at(-1)!, pages.length)
      }
    }
  })()
}

export const signupGoal = (siteId: string) => createGoal(siteId, { name: 'Signup', type: 'event', value: 'signup' })
export { DAY_MS }
