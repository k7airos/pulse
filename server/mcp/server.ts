import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { AuthContext } from '../utils/auth/apiKey'
import { PULSE_MCP_VERSION } from './shared'
import { registerAdminTools } from './tools/admin'
import { registerAnalyticsTools } from './tools/analytics'
import { registerGrowthTools } from './tools/growth'
import { registerIngestTools } from './tools/ingest'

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

export function createPulseMcpServer(auth: AuthContext): McpServer {
  const server = new McpServer({
    name: 'pulse-analytics',
    version: PULSE_MCP_VERSION,
  })
  registerAnalyticsTools(server, auth)
  registerGrowthTools(server, auth)
  registerIngestTools(server, auth)
  registerAdminTools(server, auth)
  return server
}
