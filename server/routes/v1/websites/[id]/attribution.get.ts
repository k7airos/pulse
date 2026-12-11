import { parseOptionalStringParam } from '../../../../utils/http'
import { loadSite, resolveRange } from '../../../../utils/siteRequest'
import { getAttribution } from '../../../../utils/store/attribution'
import type { AttributionModel, ZeroLinkSource } from '../../../../utils/store/attribution'
import { parseFilters } from '../../../../utils/store/filters'

const MODELS = new Set<AttributionModel>(['session', 'first_touch', 'last_non_direct'])
const SOURCES = new Set<ZeroLinkSource>(['site', 'github', 'combined'])

function splitCsvParam(raw: unknown, field: string): string[] | undefined {
  const str = parseOptionalStringParam(raw, field)
  if (!str)
    return undefined
  const arr = str.split(',').map(s => s.trim()).filter(Boolean)
  return arr.length ? arr : undefined
}

export default defineEventHandler(async (event) => {
  const site = await loadSite(event, 'read')
  const q = getQuery(event)
  const { startDay, endDay } = resolveRange(site, q, 14)

  const modelRaw = parseOptionalStringParam(q.model, 'model') || 'session'
  if (!MODELS.has(modelRaw as AttributionModel))
    throw createError({ statusCode: 400, statusMessage: 'model must be session|first_touch|last_non_direct' })

  const sourceRaw = parseOptionalStringParam(q.source, 'source') || 'site'
  if (!SOURCES.has(sourceRaw as ZeroLinkSource))
    throw createError({ statusCode: 400, statusMessage: 'source must be site|github|combined' })

  const goalId = parseOptionalStringParam(q.goalId, 'goalId')
  const allGoalsRaw = parseOptionalStringParam(q.allGoals, 'allGoals')
  const allGoals = allGoalsRaw === '1' || allGoalsRaw === 'true'

  return {
    startDay,
    endDay,
    ...getAttribution(site, {
      startDay,
      endDay,
      model: modelRaw as AttributionModel,
      goalId,
      allGoals,
      source: sourceRaw as ZeroLinkSource,
      filters: parseFilters(q),
      zeroLinkNumerator: splitCsvParam(q.zeroLinkNumerator, 'zeroLinkNumerator'),
      zeroLinkDenominator: splitCsvParam(q.zeroLinkDenominator, 'zeroLinkDenominator'),
    }),
  }
})
