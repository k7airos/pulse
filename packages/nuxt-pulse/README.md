# @akairos/nuxt-pulse

Nuxt module for [Pulse](https://github.com/k7airos/pulse): automatic page views on route change and `trackPulseEvent` for custom events. No runtime dependencies; collection uses `sendBeacon` with a `text/plain` body, so browsers skip the CORS preflight.

## Setup

```bash
pnpm add @akairos/nuxt-pulse
```

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@akairos/nuxt-pulse'],
  pulse: {
    host: 'https://pulse.example.com',
    websiteId: 'ws_…',
  },
})
```

`host` and `websiteId` fall back to `NUXT_PUBLIC_PULSE_HOST` and `NUXT_PUBLIC_PULSE_WEBSITE_ID`. Tracking stays off until both are set, so local builds without them send nothing.

| Option | Default | |
|---|---|---|
| `host` | `''` | Pulse server URL |
| `websiteId` | `''` | Website public id (`ws_…`) |
| `autoTrack` | `true` | Send a page view on every route change, including the first |
| `enabled` | `true` | Master switch |

## Events

`trackPulseEvent`, `trackPulsePageview` and `usePulse` are auto-imported:

```ts
trackPulseEvent('signup', { plan: 'pro' })
trackPulsePageview('/virtual/step-2') // e.g. with autoTrack: false
```

Props are flat `string | number | boolean` values. The first hit of a page load reports `document.referrer`; later hits report the previous page, so an external referrer is counted once per visit, not once per route.

## Release

```bash
pnpm release:module                              # from repo root: bump, commit & tag nuxt-pulse-v*
pnpm --dir packages/nuxt-pulse publish           # publishConfig.access is set to public
```

Bump the major version when the collect payload changes in a way older Pulse servers do not accept.
