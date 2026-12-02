import * as h3 from 'h3'

const g = globalThis as Record<string, unknown>

const h3Globals = [
  'defineEventHandler',
  'eventHandler',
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

if (!('defineNitroPlugin' in g))
  g.defineNitroPlugin = (fn: unknown) => fn

if (!('useRuntimeConfig' in g)) {
  g.useRuntimeConfig = () => ({
    pulseDataDir: process.env.PULSE_DATA_DIR || '',
    pulseBootstrapAdminKey: process.env.PULSE_BOOTSTRAP_ADMIN_KEY || '',
    public: { appName: 'Pulse' },
  })
}
