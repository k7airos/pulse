import { scrubLegacyAdminKey } from '~/composables/usePulseAdmin'

export default defineNuxtPlugin(() => {
  scrubLegacyAdminKey()
})
