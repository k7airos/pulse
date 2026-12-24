<script setup lang="ts">
import type { GoalRow } from '~/components/GoalsPanel.vue'
import type { SiteSettings } from '~/components/SiteSettingsModal.vue'
import type { WindowOverview } from '~/types/overview'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const id = computed(() => String(route.params.id))
const copy = useCopy()
const { api, error, isLoggedIn, scopes, logout, ready, initAuth } = usePulseAdmin()

const canCollect = computed(() => scopes.value.includes('collect') || scopes.value.includes('admin'))
const canAdmin = computed(() => scopes.value.includes('admin'))

await useAsyncData('pulse-auth-init', async () => {
  await initAuth()
  return true
})

const TABS = ['overview', 'insights', 'attribution', 'retention', 'experiments', 'voc', 'connect'] as const
type SiteTab = typeof TABS[number]
// 标签写在地址里：AI 给的链接、刷新和后退都能回到同一处
const siteTab = computed<SiteTab>({
  get: () => TABS.find(k => k === route.query.tab) ?? 'overview',
  set: k => void router.push({ query: k === 'overview' ? {} : { tab: k } }),
})

const website = ref<(SiteSettings & { publicId: string }) | null>(null)
const active = ref(0)
/** Hits in the last 30 days; null until loaded. */
const hits = ref<number | null>(null)
const serverTz = ref('UTC')
const settingsOpen = ref(false)
const siteGoals = ref<GoalRow[]>([])
const reportRef = ref<{ reload: () => Promise<void> } | null>(null)

async function loadTraffic() {
  const { sites } = await api<{ sites: Array<{ active: number, windows: WindowOverview[] }> }>(`/v1/overview?websiteId=${encodeURIComponent(id.value)}`)
  const month = sites[0]?.windows.find(w => w.key === 'd30')?.current
  active.value = sites[0]?.active || 0
  hits.value = month ? month.pageviews + month.events : 0
}

async function loadSite() {
  if (!isLoggedIn.value)
    return
  try {
    const [w, , gRes] = await Promise.all([
      api<{ website: NonNullable<typeof website.value> }>(`/v1/websites/${id.value}`),
      loadTraffic(),
      api<{ goals: GoalRow[] }>(`/v1/websites/${id.value}/goals`).catch(() => null),
    ])
    website.value = w.website
    if (gRes?.goals && siteGoals.value.length === 0)
      siteGoals.value = gRes.goals
  }
  catch { /* error ref set by api() */ }
}

async function onLogout() {
  await logout()
  void navigateTo('/')
}

async function onSettingsSaved() {
  await loadSite()
  await reportRef.value?.reload()
}

function onReportLoaded(r: { goals?: GoalRow[] }) {
  if (Array.isArray(r.goals))
    siteGoals.value = r.goals
}

onMounted(async () => {
  if (!ready.value)
    await initAuth()
  try {
    serverTz.value = (await $fetch<{ timezone: string }>('/v1/health')).timezone || 'UTC'
  }
  catch { /* keep default */ }
  if (isLoggedIn.value)
    void loadSite()
})
watch(ready, (v) => {
  if (v && isLoggedIn.value && !website.value)
    void loadSite()
})

useSeoMeta({
  title: () => website.value ? t('site.seoTitleNamed', { name: website.value.name }) : t('site.seoTitle'),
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
        <span class="truncate font-medium text-highlighted">{{ website?.name || '…' }}</span>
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

    <main v-else class="mx-auto w-full max-w-[1180px] space-y-3 px-3 py-3 sm:px-4">
      <UAlert v-if="error && !website" color="error" variant="subtle" :title="error" />

      <template v-if="website">
        <!-- 标题行 -->
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div class="min-w-0 max-w-full">
            <h1 class="flex min-w-0 items-center gap-2 text-base font-semibold leading-5 text-highlighted">
              <span class="min-w-0 truncate">{{ website.name }}</span>
              <span class="num inline-flex shrink-0 items-center gap-1 text-xs font-normal text-muted" :title="$t('dashboard.online')">
                <span class="size-1.5 rounded-full" :class="active ? 'bg-[var(--pulse-up)]' : 'bg-[var(--family-border)]'" aria-hidden="true" />
                {{ active }}
              </span>
            </h1>
            <button
              type="button"
              class="font-mono-tight flex max-w-full cursor-pointer items-center gap-1 truncate rounded text-[11px] text-muted hover:text-highlighted focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
              :title="$t('docs.copy')"
              @click="copy(website.publicId)"
            >
              <span class="truncate">{{ website.publicId }}<template v-if="website.domain"> · {{ website.domain }}</template></span>
              <UIcon name="i-lucide-copy" class="size-3 shrink-0" />
            </button>
          </div>
          <div class="ml-auto flex flex-wrap items-center gap-1.5">
            <UButton
              v-if="website.shareId"
              size="sm"
              variant="ghost"
              color="neutral"
              icon="i-lucide-link"
              :to="`/share/${website.shareId}`"
              target="_blank"
              :aria-label="$t('settings.shared')"
              :title="$t('settings.shared')"
            >
              <span class="hidden sm:inline">{{ $t('settings.shared') }}</span>
            </UButton>
            <UButton v-if="canAdmin" size="sm" variant="outline" color="neutral" icon="i-lucide-settings" @click="settingsOpen = true">
              {{ $t('settings.open') }}
            </UButton>
          </div>
        </div>

        <!-- 站点功能导航标签 -->
        <nav class="flex items-center gap-1 overflow-x-auto border-b border-default">
          <button
            v-for="tab in TABS"
            :key="tab"
            type="button"
            class="shrink-0 cursor-pointer whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--family-focus)]"
            :class="siteTab === tab ? 'border-[var(--brand)] text-[var(--brand)] font-semibold' : 'border-transparent text-muted hover:text-highlighted'"
            :aria-current="siteTab === tab ? 'page' : undefined"
            @click="siteTab = tab"
          >
            {{ $t(`site.tabs.${tab}`) }}
          </button>
        </nav>

        <template v-if="siteTab === 'overview'">
          <UAlert
            v-if="hits === 0"
            color="neutral"
            variant="subtle"
            icon="i-lucide-plug"
            :title="$t('connect.noData')"
            :description="$t('connect.noDataDesc')"
            :actions="[{ label: $t('insights.goConnect'), color: 'primary', size: 'xs', onClick: () => { siteTab = 'connect' } }]"
          />
          <SiteReport ref="reportRef" mode="admin" :site-id="id" @loaded="onReportLoaded" />
        </template>
        <InsightsPanel v-else-if="siteTab === 'insights'" :site-id="id" :can-collect="canCollect" :can-admin="canAdmin" />
        <ConnectPanel v-else-if="siteTab === 'connect'" :site-id="id" :public-id="website.publicId" :hits="hits" :can-admin="canAdmin" @check="loadTraffic().catch(() => {})" />
        <RetentionHeatmap v-else-if="siteTab === 'retention'" :site-id="id" />
        <AttributionPanel v-else-if="siteTab === 'attribution'" :site-id="id" :goals="siteGoals" @go-overview="siteTab = 'overview'" />
        <ExperimentsPanel v-else-if="siteTab === 'experiments'" :website-id="id" :goals="siteGoals" />
        <VocPanel v-else :website-id="id" />

        <SiteSettingsModal
          v-model:open="settingsOpen"
          :site="website"
          :server-tz="serverTz"
          @saved="onSettingsSaved"
          @deleted="navigateTo('/')"
        />
      </template>

      <div v-else-if="!error" class="py-20 text-center text-xs text-muted">
        {{ $t('app.loading') }}
      </div>
    </main>
  </div>
</template>
