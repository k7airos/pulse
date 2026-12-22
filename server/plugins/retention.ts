import { backupDaily } from '../utils/backup'
import { useSqlite } from '../utils/db'
import { pruneAll } from '../utils/store/maintenance'

/** Every few hours: the day's database copy, then cleanup of raw events according to each site's retention policy. */
export default defineNitroPlugin(() => {
  const run = async () => {
    try {
      await backupDaily(useSqlite()) // first, so that a mistyped retention setting can be undone
    }
    catch (e) {
      console.error('[pulse] backup failed', e)
    }
    try {
      const removed = pruneAll()
      for (const r of removed)
        console.info(`[pulse] retention: site ${r.siteId} removed ${r.events} events, ${r.visitors} visitor rows`)
    }
    catch (e) {
      console.error('[pulse] retention failed', e)
    }
  }
  setTimeout(run, 2 * 60_000).unref()
  setInterval(run, 6 * 60 * 60_000).unref()
})
