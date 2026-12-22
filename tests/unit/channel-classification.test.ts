import { describe, expect, it } from 'vitest'
import { resetDbForTest, useSqlite } from '../../server/utils/db'
import { aiEngineOf, classifyChannel, hostOf, parseUtm } from '../../server/utils/enrich'
import { useIsolatedPulseEnv } from '../helpers/testEnv'

const channelOf = (referrer: string, url = 'https://site.example/') => classifyChannel(parseUtm(url), hostOf(referrer))

describe('AI assistant and paid channels', () => {
  useIsolatedPulseEnv()

  it.each([
    ['https://chatgpt.com/', 'ChatGPT'],
    ['android-app://com.openai.chatgpt/', 'ChatGPT'],
    ['https://www.perplexity.ai/search/x', 'Perplexity'],
    ['https://gemini.google.com/app', 'Gemini'],
    ['https://copilot.microsoft.com/', 'Copilot'],
    ['https://www.doubao.com/chat/', 'Doubao'],
    ['https://yuanbao.tencent.com/', 'Yuanbao'],
    ['https://chat.deepseek.com/', 'DeepSeek'],
  ])('%s is AI traffic from %s', (referrer, engine) => {
    expect(channelOf(referrer)).toBe('ai')
    expect(aiEngineOf(hostOf(referrer))).toBe(engine)
  })

  it('recognises the utm_source assistants append, even without a referrer', () => {
    expect(channelOf('', 'https://site.example/pricing?utm_source=chatgpt.com')).toBe('ai')
    expect(channelOf('https://chatgpt.com/', 'https://site.example/?utm_source=chatgpt.com')).toBe('ai')
  })

  it('leaves other sources, and ads bought on an assistant, where they were', () => {
    expect(channelOf('https://www.google.com/')).toBe('organic_search')
    expect(channelOf('https://www.baidu.com/')).toBe('organic_search')
    expect(channelOf('https://openai.com/blog')).toBe('referral')
    expect(channelOf('https://notchatgpt.com/')).toBe('referral')
    expect(channelOf('', 'https://site.example/?utm_source=chatgpt.com&utm_medium=cpc')).toBe('paid')
    expect(channelOf('https://chatgpt.com/', 'https://site.example/?utm_source=newsletter')).toBe('campaign')
  })

  it('counts the usual ad tags as paid', () => {
    for (const medium of ['cpc', 'cpm', 'paid_social', 'paid-search', 'PaidSocial', 'display'])
      expect(channelOf('https://l.instagram.com/', `https://site.example/?utm_source=meta&utm_medium=${medium}`), medium).toBe('paid')
    expect(channelOf('', 'https://site.example/?utm_source=partner&utm_medium=affiliate')).toBe('campaign')
  })

  it('reclassifies history once, for events and first-touch cohorts', () => {
    const db = useSqlite()
    const addEvent = db.prepare(`
      INSERT INTO events (id, website_id, type, path, session_id, visitor_id, ts, day, referrer_host, channel, utm_source, utm_medium)
      VALUES (?, 'site_x', 'pageview', '/', ?, ?, ?, '2026-11-01', ?, ?, ?, ?)
    `)
    const addCohort = db.prepare(`
      INSERT INTO visitor_cohorts (id, website_id, visitor_id, first_seen_at, first_day, first_channel)
      VALUES (?, 'site_x', ?, ?, '2026-11-01', ?)
    `)
    const rows = [
      ['v1', 'chatgpt.com', 'referral', null, 'ai'],
      ['v2', 'gemini.google.com', 'organic_search', null, 'ai'],
      ['v3', null, 'campaign', 'chatgpt.com', 'ai'],
      ['v4', 'google.com', 'organic_search', null, 'organic_search'],
      ['v5', 'github.com', 'referral', null, 'referral'],
      ['v6', 'chatgpt.com', 'campaign', 'newsletter', 'campaign'],
      ['v7', 'instagram.com', 'campaign', 'meta', 'paid'],
    ] as const
    rows.forEach(([v, host, channel, utm, expected], i) => {
      addEvent.run(`e_${v}`, `s_${v}`, v, 1000 + i, host, channel, utm, expected === 'paid' ? 'paid_social' : null)
      addCohort.run(`c_${v}`, v, 1000 + i, channel)
    })

    db.prepare(`DELETE FROM system_meta WHERE key = 'channels_reclassified'`).run()
    resetDbForTest() // reopen = upgrade
    const after = useSqlite()
    for (const [v, , , , expected] of rows) {
      expect(after.prepare('SELECT channel AS c FROM events WHERE id = ?').get(`e_${v}`), v).toEqual({ c: expected })
      expect(after.prepare('SELECT first_channel AS c FROM visitor_cohorts WHERE visitor_id = ?').get(v), v).toEqual({ c: expected })
    }
    expect(after.prepare(`SELECT value FROM system_meta WHERE key = 'channels_reclassified'`).get()).toEqual({ value: '1' })
  })
})
