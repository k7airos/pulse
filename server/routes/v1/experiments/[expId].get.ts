import { requireAuth } from '../../../utils/auth/apiKey'
import { assertResourceScope } from '../../../utils/auth/scope'
import { getExperimentById } from '../../../utils/store/experiments'

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'read')
  const expId = getRouterParam(event, 'expId')!
  const exp = getExperimentById(expId)
  if (!exp)
    throw createError({ statusCode: 404, statusMessage: 'Experiment not found' })
  assertResourceScope(auth, exp.scopeId)
  return { experiment: exp }
})
