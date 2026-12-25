# Pulse for AI Agents (MCP & REST)

Pulse is built **Agent-first**: AI coding agents, growth copilots, and scheduled automations can connect natively over **Model Context Protocol (MCP)** or call `/v1/*` REST endpoints with scoped API keys.

---

## 1. Connect via MCP (Recommended)

Pulse ships a 40-tool MCP server enforcing the exact same `read`, `collect`, and `admin` scopes (plus per-website isolation) as the HTTP API. A key only sees the tools it may use, so a site key with `read` and `collect` lists 28 of them and none that can change settings or delete data.

### Option A: The Connect tab

Open a site in Pulse and go to **Connect**. It creates a key for one AI client and shows the exact command or config to paste, for Claude Code, Codex, Cursor, VS Code Copilot, Gemini CLI, Claude, and anything else that speaks MCP. The page tells you when the client has connected.

It also shows how to install the **Agent Skill** this instance serves at `/.well-known/agent-skills/`, which tells the AI how to read the findings and turn them into edits in your project:

```bash
npx skills add https://pulse.example.com -y -a claude-code
```

### Option B: Remote Streamable HTTP (`/v1/mcp`)

Point any MCP client supporting Streamable HTTP to `/v1/mcp`:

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

### Option C: Local `stdio` (`pnpm mcp`)

When running on the same machine as the SQLite data directory:

```json
{
  "mcpServers": {
    "pulse": {
      "command": "node",
      "args": ["/path/to/pulse/server/mcp/stdio.ts"],
      "env": {
        "PULSE_DATA_DIR": "/path/to/pulse/.data",
        "PULSE_MCP_API_KEY": "pk_live_yourScopedApiKey"
      }
    }
  }
}
```

*(For trusted local owner workflows without minting a key first, you can pass `"args": ["/path/to/pulse/server/mcp/stdio.ts", "--admin"]`.)*

### Available MCP Tools (40)

| Category | Required Scope | Tools |
|---|---|---|
| **Diagnosis (5)** | `read`, `log_change`: `collect` | `diagnose_acquisition`, `diagnose_seo_geo`, `diagnose_conversion`, `list_changes`, `log_change` |
| **Web & Product Analytics (12)** | `read` | `list_websites`, `get_overview`, `get_website_overview`, `get_report`, `get_breakdown`, `get_timeseries`, `list_events`, `get_interest`, `get_retention`, `get_attribution`, `get_funnels`, `list_goals` |
| **Growth Cockpit, Experiments & VOC (6)** | `read` | `get_cockpit`, `list_channels`, `query_channel_metrics`, `list_experiments`, `get_experiment_results`, `query_voc` |
| **Telemetry & Channel Ingestion (5)** | `collect` | `collect_event`, `collect_batch`, `ingest_channel_metrics`, `record_experiment_metrics`, `create_voc` |
| **Configuration & Triage (12)** | `admin` | `create_website`, `update_website`, `delete_website`, `manage_goal`, `manage_funnel`, `manage_share`, `manage_api_keys`, `manage_channel_connector`, `import_channel_data`, `manage_experiment`, `manage_voc`, `prune_website` |

---

## 2. From Question to Next Step

| Ask | Tool | Answers with |
|---|---|---|
| "Where should I add ad budget, and where should I cut it?" | `diagnose_acquisition` | Channels, campaigns, referring sites and countries by conversion rate, and by cost per conversion once spend is recorded |
| "How do more people find me through search and ChatGPT?" | `diagnose_seo_geo` | Pages gaining or losing search visitors, pages AI assistants send people to, pages found in search that AI never sends anyone to |
| "Where do visitors drop off?" | `diagnose_conversion` | The journey to the goal, the worst funnel step, exit pages, and weak landing pages, devices or browsers |
| "How did my recent short videos perform across platforms?" | `get_cockpit` | Daily video views, engagements and `download_click` events alongside site traffic, plus `shortVideo.posts` with 24–72h anomaly flags (`stuck`, `leave`, `finish`) |
| "Did my last change work?" | `list_changes` | Visitors and conversion before and after, next to everyone else over the same days |

Each finding carries a `title`, the `evidence`, a suggested `action`, a `confidence` and, where it can be estimated, an `impact` in conversions. The `url` in the result opens the same findings with charts in Pulse. `websiteId` is only needed when a key can see several sites, and `lang` (`en`, `zh`) sets the language of the wording.

How to read them:

- **Set a goal first.** Without one Pulse can count traffic, but not say which source is worth paying for.
- **`verdict: "unknown"` means too few visitors.** `need` says about how many more it takes. Do not rank these rows.
- **`confidence: "medium"` is a lead.** Check it before spending money on it.
- **Spend** goes in as channel `ads`, with the campaign's `value` (`google / cpc / brand`) as `sourceKey` and `metrics: { "spend": 42.5 }` per day.
- **Changes** are worth recording when they go live (`log_change`, or the Diagnosis tab). The comparison is ready after a full week. It shows what happened, not why: other things may have changed on the same days.
- **Not in Pulse:** search queries and rankings (use Search Console), ad clicks and impressions, and visits from AI apps that send no referrer.

---

## 3. Direct REST Recipes (`curl`)

All API calls accept `x-api-key: pk_live_…` or `Authorization: Bearer pk_live_…`. Full machine-readable schema: `GET /v1/openapi.json?lang=en`.

### Query Traffic, Retention, Funnels & Attribution (`read` key)

```bash
export PULSE="http://127.0.0.1:4592"
export KEY="pk_live_…"

# Global overview & unified Growth Cockpit
curl -s "$PULSE/v1/overview" -H "x-api-key: $KEY"
curl -s "$PULSE/v1/cockpit?days=7" -H "x-api-key: $KEY"

# The diagnosis: findings plus every table behind them
curl -s "$PULSE/v1/websites/$SITE_ID/insights?days=28&lang=en" -H "x-api-key: $KEY"

# Full report with period-over-period comparison and mobile/social filters
curl -s "$PULSE/v1/websites/$SITE_ID/report?days=7&compare=prev&device=mobile&channel=social" \
  -H "x-api-key: $KEY"

# Cohort retention (D0..D30) & multi-touch / Zero-Link attribution
curl -s "$PULSE/v1/websites/$SITE_ID/retention?range=30d" -H "x-api-key: $KEY"
curl -s "$PULSE/v1/websites/$SITE_ID/attribution?days=14&model=first_touch" -H "x-api-key: $KEY"

# Multi-step funnel segmented by channel
curl -s "$PULSE/v1/websites/$SITE_ID/funnels/$FUNNEL_ID?days=30&groupBy=channel" -H "x-api-key: $KEY"
```

### Push External Metrics, Experiments & VOC (`collect` or `admin` key)

```bash
# Ingest App Store / GitHub / Relay metrics into the Growth Cockpit
curl -s -X POST "$PULSE/v1/channels/ingest" \
  -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{
    "channel": "github",
    "sourceKey": "acme/cloud",
    "day": "2026-12-01",
    "metrics": { "stars": 1280, "forks": 94, "uniqueVisitors": 412, "views": 1390 }
  }'

# Record what a campaign cost, so the diagnosis can compare cost per conversion
curl -s -X POST "$PULSE/v1/channels/ingest" \
  -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{ "websiteId": "'$SITE_ID'", "channel": "ads", "sourceKey": "google / cpc / brand", "day": "2026-12-01", "metrics": { "spend": 42.5 } }'

# Record a change that went live, to compare before and after
curl -s -X POST "$PULSE/v1/websites/$SITE_ID/changes" \
  -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{ "title": "Shorter signup form", "segment": { "dim": "landing", "value": "/signup" } }'

# Record A/B experiment exposures & conversions, then check Z-test significance
curl -s -X POST "$PULSE/v1/experiments/$EXP_ID/metrics" \
  -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{"day":"2026-12-01","variantKey":"variant_b","exposures":2000,"clicks":190,"conversions":48}'
curl -s "$PULSE/v1/experiments/$EXP_ID/results" -H "x-api-key: $KEY"

# Log community / user VOC feedback
curl -s -X POST "$PULSE/v1/voc" \
  -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{"source":"x","author":"@jane","content":"MCP setup took 30 seconds!","sentiment":"positive","category":"praise"}'
```
