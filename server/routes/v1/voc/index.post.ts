import { z } from 'zod'
import { requireAuth } from '../../../utils/auth/apiKey'
import { resolveWriteScope } from '../../../utils/auth/scope'
import { parseWith, readJsonBody } from '../../../utils/http'
import {
  VOC_CATEGORIES,
  VOC_PRIORITIES,
  VOC_SENTIMENTS,
  VOC_SOURCES,
  VOC_STATUSES,
  upsertVocItems,
} from '../../../utils/store/voc'
import type { VocInsertInput } from '../../../utils/store/voc'
import { isValidDay } from '../../../utils/tz'

const daySchema = z.string().refine(isValidDay, 'day must be a valid YYYY-MM-DD calendar date')

const itemSchema = z.object({
  websiteId: z.string().trim().max(64).nullable().optional(),
  externalId: z.string().trim().max(256).nullable().optional(),
  source: z.enum(VOC_SOURCES),
  author: z.string().trim().max(128).nullable().optional(),
  title: z.string().trim().max(256).nullable().optional(),
  content: z.string().trim().min(1).max(10_000),
  url: z.string().trim().max(1024).nullable().optional(),
  sentiment: z.enum(VOC_SENTIMENTS).optional(),
  category: z.enum(VOC_CATEGORIES).optional(),
  priority: z.enum(VOC_PRIORITIES).optional(),
  status: z.enum(VOC_STATUSES).optional(),
  tags: z.array(z.string().trim().min(1).max(48)).max(20).optional(),
  day: daySchema.optional(),
  createdAt: z.number().finite().optional(),
})

const bodySchema = z.union([
  z.object({
    websiteId: z.string().trim().max(64).nullable().optional(),
    items: z.array(itemSchema).min(1).max(200),
  }),
  itemSchema,
])

export default defineEventHandler(async (event) => {
  const auth = await requireAuth(event, 'collect')
  const body = parseWith(bodySchema, await readJsonBody(event, 512 * 1024))

  const isBatch = 'items' in body
  const rawItems = isBatch ? body.items : [body]
  const topWebsiteId = isBatch ? body.websiteId : body.websiteId

  const scopeCache = new Map<string, string>()
  const resolved: VocInsertInput[] = []
  for (const item of rawItems) {
    const rawSite = item.websiteId !== undefined ? item.websiteId : topWebsiteId
    const cacheKey = rawSite ? rawSite.trim() : '__global__'
    let scopeId = scopeCache.get(cacheKey)
    if (!scopeId) {
      scopeId = await resolveWriteScope(auth, rawSite)
      scopeCache.set(cacheKey, scopeId)
    }
    resolved.push({
      scopeId,
      externalId: item.externalId,
      source: item.source,
      author: item.author,
      title: item.title,
      content: item.content,
      url: item.url,
      sentiment: item.sentiment,
      category: item.category,
      priority: item.priority,
      status: item.status,
      tags: item.tags,
      day: item.day,
      createdAt: item.createdAt,
    })
  }

  const saved = upsertVocItems(resolved)
  return isBatch
    ? { items: saved, count: saved.length }
    : { item: saved[0], items: saved, count: saved.length }
})
