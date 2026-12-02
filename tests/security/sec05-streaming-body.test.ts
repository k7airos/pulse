import { IncomingMessage, ServerResponse, request as httpRequest } from 'node:http'
import { PassThrough } from 'node:stream'
import { createEvent } from 'h3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApiKey } from '../../server/utils/auth/apiKey'
import { readJsonBody } from '../../server/utils/http'
import { startTestServer, type TestServer, useIsolatedPulseEnv } from '../helpers/testEnv'
import { websites } from '../../server/database/schema'
import { useDb } from '../../server/utils/db'
import { newId, newPublicId } from '../../server/utils/ids'

useIsolatedPulseEnv()

function makeStreamEvent(headers: Record<string, string> = {}) {
  const stream = new PassThrough() as unknown as IncomingMessage
  stream.headers = headers
  const res = new ServerResponse(stream)
  const event = createEvent(stream, res)
  return { event, stream: stream as unknown as PassThrough }
}

describe('SEC-05: Streaming readJsonBody size cap & early abort', () => {
  let srv: TestServer

  beforeAll(async () => {
    srv = await startTestServer()
  })

  afterAll(async () => {
    await srv.close()
  })

  it('aborts and pauses stream immediately with 413 when chunked stream exceeds maxBytes', async () => {
    const { event, stream } = makeStreamEvent({ 'transfer-encoding': 'chunked' })

    const p = readJsonBody(event, 100)
    stream.write(Buffer.alloc(60, 'a'))
    stream.write(Buffer.alloc(60, 'b')) // exceeds 100 bytes without Content-Length

    await expect(p).rejects.toMatchObject({ statusCode: 413 })
    expect(stream.isPaused()).toBe(true)
  })

  it('rejects empty body with 400 and invalid JSON / invalid UTF-8 with 400', async () => {
    const { event: e1, stream: s1 } = makeStreamEvent()
    s1.end()
    await expect(readJsonBody(e1, 1024)).rejects.toMatchObject({ statusCode: 400, statusMessage: 'Empty body' })

    const { event: e2, stream: s2 } = makeStreamEvent()
    s2.end('{bad json')
    await expect(readJsonBody(e2, 1024)).rejects.toMatchObject({ statusCode: 400, statusMessage: 'Invalid JSON body' })

    const { event: e3, stream: s3 } = makeStreamEvent()
    s3.end(Buffer.from([0xFF, 0xFE, 0xFD]))
    await expect(readJsonBody(e3, 1024)).rejects.toMatchObject({ statusCode: 400, statusMessage: 'Invalid JSON body' })
  })

  it('parses valid JSON within limit over real HTTP chunked transfer and aborts oversized chunked HTTP POST with 413', async () => {
    const db = useDb()
    const siteId = newId('site')
    const publicId = newPublicId()
    await db.insert(websites).values({
      id: siteId,
      name: 'Stream Site',
      domain: null,
      publicId,
      createdAt: Date.now(),
    })

    const url = new URL(`${srv.baseUrl}/v1/collect`)
    const okRes = await new Promise<{ status: number }>((resolve, reject) => {
      const req = httpRequest({
        hostname: url.hostname,
        port: Number(url.port),
        path: url.pathname,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
      }, (res) => {
        res.resume()
        res.on('end', () => resolve({ status: res.statusCode || 0 }))
      })
      req.on('error', reject)
      req.write(JSON.stringify({ websiteId: publicId, type: 'pageview', path: '/ok' }))
      req.end()
    })
    expect(okRes.status).toBe(202)

    const bigRes = await new Promise<{ status: number, body: string }>((resolve, reject) => {
      const req = httpRequest({
        hostname: url.hostname,
        port: Number(url.port),
        path: url.pathname,
        method: 'POST',
        headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
      }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') }))
      })
      req.on('error', reject)
      req.write('{"websiteId":"')
      req.write('x'.repeat(20 * 1024))
      req.end('"}')
    })
    expect(bigRes.status).toBe(413)
    expect(bigRes.body).toContain('413')
  })

  it('returns 413 without EPIPE/ECONNRESET on synchronous 640KB-2MB bursts across collect, webhook, and import', async () => {
    const adminKey = (await createApiKey({ websiteId: null, name: 'admin', scopes: ['admin', 'read', 'collect'] })).key
    const url = new URL(`${srv.baseUrl}/v1/collect`)

    // (a) node:http 2MB (64 x 32KB) synchronous tight write loop to /v1/collect (maxBytes=16KB)
    const burst2Mb = await new Promise<{ status: number, body: string }>((resolve, reject) => {
      const req = httpRequest({
        hostname: url.hostname,
        port: Number(url.port),
        path: url.pathname,
        method: 'POST',
        headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
      }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') }))
      })
      req.on('error', reject)
      const chunk32Kb = Buffer.alloc(32 * 1024, 'x')
      for (let i = 0; i < 64; i++)
        req.write(chunk32Kb)
      req.end()
    })
    expect(burst2Mb.status).toBe(413)
    expect(burst2Mb.body).toContain('413')

    // (b) fetch(ReadableStream) 640KB synchronous enqueue (20 x 32KB) to /v1/channels/webhook/appstore (maxBytes=512KB)
    const stream640Kb = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunk = new Uint8Array(32 * 1024).fill(97)
        for (let i = 0; i < 20; i++)
          controller.enqueue(chunk)
        controller.close()
      },
    })
    const whRes = await fetch(`${srv.baseUrl}/v1/channels/webhook/appstore`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: stream640Kb,
      duplex: 'half',
    } as RequestInit)
    expect(whRes.status).toBe(413)

    // (c) fetch(string) >1MB to /v1/channels/import (await requireAuth before readJsonBody, maxBytes=1MB)
    const csvRows = ['day,downloads,impressions']
    for (let i = 0; i < 65_000; i++)
      csvRows.push(`2026-11-20,${i},${i * 2}`)
    const hugeBody = JSON.stringify({
      format: 'csv',
      channel: 'appstore',
      data: csvRows.join('\n'),
    })
    expect(Buffer.byteLength(hugeBody)).toBeGreaterThan(1024 * 1024)

    const impRes = await fetch(`${srv.baseUrl}/v1/channels/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': adminKey },
      body: hugeBody,
    })
    expect(impRes.status).toBe(413)

    // (d) slow 5MB ReadableStream still aborts early with 413 without hanging or buffering
    let pulled = 0
    const slow5Mb = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (pulled >= 5 * 1024 * 1024) {
          controller.close()
          return
        }
        await new Promise(r => setTimeout(r, 2))
        const part = new Uint8Array(16 * 1024).fill(98)
        pulled += part.byteLength
        controller.enqueue(part)
      },
    })
    const slowRes = await fetch(`${srv.baseUrl}/v1/collect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: slow5Mb,
      duplex: 'half',
    } as RequestInit)
    expect(slowRes.status).toBe(413)
    expect(pulled).toBeLessThan(512 * 1024)
  })
})
