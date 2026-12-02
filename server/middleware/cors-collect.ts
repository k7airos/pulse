import { canonicalPath } from '../utils/http'

/**
 * Ensure browser collect works cross-origin (app.example.com → pulse.example.com).
 * routeRules cors alone was returning OPTIONS 404, which blocks preflight.
 */
export default defineEventHandler((event) => {
  const path = canonicalPath(event)
  if (path !== '/v1/collect' && !path.startsWith('/v1/collect/') && path !== '/script.js')
    return

  const rawOrigin = getRequestHeader(event, 'origin')?.trim()
  setResponseHeader(event, 'Vary', 'Origin')

  if (rawOrigin?.toLowerCase() === 'null') {
    removeResponseHeader(event, 'Access-Control-Allow-Origin')
    if (getMethod(event) === 'OPTIONS') {
      setResponseStatus(event, 403)
      return ''
    }
    return
  }

  const origin = rawOrigin || '*'
  setResponseHeader(event, 'Access-Control-Allow-Origin', origin)
  setResponseHeader(event, 'Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  setResponseHeader(event, 'Access-Control-Allow-Headers', 'Content-Type, X-Api-Key, Authorization')
  setResponseHeader(event, 'Access-Control-Max-Age', 86400)

  if (getMethod(event) === 'OPTIONS') {
    setResponseStatus(event, 204)
    return ''
  }
})
