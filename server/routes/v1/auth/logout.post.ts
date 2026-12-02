import { authenticateRequest } from '../../../utils/auth/apiKey'
import { clearSessionCookie, revokeSessionById } from '../../../utils/auth/session'

export default defineEventHandler(async (event) => {
  const auth = await authenticateRequest(event)
  if (auth.authType === 'session') {
    await revokeSessionById(auth.keyId)
  }
  clearSessionCookie(event)
  return { ok: true }
})
