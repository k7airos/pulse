import { readdirSync } from 'node:fs'
import { createServer, request as httpRequest, type Server } from 'node:http'
import { join, relative, sep } from 'node:path'
import { createApp, createRouter, toNodeListener } from 'h3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import openapiRoute from '../../server/routes/v1/openapi.json.get'
import { getOpenApiDocument } from '../../server/utils/openapiDoc'
import { FILTER_KEYS } from '../../server/utils/store/filters'
import { PULSE_VERSION } from '../../server/utils/version'

const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/
const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head'] as const

interface DiscoveredRoute {
  path: string
  methods: string[]
  file: string
}

function walkRouteFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory())
      out.push(...walkRouteFiles(full))
    else if (entry.isFile() && entry.name.endsWith('.ts'))
      out.push(full)
  }
  return out.sort()
}

function fileToRoute(routesRoot: string, file: string): DiscoveredRoute {
  const rel = relative(routesRoot, file).split(sep).join('/')
  const noExt = rel.replace(/\.ts$/, '')
  const methodMatch = noExt.match(/\.(get|post|put|patch|delete)$/)
  const methods = methodMatch ? [methodMatch[1]!] : (noExt === 'mcp' ? ['get', 'post', 'delete'] : ['get'])
  const rawPath = methodMatch ? noExt.slice(0, -methodMatch[0].length) : noExt
  const cleanSegments = rawPath
    .split('/')
    .filter(seg => seg !== 'index' && seg !== '')
    .map(seg => seg.replace(/^\[([^\]]+)\]$/, '{$1}'))
  return {
    path: `/v1/${cleanSegments.join('/')}`,
    methods,
    file: rel,
  }
}

function resolveRef(doc: Record<string, any>, ref: string): unknown {
  if (!ref.startsWith('#/'))
    return undefined
  const parts = ref.slice(2).split('/')
  let cur: unknown = doc
  for (const part of parts) {
    if (!cur || typeof cur !== 'object' || !(part in (cur as Record<string, unknown>)))
      return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return cur
}

function walkStrings(value: unknown, trail: string, out: Array<{ trail: string; value: string }>) {
  if (typeof value === 'string') {
    out.push({ trail, value })
  }
  else if (Array.isArray(value)) {
    value.forEach((item, idx) => walkStrings(item, `${trail}[${idx}]`, out))
  }
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value))
      walkStrings(v, `${trail}.${k}`, out)
  }
}

function walkObjects(value: unknown, trail: string, visitor: (obj: Record<string, unknown>, trail: string) => void) {
  if (Array.isArray(value)) {
    value.forEach((item, idx) => walkObjects(item, `${trail}[${idx}]`, visitor))
  }
  else if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    visitor(obj, trail)
    for (const [k, v] of Object.entries(obj))
      walkObjects(v, `${trail}.${k}`, visitor)
  }
}

describe('F20: OpenAPI 3.0.3 Spec Parity & Translation', () => {
  let server: Server
  let port: number

  beforeAll(async () => {
    const app = createApp()
    const router = createRouter()
    router.get('/v1/openapi.json', openapiRoute)
    app.use(router)
    server = createServer(toNodeListener(app))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
    port = (server.address() as { port: number }).port
  })

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()))
  })

  it('has 100% bijective route coverage between server/routes/v1/** and OpenAPI paths in zh & en', () => {
    const routesRoot = join(process.cwd(), 'server/routes/v1')
    const files = walkRouteFiles(routesRoot)
    const expectedOps = new Set<string>()
    for (const f of files) {
      const r = fileToRoute(routesRoot, f)
      for (const m of r.methods)
        expectedOps.add(`${m.toUpperCase()} ${r.path}`)
    }

    for (const lang of ['zh', 'en'] as const) {
      const doc = getOpenApiDocument('https://pulse.example', lang) as Record<string, any>
      const docOps = new Set<string>()
      for (const [path, pathItem] of Object.entries(doc.paths as Record<string, Record<string, unknown>>)) {
        for (const method of Object.keys(pathItem)) {
          if (HTTP_METHODS.includes(method as (typeof HTTP_METHODS)[number]))
            docOps.add(`${method.toUpperCase()} ${path}`)
        }
      }

      const missingFromDoc = [...expectedOps].filter(op => !docOps.has(op))
      const extraInDoc = [...docOps].filter(op => !expectedOps.has(op))
      expect(missingFromDoc).toEqual([])
      expect(extraInDoc).toEqual([])
      expect(docOps.size).toBe(68)
    }
  })

  it('maintains identical structural parity between zh and en and leaks zero CJK in ?lang=en', () => {
    const zh = getOpenApiDocument('https://pulse.example', 'zh') as Record<string, any>
    const en = getOpenApiDocument('https://pulse.example', 'en') as Record<string, any>

    expect(Object.keys(en.paths)).toEqual(Object.keys(zh.paths))
    expect(Object.keys(en.components.securitySchemes)).toEqual(Object.keys(zh.components.securitySchemes))
    expect(en.security).toEqual(zh.security)

    for (const path of Object.keys(zh.paths)) {
      const zhItem = zh.paths[path] as Record<string, any>
      const enItem = en.paths[path] as Record<string, any>
      expect(Object.keys(enItem)).toEqual(Object.keys(zhItem))
      for (const method of Object.keys(zhItem)) {
        const zhParams = (zhItem[method].parameters || []).map((p: any) => `${p.in}:${p.name}`)
        const enParams = (enItem[method].parameters || []).map((p: any) => `${p.in}:${p.name}`)
        expect(enParams).toEqual(zhParams)
        expect(Object.keys(enItem[method].responses || {})).toEqual(Object.keys(zhItem[method].responses || {}))
        expect(enItem[method].security).toEqual(zhItem[method].security)
      }
    }

    const strings: Array<{ trail: string; value: string }> = []
    walkStrings(en, 'en', strings)
    const cjkLeaks = strings.filter(s => CJK_RE.test(s.value))
    expect(cjkLeaks).toEqual([])
  })

  it('satisfies OpenAPI 3.0.3 validity, security/CSRF invariants, and updated analytical query parameters', () => {
    const doc = getOpenApiDocument('https://pulse.example', 'zh') as Record<string, any>
    expect(doc.openapi).toBe('3.0.3')
    expect(doc.info.version).toBe(PULSE_VERSION)
    expect(doc.servers).toEqual([{ url: 'https://pulse.example', description: 'Current host' }])

    // Security schemes
    expect(doc.components.securitySchemes.ApiKeyAuth).toMatchObject({ type: 'apiKey', in: 'header', name: 'x-api-key' })
    expect(doc.components.securitySchemes.BearerAuth).toMatchObject({ type: 'http', scheme: 'bearer' })
    expect(doc.components.securitySchemes.CookieAuth).toMatchObject({ type: 'apiKey', in: 'cookie', name: 'pulse_session' })
    expect(doc.components.securitySchemes.CsrfToken).toMatchObject({ type: 'apiKey', in: 'header', name: 'x-csrf-token' })
    expect(doc.components.securitySchemes.WebhookSignature).toMatchObject({ type: 'apiKey', in: 'header', name: 'x-pulse-signature' })

    // Path parameters, $refs, and no array schema.type
    for (const [path, pathItem] of Object.entries(doc.paths as Record<string, Record<string, any>>)) {
      const pathVarNames = [...path.matchAll(/\{([^}]+)\}/g)].map(m => m[1]!)
      for (const [method, op] of Object.entries(pathItem)) {
        if (!HTTP_METHODS.includes(method as (typeof HTTP_METHODS)[number]))
          continue
        const params = (op.parameters || []) as Array<Record<string, any>>
        for (const pv of pathVarNames) {
          const found = params.find(p => p.in === 'path' && p.name === pv)
          expect(found, `${method.toUpperCase()} ${path} missing path param ${pv}`).toBeDefined()
          expect(found?.required).toBe(true)
        }

        // Security invariants
        const opSecurity = (op.security ?? doc.security) as Array<Record<string, unknown>>
        if (['post', 'patch', 'put', 'delete'].includes(method)) {
          for (const secReq of opSecurity) {
            if ('CookieAuth' in secReq)
              expect('CsrfToken' in secReq, `${method.toUpperCase()} ${path} pairs CookieAuth with CsrfToken`).toBe(true)
          }
        }
      }
    }

    walkObjects(doc, 'doc', (obj, trail) => {
      if (typeof obj.$ref === 'string') {
        expect(resolveRef(doc, obj.$ref), `Unresolved $ref at ${trail}: ${obj.$ref}`).toBeDefined()
      }
      if ('type' in obj && trail.includes('schema')) {
        expect(Array.isArray(obj.type), `Invalid array schema.type at ${trail}; use nullable: true`).toBe(false)
      }
    })

    // Specific security checks
    expect(doc.paths['/v1/collect/batch'].post.security).toEqual([
      { ApiKeyAuth: [] },
      { BearerAuth: [] },
    ])
    for (const pub of [
      ['get', '/v1/health'],
      ['get', '/v1/openapi.json'],
      ['post', '/v1/collect'],
      ['get', '/v1/auth/status'],
      ['post', '/v1/auth/setup'],
      ['post', '/v1/auth/login'],
      ['get', '/v1/share/{shareId}/report'],
      ['get', '/v1/share/{shareId}/breakdown'],
      ['get', '/v1/share/{shareId}/funnels'],
    ] as const) {
      expect(doc.paths[pub[1]][pub[0]].security).toEqual([])
    }

    // Updated M1/M2 query parameters on existing routes
    const paramNames = (path: string, method = 'get') =>
      ((doc.paths[path][method].parameters || []) as Array<{ name: string }>).map(p => p.name)

    expect(paramNames('/v1/openapi.json')).toContain('lang')
    expect(paramNames('/v1/overview')).toContain('websiteId')
    for (const p of [
      '/v1/websites/{id}/timeseries',
      '/v1/websites/{id}/stats',
      '/v1/websites/{id}/metrics',
      '/v1/websites/{id}/report',
      '/v1/websites/{id}/breakdown',
      '/v1/websites/{id}/goals',
      '/v1/websites/{id}/funnels',
      '/v1/share/{shareId}/report',
    ]) {
      const names = paramNames(p)
      expect(names).toEqual(expect.arrayContaining(['days', 'range', 'startDay', 'endDay', 'utm_term', 'utm_content']))
    }
    expect(paramNames('/v1/websites/{id}/funnels')).toContain('groupBy')

    const metricsTypeParam = doc.paths['/v1/websites/{id}/metrics'].get.parameters.find((p: any) => p.name === 'type')
    expect(metricsTypeParam.schema.enum).toEqual([...FILTER_KEYS])

    const breakdownByParam = doc.paths['/v1/websites/{id}/breakdown'].get.parameters.find((p: any) => p.name === 'by')
    expect(breakdownByParam.schema.enum).toEqual([...FILTER_KEYS])
  })

  it('respects all app/pages/docs.vue rendering compatibility rules', () => {
    const doc = getOpenApiDocument('https://pulse.example', 'zh') as Record<string, any>
    const tagNames = new Set((doc.tags as Array<{ name: string }>).map(t => t.name))

    for (const [path, pathItem] of Object.entries(doc.paths as Record<string, Record<string, any>>)) {
      expect(pathItem.parameters, `PathItem ${path} must not define parameters`).toBeUndefined()
      for (const [method, op] of Object.entries(pathItem)) {
        if (!HTTP_METHODS.includes(method as (typeof HTTP_METHODS)[number]))
          continue
        expect(op.tags?.[0]).toBeTruthy()
        expect(tagNames.has(op.tags[0]), `Tag ${op.tags[0]} on ${method} ${path} missing from doc.tags`).toBe(true)
        for (const p of (op.parameters || []) as Array<Record<string, any>>) {
          expect(p.$ref, `Parameter ${p.name} on ${method} ${path} must not use $ref`).toBeUndefined()
          expect(p.schema?.$ref, `Parameter schema ${p.name} on ${method} ${path} must be inline`).toBeUndefined()
          expect(typeof p.schema?.type).toBe('string')
        }
      }
    }
  })

  it('serves /v1/openapi.json over HTTP honoring Host, X-Forwarded-Proto, and ?lang=en', async () => {
    const requestSpec = (path: string) => new Promise<{ status: number; body: Record<string, any> }>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path,
          method: 'GET',
          headers: {
            'Host': 'analytics.example.org',
            'X-Forwarded-Proto': 'https',
          },
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', c => chunks.push(Buffer.from(c)))
          res.on('end', () => {
            resolve({
              status: res.statusCode || 0,
              body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
            })
          })
        },
      )
      req.on('error', reject)
      req.end()
    })

    const zhRes = await requestSpec('/v1/openapi.json')
    expect(zhRes.status).toBe(200)
    expect(zhRes.body.servers).toEqual([{ url: 'https://analytics.example.org', description: 'Current host' }])
    expect(zhRes.body.paths['/v1/mcp']).toBeDefined()

    const enRes = await requestSpec('/v1/openapi.json?lang=en')
    expect(enRes.status).toBe(200)
    expect(enRes.body.servers).toEqual([{ url: 'https://analytics.example.org', description: 'Current host' }])
    expect(CJK_RE.test(JSON.stringify(enRes.body))).toBe(false)
  })

  it('Tier 5: matches POST /v1/voc batch schema, string Experiment variants, and stateless GET/DELETE /v1/mcp responses', () => {
    for (const lang of ['zh', 'en'] as const) {
      const doc = getOpenApiDocument('https://pulse.example', lang) as Record<string, any>

      // 1. POST /v1/voc accepts both VocItemInput and { websiteId?, items: VocItemInput[] }
      const vocReqSchema = doc.paths['/v1/voc'].post.requestBody.content['application/json'].schema
      expect(Array.isArray(vocReqSchema.oneOf)).toBe(true)
      expect(vocReqSchema.oneOf).toEqual(expect.arrayContaining([
        { $ref: '#/components/schemas/VocItemInput' },
        expect.objectContaining({
          type: 'object',
          required: ['items'],
          properties: expect.objectContaining({
            items: expect.objectContaining({
              type: 'array',
              items: { $ref: '#/components/schemas/VocItemInput' },
            }),
          }),
        }),
      ]))

      // 2. ExperimentCreateBody.variants accepts both string keys and variant objects
      const variantItems = doc.components.schemas.ExperimentCreateBody.properties.variants.items
      expect(Array.isArray(variantItems.oneOf)).toBe(true)
      expect(variantItems.oneOf).toEqual(expect.arrayContaining([
        { type: 'string' },
        expect.objectContaining({ type: 'object', required: ['key'] }),
      ]))

      // 3. GET /v1/mcp documents 200, 401, 403, 406 (not 405); DELETE /v1/mcp documents 200, 401, 403 (not 405)
      const mcpGetCodes = Object.keys(doc.paths['/v1/mcp'].get.responses).sort()
      expect(mcpGetCodes).toEqual(['200', '401', '403', '406'])
      const mcpDeleteCodes = Object.keys(doc.paths['/v1/mcp'].delete.responses).sort()
      expect(mcpDeleteCodes).toEqual(['200', '401', '403'])
    }
  })
})
