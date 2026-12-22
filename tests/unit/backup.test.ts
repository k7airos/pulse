import Database from 'better-sqlite3'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { backupDaily } from '../../server/utils/backup'
import { getDataDir, resetDbForTest, useSqlite } from '../../server/utils/db'
import { useIsolatedPulseEnv } from '../helpers/testEnv'

const disk = vi.hoisted(() => ({ full: false }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return { ...fs, statfsSync: (path: string) => ({ ...fs.statfsSync(path), ...(disk.full ? { bavail: 0 } : {}) }) }
})

const dir = () => join(getDataDir(), 'backups')
const files = () => existsSync(dir()) ? readdirSync(dir()).sort() : []
const addVisit = (id: string, host = 'chatgpt.com', channel = 'referral') => useSqlite().prepare(`
  INSERT INTO events (id, website_id, type, path, visitor_id, ts, day, referrer_host, channel) VALUES (?, 'site_x', 'pageview', '/', ?, 1, '2026-11-01', ?, ?)
`).run(id, id, host, channel)
const channelOf = (id: string, db = useSqlite()) => (db.prepare('SELECT channel FROM events WHERE id = ?').get(id) as { channel: string }).channel
const openCopy = (name: string) => new Database(join(dir(), name), { readonly: true })

/** Start again as if this version were new to the data. */
function upgrade() {
  useSqlite().prepare(`DELETE FROM system_meta WHERE key = 'channels_reclassified'`).run()
  resetDbForTest()
  useSqlite()
}

describe('automatic backups', () => {
  useIsolatedPulseEnv()
  afterEach(() => {
    disk.full = false
    vi.unstubAllEnvs()
  })

  it('makes one complete copy a day while visits keep coming in', async () => {
    for (let i = 0; i < 3000; i++)
      addVisit(`v${i}`)
    const running = backupDaily(useSqlite())
    addVisit('during')
    await running
    await backupDaily(useSqlite())

    expect(files()).toEqual([expect.stringMatching(/^pulse-\d{4}-\d\d-\d\d\.sqlite$/)])
    const copy = openCopy(files()[0]!)
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok')
    expect((copy.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n).toBeGreaterThanOrEqual(3000)
    copy.close()
  })

  it('keeps the newest copies and touches nothing else in the folder', async () => {
    await backupDaily(useSqlite())
    const [latest] = files() as [string]
    for (const f of ['pulse-2020-01-01.sqlite', 'pulse-2020-01-02-upgrade.sqlite', 'pulse-2020-01-03.sqlite', 'mine.sqlite'])
      writeFileSync(join(dir(), f), '')
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 86_400_000 })
    vi.stubEnv('PULSE_BACKUP_KEEP', '3')
    await backupDaily(useSqlite()).finally(() => vi.useRealTimers())
    expect(files()).toEqual(['mine.sqlite', 'pulse-2020-01-03.sqlite', latest, expect.stringMatching(/^pulse-/)])
  })

  it('can be turned off', async () => {
    vi.stubEnv('PULSE_BACKUP_KEEP', '0')
    addVisit('v1')
    upgrade()
    await backupDaily(useSqlite())
    expect(channelOf('v1')).toBe('ai')
    expect(files()).toEqual([])
  })

  it('copies the database before an upgrade changes earlier visits', async () => {
    addVisit('v1')
    upgrade()
    expect(channelOf('v1')).toBe('ai')
    expect(files()).toEqual([expect.stringMatching(/^pulse-\d{4}-\d\d-\d\d-upgrade\.sqlite$/)])
    const copy = openCopy(files()[0]!)
    expect(channelOf('v1', copy)).toBe('referral')
    copy.close()
    await backupDaily(useSqlite())
    expect(files()).toHaveLength(1) // that one is today's copy as well
  })

  it('makes no copy when the upgrade has nothing to change', () => {
    addVisit('v1', 'google.com', 'organic_search')
    upgrade()
    expect(files()).toEqual([])
  })

  it('changes nothing and keeps older copies when the disk is too full, and catches up later', async () => {
    addVisit('v1')
    await backupDaily(useSqlite())
    const before = files()
    disk.full = true
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    upgrade()
    expect(channelOf('v1')).toBe('referral')
    expect(warn).toHaveBeenCalledOnce()
    expect(files()).toEqual(before)

    disk.full = false
    resetDbForTest()
    expect(channelOf('v1')).toBe('ai')
    expect(files()).toHaveLength(2)
    warn.mockRestore()
  })
})
