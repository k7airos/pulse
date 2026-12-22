#!/usr/bin/env node
/**
 * Fill a Pulse instance with generated demo traffic (sites, sessions, sources, devices,
 * countries, goals, funnels, ad cost, one recorded change). For trying the UI and taking
 * screenshots — not real data. Sources, devices and pages convert differently on purpose,
 * so the diagnosis has something to find. Takes about 5 minutes (batch rate limit).
 *
 *   node scripts/seed-demo.mjs http://127.0.0.1:4592 pk_live_yourAdminKey
 */
const [base = 'http://127.0.0.1:4592', key = process.env.PULSE_ADMIN_KEY] = process.argv.slice(2)
if (!key) {
  console.error('usage: node scripts/seed-demo.mjs <pulse-url> <admin-key>')
  process.exit(1)
}
const headers = { 'x-api-key': key, 'content-type': 'application/json' }
const api = async (path, init = {}) => {
  const r = await fetch(`${base}${path}`, { ...init, headers })
  if (r.status === 429) {
    await new Promise(res => setTimeout(res, 61_000))
    return api(path, init)
  }
  if (!r.ok) throw new Error(`${init.method || 'GET'} ${path} → ${r.status} ${await r.text()}`)
  return r.json()
}

const rnd = n => Math.floor(Math.random() * n)
const pick = a => a[rnd(a.length)]
const weighted = (pairs) => {
  let r = Math.random() * pairs.reduce((s, p) => s + p[1], 0)
  for (const [v, w] of pairs) if ((r -= w) <= 0) return v
  return pairs[0][0]
}

const SITES = [
  ['Acme Docs', 'docs.acme.dev', 1, ['/', '/guide/install', '/guide/config', '/api/reference', '/pricing', '/changelog', '/blog/launch']],
  ['Acme Shop', 'shop.acme.dev', 0.5, ['/', '/products', '/products/keyboard', '/products/mouse', '/cart', '/checkout', '/about']],
  ['Maple Blog', 'blog.maple.me', 0.3, ['/', '/posts/hello-world', '/posts/self-hosting', '/posts/analytics', '/about', '/archive']],
  ['Status Page', 'status.acme.dev', 0.15, ['/', '/history', '/incidents/42']],
  ['Landing — Beta', 'beta.acme.dev', 0.12, ['/', '/signup', '/pricing', '/faq']],
  ['Design System', 'design.acme.dev', 0.1, ['/', '/tokens', '/components/button', '/components/modal']],
  ['Community Forum', 'forum.acme.dev', 0.08, ['/', '/t/welcome', '/t/help', '/c/ideas']],
  ['Careers', 'jobs.acme.dev', 0.05, ['/', '/roles/engineer', '/roles/designer']],
  ['Newsletter', 'news.maple.me', 0.04, ['/', '/issues/12', '/subscribe']],
  ['Playground', 'play.acme.dev', 0.02, ['/', '/editor']],
]
const BROWSERS = {
  Windows: [['Chrome', 70], ['Edge', 20], ['Firefox', 10]],
  macOS: [['Chrome', 55], ['Safari', 38], ['Firefox', 7]],
  iOS: [['Safari', 80], ['Chrome', 10], ['WeChat', 10]],
  Android: [['Chrome', 70], ['Samsung', 18], ['WeChat', 12]],
  Linux: [['Chrome', 60], ['Firefox', 40]],
}
const OSES = [['Windows', 32], ['macOS', 24], ['iOS', 20], ['Android', 19], ['Linux', 5]]
const COUNTRIES = [['US', 30], ['CN', 14], ['DE', 8], ['GB', 8], ['JP', 7], ['FR', 5], ['IN', 6], ['BR', 5], ['CA', 5], ['SG', 4], ['AU', 4], ['KR', 4]]
const LANGS = [['en', 55], ['zh', 14], ['de', 8], ['ja', 7], ['fr', 5], ['pt', 4], ['ko', 4], ['hi', 3]]
// w: share of visits, c: how well it converts (1 = average), inner: chance to land on a page other than the homepage
const SOURCES = [
  { w: 12, c: 1 },
  { ref: 'https://www.google.com/', w: 24, c: 1.1, inner: 0.8 },
  { ref: 'https://duckduckgo.com/', w: 4, c: 1.1, inner: 0.8 },
  { ref: 'https://chatgpt.com/', w: 4, c: 2.4, inner: 1 },
  { ref: 'https://www.perplexity.ai/', w: 2, c: 2, inner: 1 },
  { ref: 'https://www.doubao.com/', w: 1, c: 2, inner: 1 },
  { ref: 'https://github.com/', w: 8, c: 1.2, inner: 0.3 },
  { ref: 'https://news.ycombinator.com/', w: 8, c: 0.25 },
  { ref: 'https://www.reddit.com/', w: 5, c: 0.8 },
  { ref: 'https://twitter.com/', w: 4, c: 0.8 },
  { utm: ['newsletter', 'email', 'spring-launch'], w: 6, c: 1.9 },
  { utm: ['google', 'cpc', 'brand'], w: 5, c: 1.7, cost: 14 },
  { utm: ['facebook', 'paid_social', 'summer-video'], w: 7, c: 0.2, cost: 32 },
]
const DAYS = 56
/** Days ago the demo change went live: from then on its page converts better. */
const CHANGED = 20
const now = Date.now()

for (const [name, domain, scale, paths] of SITES) {
  const { website } = await api('/v1/websites', { method: 'POST', body: JSON.stringify({ name, domain, withKeys: false }) })
  const items = []
  const known = [] // visitors who may come back, on the same device and without a source
  const [home, second, fixed] = [paths[0], paths[1], paths.includes('/pricing') ? '/pricing' : paths[2]]
  for (let d = DAYS - 1; d >= 0; d--) {
    const weekend = [0, 6].includes(new Date(now - d * 86_400_000).getDay())
    const sessions = Math.round((70 + rnd(40)) * scale * (weekend ? 0.7 : 1) * (1 + (DAYS - d) / (DAYS * 2.5)))
    for (let i = 0; i < sessions; i++) {
      const ts0 = now - d * 86_400_000 - rnd(d === 0 ? 3_600_000 * 10 : 86_400_000)
      if (ts0 > now - 2000) continue
      const back = Math.random() < 0.15 && pick(known.slice(-400))
      const src = back ? SOURCES[0] : weighted(SOURCES.map(s => [s, s.w]))
      const sessionId = `s${d}-${i}`
      const visitorId = back ? back.visitorId : `v${d}-${i}`
      const env = back ? back.env : { os: weighted(OSES), country: weighted(COUNTRIES), language: weighted(LANGS) }
      env.browser ??= weighted(BROWSERS[env.os])
      env.device ??= ['iOS', 'Android'].includes(env.os) ? 'mobile' : 'desktop'
      if (!back) known.push({ visitorId, env })
      let landing = home
      if (Math.random() < (src.inner || 0)) {
        landing = pick(paths.slice(1))
        // the last page is losing its search visitors
        if (landing === paths.at(-1) && d < DAYS / 2 && Math.random() < 0.7) continue
      }
      const query = src.utm ? `?utm_source=${src.utm[0]}&utm_medium=${src.utm[1]}&utm_campaign=${src.utm[2]}` : ''
      const chance = 0.12 * src.c * (env.device === 'mobile' ? 0.5 : 1) * (landing === fixed ? (d >= CHANGED ? 0.5 : 1.8) : 1)
      const converts = Math.random() < chance
      const views = converts ? 2 + rnd(3) : 1 + rnd(3)
      let ts = ts0
      for (let p = 0; p < views; p++) {
        const path = p === 0 ? landing : p === 1 && Math.random() < 0.4 ? second : pick(paths)
        items.push({ websiteId: website.publicId, type: 'pageview', path, url: `https://${domain}${path}${p === 0 ? query : ''}`, referrer: p === 0 ? src.ref || '' : `https://${domain}/`, visitorId, sessionId, ts, ...env })
        ts += 15_000 + rnd(120_000)
      }
      if (converts) items.push({ websiteId: website.publicId, type: 'event', name: 'signup', path: '/signup', visitorId, sessionId, ts: ts + 3000, ...env })
      if (converts && Math.random() < 0.3) items.push({ websiteId: website.publicId, type: 'event', name: 'purchase', path: '/checkout', visitorId, sessionId, ts: ts + 9000, ...env })
    }
  }
  items.sort((a, b) => a.ts - b.ts)
  for (let i = 0; i < items.length; i += 100)
    await api('/v1/collect/batch', { method: 'POST', body: JSON.stringify({ items: items.slice(i, i + 100) }) })

  // a few visitors "online now"
  const online = Array.from({ length: Math.round(scale * 6) }, (_, i) => ({ websiteId: website.publicId, type: 'pageview', path: home, visitorId: `live${i}`, sessionId: `live${i}`, ts: now - rnd(150_000) }))
  if (online.length) await api('/v1/collect/batch', { method: 'POST', body: JSON.stringify({ items: online }) })

  if (scale >= 0.3) {
    const day = d => new Date(now - d * 86_400_000).toISOString().slice(0, 10)
    for (const { utm, cost } of SOURCES.filter(x => x.cost)) {
      const records = Array.from({ length: DAYS }, (_, d) => ({ day: day(d), metrics: { spend: Math.round(cost * scale * (80 + rnd(40))) / 100 } }))
      await api('/v1/channels/ingest', { method: 'POST', body: JSON.stringify({ websiteId: website.id, channel: 'ads', sourceKey: utm.join(' / '), records }) })
    }
    await api(`/v1/websites/${website.id}/changes`, { method: 'POST', body: JSON.stringify({ title: `Rewrote the first screen of ${fixed}`, day: day(CHANGED), segment: { dim: 'landing', value: fixed } }) })
    await api(`/v1/websites/${website.id}/goals`, { method: 'POST', body: JSON.stringify({ name: 'Signup', type: 'event', value: 'signup' }) })
    await api(`/v1/websites/${website.id}/goals`, { method: 'POST', body: JSON.stringify({ name: `Visit ${fixed}`, type: 'path', value: fixed }) })
    await api(`/v1/websites/${website.id}/funnels`, {
      method: 'POST',
      body: JSON.stringify({
        name: 'Landing → Signup',
        steps: [{ type: 'path', value: home }, { type: 'path', value: second }, { type: 'event', value: 'signup' }],
      }),
    })
  }
  console.log(`${name}: ${items.length} hits`)
}
