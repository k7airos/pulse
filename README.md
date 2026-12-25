<div align="center">
  <img src="./public/favicon.svg" width="72" height="72" alt="" />
  <h1>Pulse</h1>
  <p><strong>Self-hosted web analytics that tells you what to do next.</strong></p>
  <p>Pulse counts visitors and conversions on your own server, then names the campaign to cut, the page to fix and the device that costs you signups. Connect your own AI and just ask it.</p>

  <p>
    <a href="https://github.com/k7airos/pulse/actions/workflows/ci.yml"><img src="https://github.com/k7airos/pulse/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/k7airos/pulse/releases"><img src="https://img.shields.io/github/v/release/k7airos/pulse?color=750EE4" alt="Latest release" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-750EE4.svg" alt="MIT license" /></a>
    <a href="./docs/AGENT.md"><img src="https://img.shields.io/badge/MCP-40_tools-750EE4.svg" alt="40 MCP tools" /></a>
    <a href="https://www.npmjs.com/package/@akairos/nuxt-pulse"><img src="https://img.shields.io/npm/v/@akairos/nuxt-pulse?color=750EE4&label=nuxt-pulse" alt="@akairos/nuxt-pulse on npm" /></a>
  </p>

  <p><strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a></p>

  <p>
    <a href="#highlights">Highlights</a> ·
    <a href="#quick-start">Quick start</a> ·
    <a href="#usage">Usage</a> ·
    <a href="#running-in-production">Running in production</a> ·
    <a href="#is-pulse-right-for-you">Is it right for you?</a> ·
    <a href="#documentation">Documentation</a>
  </p>
</div>

![The Diagnosis tab: a ranked list of things to do, each with its numbers and estimated effect](./docs/screenshots/diagnosis-en.png)

<p align="center"><sub>The screenshots and results on this page come from the <a href="#try-it-with-demo-data">demo data</a> that ships with Pulse.</sub></p>

| You want to know | Pulse answers |
| --- | --- |
| Where should the budget go? | `summer-video` on Facebook spent 872 for 1 signup. The `spring-launch` newsletter spent 140 for 32. Move 20–30% first and run it for a week. |
| Where do I lose people? | Phones sign up at 6.4%, other devices at 14%. Closing that gap is worth about 77 signups from the same traffic. |
| Is ChatGPT sending me anyone? | AI assistants sent 181 visitors, who convert at 25% against 9.1% for everyone else. 107 of them came from ChatGPT. Keep the pages they land on up to date: `/changelog`, `/guide/config`, `/guide/install`. |
| Did my last change work? | Conversion on `/pricing` was 9.6% before the new first screen and 26% after. Everyone else went from 13% to 9.9% over the same days. |

## Highlights

### A short list of what to do next

**Diagnosis** turns the last 28 days, or any period you pick, into a ranked list. Every item names one thing to change, shows the numbers behind it and, where it can be estimated, what fixing it is worth.

It stays quiet about small numbers. A group gets a verdict only with at least 20 visitors and a gap of 30% or more that is unlikely to be chance (p < 0.01). Smaller groups say how many more visitors they need.

**How to use it:** open a site, go to **Diagnosis**, and choose your goal and period. **Acquisition**, **Search & AI** and **Conversion** show the charts and tables behind each part.

### Ask your own AI

Your AI reads the same findings and the same numbers over [MCP](https://modelcontextprotocol.io). When it runs inside your project, it can also open the code behind a finding and write the change.

> **You:** Where do visitors drop off most? Open the code behind it and tell me the exact change.
>
> **Claude Code:** **Fix the mobile layout first.** Phones sign up at 6.4% (63 of 986 visitors) against 14% elsewhere, over the last 28 days. Closing that gap would add roughly 77 signups. […]
>
> None of the 7 pages has a viewport tag. Phones therefore draw the desktop layout and shrink it, so 16px text looks about 6px on a 390px screen. […]
>
> **Change 1:** in `<head>`, after `<meta charset="utf-8">` […]
>
> ```html
> <meta name="viewport" content="width=device-width, initial-scale=1">
> ```
>
> […] Once they're live, I can record them in Pulse so you can compare results a week later.

<sub>A real answer, shortened. Claude Code with Sonnet 5.6, on a demo project with mistakes planted in it.</sub>

![The Connect tab: tracking code, a list of AI clients to choose from, and questions to ask](./docs/screenshots/ask-your-ai-en.png)

**How to use it:** open **Connect**, pick your AI, press **Create command** and run it in your project folder. There are ready-made setups for Claude Code, Codex, Cursor, VS Code Copilot, Gemini CLI, and Claude on the web and desktop, plus a standard config for other MCP clients. In ChatGPT on the web, paste the result of **Copy diagnosis for AI** instead: it only accepts OAuth connections, which Pulse does not offer.

Each AI gets its own key. By default it reads that one site and can record changes and ad spend. It cannot change settings or delete data, and you can revoke it at any time.

### See what AI assistants send you

Visits from ChatGPT, Perplexity, Gemini, Claude, Copilot, DeepSeek, Doubao, Kimi and 12 other assistants are a traffic source of their own, so you can work on being recommended (GEO) the way you work on search (SEO).

![Two tables: which AI assistants send visitors, and which pages they send them to](./docs/screenshots/ai-assistants-en.png)

**How to use it:** open **Diagnosis → Search & AI**. It shows which assistant sends people, which pages it recommends and how those visitors convert. It also points out pages that are losing search visitors, and pages people find through search but never through an AI.

### Compare campaigns by what a conversion costs

A campaign with a fine conversion rate can still be your most expensive one. Enter what each campaign cost, and Pulse compares the price of a conversion and says where to move budget.

![Campaign table with visitors, conversion rate, spend and cost per conversion](./docs/screenshots/cost-per-conversion-en.png)

**How to use it:** tag your links with [UTM parameters](#mark-your-campaigns), then open **Diagnosis → Acquisition** and press **Add spend**. Your AI can enter it for you too.

### Check whether a change worked

Note what you shipped and when. After a full week, Pulse compares visitors and conversion before and after, next to everyone else over the same days, so a good week for the whole site does not pass for a good change.

![A recorded change: conversion on /pricing before and after, compared with everyone else](./docs/screenshots/before-after-en.png)

**How to use it:** press **Record a change** next to a finding when the fix goes live, or ask your AI to record it.

### Spot stalled short-video posts early

Publishing the same clip to Bilibili, Douyin, WeChat Channels and Xiaohongshu makes it hard to see which platform got stuck. Send daily totals and post snapshots to Pulse, and the Growth Cockpit puts views and engagements on the same timeline as site visitors and download clicks, then flags posts that stall, lose viewers in the first seconds or rarely get finished.

![Social Media Diagnostics panel grouping multi-platform posts by piece and flagging 24 to 72 hour anomalies](./docs/screenshots/social-diagnostics-en.png)

**How to use it:** send short-video metrics through `POST /v1/channels/ingest` (`channel: "custom"`, [format](./docs/API.md#short-videos)), then open **Growth Cockpit → Social Diagnostics**. Your AI gets the same diagnostics via `get_cockpit`.

### And the reports you expect

- **Site report:** pages, events (in their own card), sources, UTM tags, countries, languages, browsers and devices. Click any row to filter the whole page, click a day in the trend chart (or use the keyboard) to inspect that single day, and compare with the previous period or the same period last year. Period, comparison and filters stay in the URL, including on share links.
- **Goals and funnels:** any event or page can be a goal. Funnels keep strict step order and a time limit between steps, and split by channel, device, country, UTM source or experiment.
- **Retention:** daily, weekly and monthly active visitors, and return rates from day 0 to day 30.
- **Attribution:** by session, first touch or last non-direct source, across all five UTM tags. The zero-link multiplier compares direct and search visits with clicks on your X links, to gauge what posts without a link bring in.
- **Experiments and feedback:** A/B results with lift and significance, and user quotes sorted by source, mood and status.
- **Growth Cockpit:** App Store downloads, GitHub traffic and stars, short-video trends and 24–72h post diagnostics, and your own metrics next to your sites. Remembers the site you picked (`?websiteId=`).
- **An API for all of it:** [OpenAPI docs](./docs/API.md) on every instance, 40 MCP tools, webhooks, and CSV or JSON import.
- **English and 简体中文**, light and dark, on desktop and phone.

| Site report | Conversion |
| --- | --- |
| ![Site report](./docs/screenshots/report-en.png) | ![Conversion findings and funnel](./docs/screenshots/conversion-en.png) |
| **All sites** | **Growth Cockpit** |
| ![Overview of all sites](./docs/screenshots/overview-en.png) | ![Growth Cockpit](./docs/screenshots/cockpit-en.png) |

### Small, and yours

- **One container, one SQLite file.** There is no PostgreSQL, ClickHouse or Redis to run, and a small site needs about 100 MB of memory.
- **4.5 KB of tracking code** (1.7 KB gzipped), without cookies. It keeps a random visitor ID and session ID in the browser's `localStorage`, so check which consent rules apply to you.
- **Less data kept.** IP addresses and raw User-Agents are never stored, query parameters other than UTM tags are dropped before saving, and known crawlers are ignored.
- **A copy every day.** Pulse backs up its database daily and before an upgrade changes existing data.

## Quick start

You need [Docker](https://docs.docker.com/get-started/get-docker/) with Compose.

1. **Start Pulse.** This creates a random password, downloads and starts Pulse, and shows the password at the end.

   ```bash
   git clone https://github.com/k7airos/pulse.git && cd pulse
   echo "PULSE_ADMIN_PASSWORD=$(openssl rand -hex 12)" > .env
   docker compose up -d
   cat .env
   ```

   Open <http://127.0.0.1:4592> and sign in as `admin`. You can change the password there.

   On a server, Pulse only listens on the server itself. [Put HTTPS in front of it](#https), or open a tunnel from your computer with `ssh -L 4592:127.0.0.1:4592 you@your-server`.

2. **Add your site.** Press **Create website**. Pulse opens **Connect** with a line like this one, which goes into the `<head>` of every page:

   ```html
   <script defer src="https://pulse.example.com/script.js" data-website-id="ws_…"></script>
   ```

   Page views are now counted, including route changes in single-page apps.

3. **Say what counts as success.** Call this when a signup, a payment or a download goes through:

   ```js
   window.pulse?.track('signup')
   ```

   Once the first one has arrived, **Diagnosis** offers it as your goal with one click. A page such as `/thanks` can be a goal as well: **Overview → Goals → Add goal**.

4. **Ask.** Back in **Connect**, pick your AI, press **Create command**, run it in your project folder, and ask:

   > Look at my site's recent data. What are the three most important things to do next?

### Try it with demo data

This adds ten sample sites with eight weeks of traffic, so use a fresh instance. It takes about 5 minutes and needs Node.js on your computer.

```bash
node scripts/seed-demo.mjs http://127.0.0.1:4592 "$(docker compose exec -T pulse cat /data/BOOTSTRAP_ADMIN_KEY.txt)"
```

## Usage

The examples use `https://pulse.example.com` as the address of your Pulse. Create API keys under **Connect** for one site, or under **Global keys** on the home page for all of them.

### Track events

```js
window.pulse?.track('signup', { plan: 'pro', billing: 'annual' })
```

Add `data-do-not-track="true"` to the script tag to skip visitors whose browser asks not to be tracked.

In a Nuxt project, use the module instead of the script tag. It adds `trackPulseEvent()` and `trackPulsePageview()` everywhere:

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

See [`packages/nuxt-pulse`](./packages/nuxt-pulse) for its options.

### Mark your campaigns

Pulse recognizes a campaign by the UTM parameters in its link:

```text
https://your-site.com/?utm_source=newsletter&utm_medium=email&utm_campaign=spring-launch
```

Enter its cost under **Diagnosis → Acquisition → Add spend**, or send it per day. `sourceKey` is source, medium and campaign:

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

### Connect an AI by hand

**Connect** fills in the address and key for you. For Claude Code, this is what it creates:

```bash
claude mcp add --transport http pulse https://pulse.example.com/v1/mcp --header "Authorization: Bearer pk_live_…"
npx skills add https://pulse.example.com -y -a claude-code
```

The second line is optional. It installs an [Agent Skill](https://agentskills.io) that your Pulse serves, which teaches the AI to read the findings and turn them into changes in your project.

Most other clients accept this:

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

A key only sees the tools it may use:

| Tools | Permission | Count | What they do |
| --- | --- | --- | --- |
| Diagnosis | `read`, recording a change: `collect` | 5 | What to do next, recorded changes and their results |
| Analytics | `read` | 12 | Reports, breakdowns, retention, attribution, funnels, goals |
| Growth and feedback | `read` | 6 | Growth Cockpit, outside channels, experiments, user feedback |
| Sending data | `collect` | 5 | Events, channel metrics, experiment results, feedback |
| Administration | `admin` | 12 | Sites, goals, funnels, share links, keys, imports |

The full list, and how to run the MCP server locally over `stdio`, are in [docs/AGENT.md](./docs/AGENT.md).

### Share a report

**Settings → Read-only share link → Create share link** gives you a page that anyone can open without signing in. They can look, but not change anything.

### Bring in data from elsewhere

Send App Store, GitHub, X, short-video platforms or your own metrics to the Growth Cockpit by API, signed webhook, or CSV and JSON import (**Growth Cockpit → Ingest Data**):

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

For Bilibili, Douyin, WeChat Channels and Xiaohongshu daily trends and post-level diagnostics, see [Short videos in docs/API.md](./docs/API.md#short-videos).

### Use the API

Everything on screen is also available under `/v1`:

```bash
curl "https://pulse.example.com/v1/websites/site_…/insights?days=28&lang=en" -H "x-api-key: pk_live_…"
```

| To get | Request |
| --- | --- |
| What to do next | `/v1/websites/:id/insights?days=28` |
| A report, filtered and compared | `/v1/websites/:id/report?days=7&compare=prev&device=mobile` |
| Who comes back | `/v1/websites/:id/retention?range=30d` |
| Where conversions come from | `/v1/websites/:id/attribution?days=14&model=first_touch` |
| All sites at a glance | `/v1/overview` |

Every instance has interactive docs at `/docs`. All endpoints are listed in [docs/API.md](./docs/API.md).

## Running in production

### HTTPS

Pulse listens on `127.0.0.1:4592`, so put a reverse proxy in front of it. With [Caddy](https://caddyserver.com):

```caddyfile
pulse.example.com {
    reverse_proxy 127.0.0.1:4592
}
```

Then tell Pulse to trust the proxy. Without this, every visitor seems to come from the proxy: countries stay empty, and all visitors together share one limit of 180 page views and events a minute.

```bash
echo "PULSE_TRUST_PROXY=1" >> .env
docker compose up -d
```

### Updating

```bash
git pull
docker compose up -d
```

What changed is in the [changelog](./CHANGELOG.md).

### Server size

The image is a download of about 80 MB and runs on 64-bit x86 and ARM servers. A small site needs about 100 MB of memory. With 500,000 stored page views and events, a diagnosis took about a second on a laptop, and Pulse used up to 600 MB.

### Backups

Pulse copies its database to `backups/` in the data directory once a day, the first time two minutes after it starts, and keeps the 7 newest copies. It also makes one before an upgrade changes existing data, and leaves that data alone until the copy exists. No copy is made when the disk has less than twice the size of the database left.

See which copies there are:

```bash
docker compose exec pulse ls /data/backups
```

To go back to one, stop Pulse, delete `pulse.sqlite-wal` and `pulse.sqlite-shm`, and put the copy in place of `pulse.sqlite`:

```bash
docker compose stop
docker compose run --rm pulse sh -c 'cd /data && rm -f pulse.sqlite-wal pulse.sqlite-shm && cp backups/pulse-2026-12-22.sqlite pulse.sqlite'
docker compose up -d
```

The copies are on the same disk as the database, so keep some elsewhere too. Deleted visits and websites stay in older copies until those are replaced.

### Configuration

Pulse works without any of these. Put the ones you need in `.env`, next to `compose.yaml`.

<details>
<summary><strong>All settings</strong></summary>

<br />

`compose.yaml` passes on the settings marked with ●. Add others to its `environment` list.

| Setting | | Default | What it does |
| --- | --- | --- | --- |
| `PULSE_ADMIN_USERNAME` | ● | `admin` | Name of the admin account created on the first start |
| `PULSE_ADMIN_PASSWORD` | ● | — | Its password, at least 12 characters. Without it, create the account in the browser with the key from `docker compose exec pulse cat /data/BOOTSTRAP_ADMIN_KEY.txt` |
| `PULSE_ADMIN_EMAIL` | | — | Its email address, which also works for signing in |
| `PULSE_BOOTSTRAP_ADMIN_KEY` | ● | generated | Your own first admin API key, at least 24 characters. Otherwise one is generated and written to `BOOTSTRAP_ADMIN_KEY.txt` |
| `PULSE_TRUST_PROXY` | ● | `0` | `1` when a reverse proxy you trust sets `X-Forwarded-For` and `X-Forwarded-Proto` |
| `PULSE_RETENTION_DAYS` | ● | `0` | Delete raw events after this many days. `0` keeps them forever. Daily totals and retention stay. Each site can override it |
| `PULSE_BACKUP_KEEP` | ● | `7` | How many daily database copies to keep. `0` turns them off |
| `PULSE_SESSION_TTL_DAYS` | | `30` | Days until you have to sign in again, `1` to `365` |
| `PULSE_COOKIE_SECURE` | | automatic | `1` or `0` forces the `Secure` flag of the sign-in cookie on or off |
| `PULSE_ENFORCE_ORIGIN` | | `1` | `0` accepts browser events from domains that are not registered for the site |
| `PULSE_WEBHOOK_ENC_KEY` | | generated | Encrypts stored webhook secrets, at least 16 characters |
| `PULSE_ALLOW_OPEN_SETUP` | | `0` | `1` lets anyone create the admin account while there is none |
| `PULSE_MCP_API_KEY` | | — | Key for the local `stdio` MCP server |
| `PULSE_DATA_DIR` | | `./.data`, in Docker `/data` | Where the database lives |
| `PORT`, `HOST` | | `4592`, in Docker `3000` | Where Pulse listens |

</details>

### Without Docker

With Node.js 22 or newer and [pnpm](https://pnpm.io):

```bash
pnpm install
pnpm build
PULSE_DATA_DIR=./.data PORT=4592 node .output/server/index.mjs
```

### Security

Passwords are hashed with scrypt, sessions use `HttpOnly` cookies with CSRF protection, and browser events are checked against each site's registered domain. Requests are limited in size and rate. [SECURITY.md](./SECURITY.md) has a checklist for operators and says how to report a vulnerability.

## Is Pulse right for you?

**A good fit** if you run your own product, docs, shop or blog, want to know what to improve next, and prefer one small service on your own server. It gets better if you already work with an AI coding tool.

**Look elsewhere** if you need one of these:

- **Session replay, heatmaps or feature flags.** [PostHog](https://github.com/PostHog/posthog) has them.
- **Accounts and roles for a team.** Pulse has one owner. Everyone else gets a read-only link or an API key.
- **Your old numbers.** There is no importer for other tools. Coming from Umami? [Run both side by side](./docs/MIGRATE_FROM_UMAMI.md) until they agree.
- **Search queries, rankings or ad clicks.** Those stay in Search Console and your ad accounts.

Also good to know: some AI apps do not say where a visitor came from. Those visits count as direct.

## Documentation

- [AI agents](./docs/AGENT.md): MCP setup, all tools, how to read the findings, `curl` recipes
- [HTTP API](./docs/API.md): all endpoints, filters and permissions
- [Moving from Umami](./docs/MIGRATE_FROM_UMAMI.md)
- [Nuxt module](./packages/nuxt-pulse)
- [Security](./SECURITY.md) and [changelog](./CHANGELOG.md)

## Development

```bash
pnpm install
pnpm dev
```

This opens Pulse at <http://localhost:4592>. `pnpm typecheck` checks the types, `pnpm test` runs the unit, API and security tests, and `pnpm test:e2e` the end-to-end tests in a real browser. `docker compose up -d --build` runs your own code in Docker; building it takes about 3 GB of memory. Maintainers cut a version with `pnpm release`.

Built with Nuxt 4, Nitro, Nuxt UI, [`@akairos/design`](https://www.npmjs.com/package/@akairos/design), `better-sqlite3`, Drizzle ORM, Zod and `@modelcontextprotocol/sdk`.

## Contributing

Bug reports, ideas and pull requests are welcome in the [issues](https://github.com/k7airos/pulse/issues). Before you open a pull request, please run `pnpm typecheck`, `pnpm test` and `pnpm build`; CI runs the same. For security problems, follow [SECURITY.md](./SECURITY.md) instead of opening an issue.

## License

[MIT](./LICENSE)
