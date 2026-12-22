<div align="center">
  <img src="./public/favicon.svg" width="64" height="64" alt="Pulse logo" />
  <h1>Pulse</h1>
  <p><strong>Self-hosted, Agent-first product analytics and growth platform — backed by a single SQLite file.</strong></p>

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
    <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
  </p>

  <p>
    <a href="#quick-start">Quick Start</a> ·
    <a href="#connect-ai-agents-mcp">MCP &amp; Agents</a> ·
    <a href="#tracking--external-channels">Tracking &amp; Channels</a> ·
    <a href="#configuration">Configuration</a> ·
    <a href="./docs/API.md">HTTP API</a> ·
    <a href="./docs/MIGRATE_FROM_UMAMI.md">Migrate from Umami</a>
  </p>
</div>

---

Pulse combines **privacy-friendly web analytics** (pageviews, custom events, funnels, cohort retention) with a **diagnosis that says what to do next**: where to move budget, what to improve for search and AI assistants (SEO and GEO), and where visitors are lost. Connect your own AI with one command and ask it directly: it reads the same findings and the same numbers. A **Growth Cockpit** adds attribution, A/B experiments, community VOC, and external metrics from App Store, GitHub, X, and relay nodes — all inside one compact service with zero external database dependencies.

![Diagnosis](./docs/screenshots/insights-en.png)

| Site Report & Filters | Goals & Funnels |
| --- | --- |
| ![Report](./docs/screenshots/report-en.png) | ![Goals and funnels](./docs/screenshots/goals-en.png) |
| **Multi-Site Overview** | **Growth Cockpit** |
| ![Overview](./docs/screenshots/overview-en.png) | ![Growth Cockpit](./docs/screenshots/cockpit-en.png) |

> All screenshots use synthetic demo data.

## Highlights

- **Diagnosis, Not Just Charts:** Each finding names one thing to do, with the numbers behind it, the sample size and a rough size of the effect. Groups that are too small to judge are marked as such, never ranked. Record a change when it goes live, and Pulse compares the weeks before and after it.
- **Ask Your Own AI:** The **Connect** tab of every site gives a ready-to-paste command or config for Claude Code, Codex, Cursor, VS Code Copilot, Gemini CLI and Claude, with a key limited to that site. Every instance also serves its own [Agent Skill](https://agentskills.io), which teaches the AI to turn a finding into an edit in your project.
- **Agent-First Architecture (MCP + OpenAPI):** Every chart and action in the UI is backed by `/v1/*` with bilingual OpenAPI 3.0 (`/v1/openapi.json`) and a built-in **40-tool MCP server** over both remote Streamable HTTP (`/v1/mcp`) and local `stdio` (`pnpm mcp`).
- **Unified Growth Cockpit (`/cockpit`):** Correlate web traffic with App Store downloads/impressions (lag-aware), GitHub stars & 7-day visitors, and operational/relay node DAU on one screen. Only the sources you connected are shown.
- **Full-Funnel Conversion & Cohort Retention:** Time-windowed multi-step funnels with dimension breakdowns (`?groupBy=channel|utm_source|device|country|experiment`), deduplicated DAU/WAU/MAU stickiness, and prune-safe `D0`–`D30` cohort heatmaps.
- **Multi-Touch & Zero-Link Attribution:** Compare `session`, `first_touch`, and `last_non_direct` models across full UTM tags (`source`, `medium`, `campaign`, `term`, `content`), plus **Zero-Link Multiplier** (`(Direct + Organic Search) / Social Short-Link`) to quantify word-of-mouth and dark-social lift.
- **Experiments & Community VOC:** Track A/B or social campaign variants with automatic lift and two-proportion Z-test significance (`pValue`, `significant95`), alongside searchable community/user VOC feedback triage.
- **Cross-Device Login + Scoped API Keys:** Sign in from any browser or device via `scrypt`-hashed admin credentials and `HttpOnly` server sessions (with CSRF protection and session revocation), while scripts and agents use least-privilege `collect`, `read`, or `admin` API keys.
- **Small, Fast & Private:** One SQLite file (WAL mode), no ClickHouse/Postgres/Redis cluster, no cookies in the tracker, no stored IP addresses or raw User-Agents, and non-UTM query parameters automatically stripped at ingest.
- **Bilingual & Responsive:** Full English and 简体中文 UI, light/dark themes (`@akairos/design`), and mobile-ready layouts.

---

## Quick Start

### Docker Compose (Recommended)

```bash
git clone https://github.com/k7airos/pulse.git && cd pulse

# Optional: pre-seed your cross-device admin login (password >= 12 chars)
export PULSE_ADMIN_USERNAME=admin
export PULSE_ADMIN_PASSWORD='change-me-to-a-strong-password'

docker compose up -d
```

Open <http://127.0.0.1:4592> and sign in with your admin username and password from any browser.

> **Didn't set `PULSE_ADMIN_PASSWORD`?** Grab the generated bootstrap key and complete the one-time admin setup screen in your browser:
> ```bash
> docker compose exec pulse cat /data/BOOTSTRAP_ADMIN_KEY.txt
> ```

Data persists in the `pulse-data` volume. By default the container binds to `127.0.0.1:4592`; place an HTTPS reverse proxy (such as Caddy or Nginx) in front for production:

```caddyfile
pulse.example.com {
    reverse_proxy 127.0.0.1:4592
}
```

Set `PULSE_TRUST_PROXY=1` in your environment when running behind a trusted reverse proxy so rate limiting and GeoIP see real client IPs.

### Bare Metal (Node.js 22+)

```bash
pnpm install
pnpm build
PULSE_DATA_DIR=./.data PORT=4592 node .output/server/index.mjs
```

---

## Connect AI Agents (MCP)

Open a site in Pulse, go to **Connect**, pick your AI and paste what it shows. For Claude Code that is:

```bash
claude mcp add --transport http pulse https://pulse.example.com/v1/mcp --header "Authorization: Bearer pk_live_…"
npx skills add https://pulse.example.com -y -a claude-code   # optional: how to read the findings and act on them
```

Then ask, for example:

> Look at my site's recent data. What are the three most important things to do next?
>
> Where do visitors drop off most? Open the code behind it and tell me the exact change.

ChatGPT on the web only accepts OAuth connections: use **Copy diagnosis for AI** on the **Diagnosis** tab there. The ChatGPT desktop app reads the Codex config.

The server is built on the official `@modelcontextprotocol/sdk` and enforces the same `read`, `collect`, and `admin` scopes (and per-website boundaries) as the REST API. A key only sees the tools it may use.

### Remote Streamable HTTP (`/v1/mcp`)

For any other MCP client:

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

### Local `stdio` (`pnpm mcp`)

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

| Tool Group | Scope | Count | Capabilities |
| --- | --- | --- | --- |
| **Diagnosis** | `read` (`log_change`: `collect`) | 5 | What to do next for acquisition, SEO/GEO and conversion; recorded changes and their before/after comparison |
| **Analytics** | `read` | 12 | Overview, site reports, breakdowns, time series, retention cohorts, attribution, funnels, goals, live interest |
| **Growth & VOC** | `read` | 6 | Growth Cockpit, channel connectors & metrics, experiments & Z-test results, VOC feedback search |
| **Ingestion** | `collect` | 5 | Single/batch web events, external channel metrics/snapshots, experiment metrics, VOC creation |
| **Administration** | `admin` | 12 | Create/update/prune websites, manage goals/funnels/shares/API keys, connectors, CSV/JSON imports, experiment & VOC triage |

See [docs/AGENT.md](./docs/AGENT.md) for the full 40-tool list and agent workflows.

---

## Tracking & External Channels

### 1. Browser Script (`< 5 KB`)

```html
<script defer src="https://pulse.example.com/script.js"
  data-website-id="ws_xxxxxxxx"
  data-auto-track="true"></script>
```

Track custom events anywhere in your app (`data-do-not-track="true"` respects browser DNT):

```js
window.pulse?.track('signup', { plan: 'pro', billing: 'annual' })
```

### 2. Nuxt Module (`@akairos/nuxt-pulse`)

```bash
pnpm add @akairos/nuxt-pulse
```

Auto-tracks SPA route transitions via `sendBeacon` (no CORS preflight) and auto-imports `trackPulseEvent` / `trackPulsePageview`. See [`packages/nuxt-pulse`](./packages/nuxt-pulse).

### 3. External Channels, CSV Import & Webhooks

Push App Store Connect, GitHub traffic, X campaign metrics, or relay snapshots into the Growth Cockpit via REST, CSV/JSON import, HMAC-SHA256 webhooks (`POST /v1/channels/webhook/:provider`), or the UI's **Ingest Data** modal:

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

### 4. Ad Spend

Give campaigns a cost and the diagnosis compares them by cost per conversion instead of conversion rate alone. Enter it under **Diagnosis → Acquisition**, let your AI record it, or send it with channel `ads` and the UTM tags as `sourceKey`:

```bash
curl -s -X POST "https://pulse.example.com/v1/channels/ingest" \
  -H "Authorization: Bearer $COLLECT_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "websiteId": "site_…", "channel": "ads", "sourceKey": "google / cpc / brand", "day": "2026-12-01", "metrics": { "spend": 42.5 } }'
```

---

## HTTP API in 30 Seconds

```bash
export PULSE="http://127.0.0.1:4592"
export KEY="pk_live_…"

# Portfolio overview & multi-surface Growth Cockpit
curl -s "$PULSE/v1/overview" -H "x-api-key: $KEY"
curl -s "$PULSE/v1/cockpit?days=7" -H "x-api-key: $KEY"

# What to do next: findings with evidence, sample size and suggested action
curl -s "$PULSE/v1/websites/$ID/insights?days=28&lang=en" -H "x-api-key: $KEY"

# Site report with period comparison & composable filters
curl -s "$PULSE/v1/websites/$ID/report?days=7&compare=prev&device=mobile" -H "x-api-key: $KEY"

# Cohort retention, Zero-Link attribution & channel-segmented funnel
curl -s "$PULSE/v1/websites/$ID/retention?range=30d" -H "x-api-key: $KEY"
curl -s "$PULSE/v1/websites/$ID/attribution?days=14&model=first_touch" -H "x-api-key: $KEY"
curl -s "$PULSE/v1/websites/$ID/funnels/$FUNNEL_ID?days=30&groupBy=channel" -H "x-api-key: $KEY"
```

Interactive docs live at `/docs` on every instance; full reference in [docs/API.md](./docs/API.md).

---

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PULSE_DATA_DIR` | `./.data` (`/data` in Docker) | Directory storing the SQLite database and WAL files |
| `PULSE_ADMIN_USERNAME` | `admin` | Initial admin username seeded when `PULSE_ADMIN_PASSWORD` is set |
| `PULSE_ADMIN_PASSWORD` | — | Seeds the initial cross-device admin account on first start (`>= 12` chars) |
| `PULSE_ADMIN_EMAIL` | — | Optional email associated with the seeded admin account |
| `PULSE_BOOTSTRAP_ADMIN_KEY` | Auto-generated | Fixed root admin API key (`>= 24` chars); otherwise written once to `BOOTSTRAP_ADMIN_KEY.txt` |
| `PULSE_ALLOW_OPEN_SETUP` | `0` | Set to `1` to allow `/v1/auth/setup` without a bootstrap key when no admin user exists |
| `PULSE_SESSION_TTL_DAYS` | `30` | Browser session lifetime in days (`1`–`365`) |
| `PULSE_COOKIE_SECURE` | Auto (`HTTPS`) | Force `1` or `0` for the `Secure` attribute on `pulse_session` cookies |
| `PULSE_TRUST_PROXY` | `0` | Set to `1` behind a trusted reverse proxy (`X-Forwarded-For` / `X-Forwarded-Proto` / CDN GeoIP) |
| `PULSE_ENFORCE_ORIGIN` | `1` | Set to `0` to skip checking browser `Origin` against each website's registered domain |
| `PULSE_WEBHOOK_ENC_KEY` | Auto-generated | Secret (`>= 16` chars) used to encrypt stored channel webhook secrets |
| `PULSE_RETENTION_DAYS` | `0` (forever) | Global raw-event retention in days (daily rollups & cohorts are kept; overridable per site) |
| `PULSE_BACKUP_KEEP` | `7` | Daily database copies to keep in `backups/` inside the data directory (`0` = no automatic backups) |
| `PULSE_MCP_API_KEY` | — | Scoped API key used by the local `stdio` MCP entrypoint (`pnpm mcp`) |
| `PORT` / `HOST` | `4592` (`3000` in Docker) | HTTP listen port and bind address |

### Backups

Pulse copies its database to `backups/` in the data directory once a day and keeps the 7 newest copies. It also makes one before an upgrade changes existing data, and leaves that data alone until the copy exists. No copy is made when the disk has less than twice the size of the database left.

To go back to a copy, stop Pulse, delete `pulse.sqlite-wal` and `pulse.sqlite-shm`, and put the copy in place of `pulse.sqlite`. With Docker:

```bash
docker compose stop
docker compose run --rm pulse sh -c 'cd /data && rm -f pulse.sqlite-wal pulse.sqlite-shm && cp backups/pulse-2026-12-22.sqlite pulse.sqlite'
docker compose up -d
```

The copies are on the same disk as the database, so keep some elsewhere too. Deleted visits and websites stay in older copies until those are replaced.

---

## Privacy & Security

- **Privacy by default:** No tracking cookies, no raw IP persistence, no raw User-Agent storage, crawler filtering enabled, and non-UTM query parameters stripped from event URLs before write.
- **Defense in depth without friction:** Domain-bound `Origin` verification (`Origin: null` rejected), streaming JSON body limits (`413` early abort), `scrypt` password hashing, `HttpOnly; SameSite=Lax` sessions + timing-safe CSRF tokens, proxy-aware rate limiting, and CSV formula/prototype-pollution guards — while keeping anonymous browser collection and public share links effortless.
- See [SECURITY.md](./SECURITY.md) for vulnerability reporting and operator hardening guidelines.

---

## Development

```bash
pnpm install
pnpm dev                                                        # http://localhost:4592
pnpm typecheck                                                  # Nuxt + Vue strict typecheck
pnpm test                                                       # Unit, API & security suite (Vitest)
pnpm test:e2e                                                   # Full 4-tier E2E + Chromium UI suite
pnpm release                                                    # Bump version, update CHANGELOG, commit & tag v*
node scripts/seed-demo.mjs http://127.0.0.1:4592 <admin-key>    # Synthetic demo data, 8 weeks (takes about 5 minutes)
```

Built with Nuxt 4, Nitro, Nuxt UI, [`@akairos/design`](https://www.npmjs.com/package/@akairos/design), `better-sqlite3`, Drizzle ORM, Zod, and `@modelcontextprotocol/sdk`.

## License

[MIT](./LICENSE)
