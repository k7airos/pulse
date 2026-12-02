import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const i18nPkgRequire = createRequire(require.resolve('@nuxtjs/i18n/package.json'))
const { baseCompile } = i18nPkgRequire('@intlify/message-compiler') as {
  baseCompile: (
    source: string,
    opts?: { onError?: (err: { code: number, message: string }) => void },
  ) => unknown
}
const { createI18n } = i18nPkgRequire('vue-i18n') as {
  createI18n: (opts: {
    legacy: boolean
    locale: string
    messages: Record<string, unknown>
  }) => {
    global: { t: (key: string, params?: Record<string, unknown>) => string }
  }
}

const zhMessages = JSON.parse(
  readFileSync(join(process.cwd(), 'i18n/locales/zh-CN.json'), 'utf8'),
) as Record<string, unknown>

const enMessages = JSON.parse(
  readFileSync(join(process.cwd(), 'i18n/locales/en.json'), 'utf8'),
) as Record<string, unknown>

function collectLeaves(obj: Record<string, unknown>, prefix = ''): Array<[string, string]> {
  const out: Array<[string, string]> = []
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (typeof v === 'string') {
      out.push([key, v])
    }
    else if (v && typeof v === 'object' && !Array.isArray(v)) {
      out.push(...collectLeaves(v as Record<string, unknown>, key))
    }
  }
  return out
}

describe('i18n locales SSR compilation & key parity', () => {
  const zhLeaves = collectLeaves(zhMessages)
  const enLeaves = collectLeaves(enMessages)

  it('has 100% key parity between zh-CN.json and en.json', () => {
    const zhSet = new Set(zhLeaves.map(([k]) => k))
    const enSet = new Set(enLeaves.map(([k]) => k))

    const missingInEn = [...zhSet].filter(k => !enSet.has(k))
    const missingInZh = [...enSet].filter(k => !zhSet.has(k))

    expect(missingInEn).toEqual([])
    expect(missingInZh).toEqual([])
    expect(zhLeaves.length).toBeGreaterThan(150)
  })

  it('compiles every leaf message in zh-CN.json and en.json with zero @intlify/message-compiler errors', () => {
    const errors: Array<{ locale: string, key: string, code: number, message: string }> = []

    for (const [localeName, leaves] of [['zh-CN', zhLeaves], ['en', enLeaves]] as const) {
      for (const [key, value] of leaves) {
        baseCompile(value, {
          onError: (err) => {
            errors.push({ locale: localeName, key, code: err.code, message: err.message })
          },
        })
      }
    }

    expect(errors).toEqual([])
  })

  it('evaluates all keys in vue-i18n and renders literal @ in email/identifier placeholders', () => {
    const zhI18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhMessages } })
    const enI18n = createI18n({ legacy: false, locale: 'en', messages: { en: enMessages } })

    for (const [key] of zhLeaves)
      expect(() => zhI18n.global.t(key)).not.toThrow()
    for (const [key] of enLeaves)
      expect(() => enI18n.global.t(key)).not.toThrow()

    expect(zhI18n.global.t('login.identifierPlaceholder')).toBe('admin 或 you@example.com')
    expect(zhI18n.global.t('setup.emailPlaceholder')).toBe('admin@example.com')
    expect(enI18n.global.t('login.identifierPlaceholder')).toBe('admin or you@example.com')
    expect(enI18n.global.t('setup.emailPlaceholder')).toBe('admin@example.com')
  })
})
