import { websites } from '../../../database/schema'
import { hasScope, requireAuth } from '../../../utils/auth/apiKey'
import { useDb } from '../../../utils/db'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'read')
  const db = useDb()
  const isAdmin = hasScope(auth, 'admin')

  if (auth.websiteId) {
    const rows = await db.select().from(websites).where(eq(websites.id, auth.websiteId))
    return { websites: rows.map(w => ({ ...w, shareId: isAdmin ? w.shareId : null })) }
  }

  const rows = await db.select().from(websites)
  return { websites: rows.map(w => ({ ...w, shareId: isAdmin ? w.shareId : null })) }
})
