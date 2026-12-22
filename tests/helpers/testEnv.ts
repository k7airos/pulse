import { mkdtempSync, mkdirSync, rmSync, readdirSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import { createApp, createRouter, toNodeListener } from 'h3'
import { afterAll, beforeEach } from 'vitest'
import corsCollect from '../../server/middleware/cors-collect'
import securityHeaders from '../../server/middleware/security-headers'
import authLogin from '../../server/routes/v1/auth/login.post'
import authLogoutAll from '../../server/routes/v1/auth/logout-all.post'
import authLogout from '../../server/routes/v1/auth/logout.post'
import authMe from '../../server/routes/v1/auth/me.get'
import authPassword from '../../server/routes/v1/auth/password.post'
import authSessionDelete from '../../server/routes/v1/auth/sessions/[id].delete'
import authSessions from '../../server/routes/v1/auth/sessions.get'
import authSetup from '../../server/routes/v1/auth/setup.post'
import authStatus from '../../server/routes/v1/auth/status.get'
import channelsConnectorsPost from '../../server/routes/v1/channels/connectors.post'
import channelsImportPost from '../../server/routes/v1/channels/import.post'
import channelsIndexGet from '../../server/routes/v1/channels/index.get'
import channelsIngestPost from '../../server/routes/v1/channels/ingest.post'
import channelsMetricsGet from '../../server/routes/v1/channels/metrics.get'
import channelsWebhookPost from '../../server/routes/v1/channels/webhook/[provider].post'
import cockpitGet from '../../server/routes/v1/cockpit.get'
import collectBatch from '../../server/routes/v1/collect/batch.post'
import collectSingle from '../../server/routes/v1/collect.post'
import expDelete from '../../server/routes/v1/experiments/[expId].delete'
import expGet from '../../server/routes/v1/experiments/[expId].get'
import expPatch from '../../server/routes/v1/experiments/[expId].patch'
import expMetricsPost from '../../server/routes/v1/experiments/[expId]/metrics.post'
import expResultsGet from '../../server/routes/v1/experiments/[expId]/results.get'
import expIndexGet from '../../server/routes/v1/experiments/index.get'
import expIndexPost from '../../server/routes/v1/experiments/index.post'
import healthGet from '../../server/routes/v1/health.get'
import keysDelete from '../../server/routes/v1/keys/[id].delete'
import keysIndexGet from '../../server/routes/v1/keys/index.get'
import keysIndexPost from '../../server/routes/v1/keys/index.post'
import openapiJsonGet from '../../server/routes/v1/openapi.json.get'
import overviewGet from '../../server/routes/v1/overview.get'
import shareBreakdownGet from '../../server/routes/v1/share/[shareId]/breakdown.get'
import shareFunnelsGet from '../../server/routes/v1/share/[shareId]/funnels.get'
import shareReportGet from '../../server/routes/v1/share/[shareId]/report.get'
import vocDelete from '../../server/routes/v1/voc/[vocId].delete'
import vocPatch from '../../server/routes/v1/voc/[vocId].patch'
import vocIndexGet from '../../server/routes/v1/voc/index.get'
import vocIndexPost from '../../server/routes/v1/voc/index.post'
import siteAttributionGet from '../../server/routes/v1/websites/[id]/attribution.get'
import siteBreakdownGet from '../../server/routes/v1/websites/[id]/breakdown.get'
import siteChangeDelete from '../../server/routes/v1/websites/[id]/changes/[changeId].delete'
import siteChangesGet from '../../server/routes/v1/websites/[id]/changes.get'
import siteChangesPost from '../../server/routes/v1/websites/[id]/changes.post'
import siteCockpitGet from '../../server/routes/v1/websites/[id]/cockpit.get'
import siteEventsGet from '../../server/routes/v1/websites/[id]/events.get'
import siteFunnelDelete from '../../server/routes/v1/websites/[id]/funnels/[funnelId].delete'
import siteFunnelGet from '../../server/routes/v1/websites/[id]/funnels/[funnelId].get'
import siteFunnelPatch from '../../server/routes/v1/websites/[id]/funnels/[funnelId].patch'
import siteFunnelsGet from '../../server/routes/v1/websites/[id]/funnels.get'
import siteFunnelsPost from '../../server/routes/v1/websites/[id]/funnels.post'
import siteGoalDelete from '../../server/routes/v1/websites/[id]/goals/[goalId].delete'
import siteGoalsGet from '../../server/routes/v1/websites/[id]/goals.get'
import siteGoalsPost from '../../server/routes/v1/websites/[id]/goals.post'
import siteDelete from '../../server/routes/v1/websites/[id]/index.delete'
import siteIndexGet from '../../server/routes/v1/websites/[id]/index.get'
import sitePatch from '../../server/routes/v1/websites/[id]/index.patch'
import siteInsightsGet from '../../server/routes/v1/websites/[id]/insights.get'
import siteInterestGet from '../../server/routes/v1/websites/[id]/interest.get'
import siteKeysPost from '../../server/routes/v1/websites/[id]/keys.post'
import siteMetricsGet from '../../server/routes/v1/websites/[id]/metrics.get'
import sitePrunePost from '../../server/routes/v1/websites/[id]/prune.post'
import siteReportGet from '../../server/routes/v1/websites/[id]/report.get'
import siteRetentionGet from '../../server/routes/v1/websites/[id]/retention.get'
import siteSharePost from '../../server/routes/v1/websites/[id]/share.post'
import siteStatsGet from '../../server/routes/v1/websites/[id]/stats.get'
import siteTimeseriesGet from '../../server/routes/v1/websites/[id]/timeseries.get'
import websitesGet from '../../server/routes/v1/websites/index.get'
import websitesPost from '../../server/routes/v1/websites/index.post'
import { resetDbForTest, useDb } from '../../server/utils/db'
import { resetRateLimitsForTest } from '../../server/utils/rateLimit'

const TEST_BASE = join(process.cwd(), '.vitest-data')

export function useIsolatedPulseEnv() {
  const dirs: string[] = []
  const origDataDir = process.env.PULSE_DATA_DIR
  const origBootstrapKey = process.env.PULSE_BOOTSTRAP_ADMIN_KEY
  const origTrustProxy = process.env.PULSE_TRUST_PROXY
  const origEnforceOrigin = process.env.PULSE_ENFORCE_ORIGIN
  const origOpenSetup = process.env.PULSE_ALLOW_OPEN_SETUP
  const origAdminPassword = process.env.PULSE_ADMIN_PASSWORD
  const origAdminUsername = process.env.PULSE_ADMIN_USERNAME
  const origCookieSecure = process.env.PULSE_COOKIE_SECURE

  beforeEach(() => {
    resetDbForTest()
    resetRateLimitsForTest()
    mkdirSync(TEST_BASE, { recursive: true })
    const dir = mkdtempSync(join(TEST_BASE, 'run-'))
    dirs.push(dir)
    process.env.PULSE_DATA_DIR = dir
    delete process.env.PULSE_BOOTSTRAP_ADMIN_KEY
    delete process.env.PULSE_TRUST_PROXY
    delete process.env.PULSE_ENFORCE_ORIGIN
    delete process.env.PULSE_ALLOW_OPEN_SETUP
    delete process.env.PULSE_ADMIN_PASSWORD
    delete process.env.PULSE_ADMIN_USERNAME
    delete process.env.PULSE_COOKIE_SECURE
    useDb()
  })

  afterAll(() => {
    resetDbForTest()
    resetRateLimitsForTest()
    for (const d of dirs)
      rmSync(d, { recursive: true, force: true })
    try {
      if (readdirSync(TEST_BASE).length === 0)
        rmSync(TEST_BASE, { recursive: true, force: true })
    }
    catch { /* ignore */ }

    const restore = (k: string, v: string | undefined) => {
      if (v === undefined)
        delete process.env[k]
      else
        process.env[k] = v
    }
    restore('PULSE_DATA_DIR', origDataDir)
    restore('PULSE_BOOTSTRAP_ADMIN_KEY', origBootstrapKey)
    restore('PULSE_TRUST_PROXY', origTrustProxy)
    restore('PULSE_ENFORCE_ORIGIN', origEnforceOrigin)
    restore('PULSE_ALLOW_OPEN_SETUP', origOpenSetup)
    restore('PULSE_ADMIN_PASSWORD', origAdminPassword)
    restore('PULSE_ADMIN_USERNAME', origAdminUsername)
    restore('PULSE_COOKIE_SECURE', origCookieSecure)
  })
}

export interface TestServer {
  baseUrl: string
  close: () => Promise<void>
}

export async function startTestServer(): Promise<TestServer> {
  const app = createApp()
  app.use(securityHeaders)
  app.use(corsCollect)

  const router = createRouter()
  router.get('/v1/health', healthGet)
  router.post('/v1/collect', collectSingle)
  router.post('/v1/collect/batch', collectBatch)
  router.get('/v1/auth/status', authStatus)
  router.post('/v1/auth/setup', authSetup)
  router.post('/v1/auth/login', authLogin)
  router.post('/v1/auth/logout', authLogout)
  router.post('/v1/auth/logout-all', authLogoutAll)
  router.get('/v1/auth/me', authMe)
  router.post('/v1/auth/password', authPassword)
  router.get('/v1/auth/sessions', authSessions)
  router.delete('/v1/auth/sessions/:id', authSessionDelete)
  router.get('/v1/websites', websitesGet)
  router.post('/v1/websites', websitesPost)
  router.get('/v1/websites/:id', siteIndexGet)
  router.patch('/v1/websites/:id', sitePatch)
  router.delete('/v1/websites/:id', siteDelete)
  router.get('/v1/websites/:id/events', siteEventsGet)
  router.get('/v1/websites/:id/interest', siteInterestGet)
  router.get('/v1/websites/:id/metrics', siteMetricsGet)
  router.get('/v1/websites/:id/report', siteReportGet)
  router.get('/v1/websites/:id/stats', siteStatsGet)
  router.get('/v1/websites/:id/timeseries', siteTimeseriesGet)
  router.get('/v1/websites/:id/breakdown', siteBreakdownGet)
  router.get('/v1/websites/:id/retention', siteRetentionGet)
  router.get('/v1/websites/:id/attribution', siteAttributionGet)
  router.get('/v1/websites/:id/insights', siteInsightsGet)
  router.get('/v1/websites/:id/changes', siteChangesGet)
  router.post('/v1/websites/:id/changes', siteChangesPost)
  router.delete('/v1/websites/:id/changes/:changeId', siteChangeDelete)
  router.get('/v1/websites/:id/cockpit', siteCockpitGet)
  router.get('/v1/websites/:id/goals', siteGoalsGet)
  router.post('/v1/websites/:id/goals', siteGoalsPost)
  router.delete('/v1/websites/:id/goals/:goalId', siteGoalDelete)
  router.get('/v1/websites/:id/funnels', siteFunnelsGet)
  router.post('/v1/websites/:id/funnels', siteFunnelsPost)
  router.get('/v1/websites/:id/funnels/:funnelId', siteFunnelGet)
  router.patch('/v1/websites/:id/funnels/:funnelId', siteFunnelPatch)
  router.delete('/v1/websites/:id/funnels/:funnelId', siteFunnelDelete)
  router.post('/v1/websites/:id/prune', sitePrunePost)
  router.post('/v1/websites/:id/share', siteSharePost)
  router.post('/v1/websites/:id/keys', siteKeysPost)
  router.get('/v1/keys', keysIndexGet)
  router.post('/v1/keys', keysIndexPost)
  router.delete('/v1/keys/:id', keysDelete)
  router.get('/v1/overview', overviewGet)
  router.get('/v1/openapi.json', openapiJsonGet)
  router.get('/v1/share/:shareId/report', shareReportGet)
  router.get('/v1/share/:shareId/breakdown', shareBreakdownGet)
  router.get('/v1/share/:shareId/funnels', shareFunnelsGet)
  router.get('/v1/experiments', expIndexGet)
  router.post('/v1/experiments', expIndexPost)
  router.get('/v1/experiments/:expId', expGet)
  router.patch('/v1/experiments/:expId', expPatch)
  router.delete('/v1/experiments/:expId', expDelete)
  router.post('/v1/experiments/:expId/metrics', expMetricsPost)
  router.get('/v1/experiments/:expId/results', expResultsGet)
  router.get('/v1/voc', vocIndexGet)
  router.post('/v1/voc', vocIndexPost)
  router.patch('/v1/voc/:vocId', vocPatch)
  router.delete('/v1/voc/:vocId', vocDelete)
  router.get('/v1/channels', channelsIndexGet)
  router.post('/v1/channels/connectors', channelsConnectorsPost)
  router.post('/v1/channels/ingest', channelsIngestPost)
  router.post('/v1/channels/import', channelsImportPost)
  router.post('/v1/channels/webhook/:provider', channelsWebhookPost)
  router.get('/v1/channels/metrics', channelsMetricsGet)
  router.get('/v1/cockpit', cockpitGet)

  app.use(router)

  const server: Server = createServer(toNodeListener(app))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const addr = server.address() as { port: number }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())),
  }
}

export function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.getSetCookie?.() || []
  for (const c of setCookie) {
    if (c.startsWith('pulse_session='))
      return c.split(';')[0]!
  }
  const raw = res.headers.get('set-cookie') || ''
  const m = raw.match(/pulse_session=[^;]+/)
  return m ? m[0] : ''
}
