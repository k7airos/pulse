import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { hasScope } from '../../utils/auth/apiKey'
import type { AuthContext } from '../../utils/auth/apiKey'
import { useSqlite } from '../../utils/db'
import { addDays } from '../../utils/tz'
import { addChange, changeSchema, listChanges } from '../../utils/store/changes'
import { buildInsights } from '../../utils/store/insights'
import type { Area, Insights } from '../../utils/store/insights'
import { guardTool, loadSiteForMcp, rangeInputShape } from '../shared'

const websiteId = z.string().trim().min(1).max(64).optional().describe('Only needed when the key can see several websites')
const lang = z.enum(['zh', 'en']).optional().describe('Language of titles, evidence and actions; use the language of the user')
const goalId = z.string().max(64).optional().describe('Defaults to the most frequent event goal')

/** Most people have one site: only ask which one when it is really unclear. */
async function findSite(auth: AuthContext, id?: string) {
  if (id || auth.websiteId)
    return loadSiteForMcp(auth, id || auth.websiteId!)
  const sites = useSqlite().prepare('SELECT id, name, domain FROM websites ORDER BY created_at').all() as Array<{ id: string, name: string, domain: string | null }>
  if (sites.length === 1)
    return loadSiteForMcp(auth, sites[0]!.id)
  throw createError({
    statusCode: 400,
    message: sites.length
      ? `Several websites are available, pass websiteId: ${sites.map(s => `${s.id} = ${s.name}${s.domain ? ` (${s.domain})` : ''}`).join('; ')}`
      : 'No website has been added to Pulse yet',
  })
}

/** Rates with 16 digits only cost the reader tokens. */
const compact = <T>(data: T): T => JSON.parse(JSON.stringify(data, (_, v) => typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(4)) : v))

const DIAGNOSES: Array<{ name: string, areas: Area[], tab: string, description: string, details: (r: Insights) => object }> = [
  {
    name: 'diagnose_acquisition',
    areas: ['data', 'acquisition'],
    tab: 'acquisition',
    description: 'Where the next marketing effort or ad budget should go. Compares channels, campaigns and countries by conversion rate, and campaigns by cost per conversion once ad spend is recorded. Start here for questions about ads, budget, channels or growth.',
    details: r => r.acquisition,
  },
  {
    name: 'diagnose_seo_geo',
    areas: ['data', 'search', 'ai'],
    tab: 'search',
    description: 'What to improve for search engines (SEO) and for AI assistants such as ChatGPT, Perplexity or Doubao (GEO): pages gaining or losing search visitors, pages AI assistants send people to, and pages found in search that AI never mentions.',
    details: r => ({ search: r.search, ai: r.ai }),
  },
  {
    name: 'diagnose_conversion',
    areas: ['data', 'conversion'],
    tab: 'conversion',
    description: 'Where visitors are lost before they convert: overall journey, worst funnel step, pages people leave from, and landing pages, devices or browsers that convert worse than the rest.',
    details: r => r.conversion,
  },
]

export function registerInsightTools(server: McpServer, auth: AuthContext, origin: string) {
  // Over stdio nobody knows the address of the web page, and half a link is worse than none.
  const pageUrl = (siteId: string, query: Record<string, string | undefined>) => origin
    ? `${origin}/websites/${siteId}?${new URLSearchParams(Object.entries({ tab: 'insights', ...query }).filter((e): e is [string, string] => !!e[1]))}`
    : undefined

  for (const d of DIAGNOSES) {
    server.registerTool(
      d.name,
      {
        description: `${d.description} Returns findings ranked by importance (each with evidence, sample size and a suggested action) plus the numbers behind them, for the last 28 days unless a range is given.`,
        inputSchema: z.object({ websiteId, goalId, lang, ...rangeInputShape }),
      },
      guardTool(auth, 'read', async (args: Record<string, unknown> & { websiteId?: string }) => {
        const site = await findSite(auth, args.websiteId)
        const r = buildInsights(site, args)
        return compact({
          website: r.website,
          range: r.range,
          previous: r.previous,
          goal: r.goal,
          otherGoals: r.goals.filter(g => g.id !== r.goal?.id).map(g => ({ id: g.id, name: g.name })),
          totals: r.totals,
          findings: r.findings.filter(f => d.areas.includes(f.area)).map(({ data: _, ...f }) => f),
          ...d.details(r),
          reading: 'confidence "medium" = a lead to verify. verdict "unknown" = too few visitors, draw no conclusion ("need" = visitors still missing). low/high = 95% interval of the rate. impact = rough extra conversions per period.',
          url: pageUrl(site.id, { view: d.tab, start: args.startDay || args.endDay ? r.range.startDay : undefined, end: args.startDay || args.endDay ? r.range.endDay : undefined, days: args.days ? String(args.days) : undefined, goal: args.goalId as string | undefined }),
        })
      }),
    )
  }

  server.registerTool(
    'list_changes',
    {
      description: 'Changes recorded for a website (copy, pages, ads, prices…), each with visitors and conversion before and after, next to everyone else over the same days. Use it to answer "did it work?" and before suggesting something that was already tried.',
      inputSchema: z.object({ websiteId, goalId, lang }),
    },
    guardTool(auth, 'read', async (args: Record<string, unknown> & { websiteId?: string }) => {
      const site = await findSite(auth, args.websiteId)
      return compact({ ...listChanges(site, args), url: pageUrl(site.id, { view: 'changes' }) })
    }),
  )

  if (!hasScope(auth, 'collect'))
    return
  server.registerTool(
    'log_change',
    {
      description: 'Record a change that went live, so Pulse can compare before and after. Call it once the user has shipped something. Pass the "segment" of the finding it addresses; leave it out for site-wide changes.',
      inputSchema: changeSchema.extend({ websiteId }),
    },
    guardTool(auth, 'collect', async ({ websiteId, ...input }: z.infer<typeof changeSchema> & { websiteId?: string }) => {
      const site = await findSite(auth, websiteId)
      const change = addChange(site, input)
      return { change, compareFrom: addDays(change.day, 8), url: pageUrl(site.id, { view: 'changes' }) }
    }),
  )
}
