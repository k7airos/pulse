import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as h3 from 'h3'

// 1. Reserve stdout exclusively for MCP JSON-RPC frames (db/apiKey emit console.info).
console.log = (...args: unknown[]) => console.error(...args)
console.info = (...args: unknown[]) => console.error(...args)

// 2. Shim Nitro/H3 auto-imported globals when executed directly under Node.
const g = globalThis as Record<string, unknown>
const h3Globals = [
  'createError',
  'getRequestHeader',
  'getRequestHeaders',
  'getRequestURL',
  'getMethod',
  'getQuery',
  'getRouterParam',
  'getRouterParams',
  'setResponseHeader',
  'setResponseHeaders',
  'removeResponseHeader',
  'setResponseStatus',
  'readRawBody',
  'getCookie',
  'setCookie',
  'deleteCookie',
  'assertMethod',
  'send',
] as const
for (const name of h3Globals) {
  if (!(name in g))
    g[name] = h3[name]
}
if (!('useRuntimeConfig' in g)) {
  g.useRuntimeConfig = () => ({
    pulseDataDir: process.env.PULSE_DATA_DIR || '',
    pulseBootstrapAdminKey: process.env.PULSE_BOOTSTRAP_ADMIN_KEY || '',
    public: { appName: 'Pulse' },
  })
}

// 3. Resolve extensionless TS relative imports across server/** under Node 24 native ESM.
if (typeof registerHooks === 'function') {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (
        (specifier.startsWith('./') || specifier.startsWith('../'))
        && !/\.[cm]?[jt]s$|\.json$/.test(specifier)
        && context.parentURL?.startsWith('file:')
      ) {
        const parentDir = dirname(fileURLToPath(context.parentURL))
        for (const suffix of ['.ts', '/index.ts']) {
          const candidate = resolve(parentDir, specifier + suffix)
          if (existsSync(candidate))
            return nextResolve(pathToFileURL(candidate).href, context)
        }
      }
      return nextResolve(specifier, context)
    },
  })
}

async function main() {
  const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js')
  const { verifyApiKey } = await import('../utils/auth/apiKey.ts')
  const { createPulseMcpServer } = await import('./server.ts')
  type AuthContext = import('../utils/auth/apiKey.ts').AuthContext

  const apiKey = process.env.PULSE_MCP_API_KEY?.trim()
  const isAdminFlag = process.argv.includes('--admin')

  let auth: AuthContext | null = null
  if (apiKey) {
    auth = await verifyApiKey(apiKey)
    if (!auth) {
      console.error('[pulse-mcp] Invalid or revoked PULSE_MCP_API_KEY')
      process.exit(1)
    }
  }
  else if (isAdminFlag) {
    auth = {
      keyId: 'local-stdio-admin',
      websiteId: null,
      scopes: ['admin', 'read', 'collect'],
      name: 'local-admin',
      authType: 'local_admin',
    }
  }
  else {
    console.error('[pulse-mcp] Authentication required: set PULSE_MCP_API_KEY or pass --admin')
    process.exit(1)
  }

  const server = createPulseMcpServer(auth)
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main().catch((err) => {
  console.error('[pulse-mcp] Fatal error:', err)
  process.exit(1)
})
