import { extractApiKey, verifyApiKey } from '../../../utils/auth/apiKey'
import { verifySessionCookie } from '../../../utils/auth/session'
import { useSqlite } from '../../../utils/db'

export default defineEventHandler(async (event) => {
  const sqlite = useSqlite()
  const row = sqlite.prepare('SELECT COUNT(*) AS c FROM admin_users').get() as { c: number }
  const needsSetup = row.c === 0
  const requiresBootstrapKey = needsSetup && process.env.PULSE_ALLOW_OPEN_SETUP !== '1'

  let authenticated = false
  let authType: 'apikey' | 'session' | undefined

  const plain = extractApiKey(event)
  if (plain !== null) {
    const ctx = await verifyApiKey(plain)
    if (ctx) {
      authenticated = true
      authType = 'apikey'
    }
  }
  else {
    const session = await verifySessionCookie(event)
    if (session) {
      authenticated = true
      authType = 'session'
    }
  }

  return {
    needsSetup,
    requiresBootstrapKey,
    authenticated,
    ...(authType ? { authType } : {}),
  }
})
