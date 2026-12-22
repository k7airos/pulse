import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { evidenceBars, insightsPrompt } from '../../app/utils/insights'
import { ingestChannelData } from '../../server/utils/store/channels'
import { createFunnel } from '../../server/utils/store/funnels'
import { buildInsights } from '../../server/utils/store/insights'
import { useIsolatedPulseEnv } from '../helpers/testEnv'
import { addVisits, createTestSite, signupGoal } from '../helpers/visits'

const i18nRequire = createRequire(createRequire(import.meta.url).resolve('@nuxtjs/i18n/package.json'))
const { createI18n } = i18nRequire('vue-i18n')
const translator = (locale: string) => createI18n({
  legacy: false, locale, messages: { [locale]: JSON.parse(readFileSync(`i18n/locales/${locale}.json`, 'utf8')) },
}).global.t

/** A site with something to say in every area. */
async function busySite() {
  const site = await createTestSite()
  signupGoal(site.id)
  createFunnel(site.id, { name: 'Buy', steps: [{ type: 'path', value: '/guide' }, { type: 'path', value: '/pricing' }, { type: 'event', value: 'signup' }], windowMinutes: 60 })
  const google = 'https://www.google.com/'
  addVisits(site.id, [
    { n: 1, from: 55, to: 55 },
    { n: 300, converted: 30, referrer: google, landing: '/guide', then: ['/pricing'], from: 28, to: 54 },
    { n: 90, converted: 9, referrer: google, landing: '/guide', then: ['/pricing', '/about'] },
    { n: 300, converted: 24, referrer: google, landing: '/faq' },
    { n: 60, converted: 12, referrer: 'https://chatgpt.com/', landing: '/guide' },
    { n: 500, converted: 1, utm: 'utm_source=meta&utm_medium=cpc&utm_campaign=big', landing: '/ads', device: 'mobile' },
    { n: 200, converted: 30, utm: 'utm_source=google&utm_medium=cpc&utm_campaign=brand', landing: '/brand' },
  ])
  const day = buildInsights(site, {}).range.endDay
  for (const [sourceKey, spend] of [['meta / cpc / big', 900], ['google / cpc / brand', 300]] as const)
    ingestChannelData({ scopeId: site.id, channel: 'ads', sourceKey, records: [{ day, metrics: { spend } }] })
  return site
}

describe('insights on the page and as text for an AI', () => {
  useIsolatedPulseEnv()

  it('draws bars from real findings, in both languages, without gaps or raw keys', async () => {
    const site = await busySite()
    for (const lang of ['zh', 'en'] as const) {
      const t = translator(lang === 'zh' ? 'zh-CN' : 'en')
      const drawn = buildInsights(site, { lang }).findings.flatMap(f => evidenceBars(f, t) ?? [])
      expect(drawn.length).toBeGreaterThan(3)
      for (const { title, rows } of drawn) {
        expect(title).not.toContain('insights.')
        expect(rows.length).toBeGreaterThan(0)
        expect(rows.some(r => r.main), title).toBe(true)
        for (const r of rows) {
          expect(r.label && r.text, title).toBeTruthy()
          expect(Number.isFinite(r.value), `${title}: ${r.label}`).toBe(true)
          expect(`${r.label} ${r.text}`).not.toMatch(/insights\.|undefined|NaN/)
        }
      }
    }
  })

  it('gives an AI without access the numbers behind the diagnosis, and only the asked one when copying one', async () => {
    const site = await busySite()
    const r = buildInsights(site, { lang: 'zh' })
    const t = translator('zh-CN')
    const all = insightsPrompt(r, r.findings, t)
    for (const f of r.findings)
      expect(all).toContain(f.title)
    expect(all).toContain('meta / cpc / big: 500 / 1 / 0.2% / 900')
    expect(all).not.toMatch(/insights\.|undefined|NaN|\{\w+\}/)

    const [first, second] = r.findings
    const one = insightsPrompt(r, [first!], t)
    expect(one).toContain(first!.action)
    expect(one).not.toContain(second!.title)
    expect(one).not.toContain('meta / cpc / big: 500')
  })

  it('counts one conversion as one', () => {
    const t = translator('en')
    expect([t('insights.impact', 1), t('insights.impact', 12)]).toEqual(['Worth about 1 conversion', 'Worth about 12 conversions'])
    expect(translator('zh-CN')('insights.impact', 12)).toBe('影响约 12 个转化')
  })
})
