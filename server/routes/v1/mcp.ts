import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createPulseMcpServer } from '../../mcp/server'
import { requireAuth } from '../../utils/auth/apiKey'
import { readJsonBody } from '../../utils/http'

const MAX_MCP_BODY_BYTES = 512 * 1024

export default defineEventHandler(async (event) => {
  const method = getMethod(event).toUpperCase()
  if (!['POST', 'GET', 'DELETE'].includes(method)) {
    setResponseHeader(event, 'Allow', 'GET, POST, DELETE')
    throw createError({ statusCode: 405, statusMessage: 'Method Not Allowed' })
  }

  let auth
  try {
    auth = await requireAuth(event, 'read')
  }
  catch (err) {
    const status = (err as { statusCode?: number })?.statusCode
    if (status === 401)
      setResponseHeader(event, 'WWW-Authenticate', 'Bearer realm="pulse-mcp"')
    throw err
  }

  let parsedBody: unknown
  if (method === 'POST')
    parsedBody = await readJsonBody(event, MAX_MCP_BODY_BYTES)

  const server = createPulseMcpServer(auth, getRequestURL(event).origin)
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })

  const res = event.node.res
  let cleaned = false
  const cleanup = () => {
    if (cleaned)
      return
    cleaned = true
    transport.close().catch(() => {})
    server.close().catch(() => {})
  }
  res.once('close', cleanup)

  try {
    await server.connect(transport)
    await transport.handleRequest(event.node.req, res, parsedBody)
    ;(event as { _handled?: boolean })._handled = true
  }
  catch (err) {
    cleanup()
    if (!res.headersSent)
      throw err
  }
})
