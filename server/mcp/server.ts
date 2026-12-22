import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { hasScope } from '../utils/auth/apiKey'
import type { AuthContext } from '../utils/auth/apiKey'
import { PULSE_MCP_VERSION } from './shared'
import { registerAdminTools } from './tools/admin'
import { registerAnalyticsTools } from './tools/analytics'
import { registerGrowthTools } from './tools/growth'
import { registerIngestTools } from './tools/ingest'
import { registerInsightTools } from './tools/insights'

export {
  DAY_RE,
  PULSE_MCP_VERSION,
  daySchema,
  extractErrorInfo,
  filterInputShape,
  guardTool,
  loadSiteForMcp,
  rangeAndFilters,
  rangeInputShape,
  toolErr,
  toolOk,
} from './shared'

const INSTRUCTIONS = `Pulse holds the web analytics of the user's own websites.
For "what should I do next", start with diagnose_acquisition (ads, channels, budget), diagnose_seo_geo (search engines and AI assistants) or diagnose_conversion (where visitors drop off), then use the other read tools to check details.
Answer with the action first, then the numbers and how many visitors they rest on. Say so when the sample is too small. Link the returned url so the user can see the charts.
When you change the user's site or ads following a finding, record it with log_change; list_changes shows the effect a week later.`

/** Only tools the key may use are offered: some clients cap the number of tools, and every extra one distracts the model. */
export function createPulseMcpServer(auth: AuthContext, origin = ''): McpServer {
  const server = new McpServer({
    name: 'pulse-analytics',
    version: PULSE_MCP_VERSION,
  }, { instructions: INSTRUCTIONS })
  registerInsightTools(server, auth, origin)
  registerAnalyticsTools(server, auth)
  registerGrowthTools(server, auth)
  if (hasScope(auth, 'collect'))
    registerIngestTools(server, auth)
  if (hasScope(auth, 'admin'))
    registerAdminTools(server, auth)
  return server
}
