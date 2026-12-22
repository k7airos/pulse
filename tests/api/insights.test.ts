import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPulseMcpServer } from '../../server/mcp/server'
import { createApiKey, verifyApiKey } from '../../server/utils/auth/apiKey'
import type { Scope } from '../../server/utils/auth/apiKey'
import { useSqlite } from '../../server/utils/db'
import { addChange, listChanges } from '../../server/utils/store/changes'
import { deleteSite } from '../../server/utils/store/maintenance'
import { addDays, tzDayKey } from '../../server/utils/tz'
import { startTestServer, useIsolatedPulseEnv } from '../helpers/testEnv'
import type { TestServer } from '../helpers/testEnv'
import { addVisits, createTestSite, signupGoal } from '../helpers/visits'

const today = () => tzDayKey(Date.now(), 'UTC')
const key = async (websiteId: string | null, scopes: Scope[]) => (await createApiKey({ websiteId, name: 'k', scopes })).key

async function mcp(apiKey: string, origin = 'https://pulse.example') {
  const server = createPulseMcpServer((await verifyApiKey(apiKey))!, origin)
  const client = new Client({ name: 'test', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args }) as { isError?: boolean, content: Array<{ text: string }> }
    return { isError: !!r.isError, ...JSON.parse(r.content[0]!.text) }
  }
  return { client, call }
}

describe('diagnosis over REST and MCP', () => {
  useIsolatedPulseEnv()
  let srv: TestServer
  beforeEach(async () => { srv = await startTestServer() })
  afterEach(() => srv.close())

  it('gives the page and the AI the same findings, in the language asked for', async () => {
    const site = await createTestSite()
    const goal = signupGoal(site.id)
    addVisits(site.id, [
      { n: 500, converted: 25, referrer: 'https://www.google.com/', landing: '/guide' },
      { n: 400, converted: 2, utm: 'utm_source=google&utm_medium=cpc&utm_campaign=generic', landing: '/ads' },
    ])
    const readKey = await key(site.id, ['read'])
    const rest = await fetch(`${srv.baseUrl}/v1/websites/${site.id}/insights?lang=zh`, { headers: { 'x-api-key': readKey } }).then(r => r.json()) as any
    const { call } = await mcp(readKey)

    const ads = await call('diagnose_acquisition', { lang: 'zh' }) // no websiteId: the key belongs to one site
    expect(ads.findings.map((f: any) => f.title)).toEqual(rest.findings.filter((f: any) => ['data', 'acquisition'].includes(f.area)).map((f: any) => f.title))
    expect(ads.findings[0]).toMatchObject({ kind: 'campaign_weak', segment: { dim: 'campaign', value: 'google / cpc / generic' } })
    expect(ads.goal.id).toBe(goal.id)
    expect(ads.url).toBe(`https://pulse.example/websites/${site.id}?tab=insights&view=acquisition`)
    expect((await call('diagnose_acquisition')).findings[0].title).toMatch(/^Campaign/)

    expect(await (await mcp(readKey, '')).call('diagnose_acquisition')).not.toHaveProperty('url') // stdio: address unknown

    const seo = await call('diagnose_seo_geo', { days: 7 })
    expect(seo.search.visitors).toBeGreaterThan(0)
    expect(seo.url).toContain('days=7')
    expect((await call('diagnose_conversion')).journey).toMatchObject({ visitors: 900, converted: 27 })
    expect(JSON.stringify(ads)).not.toMatch(/\d\.\d{8}/)
  })

  it('asks which website only when a key can see several', async () => {
    const { call } = await mcp(await key(null, ['read']))
    expect(await call('diagnose_conversion')).toMatchObject({ isError: true, statusCode: 400 })
    const a = await createTestSite('甲站', 'a.example')
    expect((await call('diagnose_conversion')).website.id).toBe(a.id)
    const b = await createTestSite('乙站', 'b.example')
    const ask = await call('diagnose_conversion')
    expect(ask.isError).toBe(true)
    expect(ask.error).toContain(`${b.id} = 乙站 (b.example)`)
    expect((await call('diagnose_conversion', { websiteId: b.id })).website.id).toBe(b.id)
  })

  it('keeps site keys on their own site and validates input', async () => {
    const mine = await createTestSite('Mine', 'mine.example')
    const other = await createTestSite('Other', 'other.example')
    const read = await key(mine.id, ['read'])
    const collect = await key(mine.id, ['collect'])
    const admin = await key(null, ['admin'])
    const api = (method: string, path: string, k: string, body?: object) => fetch(`${srv.baseUrl}/v1/websites/${path}`, {
      method, headers: { 'x-api-key': k, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
    })
    expect((await api('GET', `${other.id}/insights`, read)).status).toBe(403)
    expect((await api('GET', `${other.id}/changes`, read)).status).toBe(403)
    expect((await api('GET', `${mine.id}/insights?goalId=nope`, read)).status).toBe(404)
    expect((await api('GET', `${mine.id}/insights?startDay=2026-13-01`, read)).status).toBe(400)

    const change = { title: 'Shorter form', segment: { dim: 'landing', value: '/signup' } }
    expect((await api('POST', `${mine.id}/changes`, read, change)).status).toBe(403)
    expect((await api('POST', `${other.id}/changes`, collect, change)).status).toBe(403)
    expect((await api('POST', `${mine.id}/changes`, collect, { title: '' })).status).toBe(400)
    expect((await api('POST', `${mine.id}/changes`, collect, { title: 'x', day: '2999-01-01' })).status).toBe(400)
    expect((await api('POST', `${mine.id}/changes`, collect, { title: 'x', segment: { dim: 'nope', value: '/' } })).status).toBe(400)
    const created = await api('POST', `${mine.id}/changes`, collect, change).then(r => r.json()) as any
    expect(created.change).toMatchObject({ ...change, day: today() })

    expect((await api('DELETE', `${mine.id}/changes/${created.change.id}`, collect)).status).toBe(403)
    expect((await api('DELETE', `${other.id}/changes/${created.change.id}`, admin)).status).toBe(404)
    expect((await api('DELETE', `${mine.id}/changes/${created.change.id}`, admin)).status).toBe(200)
  })

  it('records a change from the AI and compares it a week later', async () => {
    const site = await createTestSite()
    signupGoal(site.id)
    const { call, client } = await mcp(await key(site.id, ['read', 'collect']))
    expect((await client.listTools()).tools.map(t => t.name)).toContain('log_change')
    const logged = await call('log_change', { title: '缩短注册表单', segment: { dim: 'landing', value: '/signup' } })
    expect(logged.compareFrom).toBe(addDays(today(), 8))
    expect((await call('list_changes', { lang: 'zh' })).changes[0]).toMatchObject({ title: '缩短注册表单', result: { status: 'waiting' }, summary: `满一周后才能对比，${addDays(today(), 8)} 再来看。` })
  })
})

describe('recorded changes', () => {
  useIsolatedPulseEnv()

  it('compares whole weeks before and after, next to everyone else', async () => {
    const site = await createTestSite()
    signupGoal(site.id)
    const day = addDays(today(), -16) // 15 full days since → two weeks each side
    addVisits(site.id, [
      { n: 280, converted: 8, landing: '/signup', from: 17, to: 30 },
      { n: 280, converted: 34, landing: '/signup', from: 2, to: 15 },
      { n: 280, converted: 14, landing: '/', from: 17, to: 30 },
      { n: 280, converted: 15, landing: '/', from: 2, to: 15 },
      { n: 90, converted: 90, landing: '/signup', from: 16, to: 16 }, // the day itself counts for neither side
      { n: 50, converted: 50, landing: '/signup', from: 0, to: 1 }, // outside the two weeks
    ])
    addChange(site, { title: 'Shorter form', day, segment: { dim: 'landing', value: '/signup' } })
    const [c] = listChanges(site, { lang: 'en' }).changes
    expect(c!.result).toMatchObject({
      status: 'ready', days: 14, visitors: 'same', rate: 'up',
      before: { visitors: 280, converted: 8 }, after: { visitors: 280, converted: 34 },
      others: { before: { visitors: 280, converted: 14 }, after: { visitors: 280, converted: 15 } },
    })
    expect(c!.summary).toBe('14 days before and after: visitors 280 → 280 (no clear change), conversion 2.9% → 12% (clearly up). Everyone else over the same days: 280 → 280, conversion 5% → 5.4%.')
  })

  it('says why it cannot compare instead of comparing anyway', async () => {
    const site = await createTestSite()
    addVisits(site.id, [{ n: 100, landing: '/', from: 0, to: 20 }])
    addChange(site, { title: 'too new', day: addDays(today(), -3) })
    addChange(site, { title: 'tracking had just started', day: addDays(today(), -18) })
    addChange(site, { title: 'long ago', day: addDays(today(), -200) })
    addChange(site, { title: 'fine, but no goal', day: addDays(today(), -9) })
    const byTitle = Object.fromEntries(listChanges(site, { lang: 'zh' }).changes.map(c => [c.title, c]))
    expect(byTitle['too new']!.result.status).toBe('waiting')
    expect(byTitle['tracking had just started']!.result.status).toBe('no_baseline')
    expect(byTitle['long ago']!.result.status).toBe('old')
    expect(byTitle['fine, but no goal']!.result).toMatchObject({ status: 'ready', rate: 'unknown', others: null })
    expect(byTitle['fine, but no goal']!.summary).not.toContain('转化率')
  })

  it('goes away with the website', async () => {
    const site = await createTestSite()
    addChange(site, { title: 'x' })
    deleteSite(site.id)
    expect(useSqlite().prepare('SELECT COUNT(*) AS n FROM site_changes').get()).toEqual({ n: 0 })
  })
})

describe('Skill served by every instance', () => {
  const dir = 'public/.well-known/agent-skills'
  const index = JSON.parse(readFileSync(`${dir}/index.json`, 'utf8')) as { skills: Array<{ name: string, description: string, url: string, digest: string }> }

  it('lists each skill with the digest installers verify', () => {
    expect(index.skills.map(s => s.name)).toEqual(readdirSync(dir).filter(f => f !== 'index.json'))
    for (const s of index.skills) {
      const md = readFileSync(`public${s.url}`)
      expect(md.toString()).toContain(`\nname: ${s.name}\ndescription: ${s.description}\n`)
      expect(s.digest, 'SKILL.md changed: update its digest in index.json').toBe(`sha256:${createHash('sha256').update(md).digest('hex')}`)
    }
  })

  it('only names tools that exist', async () => {
    const auth = { keyId: 'k', websiteId: null, scopes: ['admin'], name: 'k', authType: 'local_admin' } as const
    const server = createPulseMcpServer(auth as never) as unknown as { _registeredTools: Record<string, unknown> }
    const names = readFileSync(`${dir}/pulse-growth/SKILL.md`, 'utf8').match(/`(diagnose|list|log|get|ingest|manage)_[a-z_]+`/g)!.map(s => s.slice(1, -1))
    expect(names.length).toBeGreaterThan(5)
    for (const n of new Set(names))
      expect(Object.keys(server._registeredTools), n).toContain(n)
  })
})
