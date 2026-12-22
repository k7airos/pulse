import type Database from 'better-sqlite3'
import { mkdirSync, readdirSync, renameSync, rmSync, statfsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { siteTz, tzDayKey } from './tz'

/** How many copies stay in <data dir>/backups; 0 turns automatic backups off. */
function copiesToKeep() {
  const n = Number.parseInt(process.env.PULSE_BACKUP_KEEP || '', 10)
  return n >= 0 ? n : 7
}

const today = () => `pulse-${tzDayKey(Date.now(), siteTz({}))}`

function backupDir(sqlite: Database.Database) {
  const dir = join(dirname(sqlite.name), 'backups')
  mkdirSync(dir, { recursive: true, mode: 0o700 }) // copies hold password and key hashes
  return dir
}

const copiesIn = (dir: string) => readdirSync(dir).filter(f => /^pulse-\d{4}-\d\d-\d\d(-upgrade)?\.sqlite$/.test(f)).sort()

/** Copies are written under a temporary name: after a crash, half a file must not pass for a backup. The next copy removes it. */
function startCopy(sqlite: Database.Database, name: string) {
  const dir = backupDir(sqlite)
  const tmp = join(dir, 'incomplete.tmp')
  rmSync(tmp, { force: true })
  const size = Number(sqlite.pragma('page_count', { simple: true })) * Number(sqlite.pragma('page_size', { simple: true }))
  const { bavail, bsize } = statfsSync(dir)
  if (bavail * bsize < size * 2) // a full disk would stop Pulse from recording visits
    throw new Error(`Not enough free disk space for a backup of ${Math.ceil(size / 1024 ** 2)} MB`)
  return {
    tmp,
    finish() {
      const file = join(dir, `${name}.sqlite`)
      renameSync(tmp, file)
      for (const old of copiesIn(dir).slice(0, -copiesToKeep()))
        rmSync(join(dir, old))
      console.info(`[pulse] database backed up to ${file}`)
    },
  }
}

/** One copy a day, made in small steps next to normal traffic. */
export async function backupDaily(sqlite: Database.Database) {
  if (!copiesToKeep() || copiesIn(backupDir(sqlite)).some(f => f.startsWith(today())))
    return
  const { tmp, finish } = startCopy(sqlite, today())
  await sqlite.backup(tmp)
  finish()
}

/** Before an upgrade rewrites existing data. Blocks until the copy is complete and throws if there is none. */
export function backupBeforeUpgrade(sqlite: Database.Database) {
  if (!copiesToKeep())
    return
  const { tmp, finish } = startCopy(sqlite, `${today()}-upgrade`)
  sqlite.prepare('VACUUM INTO ?').run(tmp)
  finish()
}
