import { z } from 'zod'
import {
  assertWebsiteAccess,
  hasScope,
  resolveWebsiteById,
} from '../utils/auth/apiKey'
import type { AuthContext, Scope } from '../utils/auth/apiKey'
import { resolveRange } from '../utils/siteRequest'
import { parseFilters } from '../utils/store/filters'
import { DAY_RE, isValidDay } from '../utils/tz'

/** Matches package.json version without bare JSON import (Node 24 native ESM safe). */
export const PULSE_MCP_VERSION = '0.3.0'

export { DAY_RE }
export const daySchema = z.string().refine(isValidDay, 'Expected valid YYYY-MM-DD calendar date')

export const filterInputShape = {
  path: z.string().max(256).optional(),
  referrer: z.string().max(256).optional(),
  channel: z.string().max(256).optional(),
  utm_source: z.string().max(256).optional(),
  utm_medium: z.string().max(256).optional(),
  utm_campaign: z.string().max(256).optional(),
  utm_term: z.string().max(256).optional(),
  utm_content: z.string().max(256).optional(),
  country: z.string().max(64).optional(),
  browser: z.string().max(64).optional(),
  os: z.string().max(64).optional(),
  device: z.string().max(64).optional(),
  language: z.string().max(32).optional(),
  event: z.string().max(128).optional(),
}

export const rangeInputShape = {
  days: z.number().int().min(1).max(366).optional(),
  range: z.string().max(16).optional(),
  startDay: daySchema.optional(),
  endDay: daySchema.optional(),
}

export function extractErrorInfo(err: unknown): { statusCode: number; message: string } {
  const e = err as { statusCode?: number; statusMessage?: string; message?: string }
  const statusCode = typeof e?.statusCode === 'number' ? e.statusCode : 500
  const message = e?.statusMessage || e?.message || 'Internal error'
  return { statusCode, message }
}

export function toolOk(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
  }
}

export function toolErr(message: string, statusCode = 400) {
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: JSON.stringify({ error: message, statusCode }) }],
  }
}

export function guardTool<TArgs>(
  auth: AuthContext,
  requiredScope: Scope,
  handler: (args: TArgs) => Promise<unknown> | unknown,
) {
  return async (args: TArgs) => {
    if (!hasScope(auth, requiredScope))
      return toolErr(`Missing scope: ${requiredScope}`, 403)
    try {
      const result = await handler(args)
      return toolOk(result)
    }
    catch (err) {
      const { statusCode, message } = extractErrorInfo(err)
      return toolErr(message, statusCode)
    }
  }
}

/** Check website access BEFORE 404 lookup so site-bound keys cannot probe other IDs. */
export async function loadSiteForMcp(auth: AuthContext, websiteId: string) {
  assertWebsiteAccess(auth, websiteId)
  const site = await resolveWebsiteById(websiteId)
  if (!site)
    throw createError({ statusCode: 404, statusMessage: 'Website not found' })
  return site
}

export function rangeAndFilters(
  site: { timezone?: string | null },
  args: Record<string, unknown>,
  defaultDays = 7,
) {
  return {
    ...resolveRange(site, args, defaultDays),
    filters: parseFilters(args),
  }
}
