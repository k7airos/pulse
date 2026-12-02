<script setup lang="ts">
const { t } = useI18n()
const { api, isLoggedIn, logout, ready, initAuth, websiteId: authWebsiteId } = usePulseAdmin()

await useAsyncData('pulse-auth-init', async () => {
  await initAuth()
  return true
})

const sites = ref<Array<{ id: string, name: string, domain: string | null }>>([])
const selectedScope = ref<string>('__global__')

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

async function loadWebsites() {
  if (!isLoggedIn.value)
    return
  try {
    const res = await api<{ websites: Array<{ id: string, name: string, domain: string | null }> }>('/v1/websites')
    sites.value = res.websites || []
    if (authWebsiteId.value)
      selectedScope.value = authWebsiteId.value
  }
  catch {
    sites.value = []
  }
}

async function onLogout() {
  await logout()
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
  title: () => t('cockpit.seoTitle'),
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
        <span class="truncate font-medium text-highlighted">{{ $t('nav.cockpit') }}</span>
      </template>
      <template v-if="isLoggedIn && scopeItems.length > 1" #actions>
        <USelect
          v-model="selectedScope"
          :items="scopeItems"
          size="xs"
          class="hidden w-36 sm:block"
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

    <main v-else-if="isLoggedIn" class="mx-auto w-full max-w-[1180px] space-y-3 px-3 py-3 sm:px-4">
      <div v-if="scopeItems.length > 1" class="flex items-center justify-end sm:hidden">
        <USelect
          v-model="selectedScope"
          :items="scopeItems"
          size="xs"
          class="w-full"
          :aria-label="$t('cockpit.scopeLabel')"
        />
      </div>
      <GrowthCockpit :website-id="activeWebsiteId" />
    </main>

    <main v-else class="py-20 text-center text-xs text-muted">
      {{ $t('app.loading') }}
    </main>
  </div>
</template>
