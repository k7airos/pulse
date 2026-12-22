import type { Finding, Insights } from '~~/server/utils/store/insights'

type T = (key: string, params?: Record<string, unknown>) => string

export interface Bar {
  label: string
  value: number
  text: string
  /** The one the finding is about; the others are there to compare with. */
  main?: boolean
}

export const pct = (r: number) => `${Number((r * 100).toFixed(Math.abs(r) < 0.1 ? 1 : 0))}%`
export const money = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 0 : 2 })

/** The numbers behind a finding as two or three bars; null when a chart would add nothing to the sentence. */
export function evidenceBars(f: Pick<Finding, 'kind' | 'label' | 'data'>, t: T): { title: string, rows: Bar[] } | null {
  const d = f.data as any
  const rate = (label: string, value: number, main = false): Bar => ({ label, value, text: pct(value), main })
  const people = (label: string, value: number, main = false): Bar => ({ label, value, text: String(value), main })
  const bars = (title: string, ...rows: Bar[]) => ({ title: t(`insights.bars.${title}`), rows })
  const pages = (key: string) => d.pages.map((p: any) => people(p.path, p[key], true)) as Bar[]
  const others = t('insights.others')

  if (/_(weak|strong)$/.test(f.kind))
    return bars('rate', rate(f.label!, d.rate, true), rate(others, d.restRate))
  switch (f.kind) {
    case 'budget_shift':
      return bars('cost', ...[d.from, d.to].map((c: any, i): Bar => ({
        label: c.value,
        // Money without a single conversion has no price per conversion: draw it as the whole spend.
        value: c.costPer ?? c.spend,
        text: c.costPer ? money(c.costPer) : t('insights.noConversion', { spend: money(c.spend) }),
        main: i === 0,
      })))
    case 'rate_down':
      return bars('rate', rate(t('insights.before'), d.previousRate), rate(t('insights.now'), d.rate, true))
    case 'search_down':
    case 'search_page_down':
    case 'search_page_up':
      return bars('search', people(t('insights.before'), d.before), people(t('insights.now'), d.now, true))
    case 'search_home_only':
      return bars('entered', rate(t('insights.homepage'), d.share, true), rate(others, 1 - d.share))
    case 'funnel_step':
      return bars('people', people(d.from.value, d.from.visitors), people(d.to.value, d.to.visitors, true))
    case 'exit_page':
      return bars('left', rate(d.path, d.rate, true), rate(others, d.averageRate))
    case 'single_source':
      return bars('conversions', rate(d.label, d.share, true), rate(others, 1 - d.share))
    case 'untagged':
      return bars('visitors', rate(t('insights.unknownSource'), d.share, true), rate(others, 1 - d.share))
    case 'unlinked':
      return bars('conversions', people(t('insights.unlinked'), d.unlinked, true), people(t('insights.linked'), d.converted))
    case 'ai_pages':
      return bars('ai', ...pages('visitors'))
    case 'ai_gap':
      return bars('search', ...pages('searchVisitors'))
  }
  return null
}

/** The diagnosis as text, for an AI that cannot connect to Pulse itself. */
export function insightsPrompt(r: Insights, findings: Finding[], t: T) {
  const table = (title: string, rows: Array<{ label: string, visitors: number, converted: number, rate: number, verdict: string, costPer?: number | null }>) =>
    rows.length ? `\n${t('insights.prompt.table', { title })}\n${rows.map(x => `- ${x.label}: ${x.visitors} / ${x.converted} / ${x.verdict === 'unknown' ? t('insights.prompt.few') : pct(x.rate)}${x.costPer ? ` / ${money(x.costPer)}` : ''}`).join('\n')}\n` : ''
  return `${t('insights.prompt.intro', {
    name: r.website.domain ? `${r.website.name} (${r.website.domain})` : r.website.name,
    start: r.range.startDay,
    end: r.range.endDay,
  })}
${r.goal ? t('insights.prompt.totals', { goal: r.goal.name, visitors: r.totals.visitors, converted: r.totals.converted, rate: pct(r.totals.rate) }) : t('insights.prompt.noGoal', { visitors: r.totals.visitors })}

${findings.map((f, i) => `${i + 1}. ${f.title}\n   ${f.evidence}\n   ${f.action}`).join('\n')}
${r.goal && findings.length > 1
  ? [
      table(t('insights.channels'), r.acquisition.channels),
      table(t('insights.campaigns'), r.acquisition.campaigns),
      table(t('insights.landings'), r.conversion.landings),
    ].join('')
  : ''}
${t(`insights.prompt.${findings.length > 1 ? 'ask' : 'askOne'}`)}
`
}
