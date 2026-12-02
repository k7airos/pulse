import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { computed, ref } from 'vue'
import { useDim } from '../../app/composables/useDim'
import { useFormat } from '../../app/composables/useFormat'
import {
  formatMultiplier,
  formatPValue,
  formatPctRate,
  niceTicks,
  normalizeSeries,
  parseOptionalInt,
  safeHref,
  safeNum,
} from '../../app/utils/cockpit'

const zhMessages = JSON.parse(
  readFileSync(join(process.cwd(), 'i18n/locales/zh-CN.json'), 'utf8'),
) as Record<string, unknown>

const enMessages = JSON.parse(
  readFileSync(join(process.cwd(), 'i18n/locales/en.json'), 'utf8'),
) as Record<string, unknown>

function lookupKey(obj: Record<string, unknown>, path: string): string | undefined {
  let cur: unknown = obj
  for (const part of path.split('.')) {
    if (!cur || typeof cur !== 'object')
      return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return typeof cur === 'string' ? cur : undefined
}

describe('M3 composables & cockpit chart helpers', () => {
  const currentLocale = ref('en')

  beforeAll(() => {
    const g = globalThis as Record<string, unknown>
    g.computed = computed
    g.useI18n = () => {
      const dict = () => currentLocale.value === 'zh-CN' ? zhMessages : enMessages
      return {
        locale: currentLocale,
        t: (key: string) => lookupKey(dict(), key) ?? key,
        te: (key: string) => lookupKey(dict(), key) !== undefined,
      }
    }
  })

  it('useDim exposes utm_term and utm_content labels and monospace flags', () => {
    currentLocale.value = 'en'
    const { dimLabel, valueLabel, mono } = useDim()

    expect(dimLabel('utm_term')).toBe('UTM term')
    expect(dimLabel('utm_content')).toBe('UTM content')
    expect(mono('utm_term')).toBe(true)
    expect(mono('utm_content')).toBe(true)
    expect(valueLabel('channel', 'organic_search')).toBe('Organic search')

    currentLocale.value = 'zh-CN'
    expect(dimLabel('utm_term')).toBe('UTM 关键词')
    expect(dimLabel('utm_content')).toBe('UTM 内容')
    expect(valueLabel('channel', 'organic_search')).toBe('自然搜索')
  })

  it('useFormat formats deltas, tones, and locale numbers safely without NaN', () => {
    currentLocale.value = 'en'
    const { formatDelta, deltaTone, formatNum } = useFormat()

    expect(formatDelta(null)).toBe('—')
    expect(formatDelta(Number.NaN)).toBe('—')
    expect(formatDelta(0.1234)).toBe('+12.3%')
    expect(formatDelta(-0.05)).toBe('-5%')
    expect(deltaTone(0.05)).toBe('up')
    expect(deltaTone(-0.05)).toBe('down')
    expect(deltaTone(null)).toBe('empty')
    expect(formatNum(20121)).toBe('20.1k')
    expect(formatNum(Number.NaN)).toBe('—')
    expect(formatNum(Infinity)).toBe('—')
    expect(formatNum(-Infinity)).toBe('—')

    currentLocale.value = 'zh-CN'
    expect(formatNum(20121)).toBe('2万')
    expect(formatNum(Number.NaN)).toBe('—')
    expect(formatNum(Infinity)).toBe('—')
  })

  it('cockpit helpers handle null/NaN multipliers, rates, p-values, ticks, and normalization', () => {
    expect(safeNum(undefined, 7)).toBe(7)
    expect(safeNum(Number.NaN, 0)).toBe(0)
    expect(safeNum('42')).toBe(42)

    expect(formatMultiplier(null)).toBe('—')
    expect(formatMultiplier(Number.NaN)).toBe('—')
    expect(formatMultiplier(3.856)).toBe('3.86x')

    expect(formatPctRate(0.1934, 1)).toBe('19.3%')
    expect(formatPctRate(null)).toBe('—')

    expect(formatPValue(0.00001)).toBe('<0.0001')
    expect(formatPValue(0.03214)).toBe('0.0321')
    expect(formatPValue(null)).toBe('—')

    expect(niceTicks(100, 4)).toEqual([100, 75, 50, 25, 0])
    expect(niceTicks(0, 4)).toEqual([4, 3, 2, 1, 0])

    expect(normalizeSeries([0, 50, 100])).toEqual([0, 0.5, 1])
    expect(normalizeSeries([0, 0, 0])).toEqual([0, 0, 0])
  })

  it('safeHref allows only http/https URLs and rejects unsafe schemes', () => {
    expect(safeHref('https://example.com/path?a=1')).toBe('https://example.com/path?a=1')
    expect(safeHref('  http://pulse.local/voc  ')).toBe('http://pulse.local/voc')
    expect(safeHref('HTTPS://Example.COM')).toBe('HTTPS://Example.COM')
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('  JaVaScRiPt:alert(1)')).toBeNull()
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(safeHref('')).toBeNull()
    expect(safeHref(null)).toBeNull()
    expect(safeHref(undefined)).toBeNull()
  })

  it('parseOptionalInt safely parses number and string inputs without .trim() TypeError', () => {
    expect(parseOptionalInt(2, 0, 30)).toBe(2)
    expect(parseOptionalInt('2', 0, 30)).toBe(2)
    expect(parseOptionalInt(' 0 ', 0, 30)).toBe(0)
    expect(parseOptionalInt(0, 0, 30)).toBe(0)
    expect(parseOptionalInt('', 0, 30)).toBeUndefined()
    expect(parseOptionalInt('   ', 0, 30)).toBeUndefined()
    expect(parseOptionalInt(null, 0, 30)).toBeUndefined()
    expect(parseOptionalInt(undefined, 0, 30)).toBeUndefined()
    expect(parseOptionalInt(31, 0, 30)).toBeUndefined()
    expect(parseOptionalInt(-1, 0, 30)).toBeUndefined()
    expect(parseOptionalInt(2.5, 0, 30)).toBeUndefined()
    expect(parseOptionalInt('abc', 0, 30)).toBeUndefined()
    expect(parseOptionalInt(Number.NaN, 0, 30)).toBeUndefined()
  })

  it('Tier 5: ChannelIngestModal scopes lagDays validation away from snapshot mode and VocPanel renders modalError inside UModal #body', () => {
    const ingestSrc = readFileSync(join(process.cwd(), 'app/components/ChannelIngestModal.vue'), 'utf8')
    expect(ingestSrc).toContain("if (mode.value === 'daily' || mode.value === 'bulk')")
    expect(ingestSrc).not.toMatch(/const parsedLag = parseOptionalInt\(lagDays\.value[\s\S]{0,120}if \(mode\.value === 'daily'\)/)

    const vocSrc = readFileSync(join(process.cwd(), 'app/components/VocPanel.vue'), 'utf8')
    expect(vocSrc).toContain('const modalError = ref')
    expect(vocSrc).toContain('<UAlert v-if="modalError"')
    expect(vocSrc).toContain('openCreateModal()')
  })
})
