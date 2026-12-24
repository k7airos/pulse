# Pulse HTTP API

Base path: `/v1`  
Machine-readable OpenAPI 3.0.3 spec: `GET /v1/openapi.json?lang=en` (`?lang=zh` for Chinese) · Interactive reference: `/docs` · MCP endpoint: `/v1/mcp`

## Authentication

Pulse supports two authentication modes that share a unified `AuthContext`:

1. **API Keys (recommended for scripts, webhooks, and AI agents)**  
   Send `x-api-key: pk_live_…` or `Authorization: Bearer pk_live_…`.  
   - Scopes: `collect` (ingest), `read` (query), `admin` (manage).  
   - Site-bound keys can only access their assigned `websiteId`; global keys have `websiteId: null`.  
   - When an API key header is present, Pulse authenticates **exclusively** via that key (never falling back to browser cookies).
2. **Browser Sessions (for cross-device dashboard access)**  
   `POST /v1/auth/login` issues an `HttpOnly; SameSite=Lax` `pulse_session` cookie and a `csrfToken`. Mutating cookie-authenticated requests (`POST`, `PATCH`, `PUT`, `DELETE`) must include `x-csrf-token`.

## Auth & Sessions

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/v1/auth/status` | public | Check `needsSetup`, `requiresBootstrapKey`, and current auth state |
| POST | `/v1/auth/setup` | bootstrap key | Create the initial single-owner admin account (when none exists) |
| POST | `/v1/auth/login` | public | Sign in with username/email + password; sets `pulse_session` cookie |
| POST | `/v1/auth/logout` | session | Revoke current browser session |
| POST | `/v1/auth/logout-all` | session | Revoke all active sessions for the admin user |
| GET | `/v1/auth/me` | session / key | Inspect active caller identity, scopes, and `csrfToken` |
| POST | `/v1/auth/password` | session | Change admin password and revoke other sessions |
| GET / DELETE | `/v1/auth/sessions` (`/:id`) | session | List or revoke active device sessions |

## Event Ingestion

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/v1/collect` | public `ws_…` or `collect` key | Track a pageview or custom event. Anonymous browser hits are verified against the site's registered domain `Origin`. |
| POST | `/v1/collect/batch` | `collect` | Ingest up to 100 events; supports historical `ts` backfill and explicit `country` / `browser` / `os` / `device` / `language`. |

## Web & Product Analytics

All site query endpoints accept a range (`days=N`, `range=7d|30d`, `startDay`+`endDay` in `YYYY-MM-DD`, or `startAt`+`endAt` in ms) and composable **filters**: `path` (`*` suffix = prefix), `referrer`, `channel`, `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`, `country`, `browser`, `os`, `device`, `language`, `event`.

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/v1/overview` | read | All accessible websites: 1d/7d/30d windows, deltas, 14-day sparkline, active visitors |
| GET | `/v1/websites` | read | List websites |
| GET | `/v1/websites/:id` | read | Website metadata |
| GET | `/v1/websites/:id/report` | read | Full report: totals, daily series, `compare=prev\|year`, top breakdowns, goals |
| GET | `/v1/websites/:id/stats` | read | Summary totals (`pageviews`, `events`, `visitors`, `sessions`) |
| GET | `/v1/websites/:id/timeseries` | read | Zero-filled daily pageviews / events / visitors |
| GET | `/v1/websites/:id/breakdown` | read | Ranked breakdown `by=` any dimension (including `utm_term` / `utm_content`) |
| GET | `/v1/websites/:id/metrics` | read | Dimension metrics (`type=`) |
| GET | `/v1/websites/:id/retention` | read | Deduplicated DAU/WAU/MAU, stickiness, and `D0`–`D30` cohort retention matrix |
| GET | `/v1/websites/:id/attribution` | read | `session` / `first_touch` / `last_non_direct` attribution + Zero-Link multiplier |
| GET | `/v1/websites/:id/goals` | read | Goals with conversion rates |
| GET | `/v1/websites/:id/funnels` (`/:funnelId`) | read | Multi-step funnel conversion with optional `?groupBy=channel\|utm_source\|device\|country\|experiment` |
| GET | `/v1/websites/:id/events` | read | Recent raw events |
| GET | `/v1/websites/:id/interest` | read | Social-proof counters for a path prefix or event |

## Diagnosis

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/v1/websites/:id/insights` | read | What to do next: ranked findings (`title`, `evidence`, `action`, `confidence`, `impact`) for acquisition, search, AI assistants and conversion, plus the tables behind them. Last 28 days unless a range is given; `goalId` picks the goal, `lang=en\|zh` the wording. |
| GET | `/v1/websites/:id/changes` | read | Recorded changes with visitors and conversion before and after, next to everyone else over the same days |
| POST | `/v1/websites/:id/changes` | collect | Record a change: `title`, optional `day` (default today) and `segment` (`{ dim, value }` of the finding it addresses) |
| DELETE | `/v1/websites/:id/changes/:changeId` | admin | Delete a recorded change |

Ad spend for the diagnosis is ingested as channel `ads` through `POST /v1/channels/ingest`: `sourceKey` is `utm_source / utm_medium / utm_campaign`, `metrics` is `{ "spend": 42.5 }` per day.

## Growth Cockpit, External Channels, Experiments & VOC

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| GET | `/v1/cockpit` | global read | Global multi-surface Growth Cockpit (App Store, GitHub, Zero-Link, Relay, daily series, short-video posts, experiments, VOC). `sources` lists the channels that ever sent data. |
| GET | `/v1/websites/:id/cockpit` | read | Website-scoped Growth Cockpit |
| GET | `/v1/channels` | read | List external channel connectors and summaries |
| POST | `/v1/channels/connectors` | admin | Create or update an external connector (`appstore`, `github`, `x`, `relay`, `ads`, `custom`) |
| POST | `/v1/channels/ingest` | collect / admin | Idempotent upsert of daily channel metrics or operational node snapshots |
| POST | `/v1/channels/import` | admin | Bulk import channel metrics (`json` or `csv`) |
| POST | `/v1/channels/webhook/:provider` | HMAC / collect | Signed external webhook (`x-pulse-signature` HMAC-SHA256 or API key) |
| GET | `/v1/channels/metrics` | read | Query daily external metrics and snapshots |
| GET / POST | `/v1/experiments` | read / admin | List or create A/B & social experiments |
| GET / PATCH / DELETE | `/v1/experiments/:expId` | read / admin | Inspect, update, or delete an experiment |
| POST | `/v1/experiments/:expId/metrics` | collect / admin | Record daily variant exposures, clicks, and conversions |
| GET | `/v1/experiments/:expId/results` | read | Variant conversion rates, relative lift, and two-proportion Z-test significance (`pValue`, `significant95`) |
| GET / POST | `/v1/voc` | read / collect | Query VOC feedback with rollups, or ingest single/batch feedback items |
| PATCH / DELETE | `/v1/voc/:vocId` | admin | Triage status/sentiment/tags or delete a feedback item |

### Short videos

Short-video numbers go into the `custom` channel through `POST /v1/channels/ingest` and show up in the cockpit of the website they are sent to:

| `mode` | `sourceKey` | Content |
|--------|-------------|---------|
| `daily` | `short_video_all`, optionally `short_video:<platform>` | `metrics`: `views`, `engagements`, `likes`, `shares`, `collects`, `follows`, `postsCount`, each **gained on that day**, not cumulative. Platform rows are added up only on days without a `short_video_all` row. |
| `snapshot` | `short_video_posts` | `snapshot.items[]`: `platform`, `postId`, `film`, `title`, `url`, `kind`, `publishedAt`, `capturedAt`, `views`, `likes`, `comments`, `shares`, `collects`, `follows`, `finish`, `leave`, `seen`, `progress`, `clickBeats`. Only the latest snapshot is shown. |

`finish`, `leave`, `progress` and `clickBeats` are percentages from 0 to 100, `seen` is seconds, times are ISO 8601 with an offset. Leave out or send `null` for what a platform does not report.

The cockpit returns the posts as `shortVideo.posts` with `hours` since publishing, `inWindow` (24–72 h) and `signals`: `stuck` (under 200 views once the numbers are 24 h old), `leave` (over 50% exit in the first seconds) and `finish` (under 10% completion). `charts.resonanceDaily` gains `videoViews`, `videoEngagements` and `downloadClicks` (`download_click` events).

## Administration, Public & MCP

| Method | Path | Scope | Description |
|--------|------|-------|-------------|
| POST | `/v1/websites` | global admin | Create website (optionally minting initial keys) |
| PATCH / DELETE | `/v1/websites/:id` | admin / global admin | Update site settings or delete site and all its data |
| POST / DELETE | `/v1/websites/:id/goals` (`/:goalId`) | admin | Create or delete conversion goals |
| POST / PATCH / DELETE | `/v1/websites/:id/funnels` (`/:funnelId`) | admin | Create, update, or delete multi-step funnels |
| POST / DELETE | `/v1/websites/:id/share` | admin | Create/rotate or disable read-only public share link |
| POST | `/v1/websites/:id/prune` | admin | Prune raw events older than `days` (keeps daily aggregates & cohorts) |
| GET / POST | `/v1/keys` | global admin | List (`?scope=global\|all`) or create global API keys (`websiteId: null`) |
| GET / POST / DELETE | `/v1/websites/:id/keys`, `/v1/keys/:id` | admin | List, create, or revoke scoped API keys |
| POST / GET / DELETE | `/v1/mcp` | read+ | Streamable HTTP Model Context Protocol endpoint (per-tool scope checks) |
| GET | `/v1/share/:shareId/{report,breakdown,funnels}` | public | Public read-only share endpoints |
| GET | `/v1/health`, `/script.js` | public | Health check & browser tracker script |

See [AGENT.md](./AGENT.md) for MCP configuration and `curl` recipes.
