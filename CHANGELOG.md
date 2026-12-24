# Changelog

## Unreleased

### Added
- **Social media diagnostics in the cockpit:** Send numbers from Bilibili, Douyin, WeChat Channels and Xiaohongshu as `custom` metrics ([format](./docs/API.md#short-videos)). The daily trend shows views and engagements next to site visitors, GitHub visitors and `download_click` events, and the new Social Diagnostics tab lists every post per platform with a sticky header and marks what went wrong in the first 24–72 hours. `/cockpit` now highlights its active navigation item, remembers the chosen website in `localStorage` and `?websiteId=`, and defaults to a website that has external channel data. `get_cockpit` returns the posts as `shortVideo`.

## 0.5.0 — 2026-12-24

### Added
- **Diagnosis (`GET /v1/websites/:id/insights`, Diagnosis tab):** Says what to do next for acquisition, search (SEO), AI assistants (GEO) and conversion. Each finding has its evidence, sample size, suggested action and rough effect; groups too small to judge are marked instead of ranked. The numbers behind it are shown as charts and tables.
- **Ask your own AI:** Five MCP tools (`diagnose_acquisition`, `diagnose_seo_geo`, `diagnose_conversion`, `list_changes`, `log_change`; 40 in total) return the same findings, and every instance serves an Agent Skill at `/.well-known/agent-skills/` (`npx skills add https://your-pulse`).
- **Connect tab:** Tracking snippet, ready-to-paste setup for Claude Code, Codex, Cursor, VS Code Copilot, Gemini CLI and Claude with a key per client, and questions to start with. Shows when the first data and the first AI connection arrive.
- **Recorded changes (`/v1/websites/:id/changes`):** Note what went live; after a full week, visitors and conversion are compared before and after, next to everyone else.
- **Ad spend:** Channel `ads` stores cost per campaign, so campaigns are compared by cost per conversion.
- **Automatic backups:** One copy of the database a day in `backups/` inside the data directory. The 7 newest are kept (`PULSE_BACKUP_KEEP`, `0` turns it off).
- **AI assistants as a traffic source:** Visits from ChatGPT, Perplexity, Gemini, Claude, Copilot, Doubao and others are the new channel `ai` instead of being mixed into referral, organic search or campaign.
- **Click a day in the trend chart** to see the whole page for that day. The days around it stay in the chart, so another one is a click away; clicking the same day again, or "Back to…", returns to the period before. Also works from the keyboard and on share links.

### Changed
- The overview and share pages keep period, comparison and filters in the address, so reloading, going back and sharing a link lead to the same view.
- Events have their own card on the overview instead of a tab behind Pages, so both are visible at once.
- "1 day" shows that day among the days before it instead of a single bar. The trend chart has a scale.
- Deleting a goal or funnel takes a second click to confirm.
- **History is reclassified once on upgrade:** visits from AI assistants move to `ai`, and paid tags such as `paid_social`, `cpm` or `display` move to `paid`. Earlier numbers for those channels change. The database is copied to `backups/` first; if that fails, for example because the disk is full, the change waits.
- **MCP lists only the tools a key may use.** Before, a read-only key saw all of them and got an error when calling one.
- The website page keeps its tab, period and goal in the address. The cockpit tab is gone from it (use `/cockpit` and pick the site), and the embed code and keys moved from the overview to Connect.
- Creating a website opens Connect instead of showing two keys at once. The API still returns both keys by default.
- The cockpit shows only sources that sent data; its response gains `sources`, and `site` on goals in the all-sites view.
- **`docker compose up -d` downloads the published image** (x86 and ARM) instead of building it on your server. To update, run `git pull` and `docker compose up -d`. `docker compose up -d --build` still runs your own changes.
- Goal bars show the actual rate instead of filling up to the best goal.
- `sourceKey` may be up to 400 characters long.

### Fixed
- "Custom" starts with the dates on screen instead of two empty fields, and says so when the start is after the end.
- The retention and cockpit charts use the full width, and their labels are readable on phones.
- Changing the period quickly no longer leaves numbers of the previous choice on the page.
- Funnel segments show names such as "Organic search" instead of internal keys.
- Copy buttons work on plain-`http://` addresses, where browsers offer no clipboard API.
- The GitHub chart legend in the cockpit names the right colors.
- Publishing the Docker image no longer gets stuck. Pulse was compiled a second time under emulation for ARM, which never finished for 0.4.0, so that version has no image. Now it is compiled once for both.
- Notes under the names in the diagnosis tables wrap instead of touching the next column.
- The diagnosis says "1 visitor came", not "1 visitors came".

## 0.4.0 — 2026-12-04

### Added
- **Global API key REST endpoints (`GET /v1/keys`, `POST /v1/keys`):** Global admins can list (`?scope=global|all`) and create cross-site API keys (`websiteId: null`, deduplicated `read` / `collect` / `admin` scopes, CSRF-protected for session cookies), matching `manage_api_keys` in MCP, with full bilingual OpenAPI 3.0.3 parity (70 operations) and regression tests.
- **Global API keys Web UI (`GlobalKeysPanel` & `GlobalKeysModal`):** Accessible from the dashboard `/` toolbar and as a tab inside the Account modal on every page (global admin only). Defaults to `read` scope with an explicit `admin` warning, supports one-time plaintext copy, one-click Streamable HTTP MCP JSON config copy, and two-step revoke confirmation.

### Changed
- **Unified compact control height scale:** Removed blanket `.family-control` `min-height: 36px` overrides from `UButton` and `UInput`, unifying `button`, `input`, `select`, `selectMenu`, and pill `tabs` to exact `xs` (`h-7`), `sm` (`h-8`, default), `md` (`h-9`), and `lg` (`h-10`) tiers, square icon-only button variants, auto-height `link` buttons, and modal-safe `z-[70]` select dropdowns.
- **Dashboard, page & panel polish:** Standardized card corner radii (`rounded-lg`), side-by-side card header heights (`min-h-10`), `AppHeader` height (`h-12`) with `/docs` active state, `.dt td` vertical centering, scope badges on site keys, pointer cursors, and consistent `:title` tooltips.

### Fixed
- **Accessibility & touch ergonomics:** Added missing `:aria-label` attributes on filter/triage selects and icon-only refresh buttons, added keyboard focus/activation support (`tabindex`, `Enter`/`Space`, `focus-visible` rings) on interactive rows and native buttons, and kept row edit/delete buttons visible on touch devices.

## 0.3.0 — 2026-12-02

### Added
- **Cross-device admin login & session management:** Single-owner password authentication (`scrypt`) with server-backed sessions (`HttpOnly` cookie + CSRF token), multi-device session listing/revocation, password rotation, env-based seeding (`PULSE_ADMIN_USERNAME` / `PULSE_ADMIN_PASSWORD`), and automatic cleanup of legacy `localStorage` keys. Scoped API keys (`collect`, `read`, `admin`) remain first-class for scripts and agents.
- **Growth Cockpit (`/cockpit` & `/v1/cockpit`):** Unified product growth dashboard combining web traffic with external channel metrics — node/relay status bar, 2×2 growth KPI cards (App Store downloads & impressions with lag window, GitHub stars & 7d visitors, Zero-Link attribution multiplier, Relay deduplicated DAU), dual-axis & three-end daily resonance charts, experiments, and VOC summary.
- **Cohort retention & stickiness (`/v1/websites/:id/retention`):** Deduplicated DAU / WAU / MAU, stickiness ratio, and prune-safe `D0`–`D30` visitor cohort retention heatmaps.
- **Multi-touch & Zero-Link attribution (`/v1/websites/:id/attribution`):** Full UTM support (`utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`), `session` / `first_touch` / `last_non_direct` attribution models, and Zero-Link organic amplification multiplier (`(Direct + Organic Search) / Social Short-Link` & GitHub 14d referrer mode).
- **Segmented funnels:** Funnel editing (`PATCH /v1/websites/:id/funnels/:funnelId`), step-0 repeat window reset fix, and dimension breakdown (`?groupBy=channel|utm_source|device|country|experiment`).
- **A/B & social experiments (`/v1/experiments/*`):** Variant exposure/click/conversion tracking, lift calculation, and two-proportion Z-test statistical significance (`pValue`, `significant95`).
- **Community & VOC feedback (`/v1/voc/*`):** Single/batch feedback ingestion, sentiment/category/status triage, search, and rollups.
- **External channel ingestion (`/v1/channels/*`):** Standardized connectors, idempotent daily & snapshot ingestion, JSON/CSV bulk import, and HMAC-SHA256 signed webhooks (`x-pulse-signature`) for App Store, GitHub, X, relay nodes, and custom sources.
- **Agent-first MCP server (`/v1/mcp` & `pnpm mcp`):** Built-in Model Context Protocol server powered by `@modelcontextprotocol/sdk` over both Streamable HTTP (`/v1/mcp`) and local `stdio` (`server/mcp/stdio.ts`), exposing 35 scope-guarded tools across analytics, growth, ingestion, and administration.
- **Complete bilingual OpenAPI 3.0.3 spec:** `/v1/openapi.json?lang=en|zh` covers all auth, analytics, growth, channel, experiment, VOC, share, and MCP endpoints.
- **Automated verification suite:** 80 unit/API/security tests (`vitest`) and 105 opaque-box E2E tests (including Playwright Chromium UI & live MCP transport checks).

### Security
- Streaming body-size enforcement in `readJsonBody()` to abort oversized chunked requests early (`413`).
- Explicit `Origin: null` rejection in `originGuard` and CORS middleware; brute-force rate limiting on `/v1/collect` and `/v1/collect/batch` invalid keys.
- Stripped non-UTM query parameters from stored `events.url` to prevent accidental token/PII persistence.
- Trusted-proxy gating (`PULSE_TRUST_PROXY=1`) for both client IP extraction (`X-Forwarded-For` priority) and CDN GeoIP headers, with bounded FIFO rate-limit buckets.
- Prevented revoked bootstrap keys from resurrecting on `GET /v1/health`, redacted `shareId` for `read`-only keys, hardened CSP headers and `.dockerignore`, and rejected prototype-pollution CSV headers.

## 0.2.1 — 2026-10-27

### Changed
- The Nuxt module moved to `packages/nuxt-pulse` and is published to npm as `@akairos/nuxt-pulse`.
- New site icon: the same Pulse mark as the app header (`favicon.svg`, `favicon.ico`, `apple-touch-icon`) and a theme color.
- Version number now comes from `package.json` (health endpoint, OpenAPI document).

### Fixed (language coverage)
- API documentation is now served in the UI language (`/v1/openapi.json?lang=en`); English was previously Chinese-only.
- Server error messages are translated in the UI (invalid key, rate limit, not found, limits, …).
- Nuxt UI built-in strings (modal close, empty search results, …) follow the app language.
- Localized 404/error page; `<html lang>` follows the language; times use the selected language.
- Goal/funnel path placeholders no longer contain hard-coded Chinese.

## 0.2.0 — 2026-10-27

### Added
- Traffic sources: referrer host, channel (direct / organic search / social / referral / email / paid / campaign) and UTM source / medium / campaign. Every hit of a session inherits the session's entry source.
- Environment and geography: browser, OS, device, country (CDN header or bundled IP table), language. No IP address or raw user-agent is stored; crawlers are ignored.
- Global filters across every number, chart, goal and funnel (UI and API).
- Goals (event / page) with conversion rate and ordered funnels with a step time window.
- Period comparison (previous period / same period last year) and custom date ranges.
- Per-site timezone for day boundaries (changing it re-buckets history).
- Read-only public share links (`/share/:token`).
- Data retention: per-site and global (`PULSE_RETENTION_DAYS`) cleanup of raw events, manual cleanup, site deletion.
- API: `GET /v1/overview`, `/v1/websites/:id/{report,breakdown,timeseries,goals,funnels}`, `PATCH|DELETE /v1/websites/:id`, share and prune endpoints.
- UI rebuilt on `@akairos/design` (compact workbench density, light/dark): top-3 site cards plus a dense site table, a report page with ranked panels.

### Security
- Fixed missing website checks when revoking keys and creating websites with a site-bound admin key.
- Real Origin/Referer check against the registered domain; request-size limits; strict input validation; clamped limits and ranges.
- Trusted-proxy aware rate limiting, brute-force lockout, security headers, hardened bootstrap key handling, deploy script guards.
- Dependency updates. See `docs/SECURITY-AUDIT-2026-10-26.md`.
