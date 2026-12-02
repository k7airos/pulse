import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { createEvent } from 'h3'
import { describe, expect, it } from 'vitest'
import { countryOf } from '../../server/utils/enrich'
import { clientIp } from '../../server/utils/http'
import { rateLimit, rateLimitPeek } from '../../server/utils/rateLimit'
import { useIsolatedPulseEnv } from '../helpers/testEnv'

useIsolatedPulseEnv()

function makeEvent(headers: Record<string, string>, remoteAddress = '10.0.0.5') {
  const socket = new Socket()
  Object.defineProperty(socket, 'remoteAddress', { value: remoteAddress })
  const req = new IncomingMessage(socket)
  req.headers = headers
  const res = new ServerResponse(req)
  return createEvent(req, res)
}

describe('SEC-04: Proxy IP priority, rate-limit FIFO eviction, and GeoIP gating', () => {
  it('prefers rightmost X-Forwarded-For hop over spoofed X-Real-IP when PULSE_TRUST_PROXY=1', () => {
    process.env.PULSE_TRUST_PROXY = '1'
    const ev = makeEvent({
      'x-real-ip': '198.51.100.99',
      'x-forwarded-for': '203.0.113.1, 198.51.100.42',
    })
    expect(clientIp(ev)).toBe('198.51.100.42')
  })

  it('falls back to X-Real-IP when XFF is missing and PULSE_TRUST_PROXY=1', () => {
    process.env.PULSE_TRUST_PROXY = '1'
    const ev = makeEvent({ 'x-real-ip': '198.51.100.77' })
    expect(clientIp(ev)).toBe('198.51.100.77')
  })

  it('ignores spoofed XFF, X-Real-IP, and CDN country headers when PULSE_TRUST_PROXY is disabled', () => {
    delete process.env.PULSE_TRUST_PROXY
    const ev = makeEvent({
      'x-real-ip': '1.2.3.4',
      'x-forwarded-for': '5.6.7.8, 9.9.9.9',
    }, '127.0.0.9')
    expect(clientIp(ev)).toBe('127.0.0.9')

    // 8.8.8.8 is US in geoip-country; spoofed cf-ipcountry=KP must be ignored when untrusted
    expect(countryOf({ 'cf-ipcountry': 'KP' }, '8.8.8.8')).toBe('US')
    expect(countryOf({ 'cf-ipcountry': 'KP', 'x-vercel-ip-country': 'DE' }, '127.0.0.1')).toBeNull()

    process.env.PULSE_TRUST_PROXY = '1'
    expect(countryOf({ 'cf-ipcountry': 'DE' }, '8.8.8.8')).toBe('DE')
  })

  it('evicts oldest 10% entries in sweep without wiping recent active lockouts', () => {
    // Exhaust an active lockout first
    const targetKey = 'authfail:victim'
    expect(rateLimit(targetKey, 2, 60_000)).toBe(true)
    expect(rateLimit(targetKey, 2, 60_000)).toBe(true)
    expect(rateLimit(targetKey, 2, 60_000)).toBe(false)
    expect(rateLimitPeek(targetKey)).toBe(false)

    // Fill 50,000+ buckets so sweep() triggers MAX_BUCKETS eviction
    for (let i = 0; i < 50_005; i++) {
      rateLimit(`spoof:${i}`, 5, 60_000)
    }

    // Re-trigger targetKey or recent buckets: notice victim was inserted before spoof:0..49999,
    // so let's verify a recent lockout inserted after filling 49,990 buckets survives eviction!
    const recentKey = 'authfail:recent-attacker'
    expect(rateLimit(recentKey, 1, 60_000)).toBe(true)
    expect(rateLimit(recentKey, 1, 60_000)).toBe(false)
    for (let i = 50_005; i < 55_010; i++) {
      rateLimit(`spoof:${i}`, 5, 60_000)
    }
    // Recent lockout must STILL be locked out (not wiped by buckets.clear())
    expect(rateLimitPeek(recentKey)).toBe(false)
    // And oldest entries were evicted rather than wiping all buckets
    expect(rateLimitPeek('spoof:0')).toBe(true)
  })
})
