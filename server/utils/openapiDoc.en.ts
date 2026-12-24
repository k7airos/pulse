/** English text for the OpenAPI document; keys are the exact Chinese source strings. */
export const openApiEn: Record<string, string> = {
  '安全加固、Agent 优先的产品流量分析与增长营销平台。支持 API Key（x-api-key / Bearer）、跨设备管理员会话 Cookie（需配对 x-csrf-token）、外部渠道接入、实验归因、VOC 反馈与标准 MCP 协议。':
    'Security-hardened, agent-first product analytics and growth marketing platform. Supports API keys (x-api-key / Bearer), cross-device admin session cookies (paired with x-csrf-token), external channel ingestion, experiment attribution, VOC feedback, and the standard MCP protocol.',

  // Tags
  '健康检查与文档': 'Health check and docs',
  '跨设备单管理员登录、会话与密码管理': 'Cross-device single-admin login, sessions, and password management',
  '上报 pageview / event': 'Ingest pageviews and events',
  '站点管理与查询': 'Website management and queries',
  '报表、留存、归因、排行、目标与漏斗': 'Reports, retention, attribution, breakdowns, goals, and funnels',
  '外部渠道连接器、数据接入与 Webhook': 'External channel connectors, data ingestion, and webhooks',
  '统一产品增长驾驶舱': 'Unified product growth cockpit',
  'A/B 与营销实验管理及效果检验': 'A/B and marketing experiments with significance testing',
  '社群与用户之声（VOC）反馈追踪': 'Community and Voice of Customer (VOC) feedback tracking',
  '只读分享链接': 'Read-only share links',
  'API Key 管理': 'API key management',
  'Agent 优先的 Streamable HTTP MCP 服务端点': 'Agent-first Streamable HTTP MCP server endpoint',

  // Security schemes
  'API Key 请求头（支持 collect / read / admin 作用域）': 'API key header (supports collect / read / admin scopes)',
  'Authorization: Bearer <api_key>': 'Authorization: Bearer <api_key>',
  '跨设备管理员会话 HttpOnly Cookie（变更请求必须同时提供 CsrfToken）': 'Cross-device admin HttpOnly session cookie (mutations also require CsrfToken)',
  '使用 CookieAuth 发起 POST / PATCH / DELETE 时必须携带的 CSRF Token': 'Required CSRF token header when using CookieAuth on POST / PATCH / DELETE requests',
  'HMAC-SHA256 Webhook 签名请求头（也兼容 x-hub-signature-256: sha256=...）': 'HMAC-SHA256 webhook signature header (also accepts x-hub-signature-256: sha256=...)',

  // Schemas
  '站点 publicId（ws_…）': 'Website publicId (ws_…)',
  'event 名称': 'Event name',
  '浏览器语言': 'Browser language',
  '两位国家代码（需可信 API Key）': 'Two-letter country code (requires trusted API key)',
  '浏览器名称（需可信 API Key）': 'Browser name (requires trusted API key)',
  '操作系统（需可信 API Key）': 'Operating system (requires trusted API key)',
  '设备类型（需可信 API Key）': 'Device type (requires trusted API key)',
  '至少 12 位字符': 'At least 12 characters',
  '初始化引导全局 admin Key（PULSE_ALLOW_OPEN_SETUP=1 时可省略）': 'Initial global admin bootstrap key (optional when PULSE_ALLOW_OPEN_SETUP=1)',
  '用户名或邮箱': 'Username or email',
  'CSV 字符串或 JSON 记录数组': 'CSV string or JSON array of records',

  // Shared parameters
  '最近 N 个自然日（站点时区），优先于 startAt/endAt': 'Last N calendar days (website timezone); takes precedence over startAt/endAt',
  '快捷时间窗（如 7d / 14d / 30d / 90d）': 'Quick range preset (e.g. 7d / 14d / 30d / 90d)',
  'YYYY-MM-DD（站点时区），与 endDay 一起使用': 'YYYY-MM-DD (website timezone); use together with endDay',
  'YYYY-MM-DD（站点时区），与 startDay 一起使用': 'YYYY-MM-DD (website timezone); use together with startDay',
  '起始毫秒时间戳': 'Start timestamp in milliseconds',
  '结束毫秒时间戳': 'End timestamp in milliseconds',
  '筛选：页面路径（结尾 * 表示前缀）': 'Filter: page path (a trailing * means prefix)',
  '筛选：来源主机': 'Filter: referrer host',
  'ISO 3166-1 alpha-2': 'ISO 3166-1 alpha-2',
  '筛选：事件名': 'Filter: event name',
  '可选分组维度': 'Optional segmentation dimension',

  // System
  '无需鉴权。仅返回服务状态、版本、时区与时间戳。': 'No auth. Returns service status, version, timezone, and timestamp.',
  '机器可读规范（OpenAPI 3.0.3）。人类请看 /docs。': 'Machine-readable OpenAPI 3.0.3 spec. Humans: see /docs.',
  '文档语言（默认 zh）': 'Documentation language (defaults to zh)',

  // Auth
  '查询认证初始化与登录状态': 'Check auth setup and login status',
  '无需鉴权。返回是否需要初始化管理员、是否需要引导 Key 以及当前请求是否已认证。': 'No auth. Returns whether admin setup is needed, whether a bootstrap key is required, and current authentication state.',
  '初始化单管理员账号': 'Initialize single-admin account',
  '仅在尚未创建管理员时可用。默认需在请求体传 bootstrapKey 或请求头传全局 admin Key（除非 PULSE_ALLOW_OPEN_SETUP=1）。成功后签发 pulse_session Cookie 并返回 csrfToken。':
    'Only available before an admin user exists. Requires bootstrapKey in body or global admin key in header unless PULSE_ALLOW_OPEN_SETUP=1. Sets pulse_session cookie and returns csrfToken.',
  '请求参数无效': 'Invalid request parameters',
  '缺少或无效的引导 Key': 'Missing or invalid bootstrap key',
  '管理员已初始化': 'Admin account already initialized',
  '请求过于频繁': 'Rate limit exceeded',
  '管理员跨设备登录': 'Admin cross-device login',
  '无需鉴权。使用用户名或邮箱 + 密码登录，设置 HttpOnly pulse_session Cookie 并返回 csrfToken。':
    'No auth. Authenticates with username or email + password, sets HttpOnly pulse_session cookie, and returns csrfToken.',
  '用户名或密码错误': 'Invalid username or password',
  '登录尝试过于频繁': 'Too many login attempts',
  '登出当前设备会话': 'Log out current device session',
  '吊销当前 pulse_session 会话并清除 Cookie。使用 CookieAuth 时需携带 x-csrf-token。':
    'Revokes the current pulse_session and clears the cookie. Requires x-csrf-token when authenticated via CookieAuth.',
  '未认证': 'Authentication required',
  'CSRF 校验失败': 'CSRF verification failed',
  '登出全部设备会话（全局 admin）': 'Log out all device sessions (global admin)',
  '吊销该管理员的所有活跃会话并清除当前 Cookie。': 'Revokes all active sessions for the admin user and clears the current cookie.',
  '需要全局 admin 权限或 CSRF 校验失败': 'Global admin required or CSRF verification failed',
  '获取当前认证身份信息': 'Get current authenticated identity',
  '返回当前会话用户或 API Key 的作用域与站点绑定信息。': 'Returns the active session user or API key scopes and website binding.',
  '修改管理员密码（全局 admin）': 'Change admin password (global admin)',
  '校验当前密码后更新密码哈希，并自动吊销除当前会话外的其它设备会话。': 'Verifies currentPassword, updates the scrypt password hash, and revokes all other device sessions.',
  '当前密码错误或未认证': 'Current password incorrect or unauthenticated',
  '列出跨设备会话（全局 admin）': 'List device sessions (global admin)',
  '返回管理员近期设备会话列表（脱敏，含当前设备标记）。': 'Returns recent admin device sessions (redacted, with current-device indicator).',
  '需要全局 admin 权限': 'Global admin permission required',
  '吊销指定设备会话（全局 admin）': 'Revoke a specific device session (global admin)',
  '会话 ID': 'Session ID',
  '会话不存在': 'Session not found',

  // Collect
  '浏览器可仅传 websiteId（public id）。可用 text/plain JSON 避免 CORS 预检。Agent 可带 collect scope 的 API Key。':
    'Browsers only need the websiteId (public id). Send text/plain JSON to avoid a CORS preflight. Agents can use an API key with the collect scope.',
  '无效的 API Key': 'Invalid or revoked API key',
  'Origin 或 Key 权限不允许': 'Origin or API key not allowed',
  '未知 websiteId': 'Unknown websiteId',
  '请求体过大': 'Payload too large',
  '批量上报': 'Batch ingest',
  '仅限 API Key（需 collect scope），不接受 CookieAuth。最多 100 条。': 'API key only (requires collect scope); CookieAuth is not accepted. Up to 100 items.',
  '缺少或无效的 API Key': 'Missing or invalid API key',
  '缺少 collect 权限': 'Missing collect scope',

  // Websites & Keys
  '列出站点': 'List websites',
  '需要 read 或 admin。非 admin 作用域自动隐藏 shareId。': 'Requires read or admin. Redacts shareId unless admin.',
  '创建站点': 'Create a website',
  '需要全局 admin（未绑定站点的 key 或管理员会话）。withKeys=true 时返回 collect/read 明文 key（仅一次）。':
    'Requires global admin (unbound key or admin session). With withKeys=true the plain collect/read keys are returned once.',
  '全部站点总览（管理台首页数据源）': 'Overview of all websites (dashboard data source)',
  '一次请求返回 key 可见的所有站点：1d/7d/30d 窗口与环比、近 14 天 PV 迷你曲线、近 5 分钟在线访客。需要 read。':
    'Returns every website the key can see in one request: 1d/7d/30d windows with period-over-period change, a 14-day pageview sparkline and visitors online in the last 5 minutes. Requires read.',
  '可选：限定返回单个站点': 'Optional: restrict to a single website',
  '按日时间序列': 'Daily time series',
  'query: days、range、startDay/endDay 或 startAt/endAt（毫秒；默认近 30 天，最长 366 天）。返回站点时区下补零的每日 pageviews / events / visitors，支持全部 14 维筛选。':
    'Query: days, range, startDay/endDay or startAt/endAt (ms; default 30 days, max 366). Returns zero-filled daily pageviews / events / visitors in the website timezone with all 14 filter dimensions.',
  '聚合统计': 'Aggregate stats',
  'query: days（最近 N 个自然日）| range | startDay+endDay | startAt+endAt（毫秒）。默认近 7 天；支持全部 14 维筛选参数。':
    'Query: days (last N calendar days) | range | startDay+endDay | startAt+endAt (ms). Defaults to the last 7 days; all 14 filters supported.',
  '1d / 7d / 30d 总览 + 环比': '1d / 7d / 30d overview with change vs previous period',
  '返回 current / previous / change，用于管理台卡片。时间窗为站点时区的自然日（0 点起算），非滚动 24h：d1=今日 00:00→now 对比昨日全天；d7/d30 含今日在内的 N 个自然日。':
    'Returns current / previous / change for dashboard cards. Windows are calendar days in the website timezone, not rolling 24h: d1 = today 00:00→now vs all of yesterday; d7/d30 = N calendar days including today.',
  '维度拆解': 'Dimension breakdown',
  '支持全部 14 个维度（path | referrer | channel | utm_source | utm_medium | utm_campaign | utm_term | utm_content | country | browser | os | device | language | event）及时间与筛选参数。':
    'Supports all 14 dimensions (path | referrer | channel | utm_source | utm_medium | utm_campaign | utm_term | utm_content | country | browser | os | device | language | event) plus range and filter parameters.',
  '无效的维度类型': 'Invalid dimension type',
  '原始事件列表': 'Raw event list',
  '社交证明 interest': 'Social-proof interest',
  'pathPrefix 或 eventName + days（默认 7）。': 'pathPrefix or eventName, plus days (default 7).',
  '列出 Key（仅 prefix）': 'List keys (prefix only)',
  '创建 Key': 'Create a key',
  '明文 key 仅在响应中返回一次。scopes: collect | read | admin': 'The plain key is returned only once in the response. scopes: collect | read | admin',
  '站点详情': 'Website details',
  '修改站点设置（admin）': 'Update website settings (admin)',
  'name / domain / timezone（IANA，null=服务器时区）/ retentionDays（0=永久，null=服务器默认）。修改时区会按新时区重建全部历史聚合。':
    'name / domain / timezone (IANA; null = server timezone) / retentionDays (0 = forever; null = server default). Changing the timezone rebuilds all historical rollups in the new zone.',
  '永久删除站点（全局 admin）': 'Permanently delete a website (global admin)',
  '连同全部事件、汇总、目标、漏斗与密钥一起删除，不可恢复。': 'Deletes all events, rollups, goals, funnels, keys, and growth records with it. Irreversible.',
  '立即清理明细事件（admin）': 'Clean up raw events now (admin)',
  '删除早于 days 天的原始事件与访客明细；每日汇总保留。缺省使用站点保留天数（或 PULSE_RETENTION_DAYS）。':
    'Deletes raw events and visitor rows older than `days`; daily totals are kept. Defaults to the website retention (or PULSE_RETENTION_DAYS).',
  '列出全局 Key（仅 prefix，全局 admin）': 'List global keys (prefix only, global admin)',
  '需要全局 admin 权限。默认仅返回不绑定单站的全局 Key（websiteId 为 null）；传 scope=all 可列出全部 Key。':
    'Requires global admin. Returns only unbound global keys (websiteId is null) by default; pass scope=all to list all keys.',
  '筛选范围：global（仅全局，默认）或 all（全部）': 'Filter scope: global (global keys only, default) or all (all keys)',
  '创建全局 Key（全局 admin）': 'Create a global key (global admin)',
  '创建不绑定单站的全局 API Key（例如跨站只读 read Key 供 MCP 或脚本查询）。明文 key 仅在响应中返回一次。scopes: collect | read | admin':
    'Create an unbound global API key (e.g. a cross-site read key for MCP or scripts). The plain key is returned only once in the response. scopes: collect | read | admin',
  '吊销 Key': 'Revoke a key',

  // Reports, Retention, Attribution, Goals, Funnels
  '一次返回整页报表': 'Whole report in one call',
  '总数、按日序列、可选对比（compare=prev|year）、页面/事件/来源/渠道排行与目标转化。所有筛选同时作用于每一部分。':
    'Totals, daily series, optional comparison (compare=prev|year), top pages / events / referrers / channels and goal conversions. Every filter applies to every part.',
  '某一维度的排行': 'Ranking for one dimension',
  'by 支持全部 14 个维度（含 utm_term、utm_content）。维度自身的筛选会被忽略。':
    'by supports all 14 dimensions (including utm_term and utm_content). A filter on the dimension itself is ignored.',
  '无效的维度参数 by': 'Invalid dimension parameter `by`',
  '去重 DAU/WAU/MAU 与队列留存矩阵': 'Deduplicated DAU/WAU/MAU and cohort retention matrix',
  '返回基于 visitor_cohorts 的抗清理留存矩阵（支持按天或按周队列及自定义 offsets），以及去重 DAU/WAU/MAU 与粘性系数。':
    'Returns prune-safe cohort retention matrix (daily or weekly cohorts with custom offsets) based on visitor_cohorts, plus deduplicated DAU/WAU/MAU and stickiness.',
  '队列粒度（默认 day）': 'Cohort granularity (defaults to day)',
  '逗号分隔的留存偏移量（如 0,1,3,7,14,30）': 'Comma-separated retention offsets (e.g. 0,1,3,7,14,30)',
  '无效的留存粒度参数': 'Invalid retention granularity parameter',
  '全渠道归因、UTM 表现与零链接归因倍率': 'Omni-channel attribution, UTM performance, and zero-link attribution multiplier',
  '支持 session / first_touch / last_non_direct 归因模型、全量 UTM 维度汇总以及零链接归因倍率（支持站内、GitHub 14d 引用与合并模式）。':
    'Supports session / first_touch / last_non_direct attribution models, full UTM breakdown, and zero-link attribution multiplier (site, GitHub 14d referrer, or combined).',
  '归因模型（默认 session）': 'Attribution model (defaults to session)',
  '可选：按指定转化目标计算转化数与转化率': 'Optional: compute conversions and conversion rate for a specific goal',
  '零链接归因数据源（默认 site）': 'Zero-link attribution source (defaults to site)',
  '逗号分隔的分子渠道 token（默认 direct,organic_search）': 'Comma-separated numerator channel tokens (defaults to direct,organic_search)',
  '逗号分隔的分母渠道 token（默认 t.co）': 'Comma-separated denominator channel tokens (defaults to t.co)',
  '无效的归因参数': 'Invalid attribution parameters',
  '站点或目标不存在': 'Website or goal not found',
  '目标及转化率': 'Goals and conversion rates',
  '创建目标（admin）': 'Create a goal (admin)',
  'type=event：value 为事件名；type=path：value 以 / 开头，结尾 * 表示前缀。':
    'type=event: value is the event name; type=path: value starts with / and a trailing * means prefix.',
  '删除目标（admin）': 'Delete a goal (admin)',
  '漏斗及各步骤访客数': 'Funnels with visitors per step',
  '每一步必须在上一步之后 windowMinutes 分钟内完成；按访客计。支持 groupBy 细分及全部筛选参数。':
    'Each step must happen within windowMinutes of the previous one; counted per visitor. Supports groupBy segmentation and all filter parameters.',
  '无效的 groupBy 参数': 'Invalid groupBy parameter',
  '创建漏斗（admin）': 'Create a funnel (admin)',
  '单个漏斗分析结果': 'Single funnel analysis result',
  '查询指定漏斗的各步骤转化，支持 groupBy 细分与 14 维筛选。': 'Evaluates step conversions for a specific funnel with optional groupBy segmentation and 14-dimension filtering.',
  '漏斗不存在': 'Funnel not found',
  '更新漏斗（admin）': 'Update funnel (admin)',
  '删除漏斗（admin）': 'Delete a funnel (admin)',

  // Share
  '创建/重置只读分享链接（admin）': 'Create or rotate the read-only share link (admin)',
  '停止分享（admin）': 'Stop sharing (admin)',
  '公开只读报表': 'Public read-only report',
  '无需 key，凭分享链接 token 访问；参数同 /v1/websites/{id}/report，仅返回站点名称、域名与时区。另有 /breakdown、/funnels。':
    'No key needed; access with the share token. Same parameters as /v1/websites/{id}/report; returns only the website name, domain and timezone. Also /breakdown and /funnels.',
  '分享链接不存在': 'Share link not found',
  '公开只读维度排行': 'Public read-only breakdown',
  '无需 key，凭分享链接 token 获取单一维度排行。': 'No key needed; retrieves a single-dimension breakdown via share token.',
  '公开只读漏斗报表': 'Public read-only funnels report',
  '无需 key，凭分享链接 token 获取漏斗分析（单次查询跨度上限 90 天、最多 10 个漏斗）。':
    'No key needed; retrieves funnel analytics via share token (range capped at 90 days, max 10 funnels).',

  // Channels
  '列出外部渠道连接器与接入汇总': 'List external channel connectors and ingestion summary',
  '需要 read 作用域。站点绑定 Key 仅可见所属站点数据。': 'Requires read scope. Site-bound keys only see their assigned website.',
  '可选：按站点 ID 过滤': 'Optional: filter by website ID',
  '创建或更新外部渠道连接器（admin）': 'Create or update external channel connector (admin)',
  '配置 App Store、GitHub、X、中继节点或自定义渠道连接器与 Webhook 密钥。':
    'Configure App Store, GitHub, X, Relay, or custom channel connectors and webhook secrets.',
  '权限不足': 'Forbidden',
  '幂等写入外部渠道指标或快照（collect / admin）': 'Idempotently ingest external channel metrics or snapshots (collect / admin)',
  '支持按日指标 upsert（daily 模式）或中继节点实时状态快照（snapshot 模式）。':
    'Supports daily metric upserts (daily mode) or live node status snapshots (snapshot mode).',
  '批量导入外部渠道 JSON/CSV 数据（admin）': 'Bulk import external channel JSON/CSV data (admin)',
  '支持 JSON 记录数组或 RFC-4180 CSV（需含 day 列），单次最多 1000 条。': 'Supports JSON record arrays or RFC-4180 CSV (requires a `day` column), up to 1000 rows.',
  'CSV 或 JSON 格式错误': 'Malformed CSV or JSON payload',
  '外部渠道签名 Webhook 接入': 'Signed external channel webhook ingest',
  '支持使用连接器配置的 webhookSecret 进行 HMAC-SHA256 验签（x-pulse-signature 或 x-hub-signature-256），或携带 collect API Key。':
    'Verifies HMAC-SHA256 signature (x-pulse-signature or x-hub-signature-256) against the connector webhookSecret, or authenticates with a collect API key.',
  '外部渠道类型': 'External channel provider',
  '可选：目标站点 ID': 'Optional: target website ID',
  '可选：来源标识': 'Optional: source key',
  'Webhook 签名无效或未认证': 'Invalid webhook signature or unauthenticated',
  '失败次数过多': 'Too many failed attempts',
  '查询外部渠道日指标与快照历史': 'Query external channel daily metrics and snapshot history',
  '需要 read 作用域。支持按渠道、sourceKey、日期范围筛选，并可附带快照列表。':
    'Requires read scope. Supports filtering by channel, sourceKey, and day range, with optional snapshot history.',

  // Cockpit
  '站点级增长驾驶舱': 'Website-scoped growth cockpit',
  '返回指定站点的 App Store、GitHub、零链接倍率、中继节点快照、三端共振趋势、自媒体诊断、漏斗、实验与 VOC 汇总。':
    'Returns website-scoped App Store, GitHub, zero-link multiplier, relay snapshots, resonance chart, social media diagnostics, funnels, experiments, and VOC summary.',
  '时间窗天数（1..90，默认 7）': 'Window length in days (1..90, defaults to 7)',
  'YYYY-MM-DD（起始日期）': 'YYYY-MM-DD (start day)',
  'YYYY-MM-DD（结束日期）': 'YYYY-MM-DD (end day)',
  '全局产品增长驾驶舱': 'Global product growth cockpit',
  '聚合 App Store、GitHub、零链接倍率、中继节点、三端共振曲线、自媒体诊断、实验与 VOC 摘要。':
    'Aggregates App Store, GitHub, zero-link multiplier, relay nodes, multi-end resonance curves, social media diagnostics, experiments, and VOC summary.',
  '可选：限定为单个站点视图': 'Optional: scope cockpit view to a single website',

  // Diagnosis and recorded changes
  '诊断：下一步该做什么': 'Diagnosis: what to do next',
  '比较各来源、活动、页面、设备的转化，指出投放、SEO、GEO 与转化流失上值得做的事。每条结论带依据、样本量、可信度和建议动作；样本不够的分组只标记、不下结论。与 MCP 的 diagnose_* 工具结果一致。':
    'Compares conversion across sources, campaigns, pages, and devices, and points out what is worth doing in acquisition, SEO, GEO, and conversion. Every finding carries evidence, sample size, confidence, and a suggested action; groups with too few visitors are marked, never judged. Same results as the diagnose_* MCP tools.',
  '按哪个目标判断（默认完成人数最多的事件目标）': 'Goal to judge by (default: the event goal reached by most visitors)',
  '结论的语言（默认 en）': 'Language of the findings (default: en)',
  '改动记录及前后对比': 'Recorded changes with before/after comparison',
  '每条改动附带前后各 7～28 天的访客数和转化率，以及同期其他访客的变化。':
    'Each change comes with visitors and conversion rate for 7–28 days before and after, next to everyone else over the same days.',
  '记录一次改动（collect / admin）': 'Record a change (collect / admin)',
  'segment 取自诊断结论，表示这次改动针对哪一组访客；不填表示针对全站。day 默认今天（站点时区）。':
    'segment comes from a finding and says which group of visitors the change targets; leave it out for site-wide changes. day defaults to today in the website timezone.',
  '删除一条改动记录（admin）': 'Delete a recorded change (admin)',
  '改动记录不存在': 'Change not found',

  // Experiments
  '列出实验': 'List experiments',
  '创建 A/B 或营销实验（admin）': 'Create an A/B or marketing experiment (admin)',
  '获取实验详情': 'Get experiment details',
  '实验不存在': 'Experiment not found',
  '更新实验配置或状态（admin）': 'Update experiment configuration or status (admin)',
  '删除实验（admin）': 'Delete experiment (admin)',
  '录入或累加实验变体指标（collect / admin）': 'Record or increment experiment variant metrics (collect / admin)',
  '计算实验各变体转化、提升幅度与显著性检验': 'Compute experiment variant conversions, lift, and significance test',
  '汇总手动录入指标与站内自动标记实验事件，计算 CTR、转化率、Lift 与双比例 Z 检验 p-value。':
    'Combines manual variant metrics with auto-tagged site events to compute CTR, conversion rate, lift, and two-proportion Z-test p-value.',

  // VOC
  '多维检索用户之声（VOC）反馈': 'Query Voice of Customer (VOC) feedback',
  '关键词搜索': 'Full-text keyword filter',
  '写入单条或批量 VOC 反馈（collect / admin）': 'Create single or batch VOC feedback items (collect / admin)',
  '分诊或更新 VOC 反馈条目（admin）': 'Triage or update a VOC feedback item (admin)',
  'VOC 条目不存在': 'VOC feedback item not found',
  '删除 VOC 反馈条目（admin）': 'Delete a VOC feedback item (admin)',

  // MCP
  'MCP Streamable HTTP JSON-RPC 端点': 'MCP Streamable HTTP JSON-RPC endpoint',
  '基于 @modelcontextprotocol/sdk 的无状态 Streamable HTTP 服务端点。要求至少 read 作用域（未认证返回 401 + WWW-Authenticate）；各工具按需强制校验 collect / admin / 全局 admin 与站点边界。':
    'Stateless Streamable HTTP MCP server endpoint powered by @modelcontextprotocol/sdk. Requires at least read scope (returns 401 + WWW-Authenticate when unauthenticated); tools enforce collect / admin / global-admin scopes and website boundaries.',
  '可选 MCP 会话标识': 'Optional MCP session ID',
  'JSON-RPC 2.0 响应或 SSE 事件流': 'JSON-RPC 2.0 response or SSE event stream',
  'JSON 或 MCP 请求格式错误': 'Malformed JSON or invalid MCP request',
  '未认证（响应头含 WWW-Authenticate: Bearer realm="pulse-mcp"）': 'Authentication required (includes WWW-Authenticate: Bearer realm="pulse-mcp")',
  '权限作用域不足或 CSRF 校验失败': 'Insufficient scope or CSRF verification failed',
  '请求体超过 512KB 上限': 'Request body exceeds 512KB limit',
  'MCP Streamable HTTP SSE 监听端点': 'MCP Streamable HTTP SSE stream endpoint',
  '需要至少 read 作用域的认证凭据；客户端须携带 Accept: text/event-stream 以建立 SSE 流（否则返回 406）。':
    'Requires at least read scope; clients must send Accept: text/event-stream to open an SSE stream (otherwise returns 406).',
  'SSE 事件流': 'SSE event stream',
  '权限作用域不足': 'Insufficient scope',
  '客户端未声明 Accept: text/event-stream': 'Client must accept text/event-stream',
  '关闭 MCP 会话端点': 'Close MCP session endpoint',
  '需要至少 read 作用域；无状态模式下直接返回 200；使用 CookieAuth 时需携带 x-csrf-token。':
    'Requires at least read scope; returns 200 in stateless mode; x-csrf-token is required when using CookieAuth.',
  '会话已关闭': 'Session closed',
}
