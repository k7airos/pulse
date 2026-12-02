import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ensureBootstrapAdmin, listKeys, revokeKey } from '../../server/utils/auth/apiKey'
import { getDataDir, resetDbForTest, useDb, useSqlite } from '../../server/utils/db'
import { startTestServer, type TestServer, useIsolatedPulseEnv } from '../helpers/testEnv'

useIsolatedPulseEnv()

describe('SEC-07: Bootstrap key lifecycle & no resurrection after revocation', () => {
  let srv: TestServer

  beforeAll(async () => {
    srv = await startTestServer()
  })

  afterAll(async () => {
    await srv.close()
  })

  it('GET /v1/health never creates or resurrects a bootstrap key', async () => {
    const healthRes = await fetch(`${srv.baseUrl}/v1/health`)
    expect(healthRes.status).toBe(200)

    const keys = await listKeys(null)
    expect(keys).toHaveLength(0)
    expect(existsSync(join(getDataDir(), 'BOOTSTRAP_ADMIN_KEY.txt'))).toBe(false)
  })

  it('ensureBootstrapAdmin creates once and never resurrects or crashes after key revocation', async () => {
    process.env.PULSE_BOOTSTRAP_ADMIN_KEY = 'pk_live_test_bootstrap_key_1234567890'

    const first = await ensureBootstrapAdmin()
    expect(first.bootstrapped).toBe(true)

    const globals = await listKeys(null)
    expect(globals).toHaveLength(1)

    await revokeKey(globals[0]!.id)

    // Subsequent calls to health and ensureBootstrapAdmin must NOT resurrect or throw UNIQUE constraint error
    const healthRes = await fetch(`${srv.baseUrl}/v1/health`)
    expect(healthRes.status).toBe(200)

    const second = await ensureBootstrapAdmin()
    expect(second.bootstrapped).toBe(false)

    const afterKeys = await listKeys(null)
    expect(afterKeys).toHaveLength(1)
    expect(afterKeys[0]!.revokedAt).not.toBeNull()
  })

  it('backfills bootstrap_admin_initialized when migrating a legacy DB whose global key was already revoked', async () => {
    process.env.PULSE_BOOTSTRAP_ADMIN_KEY = 'pk_live_legacy_bootstrap_key_12345678'
    await ensureBootstrapAdmin()
    const globals = await listKeys(null)
    await revokeKey(globals[0]!.id)

    // Simulate pre-M1 upgrade by deleting system_meta flag and re-running DB migration
    const sqlite = useSqlite()
    sqlite.prepare('DELETE FROM system_meta WHERE key = ?').run('bootstrap_admin_initialized')
    const dataDir = getDataDir()
    resetDbForTest()

    process.env.PULSE_DATA_DIR = dataDir
    useDb()
    const metaRow = useSqlite().prepare('SELECT value FROM system_meta WHERE key = ?').get('bootstrap_admin_initialized') as { value: string } | undefined
    expect(metaRow?.value).toBe('1')

    const res = await ensureBootstrapAdmin()
    expect(res.bootstrapped).toBe(false)

    // Clean up any generated file if created
    const file = join(dataDir, 'BOOTSTRAP_ADMIN_KEY.txt')
    if (existsSync(file))
      rmSync(file, { force: true })
  })
})
