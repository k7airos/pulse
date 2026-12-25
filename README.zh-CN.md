<div align="center">
  <img src="./public/favicon.svg" width="72" height="72" alt="" />
  <h1>Pulse</h1>
  <p><strong>自托管的网站统计，直接告诉你下一步该做什么。</strong></p>
  <p>Pulse 在你自己的服务器上统计访客和转化，然后指出哪个活动该减预算、哪个页面该先改、哪种设备上流失偏多。接上你自己的 AI，直接问就行。</p>

  <p>
    <a href="https://github.com/k7airos/pulse/actions/workflows/ci.yml"><img src="https://github.com/k7airos/pulse/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/k7airos/pulse/releases"><img src="https://img.shields.io/github/v/release/k7airos/pulse?color=750EE4" alt="最新版本" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-750EE4.svg" alt="MIT 许可证" /></a>
    <a href="./docs/AGENT.md"><img src="https://img.shields.io/badge/MCP-40_tools-750EE4.svg" alt="40 个 MCP 工具" /></a>
    <a href="https://www.npmjs.com/package/@akairos/nuxt-pulse"><img src="https://img.shields.io/npm/v/@akairos/nuxt-pulse?color=750EE4&label=nuxt-pulse" alt="npm 上的 @akairos/nuxt-pulse" /></a>
  </p>

  <p><a href="./README.md">English</a> · <strong>简体中文</strong></p>

  <p>
    <a href="#亮点">亮点</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#用法">用法</a> ·
    <a href="#正式部署">正式部署</a> ·
    <a href="#适不适合你">适不适合你</a> ·
    <a href="#文档">文档</a>
  </p>
</div>

![诊断页：按重要程度排好的待办，每条都有数据依据和大致影响](./docs/screenshots/diagnosis-zh.png)

<p align="center"><sub>本页的截图和示例结果都来自 Pulse 自带的<a href="#用演示数据试一试">演示数据</a>。</sub></p>

| 你想知道 | Pulse 的回答 |
| --- | --- |
| 预算该往哪挪？ | Facebook 的 `summer-video` 花了 872，换来 1 个注册；邮件里的 `spring-launch` 花了 140，换来 32 个。先挪两三成，跑一周看看。 |
| 人在哪里流失？ | 手机访客注册率 6.4%，其他设备 14%。追平的话，同样的流量大约多 77 个注册。 |
| ChatGPT 给我带人了吗？ | AI 助手带来 181 个访客，转化率 25%，其他来源是 9.1%。其中 107 人来自 ChatGPT。他们常进的 `/changelog`、`/guide/config`、`/guide/install` 要保持最新。 |
| 上次的改动有用吗？ | `/pricing` 换首屏之前转化率 9.6%，之后 26%。同一段时间，其他访客从 13% 降到 9.9%。 |

## 亮点

### 一张排好序的待办

「**诊断**」把最近 28 天（时间可以自己选）的数据整理成一张待办。每条说清改哪一处，附上依据的数字；能估算的，还会写明改好大约值多少个转化。

人数太少时，它不下结论。一组访客至少要有 20 人，差距达到三成，而且不太可能是碰巧（p < 0.01），才会被判为偏高或偏低。人数不够的，会写明大约还差多少人。

**怎么用：** 打开站点，进入「**诊断**」，选好目标和时间。「**投放**」「**搜索与 AI**」「**转化**」里是各部分的图表和明细。

### 直接问你自己的 AI

你的 AI 通过 [MCP](https://modelcontextprotocol.io) 读到的结论和数字，与页面上完全一样。如果它就在你的项目里工作，还能打开对应的代码，把改法写出来。

> **你：** 访客在哪一步流失最多？打开对应的代码，告诉我具体怎么改。
>
> **Claude Code：** **流失最多、确实在离开的一步是 `/guide/install`**：在看过多页但没注册的访问里，935 次到过这页，528 次在这里结束（56%，其他页平均 38%）。建议先修手机端（改动小），再改安装页和注册表单。［……］
>
> 手机访客注册率 6.4%（986 人中 63 人），其他设备 14%。追平的话，28 天大约多 77 个注册。
>
> 我看到的所有页面都缺 `viewport`，所以真机会按约 980px 的桌面宽度渲染，字和输入框都很小。在每个页面的 `<meta charset="utf-8">` 后面加：
>
> ```html
> <meta name="viewport" content="width=device-width, initial-scale=1">
> ```
>
> ［……］上线后我可以在 Pulse 记一笔，一周后对比效果。

<sub>真实回答，有删节。Claude Code（Sonnet 5.6），演示项目里事先埋了几处毛病。</sub>

![接入页：统计代码、可选的 AI 客户端，以及可以直接问的问题](./docs/screenshots/ask-your-ai-zh.png)

**怎么用：** 打开「**接入**」，选你用的 AI，点「**生成命令**」，在项目文件夹里运行。Claude Code、Codex、Cursor、VS Code Copilot、Gemini CLI、Claude 网页和桌面版都有现成的配置，其他支持 MCP 的客户端可以用通用配置。ChatGPT 网页版只接受 OAuth 连接，Pulse 没有提供，请点「**复制诊断给 AI**」再粘贴过去。

每个 AI 用一把单独的密钥，默认只能读这一个站点，外加记下改动和广告花费，改不了设置，也删不了数据。密钥随时可以吊销。

### 看清 AI 助手给你带来了谁

来自 ChatGPT、Perplexity、Gemini、Claude、Copilot、DeepSeek、豆包、Kimi 等 20 个 AI 助手的访问，单独算作一个来源。做 AI 推荐（GEO）可以像做搜索（SEO）一样看数据。

![两张表：哪些 AI 助手带来访客，以及它们把人带到哪些页面](./docs/screenshots/ai-assistants-zh.png)

**怎么用：** 打开「**诊断 → 搜索与 AI**」，能看到哪个 AI 在带人、推荐的是哪些页面、这些人转化得怎么样。搜索访客在减少的页面，以及搜索能找到、AI 却从不推荐的页面，也会列出来。

### 按每个转化的成本比较活动

转化率好看的活动，也可能是最贵的那个。填上每个活动花了多少，Pulse 就会算出每个转化的成本，告诉你预算往哪挪。

![活动表：访客、转化率、花费和每个转化的成本](./docs/screenshots/cost-per-conversion-zh.png)

**怎么用：** 给链接加上 [UTM 参数](#标记活动)，然后在「**诊断 → 投放**」里点「**填花费**」。也可以让你的 AI 代填。

### 改完有没有用，一周后看结果

记下改了什么、哪天上线。满一周后，Pulse 会对比前后的访客和转化率，旁边列出同一段时间里的其他访客。整站都在涨的时候，就不会误算成这次改动的功劳。

![一笔改动记录：/pricing 改动前后的转化率，以及同期其他访客的变化](./docs/screenshots/before-after-zh.png)

**怎么用：** 改动上线时，点对应结论旁边的「**记一笔改动**」，或者让你的 AI 记。

### 发布后 24–72 小时，及时看出哪条作品卡住了

同一条短视频发到 B 站、抖音、视频号、小红书，很难一眼看出哪个平台出了问题。把每日汇总和作品快照推给 Pulse，增长驾驶舱会把播放、互动和网站访客、下载点击画在同一条趋势线上，并自动标出疑似卡池、开头留不住或完播偏低的作品。

![自媒体诊断面板：按作品聚合多平台表现，在 24 至 72 小时诊断窗口内标出异常](./docs/screenshots/social-diagnostics-zh.png)

**怎么用：** 通过 `POST /v1/channels/ingest` 以 `custom` 渠道上报（[格式见 API.md](./docs/API.md#short-videos)），然后打开「**增长驾驶舱 → 自媒体诊断**」。你的 AI 也能通过 `get_cockpit` 直接拿到同样的诊断结果。

### 常用报表都有

- **站点报表：** 页面、事件（独立成卡）、来源、UTM 标记、国家和地区、语言、浏览器、设备。点任意一行按它筛选整页，点趋势图里的某一天（也支持键盘操作）只看当天数据，还可和上一周期或去年同期对比。时间范围、对比和筛选会留在地址栏里，分享页也一样。
- **目标与漏斗：** 任何事件或页面都能设为目标。漏斗严格按步骤顺序统计，可以限制步骤之间的间隔，并按渠道、设备、国家、UTM 来源或实验拆开看。
- **留存：** 日、周、月活跃访客，以及第 0 天到第 30 天的回访比例。
- **归因：** 按会话、首次触点或末次非直接来源计算，五个 UTM 参数都支持。零链接归因倍率拿直接访问加自然搜索，和 X 上的链接点击相比，估算不带链接的帖子带来多少人。
- **实验与反馈：** A/B 实验自动算提升幅度和显著性；用户反馈原话按来源、情绪和处理状态归类。
- **增长驾驶舱：** App Store 下载、GitHub 访客和 Star、短视频趋势与 24–72 小时自媒体诊断，以及你自己的指标，和网站数据放在一起看，并会记住你上次选的站点（`?websiteId=`）。
- **全部有接口：** 每个实例自带 [OpenAPI 文档](./docs/API.md)，另有 40 个 MCP 工具、Webhook，以及 CSV 和 JSON 导入。
- **中文和 English**，浅色和深色，电脑和手机都能用。

| 站点报表 | 转化 |
| --- | --- |
| ![站点报表](./docs/screenshots/report-zh.png) | ![转化结论与漏斗](./docs/screenshots/conversion-zh.png) |
| **全部站点** | **增长驾驶舱** |
| ![全部站点总览](./docs/screenshots/overview-zh.png) | ![增长驾驶舱](./docs/screenshots/cockpit-zh.png) |

### 小，而且数据在你手里

- **一个容器，一个 SQLite 文件。** 不需要 PostgreSQL、ClickHouse 或 Redis，小站点大约占 100 MB 内存。
- **统计脚本 4.5 KB**（gzip 后 1.7 KB），不使用 Cookie。它会在浏览器的 `localStorage` 里存一个随机的访客 ID 和会话 ID，是否需要征得同意，请按你适用的规定判断。
- **尽量少存。** IP 地址和原始 User-Agent 从不保存，网址里 UTM 以外的参数入库前就会去掉，已知的爬虫不计入。
- **每天一份备份。** 升级要改动已有数据之前，也会先备份。

## 快速开始

需要先装好带 Compose 的 [Docker](https://docs.docker.com/get-started/get-docker/)。

1. **启动 Pulse。** 下面的命令会生成一个随机密码，下载并启动 Pulse，最后把密码显示出来。

   ```bash
   git clone https://github.com/k7airos/pulse.git && cd pulse
   echo "PULSE_ADMIN_PASSWORD=$(openssl rand -hex 12)" > .env
   docker compose up -d
   cat .env
   ```

   打开 <http://127.0.0.1:4592>，用 `admin` 和这个密码登录，登录后可以改密码。

   装在服务器上时，Pulse 只监听服务器本机。可以[在前面加上 HTTPS](#https)，或者在自己的电脑上开一条隧道：`ssh -L 4592:127.0.0.1:4592 you@your-server`。

2. **添加网站。** 点「**创建站点**」。Pulse 会打开「**接入**」，里面有一行这样的代码，放进每个页面的 `<head>`：

   ```html
   <script defer src="https://pulse.example.com/script.js" data-website-id="ws_…"></script>
   ```

   浏览量从这时开始统计，单页应用切换路由也会算。

3. **告诉它什么算成功。** 注册、付款或下载成功时调用一次：

   ```js
   window.pulse?.track('signup')
   ```

   收到第一次之后，「**诊断**」里会出现一个按钮，点一下就把它设为目标。`/thanks` 这样的页面也能当目标：「**概览 → 目标转化 → 添加目标**」。

4. **开始问。** 回到「**接入**」，选你用的 AI，点「**生成命令**」，在项目文件夹里运行，然后问它：

   > 看一下我网站最近的数据，接下来最该做的三件事是什么？

### 用演示数据试一试

这条命令会加入 10 个示例站点和 8 周的访问数据，请在新装的 Pulse 上运行。大约需要 5 分钟，电脑上要有 Node.js。

```bash
node scripts/seed-demo.mjs http://127.0.0.1:4592 "$(docker compose exec -T pulse cat /data/BOOTSTRAP_ADMIN_KEY.txt)"
```

## 用法

下面用 `https://pulse.example.com` 代表你的 Pulse 地址。单个站点的 API 密钥在「**接入**」里创建，能用于全部站点的在首页的「**全局密钥**」里创建。

### 记录事件

```js
window.pulse?.track('signup', { plan: 'pro', billing: 'annual' })
```

在 script 标签上加 `data-do-not-track="true"`，就会跳过在浏览器里要求不被跟踪的访客。

Nuxt 项目可以用模块代替 script 标签，装好后任何地方都能直接调用 `trackPulseEvent()` 和 `trackPulsePageview()`：

```bash
pnpm add @akairos/nuxt-pulse
```

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@akairos/nuxt-pulse'],
  pulse: { host: 'https://pulse.example.com', websiteId: 'ws_…' },
})
```

其他选项见 [`packages/nuxt-pulse`](./packages/nuxt-pulse)。

### 标记活动

Pulse 靠链接里的 UTM 参数识别活动：

```text
https://your-site.com/?utm_source=newsletter&utm_medium=email&utm_campaign=spring-launch
```

花费可以在「**诊断 → 投放 → 填花费**」里填，也可以按天上报。`sourceKey` 依次是来源、媒介和活动名：

```bash
curl -X POST "https://pulse.example.com/v1/channels/ingest" \
  -H "Authorization: Bearer $COLLECT_KEY" -H "Content-Type: application/json" \
  -d '{
    "websiteId": "site_…",
    "channel": "ads",
    "sourceKey": "newsletter / email / spring-launch",
    "day": "2026-12-01",
    "metrics": { "spend": 42.5 }
  }'
```

### 手动接入 AI

「**接入**」会替你填好地址和密钥。以 Claude Code 为例，生成的是这两条：

```bash
claude mcp add --transport http pulse https://pulse.example.com/v1/mcp --header "Authorization: Bearer pk_live_…"
npx skills add https://pulse.example.com -y -a claude-code
```

第二条可以不装。它会安装你的 Pulse 自带的 [Agent Skill](https://agentskills.io)，教 AI 怎么读诊断、怎么把结论落到你项目的代码里。

其他客户端大多认这种格式：

```json
{
  "mcpServers": {
    "pulse": {
      "type": "http",
      "url": "https://pulse.example.com/v1/mcp",
      "headers": { "Authorization": "Bearer pk_live_…" }
    }
  }
}
```

每把密钥只看得到自己能用的工具：

| 工具 | 权限 | 数量 | 用途 |
| --- | --- | --- | --- |
| 诊断 | `read`，记改动要 `collect` | 5 | 下一步做什么、改动记录和效果 |
| 统计 | `read` | 12 | 报表、维度拆解、留存、归因、漏斗、目标 |
| 增长与反馈 | `read` | 6 | 增长驾驶舱、外部渠道、实验、用户反馈 |
| 写入数据 | `collect` | 5 | 事件、渠道指标、实验结果、反馈 |
| 管理 | `admin` | 12 | 站点、目标、漏斗、分享链接、密钥、导入 |

完整清单，以及怎么用 `stdio` 在本机运行 MCP 服务，见 [docs/AGENT.md](./docs/AGENT.md)。

### 分享报表

「**设置 → 只读分享链接 → 创建分享链接**」会生成一个页面，拿到链接的人不用登录就能看，但什么都改不了。

### 接入其他数据

App Store、GitHub、X、短视频平台或你自己的指标，可以通过接口、带签名的 Webhook，或 CSV 和 JSON 导入（「**增长驾驶舱 → 外部接入**」）放进增长驾驶舱：

```bash
curl -X POST "https://pulse.example.com/v1/channels/ingest" \
  -H "Authorization: Bearer $COLLECT_KEY" -H "Content-Type: application/json" \
  -d '{
    "channel": "appstore",
    "sourceKey": "acme-ios",
    "lagDays": 2,
    "day": "2026-11-30",
    "metrics": { "downloads": 106, "impressions": 3621 }
  }'
```

B 站、抖音、视频号、小红书的每日趋势与作品诊断上报格式见 [docs/API.md#short-videos](./docs/API.md#short-videos)。

### 调用接口

页面上的内容都能从 `/v1` 取到：

```bash
curl "https://pulse.example.com/v1/websites/site_…/insights?days=28&lang=zh" -H "x-api-key: pk_live_…"
```

| 想要什么 | 请求 |
| --- | --- |
| 下一步做什么 | `/v1/websites/:id/insights?days=28` |
| 带筛选和对比的报表 | `/v1/websites/:id/report?days=7&compare=prev&device=mobile` |
| 哪些人会回来 | `/v1/websites/:id/retention?range=30d` |
| 转化从哪里来 | `/v1/websites/:id/attribution?days=14&model=first_touch` |
| 全部站点概况 | `/v1/overview` |

每个实例的 `/docs` 都有可以直接试的接口文档，全部接口见 [docs/API.md](./docs/API.md)。

## 正式部署

### HTTPS

Pulse 监听 `127.0.0.1:4592`，前面要放一个反向代理。用 [Caddy](https://caddyserver.com) 的话：

```caddyfile
pulse.example.com {
    reverse_proxy 127.0.0.1:4592
}
```

再让 Pulse 信任这个代理。不设的话，所有访客看起来都来自代理：国家一栏是空的，而且所有人加起来，每分钟最多只记 180 条浏览和事件。

```bash
echo "PULSE_TRUST_PROXY=1" >> .env
docker compose up -d
```

### 更新

```bash
git pull
docker compose up -d
```

每个版本改了什么，见[更新日志](./CHANGELOG.md)。

### 服务器配置

镜像下载约 80 MB，64 位的 x86 和 ARM 服务器都能用。小站点大约占 100 MB 内存。存了 50 万条浏览和事件时，在一台笔记本上生成诊断约需 1 秒，Pulse 最多用到 600 MB。

### 备份

Pulse 每天把数据库复制一份到数据目录的 `backups/`，第一份在启动两分钟后生成，保留最近 7 份。升级要改动已有数据时，也会先复制一份，没复制成就先不改。磁盘剩余空间不到数据库的两倍时不会备份。

看看有哪些备份：

```bash
docker compose exec pulse ls /data/backups
```

要恢复某一份，先停掉 Pulse，删除 `pulse.sqlite-wal` 和 `pulse.sqlite-shm`，再用备份替换 `pulse.sqlite`：

```bash
docker compose stop
docker compose run --rm pulse sh -c 'cd /data && rm -f pulse.sqlite-wal pulse.sqlite-shm && cp backups/pulse-2026-12-22.sqlite pulse.sqlite'
docker compose up -d
```

备份和数据库在同一块磁盘上，请另外存一份到别处。已删除的访问记录和站点，会留在旧备份里，直到旧备份被替换。

### 配置

这些都不设，Pulse 也能运行。需要的写进 `compose.yaml` 旁边的 `.env`。

<details>
<summary><strong>全部设置</strong></summary>

<br />

带 ● 的，`compose.yaml` 已经会传给 Pulse。其他的要自己加到它的 `environment` 里。

| 设置 | | 默认值 | 作用 |
| --- | --- | --- | --- |
| `PULSE_ADMIN_USERNAME` | ● | `admin` | 第一次启动时创建的管理员账号名 |
| `PULSE_ADMIN_PASSWORD` | ● | — | 管理员密码，至少 12 位。不设的话，用 `docker compose exec pulse cat /data/BOOTSTRAP_ADMIN_KEY.txt` 取出密钥，在浏览器里创建账号 |
| `PULSE_ADMIN_EMAIL` | | — | 管理员邮箱，也可以用来登录 |
| `PULSE_BOOTSTRAP_ADMIN_KEY` | ● | 自动生成 | 自己指定第一把管理员 API 密钥，至少 24 位。不设则自动生成，写入 `BOOTSTRAP_ADMIN_KEY.txt` |
| `PULSE_TRUST_PROXY` | ● | `0` | 前面有你信任的反向代理，并且它会设置 `X-Forwarded-For` 和 `X-Forwarded-Proto` 时，设为 `1` |
| `PULSE_RETENTION_DAYS` | ● | `0` | 原始访问记录保留多少天，`0` 为永久。每日汇总和留存数据不受影响，每个站点可以单独设置 |
| `PULSE_BACKUP_KEEP` | ● | `7` | 保留几份每日备份，`0` 为不备份 |
| `PULSE_SESSION_TTL_DAYS` | | `30` | 多少天后需要重新登录，`1` 到 `365` |
| `PULSE_COOKIE_SECURE` | | 自动 | `1` 或 `0`，强制开启或关闭登录 Cookie 的 `Secure` 标记 |
| `PULSE_ENFORCE_ORIGIN` | | `1` | 设为 `0` 后，未登记的域名也能给站点上报数据 |
| `PULSE_WEBHOOK_ENC_KEY` | | 自动生成 | 用来加密保存的 Webhook 密钥，至少 16 位 |
| `PULSE_ALLOW_OPEN_SETUP` | | `0` | 设为 `1` 后，还没有管理员时任何人都能创建管理员账号 |
| `PULSE_MCP_API_KEY` | | — | 本机 `stdio` MCP 服务使用的密钥 |
| `PULSE_DATA_DIR` | | `./.data`，Docker 里是 `/data` | 数据库存放位置 |
| `PORT`、`HOST` | | `4592`，Docker 里是 `3000` | Pulse 监听的端口和地址 |

</details>

### 不用 Docker

需要 Node.js 22 或更新版本，以及 [pnpm](https://pnpm.io)：

```bash
pnpm install
pnpm build
PULSE_DATA_DIR=./.data PORT=4592 node .output/server/index.mjs
```

### 安全

密码用 scrypt 哈希保存，登录会话使用 `HttpOnly` Cookie 并带 CSRF 校验，浏览器上报会核对站点登记的域名，请求大小和频率都有上限。运维检查清单和漏洞上报方式见 [SECURITY.md](./SECURITY.md)。

## 适不适合你

**适合：** 你在经营自己的产品、文档站、商店或博客，想知道接下来该改什么，并且希望在自己的服务器上只跑一个小服务。如果你已经在用 AI 编程工具，会更顺手。

**有这些需要，请选别的工具：**

- **会话回放、热力图或功能开关。** [PostHog](https://github.com/PostHog/posthog) 有。
- **多人账号和权限。** Pulse 只有一个管理员账号，其他人用只读链接或 API 密钥。
- **导入以前的数据。** 目前没有从其他工具导入的功能。从 Umami 迁移的话，可以[两边同时跑一段时间](./docs/MIGRATE_FROM_UMAMI.md)，数字对上了再停掉旧的。
- **搜索词、排名或广告点击。** 这些还得看 Search Console 和广告后台。

另外，有些 AI 应用不会说明访客从哪里来，这部分访问会算作直接访问。

## 文档

- [AI Agent](./docs/AGENT.md)：MCP 配置、全部工具、怎么读诊断、`curl` 示例
- [HTTP API](./docs/API.md)：全部接口、筛选条件和权限
- [从 Umami 迁移](./docs/MIGRATE_FROM_UMAMI.md)
- [Nuxt 模块](./packages/nuxt-pulse)
- [安全](./SECURITY.md)与[更新日志](./CHANGELOG.md)

## 本地开发

```bash
pnpm install
pnpm dev
```

打开 <http://localhost:4592> 就能看到。`pnpm typecheck` 检查类型，`pnpm test` 跑单元、接口和安全测试，`pnpm test:e2e` 在真实浏览器里跑端到端测试。`docker compose up -d --build` 会用你手上的代码构建镜像并启动，构建大约需要 3 GB 内存。维护者用 `pnpm release` 发版。

技术栈：Nuxt 4、Nitro、Nuxt UI、[`@akairos/design`](https://www.npmjs.com/package/@akairos/design)、`better-sqlite3`、Drizzle ORM、Zod 和 `@modelcontextprotocol/sdk`。

## 参与贡献

欢迎在 [Issues](https://github.com/k7airos/pulse/issues) 里报告问题、提想法，也欢迎提 PR。提 PR 之前，请先跑一遍 `pnpm typecheck`、`pnpm test` 和 `pnpm build`，CI 会检查同样的内容。安全问题请按 [SECURITY.md](./SECURITY.md) 上报，不要公开发 Issue。

## 许可证

[MIT](./LICENSE)
