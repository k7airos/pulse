# Pulse for AI Agents (MCP & REST)

Pulse is built **Agent-first**: AI coding agents, growth copilots, and scheduled automations can connect natively over **Model Context Protocol (MCP)** or call `/v1/*` REST endpoints with scoped API keys.

---

## 1. Connect via MCP (Recommended)

Pulse ships a 35-tool MCP server enforcing the exact same `read`, `collect`, and `admin` scopes (plus per-website isolation) as the HTTP API.

### Option A: Remote Streamable HTTP (`/v1/mcp`)

Point Claude Code, Cursor, Antigravity, Windsurf, or any MCP client supporting Streamable HTTP to `/v1/mcp`:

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

### Option B: Local `stdio` (`pnpm mcp`)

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

### Available MCP Tools (35)

| Category | Required Scope | Tools |
|---|---|---|
| **Web & Product Analytics (12)** | `read` | `list_websites`, `get_overview`, `get_website_overview`, `get_report`, `get_breakdown`, `get_timeseries`, `list_events`, `get_interest`, `get_retention`, `get_attribution`, `get_funnels`, `list_goals` |
| **Growth Cockpit, Experiments & VOC (6)** | `read` | `get_cockpit`, `list_channels`, `query_channel_metrics`, `list_experiments`, `get_experiment_results`, `query_voc` |
| **Telemetry & Channel Ingestion (5)** | `collect` | `collect_event`, `collect_batch`, `ingest_channel_metrics`, `record_experiment_metrics`, `create_voc` |
| **Configuration & Triage (12)** | `admin` | `create_website`, `update_website`, `delete_website`, `manage_goal`, `manage_funnel`, `manage_share`, `manage_api_keys`, `manage_channel_connector`, `import_channel_data`, `manage_experiment`, `manage_voc`, `prune_website` |

---

## 2. Direct REST Recipes (`curl`)

All API calls accept `x-api-key: pk_live_…` or `Authorization: Bearer pk_live_…`. Full machine-readable schema: `GET /v1/openapi.json?lang=en`.

### Query Traffic, Retention, Funnels & Attribution (`read` key)

```bash
export PULSE="http://127.0.0.1:4592"
export KEY="pk_live_…"

# Global overview & unified Growth Cockpit
curl -s "$PULSE/v1/overview" -H "x-api-key: $KEY"
curl -s "$PULSE/v1/cockpit?days=7" -H "x-api-key: $KEY"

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
