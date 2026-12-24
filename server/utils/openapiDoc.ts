import { openApiEn } from './openapiDoc.en'
import { FILTER_KEYS } from './store/filters'
import { FUNNEL_GROUP_BY } from './store/funnels'
import { EXTERNAL_CHANNELS } from './store/channels'
import { VOC_CATEGORIES, VOC_PRIORITIES, VOC_SENTIMENTS, VOC_SOURCES, VOC_STATUSES } from './store/voc'
import { PULSE_VERSION } from './version'

/** Canonical OpenAPI 3 document for Pulse (Chinese source text; `lang=en` swaps in English). */
export function getOpenApiDocument(baseUrl = '/', lang: 'zh' | 'en' = 'zh') {
  const doc = buildDocument(baseUrl)
  return lang === 'en' ? translate(doc) : doc
}

/** Deep-replace every string that has an English entry; anything else is left untouched. */
function translate<T>(value: T): T {
  if (typeof value === 'string')
    return (openApiEn[value] ?? value) as T
  if (Array.isArray(value))
    return value.map(translate) as T
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, translate(v)])) as T
  return value
}

const CHANNEL_VALUES = ['direct', 'organic_search', 'ai', 'social', 'referral', 'email', 'paid', 'campaign'] as const
const DEVICE_VALUES = ['desktop', 'mobile', 'tablet'] as const

const cookieMutationSecurity = [
  { ApiKeyAuth: [] },
  { BearerAuth: [] },
  { CookieAuth: [], CsrfToken: [] },
]

const apiKeyOnlySecurity = [
  { ApiKeyAuth: [] },
  { BearerAuth: [] },
]

const webhookSecurity = [
  { WebhookSignature: [] },
  { ApiKeyAuth: [] },
  { BearerAuth: [] },
  { CookieAuth: [], CsrfToken: [] },
]

function pathParam(name: string, description?: string) {
  return {
    name,
    in: 'path',
    required: true,
    schema: { type: 'string' },
    ...(description ? { description } : {}),
  }
}

function rangeQueryParams() {
  return [
    { name: 'days', in: 'query', schema: { type: 'integer' }, description: '最近 N 个自然日（站点时区），优先于 startAt/endAt' },
    { name: 'range', in: 'query', schema: { type: 'string', enum: ['7d', '14d', '30d', '90d'] }, description: '快捷时间窗（如 7d / 14d / 30d / 90d）' },
    { name: 'startDay', in: 'query', schema: { type: 'string' }, description: 'YYYY-MM-DD（站点时区），与 endDay 一起使用' },
    { name: 'endDay', in: 'query', schema: { type: 'string' }, description: 'YYYY-MM-DD（站点时区），与 startDay 一起使用' },
    { name: 'startAt', in: 'query', schema: { type: 'integer' }, description: '起始毫秒时间戳' },
    { name: 'endAt', in: 'query', schema: { type: 'integer' }, description: '结束毫秒时间戳' },
  ]
}

function filterQueryParams() {
  return [
    { name: 'path', in: 'query', schema: { type: 'string' }, description: '筛选：页面路径（结尾 * 表示前缀）' },
    { name: 'referrer', in: 'query', schema: { type: 'string' }, description: '筛选：来源主机' },
    { name: 'channel', in: 'query', schema: { type: 'string', enum: [...CHANNEL_VALUES] } },
    { name: 'utm_source', in: 'query', schema: { type: 'string' } },
    { name: 'utm_medium', in: 'query', schema: { type: 'string' } },
    { name: 'utm_campaign', in: 'query', schema: { type: 'string' } },
    { name: 'utm_term', in: 'query', schema: { type: 'string' } },
    { name: 'utm_content', in: 'query', schema: { type: 'string' } },
    { name: 'country', in: 'query', schema: { type: 'string' }, description: 'ISO 3166-1 alpha-2' },
    { name: 'browser', in: 'query', schema: { type: 'string' } },
    { name: 'os', in: 'query', schema: { type: 'string' } },
    { name: 'device', in: 'query', schema: { type: 'string', enum: [...DEVICE_VALUES] } },
    { name: 'language', in: 'query', schema: { type: 'string' } },
    { name: 'event', in: 'query', schema: { type: 'string' }, description: '筛选：事件名' },
  ]
}

function reportQueryParams(idParam: ReturnType<typeof pathParam>) {
  return [
    idParam,
    { name: 'compare', in: 'query', schema: { type: 'string', enum: ['prev', 'year'] } },
    ...rangeQueryParams(),
    ...filterQueryParams(),
  ]
}

function breakdownQueryParams(idParam: ReturnType<typeof pathParam>) {
  return [
    idParam,
    { name: 'by', in: 'query', required: true, schema: { type: 'string', enum: [...FILTER_KEYS] } },
    { name: 'limit', in: 'query', schema: { type: 'integer' } },
    ...rangeQueryParams(),
    ...filterQueryParams(),
  ]
}

function funnelsQueryParams(idParam: ReturnType<typeof pathParam>) {
  return [
    idParam,
    ...rangeQueryParams(),
    { name: 'groupBy', in: 'query', schema: { type: 'string', enum: [...FUNNEL_GROUP_BY] }, description: '可选分组维度' },
    ...filterQueryParams(),
  ]
}

function buildDocument(baseUrl: string) {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Pulse Analytics API',
      version: PULSE_VERSION,
      description:
        '安全加固、Agent 优先的产品流量分析与增长营销平台。支持 API Key（x-api-key / Bearer）、跨设备管理员会话 Cookie（需配对 x-csrf-token）、外部渠道接入、实验归因、VOC 反馈与标准 MCP 协议。',
    },
    servers: [{ url: baseUrl, description: 'Current host' }],
    tags: [
      { name: 'System', description: '健康检查与文档' },
      { name: 'Auth', description: '跨设备单管理员登录、会话与密码管理' },
      { name: 'Collect', description: '上报 pageview / event' },
      { name: 'Websites', description: '站点管理与查询' },
      { name: 'Reports', description: '报表、留存、归因、排行、目标与漏斗' },
      { name: 'Channels', description: '外部渠道连接器、数据接入与 Webhook' },
      { name: 'Cockpit', description: '统一产品增长驾驶舱' },
      { name: 'Experiments', description: 'A/B 与营销实验管理及效果检验' },
      { name: 'VOC', description: '社群与用户之声（VOC）反馈追踪' },
      { name: 'Share', description: '只读分享链接' },
      { name: 'Keys', description: 'API Key 管理' },
      { name: 'MCP', description: 'Agent 优先的 Streamable HTTP MCP 服务端点' },
    ],
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'x-api-key',
          description: 'API Key 请求头（支持 collect / read / admin 作用域）',
        },
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Authorization: Bearer <api_key>',
        },
        CookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: 'pulse_session',
          description: '跨设备管理员会话 HttpOnly Cookie（变更请求必须同时提供 CsrfToken）',
        },
        CsrfToken: {
          type: 'apiKey',
          in: 'header',
          name: 'x-csrf-token',
          description: '使用 CookieAuth 发起 POST / PATCH / DELETE 时必须携带的 CSRF Token',
        },
        WebhookSignature: {
          type: 'apiKey',
          in: 'header',
          name: 'x-pulse-signature',
          description: 'HMAC-SHA256 Webhook 签名请求头（也兼容 x-hub-signature-256: sha256=...）',
        },
      },
      schemas: {
        CollectBody: {
          type: 'object',
          required: ['websiteId', 'type'],
          properties: {
            websiteId: { type: 'string', description: '站点 publicId（ws_…）' },
            type: { type: 'string', enum: ['pageview', 'event'] },
            name: { type: 'string', nullable: true, description: 'event 名称' },
            path: { type: 'string', nullable: true },
            url: { type: 'string', nullable: true },
            referrer: { type: 'string', nullable: true },
            props: { type: 'object', additionalProperties: true, nullable: true },
            sessionId: { type: 'string', nullable: true },
            visitorId: { type: 'string', nullable: true },
            ts: { type: 'number', nullable: true },
            language: { type: 'string', nullable: true, description: '浏览器语言' },
            country: { type: 'string', nullable: true, description: '两位国家代码（需可信 API Key）' },
            browser: { type: 'string', nullable: true, description: '浏览器名称（需可信 API Key）' },
            os: { type: 'string', nullable: true, description: '操作系统（需可信 API Key）' },
            device: { type: 'string', enum: [...DEVICE_VALUES], nullable: true, description: '设备类型（需可信 API Key）' },
          },
        },
        ErrorResponse: {
          type: 'object',
          properties: {
            statusCode: { type: 'integer' },
            statusMessage: { type: 'string' },
            message: { type: 'string' },
          },
        },
        AuthSetupBody: {
          type: 'object',
          required: ['username', 'password'],
          properties: {
            username: { type: 'string' },
            email: { type: 'string', nullable: true },
            password: { type: 'string', description: '至少 12 位字符' },
            bootstrapKey: { type: 'string', description: '初始化引导全局 admin Key（PULSE_ALLOW_OPEN_SETUP=1 时可省略）' },
          },
        },
        AuthLoginBody: {
          type: 'object',
          required: ['identifier', 'password'],
          properties: {
            identifier: { type: 'string', description: '用户名或邮箱' },
            password: { type: 'string' },
            rememberMe: { type: 'boolean' },
          },
        },
        AuthPasswordBody: {
          type: 'object',
          required: ['currentPassword', 'newPassword'],
          properties: {
            currentPassword: { type: 'string' },
            newPassword: { type: 'string', description: '至少 12 位字符' },
          },
        },
        ConnectorBody: {
          type: 'object',
          required: ['channel', 'name'],
          properties: {
            websiteId: { type: 'string', nullable: true },
            channel: { type: 'string', enum: [...EXTERNAL_CHANNELS] },
            name: { type: 'string' },
            sourceKey: { type: 'string' },
            lagDays: { type: 'integer' },
            webhookSecret: { type: 'string', nullable: true },
            config: { type: 'object', additionalProperties: true },
            enabled: { type: 'boolean' },
          },
        },
        ChannelIngestBody: {
          type: 'object',
          required: ['channel'],
          properties: {
            websiteId: { type: 'string', nullable: true },
            channel: { type: 'string', enum: [...EXTERNAL_CHANNELS] },
            sourceKey: { type: 'string' },
            mode: { type: 'string', enum: ['daily', 'snapshot'] },
            day: { type: 'string' },
            lagDays: { type: 'integer' },
            metrics: { type: 'object', additionalProperties: true },
            dimensions: { type: 'object', additionalProperties: true },
            records: { type: 'array', items: { type: 'object', additionalProperties: true } },
            snapshot: { type: 'object', additionalProperties: true },
          },
        },
        ChannelImportBody: {
          type: 'object',
          required: ['channel', 'format', 'data'],
          properties: {
            websiteId: { type: 'string', nullable: true },
            channel: { type: 'string', enum: [...EXTERNAL_CHANNELS] },
            sourceKey: { type: 'string' },
            lagDays: { type: 'integer' },
            format: { type: 'string', enum: ['json', 'csv'] },
            data: { description: 'CSV 字符串或 JSON 记录数组' },
          },
        },
        ExperimentCreateBody: {
          type: 'object',
          required: ['name', 'variants'],
          properties: {
            websiteId: { type: 'string', nullable: true },
            name: { type: 'string' },
            hypothesis: { type: 'string', nullable: true },
            channel: { type: 'string' },
            status: { type: 'string', enum: ['draft', 'running', 'paused', 'completed'] },
            controlVariant: { type: 'string' },
            variants: {
              type: 'array',
              minItems: 2,
              maxItems: 16,
              items: {
                oneOf: [
                  { type: 'string' },
                  {
                    type: 'object',
                    required: ['key'],
                    properties: {
                      key: { type: 'string' },
                      label: { type: 'string' },
                      description: { type: 'string' },
                    },
                  },
                ],
              },
            },
            targetMetric: { type: 'string' },
            goalId: { type: 'string', nullable: true },
            goalType: { type: 'string', enum: ['path', 'event'], nullable: true },
            goalValue: { type: 'string', nullable: true },
            startDay: { type: 'string', nullable: true },
            endDay: { type: 'string', nullable: true },
          },
        },
        VocItemInput: {
          type: 'object',
          required: ['source', 'content'],
          properties: {
            websiteId: { type: 'string', nullable: true },
            externalId: { type: 'string', nullable: true },
            source: { type: 'string', enum: [...VOC_SOURCES] },
            author: { type: 'string', nullable: true },
            title: { type: 'string', nullable: true },
            content: { type: 'string' },
            url: { type: 'string', nullable: true },
            sentiment: { type: 'string', enum: [...VOC_SENTIMENTS] },
            category: { type: 'string', enum: [...VOC_CATEGORIES] },
            priority: { type: 'string', enum: [...VOC_PRIORITIES] },
            status: { type: 'string', enum: [...VOC_STATUSES] },
            tags: { type: 'array', items: { type: 'string' } },
            day: { type: 'string' },
            createdAt: { type: 'number' },
          },
        },
      },
    },
    security: [{ ApiKeyAuth: [] }, { BearerAuth: [] }, { CookieAuth: [] }],
    paths: {
      '/v1/health': {
        get: {
          tags: ['System'],
          summary: 'Health check',
          description: '无需鉴权。仅返回服务状态、版本、时区与时间戳。',
          security: [],
          responses: {
            200: {
              description: 'OK',
              content: {
                'application/json': {
                  example: { ok: true, service: 'pulse', version: PULSE_VERSION, timezone: 'UTC', ts: 1710000000000 },
                },
              },
            },
          },
        },
      },
      '/v1/openapi.json': {
        get: {
          tags: ['System'],
          summary: 'OpenAPI JSON',
          description: '机器可读规范（OpenAPI 3.0.3）。人类请看 /docs。',
          security: [],
          parameters: [
            { name: 'lang', in: 'query', schema: { type: 'string', enum: ['zh', 'en'] }, description: '文档语言（默认 zh）' },
          ],
          responses: { 200: { description: 'OpenAPI document' } },
        },
      },
      '/v1/auth/status': {
        get: {
          tags: ['Auth'],
          summary: '查询认证初始化与登录状态',
          description: '无需鉴权。返回是否需要初始化管理员、是否需要引导 Key 以及当前请求是否已认证。',
          security: [],
          responses: {
            200: {
              description: 'OK',
              content: {
                'application/json': {
                  example: { needsSetup: false, requiresBootstrapKey: false, authenticated: true, authType: 'session' },
                },
              },
            },
          },
        },
      },
      '/v1/auth/setup': {
        post: {
          tags: ['Auth'],
          summary: '初始化单管理员账号',
          description: '仅在尚未创建管理员时可用。默认需在请求体传 bootstrapKey 或请求头传全局 admin Key（除非 PULSE_ALLOW_OPEN_SETUP=1）。成功后签发 pulse_session Cookie 并返回 csrfToken。',
          security: [],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AuthSetupBody' },
                example: {
                  username: 'owner',
                  email: 'owner@example.com',
                  password: 'correct-horse-battery-staple',
                  bootstrapKey: 'pk_live_bootstrap',
                },
              },
            },
          },
          responses: {
            200: {
              description: 'OK',
              content: {
                'application/json': {
                  example: {
                    user: { id: 'adm_xxx', username: 'owner', email: 'owner@example.com', lastLoginAt: 1710000000000 },
                    csrfToken: 'csrf_xxx',
                    expiresAt: 1710604800000,
                  },
                },
              },
            },
            400: { description: '请求参数无效' },
            401: { description: '缺少或无效的引导 Key' },
            409: { description: '管理员已初始化' },
            429: { description: '请求过于频繁' },
          },
        },
      },
      '/v1/auth/login': {
        post: {
          tags: ['Auth'],
          summary: '管理员跨设备登录',
          description: '无需鉴权。使用用户名或邮箱 + 密码登录，设置 HttpOnly pulse_session Cookie 并返回 csrfToken。',
          security: [],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AuthLoginBody' },
                example: { identifier: 'owner', password: 'correct-horse-battery-staple', rememberMe: true },
              },
            },
          },
          responses: {
            200: {
              description: 'OK',
              content: {
                'application/json': {
                  example: {
                    user: { id: 'adm_xxx', username: 'owner', email: 'owner@example.com', lastLoginAt: 1710000000000 },
                    csrfToken: 'csrf_xxx',
                    expiresAt: 1712592000000,
                  },
                },
              },
            },
            401: { description: '用户名或密码错误' },
            429: { description: '登录尝试过于频繁' },
          },
        },
      },
      '/v1/auth/logout': {
        post: {
          tags: ['Auth'],
          summary: '登出当前设备会话',
          description: '吊销当前 pulse_session 会话并清除 Cookie。使用 CookieAuth 时需携带 x-csrf-token。',
          security: cookieMutationSecurity,
          responses: {
            200: {
              description: 'OK',
              content: { 'application/json': { example: { ok: true } } },
            },
            401: { description: '未认证' },
            403: { description: 'CSRF 校验失败' },
          },
        },
      },
      '/v1/auth/logout-all': {
        post: {
          tags: ['Auth'],
          summary: '登出全部设备会话（全局 admin）',
          description: '吊销该管理员的所有活跃会话并清除当前 Cookie。',
          security: cookieMutationSecurity,
          responses: {
            200: {
              description: 'OK',
              content: { 'application/json': { example: { ok: true, revokedCount: 3 } } },
            },
            401: { description: '未认证' },
            403: { description: '需要全局 admin 权限或 CSRF 校验失败' },
          },
        },
      },
      '/v1/auth/me': {
        get: {
          tags: ['Auth'],
          summary: '获取当前认证身份信息',
          description: '返回当前会话用户或 API Key 的作用域与站点绑定信息。',
          responses: {
            200: {
              description: 'OK',
              content: {
                'application/json': {
                  example: {
                    authType: 'session',
                    user: { id: 'adm_xxx', username: 'owner', email: 'owner@example.com', lastLoginAt: 1710000000000, mustChangePassword: false },
                    scopes: ['admin', 'read', 'collect'],
                    websiteId: null,
                    csrfToken: 'csrf_xxx',
                  },
                },
              },
            },
            401: { description: '未认证' },
          },
        },
      },
      '/v1/auth/password': {
        post: {
          tags: ['Auth'],
          summary: '修改管理员密码（全局 admin）',
          description: '校验当前密码后更新密码哈希，并自动吊销除当前会话外的其它设备会话。',
          security: cookieMutationSecurity,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AuthPasswordBody' },
                example: { currentPassword: 'old-password-1234', newPassword: 'new-strong-password-1234' },
              },
            },
          },
          responses: {
            200: {
              description: 'OK',
              content: { 'application/json': { example: { ok: true } } },
            },
            400: { description: '请求参数无效' },
            401: { description: '当前密码错误或未认证' },
            403: { description: '需要全局 admin 权限或 CSRF 校验失败' },
          },
        },
      },
      '/v1/auth/sessions': {
        get: {
          tags: ['Auth'],
          summary: '列出跨设备会话（全局 admin）',
          description: '返回管理员近期设备会话列表（脱敏，含当前设备标记）。',
          responses: {
            200: {
              description: 'OK',
              content: {
                'application/json': {
                  example: {
                    sessions: [
                      {
                        id: 'sess_xxx',
                        deviceLabel: 'macOS · Chrome',
                        rememberMe: true,
                        createdAt: 1710000000000,
                        lastSeenAt: 1710003600000,
                        expiresAt: 1712592000000,
                        revokedAt: null,
                        current: true,
                      },
                    ],
                  },
                },
              },
            },
            401: { description: '未认证' },
            403: { description: '需要全局 admin 权限' },
          },
        },
      },
      '/v1/auth/sessions/{id}': {
        delete: {
          tags: ['Auth'],
          summary: '吊销指定设备会话（全局 admin）',
          parameters: [pathParam('id', '会话 ID')],
          security: cookieMutationSecurity,
          responses: {
            200: {
              description: 'OK',
              content: { 'application/json': { example: { ok: true, id: 'sess_xxx', revokedCurrent: false } } },
            },
            401: { description: '未认证' },
            403: { description: '需要全局 admin 权限或 CSRF 校验失败' },
            404: { description: '会话不存在' },
          },
        },
      },
      '/v1/collect': {
        post: {
          tags: ['Collect'],
          summary: '上报 pageview / event',
          description:
            '浏览器可仅传 websiteId（public id）。可用 text/plain JSON 避免 CORS 预检。Agent 可带 collect scope 的 API Key。',
          security: [],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/CollectBody' },
                example: {
                  websiteId: 'ws_xxx',
                  type: 'event',
                  name: 'quiz_complete',
                  path: '/q/abstract-mbti/result',
                  props: { quizId: 'abstract-mbti', typeId: 'INTJ' },
                  visitorId: 'v_demo',
                  sessionId: 's_demo',
                },
              },
              'text/plain': {
                schema: { type: 'string' },
                example: '{"websiteId":"ws_xxx","type":"pageview","path":"/"}',
              },
            },
          },
          responses: {
            202: {
              description: 'Accepted',
              content: {
                'application/json': {
                  example: { ok: true, accepted: 1, id: 'ev_xxx' },
                },
              },
            },
            400: { description: '请求参数无效' },
            401: { description: '无效的 API Key' },
            403: { description: 'Origin 或 Key 权限不允许' },
            404: { description: '未知 websiteId' },
            413: { description: '请求体过大' },
            429: { description: '请求过于频繁' },
          },
        },
      },
      '/v1/collect/batch': {
        post: {
          tags: ['Collect'],
          summary: '批量上报',
          description: '仅限 API Key（需 collect scope），不接受 CookieAuth。最多 100 条。',
          security: apiKeyOnlySecurity,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                example: {
                  items: [
                    { websiteId: 'ws_xxx', type: 'pageview', path: '/' },
                    { websiteId: 'ws_xxx', type: 'event', name: 'quiz_start', path: '/q/x' },
                  ],
                },
              },
            },
          },
          responses: {
            202: {
              description: 'Accepted',
              content: {
                'application/json': {
                  example: { ok: true, accepted: 2, ids: ['ev_1', 'ev_2'] },
                },
              },
            },
            400: { description: '请求参数无效' },
            401: { description: '缺少或无效的 API Key' },
            403: { description: '缺少 collect 权限' },
            413: { description: '请求体过大' },
            429: { description: '请求过于频繁' },
          },
        },
      },
      '/v1/websites': {
        get: {
          tags: ['Websites'],
          summary: '列出站点',
          description: '需要 read 或 admin。非 admin 作用域自动隐藏 shareId。',
          responses: {
            200: {
              description: 'OK',
              content: {
                'application/json': {
                  example: { websites: [{ id: 'site_xxx', name: 'my-site', domain: 'example.com', publicId: 'ws_xxx', timezone: 'UTC' }] },
                },
              },
            },
            401: { description: '未认证' },
          },
        },
        post: {
          tags: ['Websites'],
          summary: '创建站点',
          description: '需要全局 admin（未绑定站点的 key 或管理员会话）。withKeys=true 时返回 collect/read 明文 key（仅一次）。',
          security: cookieMutationSecurity,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                example: { name: 'my-site', domain: 'example.com', timezone: 'Asia/Shanghai', withKeys: true },
              },
            },
          },
          responses: {
            200: { description: 'Created' },
            400: { description: '请求参数无效' },
            401: { description: '未认证' },
            403: { description: '需要全局 admin 权限或 CSRF 校验失败' },
          },
        },
      },
      '/v1/overview': {
        get: {
          tags: ['Websites'],
          summary: '全部站点总览（管理台首页数据源）',
          description: '一次请求返回 key 可见的所有站点：1d/7d/30d 窗口与环比、近 14 天 PV 迷你曲线、近 5 分钟在线访客。需要 read。',
          parameters: [
            { name: 'websiteId', in: 'query', schema: { type: 'string' }, description: '可选：限定返回单个站点' },
          ],
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/websites/{id}/timeseries': {
        get: {
          tags: ['Websites'],
          summary: '按日时间序列',
          description: 'query: days、range、startDay/endDay 或 startAt/endAt（毫秒；默认近 30 天，最长 366 天）。返回站点时区下补零的每日 pageviews / events / visitors，支持全部 14 维筛选。',
          parameters: [
            pathParam('id'),
            ...rangeQueryParams(),
            ...filterQueryParams(),
          ],
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/websites/{id}/stats': {
        get: {
          tags: ['Websites'],
          summary: '聚合统计',
          description: 'query: days（最近 N 个自然日）| range | startDay+endDay | startAt+endAt（毫秒）。默认近 7 天；支持全部 14 维筛选参数。',
          parameters: [
            pathParam('id'),
            ...rangeQueryParams(),
            ...filterQueryParams(),
          ],
          responses: {
            200: {
              description: 'OK',
              content: {
                'application/json': {
                  example: { websiteId: 'site_xxx', publicId: 'ws_xxx', pageviews: 120, events: 40, visitors: 18, startDay: '2026-11-24', endDay: '2026-12-01', startAt: 0, endAt: 0 },
                },
              },
            },
          },
        },
      },
      '/v1/websites/{id}/overview': {
        get: {
          tags: ['Websites'],
          summary: '1d / 7d / 30d 总览 + 环比',
          description: '返回 current / previous / change，用于管理台卡片。时间窗为站点时区的自然日（0 点起算），非滚动 24h：d1=今日 00:00→now 对比昨日全天；d7/d30 含今日在内的 N 个自然日。',
          parameters: [pathParam('id')],
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/websites/{id}/metrics': {
        get: {
          tags: ['Websites'],
          summary: '维度拆解',
          description: '支持全部 14 个维度（path | referrer | channel | utm_source | utm_medium | utm_campaign | utm_term | utm_content | country | browser | os | device | language | event）及时间与筛选参数。',
          parameters: [
            pathParam('id'),
            { name: 'type', in: 'query', schema: { type: 'string', enum: [...FILTER_KEYS] } },
            { name: 'limit', in: 'query', schema: { type: 'integer' } },
            ...rangeQueryParams(),
            ...filterQueryParams(),
          ],
          responses: {
            200: { description: 'OK' },
            400: { description: '无效的维度类型' },
          },
        },
      },
      '/v1/websites/{id}/events': {
        get: {
          tags: ['Websites'],
          summary: '原始事件列表',
          parameters: [
            pathParam('id'),
            { name: 'name', in: 'query', schema: { type: 'string' } },
            { name: 'pathPrefix', in: 'query', schema: { type: 'string' } },
            { name: 'startAt', in: 'query', schema: { type: 'integer' } },
            { name: 'endAt', in: 'query', schema: { type: 'integer' } },
            { name: 'limit', in: 'query', schema: { type: 'integer' } },
          ],
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/websites/{id}/interest': {
        get: {
          tags: ['Websites'],
          summary: '社交证明 interest',
          description: 'pathPrefix 或 eventName + days（默认 7）。',
          parameters: [
            pathParam('id'),
            { name: 'pathPrefix', in: 'query', schema: { type: 'string' } },
            { name: 'eventName', in: 'query', schema: { type: 'string' } },
            { name: 'days', in: 'query', schema: { type: 'integer' } },
          ],
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/websites/{id}/keys': {
        get: {
          tags: ['Keys'],
          summary: '列出 Key（仅 prefix）',
          parameters: [pathParam('id')],
          responses: { 200: { description: 'OK' } },
        },
        post: {
          tags: ['Keys'],
          summary: '创建 Key',
          description: '明文 key 仅在响应中返回一次。scopes: collect | read | admin',
          security: cookieMutationSecurity,
          parameters: [pathParam('id')],
          requestBody: {
            content: {
              'application/json': {
                example: { name: 'agent-read', scopes: ['read'] },
              },
            },
          },
          responses: { 200: { description: 'Created' } },
        },
      },
      '/v1/websites/{id}/report': {
        get: {
          tags: ['Reports'],
          summary: '一次返回整页报表',
          description: '总数、按日序列、可选对比（compare=prev|year）、页面/事件/来源/渠道排行与目标转化。所有筛选同时作用于每一部分。',
          parameters: reportQueryParams(pathParam('id')),
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/websites/{id}/breakdown': {
        get: {
          tags: ['Reports'],
          summary: '某一维度的排行',
          description: 'by 支持全部 14 个维度（含 utm_term、utm_content）。维度自身的筛选会被忽略。',
          parameters: breakdownQueryParams(pathParam('id')),
          responses: {
            200: { description: 'OK' },
            400: { description: '无效的维度参数 by' },
          },
        },
      },
      '/v1/websites/{id}/retention': {
        get: {
          tags: ['Reports'],
          summary: '去重 DAU/WAU/MAU 与队列留存矩阵',
          description: '返回基于 visitor_cohorts 的抗清理留存矩阵（支持按天或按周队列及自定义 offsets），以及去重 DAU/WAU/MAU 与粘性系数。',
          parameters: [
            pathParam('id'),
            ...rangeQueryParams(),
            { name: 'granularity', in: 'query', schema: { type: 'string', enum: ['day', 'week'] }, description: '队列粒度（默认 day）' },
            { name: 'offsets', in: 'query', schema: { type: 'string' }, description: '逗号分隔的留存偏移量（如 0,1,3,7,14,30）' },
            ...filterQueryParams(),
          ],
          responses: {
            200: {
              description: 'OK',
              content: {
                'application/json': {
                  example: {
                    startDay: '2026-11-01',
                    endDay: '2026-12-01',
                    granularity: 'day',
                    summary: { dauToday: 42, dauAvg: 35.4, dauPeak: 68, wau: 180, mau: 520, stickiness: 0.0808 },
                    daily: [],
                    cohorts: [],
                    averageRates: { 0: 1, 1: 0.35, 7: 0.18 },
                  },
                },
              },
            },
            400: { description: '无效的留存粒度参数' },
          },
        },
      },
      '/v1/websites/{id}/attribution': {
        get: {
          tags: ['Reports'],
          summary: '全渠道归因、UTM 表现与零链接归因倍率',
          description: '支持 session / first_touch / last_non_direct 归因模型、全量 UTM 维度汇总以及零链接归因倍率（支持站内、GitHub 14d 引用与合并模式）。',
          parameters: [
            pathParam('id'),
            ...rangeQueryParams(),
            { name: 'model', in: 'query', schema: { type: 'string', enum: ['session', 'first_touch', 'last_non_direct'] }, description: '归因模型（默认 session）' },
            { name: 'goalId', in: 'query', schema: { type: 'string' }, description: '可选：按指定转化目标计算转化数与转化率' },
            { name: 'source', in: 'query', schema: { type: 'string', enum: ['site', 'github', 'combined'] }, description: '零链接归因数据源（默认 site）' },
            { name: 'zeroLinkNumerator', in: 'query', schema: { type: 'string' }, description: '逗号分隔的分子渠道 token（默认 direct,organic_search）' },
            { name: 'zeroLinkDenominator', in: 'query', schema: { type: 'string' }, description: '逗号分隔的分母渠道 token（默认 t.co）' },
            ...filterQueryParams(),
          ],
          responses: {
            200: {
              description: 'OK',
              content: {
                'application/json': {
                  example: {
                    startDay: '2026-11-18',
                    endDay: '2026-12-01',
                    model: 'session',
                    channels: [],
                    utmCampaigns: [],
                    zeroLink: { days: 14, source: 'site', formula: '(direct + organic_search) / t.co', numerator: 120, denominator: 30, multiplier: 4 },
                  },
                },
              },
            },
            400: { description: '无效的归因参数' },
            404: { description: '站点或目标不存在' },
          },
        },
      },
      '/v1/websites/{id}/insights': {
        get: {
          tags: ['Reports'],
          summary: '诊断：下一步该做什么',
          description: '比较各来源、活动、页面、设备的转化，指出投放、SEO、GEO 与转化流失上值得做的事。每条结论带依据、样本量、可信度和建议动作；样本不够的分组只标记、不下结论。与 MCP 的 diagnose_* 工具结果一致。',
          parameters: [
            pathParam('id'),
            ...rangeQueryParams(),
            { name: 'goalId', in: 'query', schema: { type: 'string' }, description: '按哪个目标判断（默认完成人数最多的事件目标）' },
            { name: 'lang', in: 'query', schema: { type: 'string', enum: ['zh', 'en'] }, description: '结论的语言（默认 en）' },
          ],
          responses: {
            200: { description: 'OK' },
            404: { description: '站点或目标不存在' },
          },
        },
      },
      '/v1/websites/{id}/changes': {
        get: {
          tags: ['Reports'],
          summary: '改动记录及前后对比',
          description: '每条改动附带前后各 7～28 天的访客数和转化率，以及同期其他访客的变化。',
          parameters: [
            pathParam('id'),
            { name: 'goalId', in: 'query', schema: { type: 'string' }, description: '按哪个目标判断（默认完成人数最多的事件目标）' },
            { name: 'lang', in: 'query', schema: { type: 'string', enum: ['zh', 'en'] }, description: '结论的语言（默认 en）' },
          ],
          responses: { 200: { description: 'OK' } },
        },
        post: {
          tags: ['Reports'],
          summary: '记录一次改动（collect / admin）',
          description: 'segment 取自诊断结论，表示这次改动针对哪一组访客；不填表示针对全站。day 默认今天（站点时区）。',
          security: cookieMutationSecurity,
          requestBody: { required: true, content: { 'application/json': { example: { title: 'Shorter signup form', day: '2026-12-01', segment: { dim: 'landing', value: '/signup' } } } } },
          parameters: [pathParam('id')],
          responses: { 200: { description: 'Created' } },
        },
      },
      '/v1/websites/{id}/changes/{changeId}': {
        delete: {
          tags: ['Reports'],
          summary: '删除一条改动记录（admin）',
          security: cookieMutationSecurity,
          parameters: [pathParam('id'), pathParam('changeId')],
          responses: { 200: { description: 'OK' }, 404: { description: '改动记录不存在' } },
        },
      },
      '/v1/websites/{id}/cockpit': {
        get: {
          tags: ['Cockpit'],
          summary: '站点级增长驾驶舱',
          description: '返回指定站点的 App Store、GitHub、零链接倍率、中继节点快照、三端共振趋势、短视频作品诊断、漏斗、实验与 VOC 汇总。',
          parameters: [
            pathParam('id'),
            { name: 'days', in: 'query', schema: { type: 'integer' }, description: '时间窗天数（1..90，默认 7）' },
            { name: 'startDay', in: 'query', schema: { type: 'string' }, description: 'YYYY-MM-DD（起始日期）' },
            { name: 'endDay', in: 'query', schema: { type: 'string' }, description: 'YYYY-MM-DD（结束日期）' },
          ],
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/websites/{id}/goals': {
        get: {
          tags: ['Reports'],
          summary: '目标及转化率',
          parameters: [
            pathParam('id'),
            ...rangeQueryParams(),
            ...filterQueryParams(),
          ],
          responses: { 200: { description: 'OK' } },
        },
        post: {
          tags: ['Reports'],
          summary: '创建目标（admin）',
          description: 'type=event：value 为事件名；type=path：value 以 / 开头，结尾 * 表示前缀。',
          security: cookieMutationSecurity,
          requestBody: { required: true, content: { 'application/json': { example: { name: 'Signup', type: 'event', value: 'signup' } } } },
          parameters: [pathParam('id')],
          responses: { 200: { description: 'Created' } },
        },
      },
      '/v1/websites/{id}/goals/{goalId}': {
        delete: {
          tags: ['Reports'],
          summary: '删除目标（admin）',
          security: cookieMutationSecurity,
          parameters: [pathParam('id'), pathParam('goalId')],
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/websites/{id}/funnels': {
        get: {
          tags: ['Reports'],
          summary: '漏斗及各步骤访客数',
          description: '每一步必须在上一步之后 windowMinutes 分钟内完成；按访客计。支持 groupBy 细分及全部筛选参数。',
          parameters: funnelsQueryParams(pathParam('id')),
          responses: {
            200: { description: 'OK' },
            400: { description: '无效的 groupBy 参数' },
          },
        },
        post: {
          tags: ['Reports'],
          summary: '创建漏斗（admin）',
          security: cookieMutationSecurity,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                example: {
                  name: 'Landing -> Signup',
                  steps: [{ type: 'path', value: '/lp' }, { type: 'event', value: 'signup' }],
                  windowMinutes: 1440,
                },
              },
            },
          },
          parameters: [pathParam('id')],
          responses: { 200: { description: 'Created' } },
        },
      },
      '/v1/websites/{id}/funnels/{funnelId}': {
        get: {
          tags: ['Reports'],
          summary: '单个漏斗分析结果',
          description: '查询指定漏斗的各步骤转化，支持 groupBy 细分与 14 维筛选。',
          parameters: funnelsQueryParams(pathParam('id')).concat([pathParam('funnelId')]),
          responses: {
            200: { description: 'OK' },
            404: { description: '漏斗不存在' },
          },
        },
        patch: {
          tags: ['Reports'],
          summary: '更新漏斗（admin）',
          security: cookieMutationSecurity,
          parameters: [pathParam('id'), pathParam('funnelId')],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                example: {
                  name: 'Updated Funnel',
                  windowMinutes: 720,
                },
              },
            },
          },
          responses: {
            200: { description: 'OK' },
            400: { description: '请求参数无效' },
            404: { description: '漏斗不存在' },
          },
        },
        delete: {
          tags: ['Reports'],
          summary: '删除漏斗（admin）',
          security: cookieMutationSecurity,
          parameters: [pathParam('id'), pathParam('funnelId')],
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/websites/{id}': {
        get: {
          tags: ['Websites'],
          summary: '站点详情',
          parameters: [pathParam('id')],
          responses: { 200: { description: 'OK' } },
        },
        patch: {
          tags: ['Websites'],
          summary: '修改站点设置（admin）',
          description: 'name / domain / timezone（IANA，null=服务器时区）/ retentionDays（0=永久，null=服务器默认）。修改时区会按新时区重建全部历史聚合。',
          security: cookieMutationSecurity,
          requestBody: { required: true, content: { 'application/json': { example: { timezone: 'Asia/Shanghai', retentionDays: 365 } } } },
          parameters: [pathParam('id')],
          responses: { 200: { description: 'OK' } },
        },
        delete: {
          tags: ['Websites'],
          summary: '永久删除站点（全局 admin）',
          description: '连同全部事件、汇总、目标、漏斗与密钥一起删除，不可恢复。',
          security: cookieMutationSecurity,
          parameters: [pathParam('id')],
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/websites/{id}/prune': {
        post: {
          tags: ['Websites'],
          summary: '立即清理明细事件（admin）',
          description: '删除早于 days 天的原始事件与访客明细；每日汇总保留。缺省使用站点保留天数（或 PULSE_RETENTION_DAYS）。',
          security: cookieMutationSecurity,
          requestBody: { content: { 'application/json': { example: { days: 365 } } } },
          parameters: [pathParam('id')],
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/websites/{id}/share': {
        post: {
          tags: ['Share'],
          summary: '创建/重置只读分享链接（admin）',
          security: cookieMutationSecurity,
          parameters: [pathParam('id')],
          responses: { 200: { description: 'OK', content: { 'application/json': { example: { shareId: 'k3j...', path: '/share/k3j...' } } } } },
        },
        delete: {
          tags: ['Share'],
          summary: '停止分享（admin）',
          security: cookieMutationSecurity,
          parameters: [pathParam('id')],
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/share/{shareId}/report': {
        get: {
          tags: ['Share'],
          summary: '公开只读报表',
          description: '无需 key，凭分享链接 token 访问；参数同 /v1/websites/{id}/report，仅返回站点名称、域名与时区。另有 /breakdown、/funnels。',
          security: [],
          parameters: reportQueryParams(pathParam('shareId')),
          responses: { 200: { description: 'OK' }, 404: { description: '分享链接不存在' }, 429: { description: '请求过于频繁' } },
        },
      },
      '/v1/share/{shareId}/breakdown': {
        get: {
          tags: ['Share'],
          summary: '公开只读维度排行',
          description: '无需 key，凭分享链接 token 获取单一维度排行。',
          security: [],
          parameters: breakdownQueryParams(pathParam('shareId')),
          responses: { 200: { description: 'OK' }, 400: { description: '无效的维度参数 by' }, 404: { description: '分享链接不存在' }, 429: { description: '请求过于频繁' } },
        },
      },
      '/v1/share/{shareId}/funnels': {
        get: {
          tags: ['Share'],
          summary: '公开只读漏斗报表',
          description: '无需 key，凭分享链接 token 获取漏斗分析（单次查询跨度上限 90 天、最多 10 个漏斗）。',
          security: [],
          parameters: funnelsQueryParams(pathParam('shareId')),
          responses: { 200: { description: 'OK' }, 400: { description: '无效的 groupBy 参数' }, 404: { description: '分享链接不存在' }, 429: { description: '请求过于频繁' } },
        },
      },
      '/v1/keys': {
        get: {
          tags: ['Keys'],
          summary: '列出全局 Key（仅 prefix，全局 admin）',
          description: '需要全局 admin 权限。默认仅返回不绑定单站的全局 Key（websiteId 为 null）；传 scope=all 可列出全部 Key。',
          parameters: [
            { name: 'scope', in: 'query', schema: { type: 'string', enum: ['global', 'all'], default: 'global' }, description: '筛选范围：global（仅全局，默认）或 all（全部）' },
          ],
          responses: {
            200: { description: 'OK' },
            400: { description: '请求参数无效' },
            403: { description: '权限不足' },
          },
        },
        post: {
          tags: ['Keys'],
          summary: '创建全局 Key（全局 admin）',
          description: '创建不绑定单站的全局 API Key（例如跨站只读 read Key 供 MCP 或脚本查询）。明文 key 仅在响应中返回一次。scopes: collect | read | admin',
          security: cookieMutationSecurity,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                example: { name: 'global-mcp-read', scopes: ['read'] },
              },
            },
          },
          responses: {
            200: { description: 'Created' },
            400: { description: '请求参数无效' },
            403: { description: '权限不足' },
          },
        },
      },
      '/v1/keys/{id}': {
        delete: {
          tags: ['Keys'],
          summary: '吊销 Key',
          security: cookieMutationSecurity,
          parameters: [pathParam('id')],
          responses: { 200: { description: 'Revoked' } },
        },
      },
      '/v1/channels': {
        get: {
          tags: ['Channels'],
          summary: '列出外部渠道连接器与接入汇总',
          description: '需要 read 作用域。站点绑定 Key 仅可见所属站点数据。',
          parameters: [
            { name: 'websiteId', in: 'query', schema: { type: 'string' }, description: '可选：按站点 ID 过滤' },
          ],
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/channels/connectors': {
        post: {
          tags: ['Channels'],
          summary: '创建或更新外部渠道连接器（admin）',
          description: '配置 App Store、GitHub、X、中继节点或自定义渠道连接器与 Webhook 密钥。',
          security: cookieMutationSecurity,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ConnectorBody' },
                example: { channel: 'appstore', name: 'iOS App Store', sourceKey: 'default', lagDays: 2, webhookSecret: 'whsec_example_1234', enabled: true },
              },
            },
          },
          responses: { 200: { description: 'OK' }, 400: { description: '请求参数无效' }, 403: { description: '权限不足' } },
        },
      },
      '/v1/channels/ingest': {
        post: {
          tags: ['Channels'],
          summary: '幂等写入外部渠道指标或快照（collect / admin）',
          description: '支持按日指标 upsert（daily 模式）或中继节点实时状态快照（snapshot 模式）。',
          security: cookieMutationSecurity,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ChannelIngestBody' },
                example: {
                  channel: 'github',
                  sourceKey: 'pulse-repo',
                  mode: 'daily',
                  records: [{ day: '2026-12-01', metrics: { stars: 1200, forks: 95, visitors: 340, views: 890 } }],
                },
              },
            },
          },
          responses: { 200: { description: 'OK' }, 400: { description: '请求参数无效' }, 403: { description: '权限不足' }, 413: { description: '请求体过大' } },
        },
      },
      '/v1/channels/import': {
        post: {
          tags: ['Channels'],
          summary: '批量导入外部渠道 JSON/CSV 数据（admin）',
          description: '支持 JSON 记录数组或 RFC-4180 CSV（需含 day 列），单次最多 1000 条。',
          security: cookieMutationSecurity,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ChannelImportBody' },
                example: {
                  channel: 'appstore',
                  format: 'csv',
                  data: 'day,downloads,impressions\n2026-11-30,45,1200\n2026-12-01,52,1380',
                },
              },
            },
          },
          responses: { 200: { description: 'OK' }, 400: { description: 'CSV 或 JSON 格式错误' }, 403: { description: '权限不足' }, 413: { description: '请求体过大' } },
        },
      },
      '/v1/channels/webhook/{provider}': {
        post: {
          tags: ['Channels'],
          summary: '外部渠道签名 Webhook 接入',
          description: '支持使用连接器配置的 webhookSecret 进行 HMAC-SHA256 验签（x-pulse-signature 或 x-hub-signature-256），或携带 collect API Key。',
          security: webhookSecurity,
          parameters: [
            { name: 'provider', in: 'path', required: true, schema: { type: 'string', enum: [...EXTERNAL_CHANNELS] }, description: '外部渠道类型' },
            { name: 'websiteId', in: 'query', schema: { type: 'string' }, description: '可选：目标站点 ID' },
            { name: 'sourceKey', in: 'query', schema: { type: 'string' }, description: '可选：来源标识' },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                example: { mode: 'daily', day: '2026-12-01', metrics: { impressions: 2500, downloads: 110 } },
              },
            },
          },
          responses: { 200: { description: 'OK' }, 400: { description: '请求参数无效' }, 401: { description: 'Webhook 签名无效或未认证' }, 429: { description: '失败次数过多' } },
        },
      },
      '/v1/channels/metrics': {
        get: {
          tags: ['Channels'],
          summary: '查询外部渠道日指标与快照历史',
          description: '需要 read 作用域。支持按渠道、sourceKey、日期范围筛选，并可附带快照列表。',
          parameters: [
            { name: 'websiteId', in: 'query', schema: { type: 'string' } },
            { name: 'channel', in: 'query', schema: { type: 'string', enum: [...EXTERNAL_CHANNELS] } },
            { name: 'sourceKey', in: 'query', schema: { type: 'string' } },
            { name: 'startDay', in: 'query', schema: { type: 'string' } },
            { name: 'endDay', in: 'query', schema: { type: 'string' } },
            { name: 'includeSnapshots', in: 'query', schema: { type: 'string', enum: ['1', '0', 'true', 'false'] } },
          ],
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/cockpit': {
        get: {
          tags: ['Cockpit'],
          summary: '全局产品增长驾驶舱',
          description: '聚合 App Store、GitHub、零链接倍率、中继节点、三端共振曲线、短视频作品诊断、实验与 VOC 摘要。',
          parameters: [
            { name: 'websiteId', in: 'query', schema: { type: 'string' }, description: '可选：限定为单个站点视图' },
            { name: 'days', in: 'query', schema: { type: 'integer' }, description: '时间窗天数（1..90，默认 7）' },
            { name: 'startDay', in: 'query', schema: { type: 'string' } },
            { name: 'endDay', in: 'query', schema: { type: 'string' } },
          ],
          responses: { 200: { description: 'OK' } },
        },
      },
      '/v1/experiments': {
        get: {
          tags: ['Experiments'],
          summary: '列出实验',
          parameters: [
            { name: 'websiteId', in: 'query', schema: { type: 'string' } },
            { name: 'status', in: 'query', schema: { type: 'string', enum: ['draft', 'running', 'paused', 'completed'] } },
            { name: 'channel', in: 'query', schema: { type: 'string' } },
          ],
          responses: { 200: { description: 'OK' } },
        },
        post: {
          tags: ['Experiments'],
          summary: '创建 A/B 或营销实验（admin）',
          security: cookieMutationSecurity,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ExperimentCreateBody' },
                example: {
                  name: 'Hero CTA Copy Test',
                  channel: 'web',
                  status: 'running',
                  controlVariant: 'control',
                  variants: [{ key: 'control', label: 'Original' }, { key: 'variant_b', label: 'Outcome-led' }],
                  targetMetric: 'signup',
                },
              },
            },
          },
          responses: { 200: { description: 'Created' }, 400: { description: '请求参数无效' } },
        },
      },
      '/v1/experiments/{expId}': {
        get: {
          tags: ['Experiments'],
          summary: '获取实验详情',
          parameters: [pathParam('expId')],
          responses: { 200: { description: 'OK' }, 404: { description: '实验不存在' } },
        },
        patch: {
          tags: ['Experiments'],
          summary: '更新实验配置或状态（admin）',
          security: cookieMutationSecurity,
          parameters: [pathParam('expId')],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                example: { status: 'completed' },
              },
            },
          },
          responses: { 200: { description: 'OK' }, 400: { description: '请求参数无效' }, 404: { description: '实验不存在' } },
        },
        delete: {
          tags: ['Experiments'],
          summary: '删除实验（admin）',
          security: cookieMutationSecurity,
          parameters: [pathParam('expId')],
          responses: { 200: { description: 'OK' }, 404: { description: '实验不存在' } },
        },
      },
      '/v1/experiments/{expId}/metrics': {
        post: {
          tags: ['Experiments'],
          summary: '录入或累加实验变体指标（collect / admin）',
          security: cookieMutationSecurity,
          parameters: [pathParam('expId')],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                example: {
                  records: [
                    { day: '2026-12-01', variant: 'control', exposures: 500, conversions: 25, mode: 'replace' },
                    { day: '2026-12-01', variant: 'variant_b', exposures: 500, conversions: 42, mode: 'replace' },
                  ],
                },
              },
            },
          },
          responses: { 200: { description: 'OK' }, 400: { description: '请求参数无效' }, 404: { description: '实验不存在' } },
        },
      },
      '/v1/experiments/{expId}/results': {
        get: {
          tags: ['Experiments'],
          summary: '计算实验各变体转化、提升幅度与显著性检验',
          description: '汇总手动录入指标与站内自动标记实验事件，计算 CTR、转化率、Lift 与双比例 Z 检验 p-value。',
          parameters: [
            pathParam('expId'),
            { name: 'startDay', in: 'query', schema: { type: 'string' } },
            { name: 'endDay', in: 'query', schema: { type: 'string' } },
            { name: 'includeAutoEvents', in: 'query', schema: { type: 'string', enum: ['1', '0', 'true', 'false'] } },
          ],
          responses: { 200: { description: 'OK' }, 404: { description: '实验不存在' } },
        },
      },
      '/v1/voc': {
        get: {
          tags: ['VOC'],
          summary: '多维检索用户之声（VOC）反馈',
          parameters: [
            { name: 'websiteId', in: 'query', schema: { type: 'string' } },
            { name: 'source', in: 'query', schema: { type: 'string', enum: [...VOC_SOURCES] } },
            { name: 'sentiment', in: 'query', schema: { type: 'string', enum: [...VOC_SENTIMENTS] } },
            { name: 'category', in: 'query', schema: { type: 'string', enum: [...VOC_CATEGORIES] } },
            { name: 'status', in: 'query', schema: { type: 'string', enum: [...VOC_STATUSES] } },
            { name: 'priority', in: 'query', schema: { type: 'string', enum: [...VOC_PRIORITIES] } },
            { name: 'tag', in: 'query', schema: { type: 'string' } },
            { name: 'q', in: 'query', schema: { type: 'string' }, description: '关键词搜索' },
            { name: 'startDay', in: 'query', schema: { type: 'string' } },
            { name: 'endDay', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer' } },
            { name: 'offset', in: 'query', schema: { type: 'integer' } },
          ],
          responses: { 200: { description: 'OK' } },
        },
        post: {
          tags: ['VOC'],
          summary: '写入单条或批量 VOC 反馈（collect / admin）',
          security: cookieMutationSecurity,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  oneOf: [
                    { $ref: '#/components/schemas/VocItemInput' },
                    {
                      type: 'object',
                      required: ['items'],
                      properties: {
                        websiteId: { type: 'string', nullable: true },
                        items: {
                          type: 'array',
                          minItems: 1,
                          maxItems: 200,
                          items: { $ref: '#/components/schemas/VocItemInput' },
                        },
                      },
                    },
                  ],
                },
                example: {
                  source: 'x',
                  author: '@alice',
                  title: 'Dark mode chart contrast',
                  content: 'Retention heatmap is crisp and easy to scan.',
                  sentiment: 'positive',
                  category: 'praise',
                  priority: 'medium',
                  tags: ['ui', 'retention'],
                },
              },
            },
          },
          responses: { 200: { description: 'OK' }, 400: { description: '请求参数无效' }, 413: { description: '请求体过大' } },
        },
      },
      '/v1/voc/{vocId}': {
        patch: {
          tags: ['VOC'],
          summary: '分诊或更新 VOC 反馈条目（admin）',
          security: cookieMutationSecurity,
          parameters: [pathParam('vocId')],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                example: { status: 'planned', priority: 'high', tags: ['roadmap'] },
              },
            },
          },
          responses: { 200: { description: 'OK' }, 400: { description: '请求参数无效' }, 404: { description: 'VOC 条目不存在' } },
        },
        delete: {
          tags: ['VOC'],
          summary: '删除 VOC 反馈条目（admin）',
          security: cookieMutationSecurity,
          parameters: [pathParam('vocId')],
          responses: { 200: { description: 'OK' }, 404: { description: 'VOC 条目不存在' } },
        },
      },
      '/v1/mcp': {
        post: {
          tags: ['MCP'],
          summary: 'MCP Streamable HTTP JSON-RPC 端点',
          description: '基于 @modelcontextprotocol/sdk 的无状态 Streamable HTTP 服务端点。要求至少 read 作用域（未认证返回 401 + WWW-Authenticate）；各工具按需强制校验 collect / admin / 全局 admin 与站点边界。',
          security: cookieMutationSecurity,
          parameters: [
            { name: 'mcp-session-id', in: 'header', schema: { type: 'string' }, description: '可选 MCP 会话标识' },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                example: {
                  jsonrpc: '2.0',
                  id: 1,
                  method: 'initialize',
                  params: {
                    protocolVersion: '2025-03-26',
                    capabilities: {},
                    clientInfo: { name: 'agent-client', version: '1.0.0' },
                  },
                },
              },
            },
          },
          responses: {
            200: { description: 'JSON-RPC 2.0 响应或 SSE 事件流' },
            400: { description: 'JSON 或 MCP 请求格式错误' },
            401: { description: '未认证（响应头含 WWW-Authenticate: Bearer realm="pulse-mcp"）' },
            403: { description: '权限作用域不足或 CSRF 校验失败' },
            413: { description: '请求体超过 512KB 上限' },
          },
        },
        get: {
          tags: ['MCP'],
          summary: 'MCP Streamable HTTP SSE 监听端点',
          description: '需要至少 read 作用域的认证凭据；客户端须携带 Accept: text/event-stream 以建立 SSE 流（否则返回 406）。',
          parameters: [
            { name: 'mcp-session-id', in: 'header', schema: { type: 'string' }, description: '可选 MCP 会话标识' },
          ],
          responses: {
            200: { description: 'SSE 事件流' },
            401: { description: '未认证' },
            403: { description: '权限作用域不足' },
            406: { description: '客户端未声明 Accept: text/event-stream' },
          },
        },
        delete: {
          tags: ['MCP'],
          summary: '关闭 MCP 会话端点',
          description: '需要至少 read 作用域；无状态模式下直接返回 200；使用 CookieAuth 时需携带 x-csrf-token。',
          security: cookieMutationSecurity,
          parameters: [
            { name: 'mcp-session-id', in: 'header', schema: { type: 'string' }, description: '可选 MCP 会话标识' },
          ],
          responses: {
            200: { description: '会话已关闭' },
            401: { description: '未认证' },
            403: { description: '权限作用域不足或 CSRF 校验失败' },
          },
        },
      },
    },
  }
}
