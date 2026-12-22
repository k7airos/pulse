<div align="center">
  <img src="./public/favicon.svg" width="64" height="64" alt="Pulse logo" />
  <h1>Pulse</h1>
  <p><strong>自托管、Agent 优先的产品流量分析与增长营销平台 —— 仅依赖单个 SQLite 文件。</strong></p>

  <p>
    <a href="https://github.com/k7airos/pulse/actions/workflows/ci.yml"><img src="https://github.com/k7airos/pulse/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/k7airos/pulse/releases"><img src="https://img.shields.io/github/v/release/k7airos/pulse?color=750EE4" alt="Release" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-750EE4.svg" alt="MIT License" /></a>
    <a href="https://www.npmjs.com/package/@akairos/nuxt-pulse"><img src="https://img.shields.io/npm/v/@akairos/nuxt-pulse?color=750EE4&label=%40akairos%2Fnuxt-pulse" alt="@akairos/nuxt-pulse on npm" /></a>
    <img src="https://img.shields.io/badge/node-%3E%3D22-339933.svg" alt="Node >= 22" />
    <img src="https://img.shields.io/badge/storage-SQLite-003B57.svg" alt="SQLite" />
    <a href="./docs/AGENT.md"><img src="https://img.shields.io/badge/MCP-40_Tools-750EE4.svg" alt="MCP 40 Tools" /></a>
  </p>

  <p>
    <a href="./README.md">English</a> · <strong>简体中文</strong>
  </p>

  <p>
    <a href="#快速开始">快速开始</a> ·
    <a href="#接入-ai-agentmcp">MCP 与 Agent</a> ·
    <a href="#埋点与外部渠道接入">埋点与渠道</a> ·
    <a href="#环境变量配置">配置说明</a> ·
    <a href="./docs/API.md">HTTP API</a> ·
    <a href="./docs/MIGRATE_FROM_UMAMI.md">从 Umami 迁移</a>
  </p>
</div>

---

Pulse 是**注重隐私的网站与产品统计**（浏览量、自定义事件、多步漏斗、留存），并且会**直接告诉你下一步做什么**：预算往哪挪、搜索和 AI 推荐（SEO / GEO）先改哪几页、访客在哪一步流失。用一条命令接上你自己的 AI，就能直接问它，它看到的结论和数字与页面上的完全一样。**增长驾驶舱**再汇总归因、A/B 实验、社群 VOC 反馈，以及 App Store、GitHub、X、中继节点等外部指标。无需部署 ClickHouse / Postgres / Redis，单文件 SQLite 开箱即用。

![诊断](./docs/screenshots/insights-zh.png)

| 站点报表与联动筛选 | 目标与转化漏斗 |
| --- | --- |
| ![报表](./docs/screenshots/report-zh.png) | ![目标与漏斗](./docs/screenshots/goals-zh.png) |
| **多站点总览** | **增长驾驶舱** |
| ![总览](./docs/screenshots/overview-zh.png) | ![增长驾驶舱](./docs/screenshots/cockpit-zh.png) |

> 以上截图均基于脚本生成的模拟演示数据渲染。

## 核心特性

- **给结论，不只给图表：** 每条诊断说清一件要做的事，附上数据依据、样本量和大致影响。样本太少的分组会直接标明，不参与排名。改动上线后记一笔，满一周就能看到前后对比。
- **直接问自己的 AI：** 每个站点的「接入」页给出可以直接粘贴的命令或配置，支持 Claude Code、Codex、Cursor、VS Code Copilot、Gemini CLI 和 Claude，密钥默认只能读这一个站点。每个 Pulse 还自带一份 [Agent Skill](https://agentskills.io)，教 AI 把结论落到你项目的代码里。
- **Agent 优先架构（MCP + OpenAPI）：** 界面上的每一张图表与管理操作均由 `/v1/*` 驱动，提供中英双语 OpenAPI 3.0（`/v1/openapi.json`），并内置 **40 个权限隔离的 MCP 工具**，同时支持远程 Streamable HTTP（`/v1/mcp`）与本地 `stdio`（`pnpm mcp`）。
- **产品增长驾驶舱（`/cockpit`）：** 在同一视图汇总站内流量与外部增长渠道——App Store 下载/曝光（支持滞后窗口对齐）、GitHub Stars 与 7d 访客、中继节点去重 DAU。只显示已经接入的来源。
- **全漏斗转化与留存热力图：** 支持步骤时间窗约束的多步有序漏斗与多维度拆解对比（`?groupBy=channel|utm_source|device|country|experiment`），以及去重 DAU/WAU/MAU 粘性与不受原始事件清理影响的 `D0`–`D30` 留存队列。
- **多触点归因与零链接归因倍率：** 完整覆盖 `utm_source` / `medium` / `campaign` / `term` / `content`，支持 `session`、`first_touch`、`last_non_direct` 归因模型，内置**零链接归因倍率**（`(官网直达 + 自然搜索) / 社媒短链`），量化口碑搜名与主页 Bio 引流放大效应。
- **A/B 增长实验与社群 VOC：** 记录多变体曝光、点击与转化，自动计算提升率与双比例 Z 检验显著性（`pValue`、`significant95`）；集中管理并检索来自 X、GitHub、社群等渠道的用户反馈（VOC）。
- **跨设备账号登录 + 最小权限 API Key：** 支持单管理员账号密码跨电脑登录（服务端 `scrypt` 哈希、`HttpOnly` 会话 Cookie、CSRF 校验与多设备会话管理/踢出），同时保留 `collect` / `read` / `admin` 作用域 API Key 供脚本与 Agent 调用。
- **极简部署与默认隐私：** 单个 SQLite 文件（WAL 模式），无第三方运行时请求；前端埋点不种 Cookie，服务端不存原始 IP 与原始 User-Agent，入库前自动剥离非 UTM 查询参数。
- **中英双语与全端响应式：** 完整支持简体中文 / English 切换、浅色 / 深色主题（`@akairos/design`）及桌面与移动端视口自适应。

---

## 快速开始

### Docker Compose（推荐）

```bash
git clone https://github.com/k7airos/pulse.git && cd pulse

# 可选：直接通过环境变量预置跨设备管理员账号（密码至少 12 位）
export PULSE_ADMIN_USERNAME=admin
export PULSE_ADMIN_PASSWORD='change-me-to-a-strong-password'

docker compose up -d
```

打开 <http://127.0.0.1:4592>，即可在任意电脑使用管理员账号密码登录。

> **未设置 `PULSE_ADMIN_PASSWORD`？** 读取首次启动自动生成的初始引导 Key，在网页端完成一次性管理员账号初始化即可：
> ```bash
> docker compose exec pulse cat /data/BOOTSTRAP_ADMIN_KEY.txt
> ```

数据持久化在 `pulse-data` 卷中。容器默认仅监听本机回环 `127.0.0.1:4592`，生产环境请在前方配置带 HTTPS 的反向代理（如 Caddy 或 Nginx）：

```caddyfile
pulse.example.com {
    reverse_proxy 127.0.0.1:4592
}
```

接入可信反向代理后，请设置环境变量 `PULSE_TRUST_PROXY=1`，以便限流与国家/地区解析读取真实客户端 IP。

### 源码直接运行（Node.js 22+）

```bash
pnpm install
pnpm build
PULSE_DATA_DIR=./.data PORT=4592 node .output/server/index.mjs
```

---

## 接入 AI Agent（MCP）

在 Pulse 里打开站点，进入「接入」，选你用的 AI，把显示的内容粘贴过去。Claude Code 是这两条：

```bash
claude mcp add --transport http pulse https://pulse.example.com/v1/mcp --header "Authorization: Bearer pk_live_…"
npx skills add https://pulse.example.com -y -a claude-code   # 可选：教 AI 怎么读诊断、怎么落到代码上
```

然后直接问，例如：

> 看一下我网站最近的数据，接下来最该做的三件事是什么？
>
> 访客在哪一步流失最多？打开对应的代码，告诉我具体怎么改。

ChatGPT 网页版只接受 OAuth 授权的连接，请在「诊断」页点「复制诊断给 AI」再粘贴过去。ChatGPT 桌面版读的是 Codex 的配置。

MCP 服务基于官方 `@modelcontextprotocol/sdk`，权限（`read` / `collect` / `admin`）和单站点隔离与 REST API 一致。每把密钥只看得到自己能用的工具。

### 方式一：远程 Streamable HTTP（`/v1/mcp`）

其他支持 HTTP MCP 的客户端：

```json
{
  "mcpServers": {
    "pulse": {
      "type": "http",
      "url": "https://pulse.example.com/v1/mcp",
      "headers": {
        "Authorization": "Bearer pk_live_yourScopedApiKey"
      }
    }
  }
}
```

### 方式二：本地 `stdio`（`pnpm mcp`）

```json
{
  "mcpServers": {
    "pulse": {
      "command": "node",
      "args": ["/absolute/path/to/pulse/server/mcp/stdio.ts"],
      "env": {
        "PULSE_DATA_DIR": "/absolute/path/to/pulse/.data",
        "PULSE_MCP_API_KEY": "pk_live_yourScopedApiKey"
      }
    }
  }
}
```

| 工具分组 | 所需权限 | 数量 | 覆盖能力 |
| --- | --- | --- | --- |
| **诊断** | `read`（`log_change` 需要 `collect`） | 5 | 投放、SEO/GEO、转化的下一步建议；改动记录与前后对比 |
| **流量与留存分析** | `read` | 12 | 多站点总览、站点全量报表、维度拆解、时间序列、留存队列、多触点归因、漏斗、目标、页面热度 |
| **增长驾驶舱与 VOC** | `read` | 6 | 增长驾驶舱聚合、外部渠道与指标查询、实验列表与显著性结果、VOC 反馈检索 |
| **数据与指标写入** | `collect` | 5 | 单条/批量埋点事件、外部渠道日指标与节点快照写入、实验变体数据录入、VOC 反馈提交 |
| **站点与增长管理** | `admin` | 12 | 创建/修改/清理站点、管理目标/漏斗/分享链接/API Key、渠道连接器、CSV/JSON 导入、实验与 VOC 流转 |

完整的 40 个工具清单与调用示例请参阅 [docs/AGENT.md](./docs/AGENT.md)。

---

## 埋点与外部渠道接入

### 1. 网页脚本埋点（`< 5 KB`）

```html
<script defer src="https://pulse.example.com/script.js"
  data-website-id="ws_xxxxxxxx"
  data-auto-track="true"></script>
```

发送自定义事件（添加 `data-do-not-track="true"` 可遵循浏览器 DNT 设置）：

```js
window.pulse?.track('signup', { plan: 'pro', billing: 'annual' })
```

### 2. Nuxt 模块（`@akairos/nuxt-pulse`）

```bash
pnpm add @akairos/nuxt-pulse
```

自动追踪路由切换（基于 `sendBeacon` 免预检上报），自动导入 `trackPulseEvent` 与 `trackPulsePageview`。详见 [`packages/nuxt-pulse`](./packages/nuxt-pulse)。

### 3. 外部渠道数据接入与 Webhook

可通过 REST 接口、CSV/JSON 批量导入、`x-pulse-signature` HMAC-SHA256 签名 Webhook（`POST /v1/channels/webhook/:provider`）或驾驶舱右上角「外部接入」弹窗，将 App Store、GitHub、X 或中继节点指标汇入增长驾驶舱：

```bash
curl -s -X POST "https://pulse.example.com/v1/channels/ingest" \
  -H "Authorization: Bearer $COLLECT_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "channel": "appstore",
    "sourceKey": "acme-ios",
    "lagDays": 2,
    "day": "2026-11-30",
    "metrics": { "downloads": 106, "impressions": 3621 }
  }'
```

### 4. 广告花费

给活动填上花费，诊断就会按每个转化的成本来比较，而不只看转化率。可以在「诊断 → 投放」里填，也可以让 AI 记，或者用接口上报：渠道是 `ads`，`sourceKey` 是对应的 UTM 标记。

```bash
curl -s -X POST "https://pulse.example.com/v1/channels/ingest" \
  -H "Authorization: Bearer $COLLECT_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "websiteId": "site_…", "channel": "ads", "sourceKey": "google / cpc / brand", "day": "2026-12-01", "metrics": { "spend": 42.5 } }'
```

---

## 30 秒上手 HTTP API

```bash
export PULSE="http://127.0.0.1:4592"
export KEY="pk_live_…"

# 全部站点概览与全局增长驾驶舱
curl -s "$PULSE/v1/overview" -H "x-api-key: $KEY"
curl -s "$PULSE/v1/cockpit?days=7" -H "x-api-key: $KEY"

# 下一步做什么：每条结论附依据、样本量和建议动作
curl -s "$PULSE/v1/websites/$ID/insights?days=28&lang=zh" -H "x-api-key: $KEY"

# 站点综合报表（支持环比对比与任意维度组合过滤）
curl -s "$PULSE/v1/websites/$ID/report?days=7&compare=prev&device=mobile" -H "x-api-key: $KEY"

# 留存队列、零链接归因倍率与按渠道拆解的漏斗转化
curl -s "$PULSE/v1/websites/$ID/retention?range=30d" -H "x-api-key: $KEY"
curl -s "$PULSE/v1/websites/$ID/attribution?days=14&model=first_touch" -H "x-api-key: $KEY"
curl -s "$PULSE/v1/websites/$ID/funnels/$FUNNEL_ID?days=30&groupBy=channel" -H "x-api-key: $KEY"
```

启动实例后可直接访问 `/docs` 查看交互式接口文档，完整路由表见 [docs/API.md](./docs/API.md)。

---

## 环境变量配置

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PULSE_DATA_DIR` | `./.data`（Docker 内为 `/data`） | SQLite 数据库及 WAL 文件存储目录 |
| `PULSE_ADMIN_USERNAME` | `admin` | 配合 `PULSE_ADMIN_PASSWORD` 首次启动预置的管理员用户名 |
| `PULSE_ADMIN_PASSWORD` | — | 首次启动预置跨设备管理员密码（至少 12 位） |
| `PULSE_ADMIN_EMAIL` | — | 可选的管理员邮箱 |
| `PULSE_BOOTSTRAP_ADMIN_KEY` | 自动生成 | 固定初始全局管理员 API Key（至少 24 位）；未设置时生成并写入 `BOOTSTRAP_ADMIN_KEY.txt` |
| `PULSE_ALLOW_OPEN_SETUP` | `0` | 设为 `1` 时，在尚无管理员账号时允许免 Bootstrap Key 调用 `/v1/auth/setup` |
| `PULSE_SESSION_TTL_DAYS` | `30` | 浏览器登录会话有效期天数（`1`–`365`） |
| `PULSE_COOKIE_SECURE` | 自动识别 HTTPS | 显式设为 `1` 或 `0` 可强制开启或关闭会话 Cookie 的 `Secure` 属性 |
| `PULSE_TRUST_PROXY` | `0` | 前置可信反向代理时设为 `1`（启用 `X-Forwarded-For` / `X-Forwarded-Proto` / CDN 国家头读取） |
| `PULSE_ENFORCE_ORIGIN` | `1` | 设为 `0` 可关闭浏览器匿名埋点上报对站点登记域名 `Origin` 的校验 |
| `PULSE_WEBHOOK_ENC_KEY` | 自动生成 | 用于加密存储外部渠道 Webhook 密钥的主密钥（至少 16 位） |
| `PULSE_RETENTION_DAYS` | `0`（永久保留） | 原始事件明细默认保留天数（每日汇总与留存队列长期保留；可在站点设置中单独覆盖） |
| `PULSE_BACKUP_KEEP` | `7` | 数据目录的 `backups/` 里保留几份每日数据库备份（`0` = 不自动备份） |
| `PULSE_MCP_API_KEY` | — | 本地 `stdio` MCP 模式（`pnpm mcp`）使用的 API Key |
| `PORT` / `HOST` | `4592`（Docker 内为 `3000`） | 服务监听端口与绑定地址 |

### 备份

Pulse 每天把数据库复制一份到数据目录的 `backups/`，保留最近 7 份。升级要改动已有数据时，也会先复制一份，没复制成就先不改。磁盘剩余空间不到数据库的两倍时不会备份。

要恢复某一份，先停掉 Pulse，删除 `pulse.sqlite-wal` 和 `pulse.sqlite-shm`，再用备份替换 `pulse.sqlite`。Docker 是这样：

```bash
docker compose stop
docker compose run --rm pulse sh -c 'cd /data && rm -f pulse.sqlite-wal pulse.sqlite-shm && cp backups/pulse-2026-12-22.sqlite pulse.sqlite'
docker compose up -d
```

备份和数据库在同一块磁盘上，请另外存一份到别处。已删除的访问记录和站点，会留在旧备份里，直到旧备份被替换。

---

## 隐私与安全

- **默认最小化采集：** 埋点脚本不使用 Cookie，不持久化客户端 IP 与原始 User-Agent，自动过滤爬虫流量，并在入库前剥离页面 URL 中的非 UTM 查询参数。
- **适度而严密的纵深防御：** 绑定站点域名的 `Origin` 校验（拒绝 `Origin: null` 绕过）、流式请求体体积熔断（超限提前返回 `413`）、`scrypt` 密码哈希、`HttpOnly; SameSite=Lax` 会话与常量时间 CSRF 校验、代理感知限流与暴力枚举锁定、CSV 原型污染防护——同时保持合法浏览器免密埋点与公开分享页零阻碍可用。
- 安全漏洞上报与运维加固清单请参阅 [SECURITY.md](./SECURITY.md)。

---

## 本地开发与测试

```bash
pnpm install
pnpm dev                                                        # 启动开发服务 http://localhost:4592
pnpm typecheck                                                  # Nuxt + Vue 严格类型检查
pnpm test                                                       # 运行单元、接口与安全回归测试（Vitest）
pnpm test:e2e                                                   # 运行全量 4 层黑盒 E2E 与 Chromium UI 测试
pnpm release                                                    # 交互式升版、更新 CHANGELOG、提交并打 v* Tag
node scripts/seed-demo.mjs http://127.0.0.1:4592 <admin-key>    # 注入 8 周的模拟演示数据（约 5 分钟）
```

技术栈：Nuxt 4、Nitro、Nuxt UI、[`@akairos/design`](https://www.npmjs.com/package/@akairos/design)、`better-sqlite3`、Drizzle ORM、Zod、`@modelcontextprotocol/sdk`。

## 许可证

[MIT](./LICENSE)
