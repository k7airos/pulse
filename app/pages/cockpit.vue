<script setup lang="ts">
const SCOPE_STORAGE_KEY = 'pulse_cockpit_scope'
const COCKPIT_CHANNELS = new Set(['custom', 'github', 'appstore', 'relay'])

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const { api, isLoggedIn, logout, ready, initAuth, websiteId: authWebsiteId } = usePulseAdmin()

await useAsyncData('pulse-auth-init', async () => {
  await initAuth()
  return true
})

const sites = ref<Array<{ id: string, name: string, domain: string | null }>>([])
const channelScopes = ref<Array<{ scopeId: string, channels: string[], lastAt: number }>>([])
const selectedScope = ref<string>('__global__')
const scopeResolved = ref(false)

function readQueryScope(): string {
  const raw = Array.isArray(route.query.websiteId) ? route.query.websiteId[0] : route.query.websiteId
  return typeof raw === 'string' ? raw.trim() : ''
}

function readStoredScope(): string | null {
  if (!import.meta.client)
    return null
  try {
    return window.localStorage.getItem(SCOPE_STORAGE_KEY)
  }
  catch {
    return null
  }
}

function writeStoredScope(scope: string) {
  if (!import.meta.client)
    return
  try {
    window.localStorage.setItem(SCOPE_STORAGE_KEY, scope)
  }
  catch { /* storage unavailable */ }
}

function syncScopeToUrl(scope: string) {
  if (!import.meta.client || authWebsiteId.value)
    return
  const current = readQueryScope()
  if (scope === '__global__') {
    if (current && current !== '__global__') {
      const nextQuery = { ...route.query }
      delete nextQuery.websiteId
      void router.replace({ query: nextQuery })
    }
    return
  }
  if (current !== scope)
    void router.replace({ query: { ...route.query, websiteId: scope } })
}

function pickDefaultScope(): string {
  if (authWebsiteId.value)
    return authWebsiteId.value

  const validIds = new Set(sites.value.map(s => s.id))
  const queryId = readQueryScope()
  if (queryId === '__global__')
    return '__global__'
  if (queryId && validIds.has(queryId))
    return queryId

  const stored = readStoredScope()
  if (stored === '__global__')
    return '__global__'
  if (stored && validIds.has(stored))
    return stored

  const byScope = new Map(
    channelScopes.value.map(s => [
      s.scopeId,
      {
        count: s.channels.filter(c => COCKPIT_CHANNELS.has(c)).length,
        lastAt: s.lastAt || 0,
      },
    ]),
  )

  let bestSiteId: string | null = null
  let bestCount = 0
  let bestLastAt = -1
  for (const s of sites.value) {
    const info = byScope.get(s.id)
    if (!info || info.count <= 0)
      continue
    if (info.count > bestCount || (info.count === bestCount && info.lastAt > bestLastAt)) {
      bestSiteId = s.id
      bestCount = info.count
      bestLastAt = info.lastAt
    }
  }
  if (bestSiteId)
    return bestSiteId

  if ((byScope.get('__global__')?.count ?? 0) > 0)
    return '__global__'

  return sites.value[0]?.id || '__global__'
}

const scopeItems = computed(() => {
  if (authWebsiteId.value) {
    const bound = sites.value.find(s => s.id === authWebsiteId.value)
    return [{ label: bound?.name || authWebsiteId.value, value: authWebsiteId.value }]
  }
  return [
    { label: t('cockpit.globalScope'), value: '__global__' },
    ...sites.value.map(s => ({ label: s.name, value: s.id })),
  ]
})

const activeWebsiteId = computed(() => {
  if (authWebsiteId.value)
    return authWebsiteId.value
  return selectedScope.value === '__global__' ? null : selectedScope.value
})

const activeSite = computed(() => sites.value.find(s => s.id === activeWebsiteId.value) || null)

const scopeSelectUi = computed(() => ({
  base: activeWebsiteId.value
    ? 'bg-[var(--brand-wash)] ring-1 ring-inset ring-[var(--brand)]/40 hover:bg-[var(--brand-wash)]'
    : 'bg-elevated/70 ring-1 ring-inset ring-default',
  leadingIcon: activeWebsiteId.value ? 'text-[var(--brand)]' : 'text-muted',
  trailingIcon: activeWebsiteId.value ? 'text-[var(--brand)]' : 'text-muted',
  value: 'font-semibold text-highlighted',
}))

let loadingWebsites: Promise<void> | null = null
async function loadWebsites() {
  if (!isLoggedIn.value)
    return
  if (loadingWebsites)
    return loadingWebsites
  loadingWebsites = (async () => {
    try {
      const [wRes, chRes] = await Promise.all([
        api<{ websites: Array<{ id: string, name: string, domain: string | null }> }>('/v1/websites'),
        authWebsiteId.value
          ? Promise.resolve({ scopes: [] })
          : api<{ scopes?: Array<{ scopeId: string, channels: string[], lastAt: number }> }>('/v1/channels').catch(() => ({ scopes: [] })),
      ])
      sites.value = wRes.websites || []
      channelScopes.value = chRes.scopes || []
    }
    catch {
      sites.value = []
      channelScopes.value = []
    }
    const next = pickDefaultScope()
    selectedScope.value = next
    scopeResolved.value = true
    if (!authWebsiteId.value) {
      writeStoredScope(next)
      syncScopeToUrl(next)
    }
  })().finally(() => {
    loadingWebsites = null
  })
  return loadingWebsites
}

watch(selectedScope, (val) => {
  if (!scopeResolved.value || authWebsiteId.value)
    return
  writeStoredScope(val)
  syncScopeToUrl(val)
})

watch(() => route.query.websiteId, () => {
  if (!scopeResolved.value || authWebsiteId.value)
    return
  const q = readQueryScope()
  if (q === '__global__' && selectedScope.value !== '__global__') {
    selectedScope.value = '__global__'
  }
  else if (q && sites.value.some(s => s.id === q) && selectedScope.value !== q) {
    selectedScope.value = q
  }
})

async function onLogout() {
  await logout()
  sites.value = []
  channelScopes.value = []
  scopeResolved.value = false
  void navigateTo('/')
}

onMounted(async () => {
  if (!ready.value)
    await initAuth()
  if (isLoggedIn.value)
    void loadWebsites()
})

watch(isLoggedIn, (v) => {
  if (v)
    void loadWebsites()
})

useSeoMeta({
  title: () => activeSite.value ? `${activeSite.value.name} · ${t('cockpit.title')} · Pulse` : t('cockpit.seoTitle'),
})
</script>

<template>
  <div class="min-h-screen">
    <AppHeader :show-logout="isLoggedIn" @logout="onLogout">
      <template #crumb>
        <NuxtLink to="/" class="shrink-0 hover:text-highlighted">
          {{ $t('nav.allSites') }}
        </NuxtLink>
        <UIcon name="i-lucide-chevron-right" class="size-3.5 shrink-0" />
        <span class="truncate font-medium" :class="activeSite ? 'text-muted' : 'text-highlighted'">{{ $t('nav.cockpit') }}</span>
        <template v-if="activeSite">
          <UIcon name="i-lucide-chevron-right" class="hidden size-3.5 shrink-0 sm:inline-block" />
          <span class="hidden min-w-0 truncate font-semibold text-highlighted sm:inline">{{ activeSite.name }}</span>
        </template>
      </template>
      <template v-if="isLoggedIn && scopeItems.length > 1" #actions>
        <USelect
          v-model="selectedScope"
          :items="scopeItems"
          size="sm"
          color="primary"
          :highlight="!!activeWebsiteId"
          :icon="activeWebsiteId ? 'i-lucide-globe' : 'i-lucide-layers'"
          :ui="scopeSelectUi"
          class="hidden w-44 sm:inline-flex"
          :aria-label="$t('cockpit.scopeLabel')"
        />
      </template>
    </AppHeader>

    <main
      v-if="ready && !isLoggedIn"
      class="mx-auto mt-[14vh] w-full max-w-sm px-4 text-center"
    >
      <p class="mb-3 text-sm text-muted">
        {{ $t('site.loginRequired') }}
      </p>
      <UButton to="/" color="primary">
        {{ $t('site.goLogin') }}
      </UButton>
    </main>

    <main v-else-if="isLoggedIn && scopeResolved" class="mx-auto w-full max-w-[1180px] space-y-3 px-3 py-3 sm:px-4">
      <div v-if="scopeItems.length > 1" class="flex items-center justify-end sm:hidden">
        <USelect
          v-model="selectedScope"
          :items="scopeItems"
          size="sm"
          color="primary"
          :highlight="!!activeWebsiteId"
          :icon="activeWebsiteId ? 'i-lucide-globe' : 'i-lucide-layers'"
          :ui="scopeSelectUi"
          class="w-full"
          :aria-label="$t('cockpit.scopeLabel')"
        />
      </div>
      <GrowthCockpit :website-id="activeWebsiteId" :site-name="activeSite?.name || null" />
    </main>

    <main v-else class="py-20 text-center text-xs text-muted">
      {{ $t('app.loading') }}
    </main>
  </div>
</template>
