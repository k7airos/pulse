import { z } from 'zod'
import { parseWith, readJsonBody } from '../../../utils/http'
import { assertGlobalAdmin, createApiKey, requireAuth, type Scope } from '../../../utils/auth/apiKey'

const bodySchema = z.object({
  name: z.string().trim().min(1).max(128),
  scopes: z.array(z.enum(['collect', 'read', 'admin'])).min(1),
})

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'admin')
  assertGlobalAdmin(auth)

  const body = parseWith(bodySchema, await readJsonBody(event, 4 * 1024))
  const scopes = [...new Set(body.scopes)] as Scope[]
  const key = await createApiKey({
    websiteId: null,
    name: body.name,
    scopes,
  })
  return { key }
})
