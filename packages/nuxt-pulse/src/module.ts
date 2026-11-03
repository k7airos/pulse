import { defineNuxtModule, addPlugin, addImports, createResolver } from '@nuxt/kit'

export interface ModuleOptions {
  /** Pulse host, e.g. https://pulse.example.com */
  host: string
  /** Website public id (ws_…) */
  websiteId: string
  /** Auto pageviews on route change */
  autoTrack?: boolean
  /** Master switch */
  enabled?: boolean
}

export default defineNuxtModule<ModuleOptions>({
  meta: {
    name: '@akairos/nuxt-pulse',
    configKey: 'pulse',
    compatibility: { nuxt: '>=4.0.0' },
  },
  defaults: {
    host: '',
    websiteId: '',
    autoTrack: true,
    enabled: true,
  },
  setup(options, nuxt) {
    const resolver = createResolver(import.meta.url)

    nuxt.options.runtimeConfig.public.pulse = {
      host: options.host || process.env.NUXT_PUBLIC_PULSE_HOST || '',
      websiteId: options.websiteId || process.env.NUXT_PUBLIC_PULSE_WEBSITE_ID || '',
      autoTrack: options.autoTrack !== false,
      enabled: options.enabled !== false
        && !!(options.host || process.env.NUXT_PUBLIC_PULSE_HOST)
        && !!(options.websiteId || process.env.NUXT_PUBLIC_PULSE_WEBSITE_ID),
    }

    addPlugin(resolver.resolve('./runtime/plugin.client'))
    addImports([
      { name: 'trackPulseEvent', from: resolver.resolve('./runtime/composables') },
      { name: 'trackPulsePageview', from: resolver.resolve('./runtime/composables') },
      { name: 'usePulse', from: resolver.resolve('./runtime/composables') },
      { name: 'PulseProps', type: true, from: resolver.resolve('./runtime/composables') },
    ])
  },
})
