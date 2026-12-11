<script setup lang="ts">
import type { GoalRow } from '~/components/GoalsPanel.vue'
import type { SiteSettings } from '~/components/SiteSettingsModal.vue'

const { t, locale } = useI18n()
const route = useRoute()
const id = computed(() => String(route.params.id))
const toast = useToast()
const origin = useRequestURL().origin
const { api, error, isLoggedIn, scopes, logout, ready, initAuth } = usePulseAdmin()

const canCollect = computed(() => scopes.value.includes('collect') || scopes.value.includes('admin'))
const canAdmin = computed(() => scopes.value.includes('admin'))

await useAsyncData('pulse-auth-init', async () => {
  await initAuth()
  return true
})

type SiteTab = 'overview' | 'retention' | 'attribution' | 'experiments' | 'voc' | 'cockpit'
const siteTab = ref<SiteTab>('overview')

const website = ref<(SiteSettings & { publicId: string }) | null>(null)
const active = ref(0)
const serverTz = ref('UTC')
const settingsOpen = ref(false)
const ingestOpen = ref(false)
const siteGoals = ref<GoalRow[]>([])
const reportRef = ref<{ reload: () => Promise<void> } | null>(null)
const cockpitRef = ref<{ reload: () => Promise<void> } | null>(null)

const keys = ref<Array<{
  id: string
  name: string
  keyPrefix: string
  scopes: string
  revokedAt: number | null
  lastUsedAt: number | null
}>>([])
const keysDenied = ref(false)
const newKeyFlash = ref('')

const embed = computed(() => `<script defer src="${origin}/script.js"
  data-website-id="${website.value?.publicId ?? ''}"
  data-auto-track="true"><\/script>`)

async function loadSite() {
  if (!isLoggedIn.value)
    return
  try {
    const [w, o, gRes] = await Promise.all([
      api<{ website: NonNullable<typeof website.value> }>(`/v1/websites/${id.value}`),
      api<{ sites: Array<{ active: number }> }>(`/v1/overview?websiteId=${encodeURIComponent(id.value)}`),
      api<{ goals: GoalRow[] }>(`/v1/websites/${id.value}/goals`).catch(() => null),
    ])
    website.value = w.website
    active.value = o.sites[0]?.active || 0
    if (gRes?.goals && siteGoals.value.length === 0)
      siteGoals.value = gRes.goals
    void loadKeys()
  }
  catch { /* error ref set by api() */ }
}

async function loadKeys() {
  try {
    keys.value = (await api<{ keys: typeof keys.value }>(`/v1/websites/${id.value}/keys`)).keys
    keysDenied.value = false
  }
  catch {
    // read-only keys cannot list keys; just hide the panel
    keysDenied.value = true
    error.value = ''
  }
}

async function createKey(scopes: string[]) {
  try {
    const res = await api<{ key: { name: string, key: string, scopes: string[] } }>(
      `/v1/websites/${id.value}/keys`,
      { method: 'POST', body: { name: `key-${scopes.join('-')}-${Date.now()}`, scopes } },
    )
    newKeyFlash.value = `${res.key.scopes.join(',')}: ${res.key.key}`
    toast.add({ title: t('site.keyCreated'), description: t('site.keyCreatedDesc'), color: 'success' })
    await loadKeys()
  }
  catch {
    toast.add({ title: t('dashboard.createFail'), description: error.value || t('dashboard.retry'), color: 'error' })
  }
}

// 吊销要二次确认：第一次点击进入“确认”状态，3 秒内再点才执行
const armed = ref('')
let armTimer: ReturnType<typeof setTimeout> | undefined
async function revoke(keyId: string) {
  if (armed.value !== keyId) {
    armed.value = keyId
    clearTimeout(armTimer)
    armTimer = setTimeout(() => (armed.value = ''), 3000)
    return
  }
  armed.value = ''
  try {
    await api(`/v1/keys/${keyId}`, { method: 'DELETE' })
    toast.add({ title: t('site.revoked'), color: 'neutral' })
    await loadKeys()
  }
  catch {
    toast.add({ title: t('dashboard.createFail'), description: error.value || t('dashboard.retry'), color: 'error' })
  }
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.add({ title: t('docs.copied'), color: 'success' })
  }
  catch {
    toast.add({ title: t('docs.copyFail'), color: 'error' })
  }
}

function fmtTime(ts: number | null) {
  if (!ts)
    return '—'
  return new Date(ts).toLocaleString(locale.value, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

async function onLogout() {
  await logout()
  void navigateTo('/')
}

async function onSettingsSaved() {
  await loadSite()
  await reportRef.value?.reload()
}

async function onIngested() {
  await cockpitRef.value?.reload()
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
              v-if="canCollect"
              size="sm"
              variant="outline"
              color="neutral"
              icon="i-lucide-upload"
              @click="ingestOpen = true"
            >
              {{ $t('ingest.trigger') }}
            </UButton>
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
            v-for="tab in ([
              { key: 'overview', label: $t('site.tabs.overview') },
              { key: 'retention', label: $t('site.tabs.retention') },
              { key: 'attribution', label: $t('site.tabs.attribution') },
              { key: 'experiments', label: $t('site.tabs.experiments') },
              { key: 'voc', label: $t('site.tabs.voc') },
              { key: 'cockpit', label: $t('site.tabs.cockpit') },
            ] as const)"
            :key="tab.key"
            type="button"
            class="shrink-0 cursor-pointer whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--family-focus)]"
            :class="siteTab === tab.key ? 'border-[var(--brand)] text-[var(--brand)] font-semibold' : 'border-transparent text-muted hover:text-highlighted'"
            @click="siteTab = tab.key"
          >
            {{ tab.label }}
          </button>
        </nav>

        <template v-if="siteTab === 'overview'">
          <SiteReport ref="reportRef" mode="admin" :site-id="id" @loaded="onReportLoaded" />

          <!-- 接入与密钥 -->
        <div class="grid items-start gap-3 lg:grid-cols-5">
          <section class="min-w-0 rounded-lg border border-default bg-default lg:col-span-2">
            <header class="flex min-h-10 items-center justify-between border-b border-default px-3 py-1.5">
              <h2 class="text-xs font-semibold text-highlighted">
                {{ $t('site.embed') }}
              </h2>
              <UButton size="xs" variant="ghost" color="neutral" icon="i-lucide-copy" @click="copy(embed)">
                {{ $t('docs.copy') }}
              </UButton>
            </header>
            <pre class="font-mono-tight overflow-x-auto p-3 text-[11px] leading-relaxed text-muted">{{ embed }}</pre>
          </section>

          <section v-if="!keysDenied" class="min-w-0 rounded-lg border border-default bg-default lg:col-span-3">
            <header class="flex min-h-10 flex-wrap items-center justify-between gap-2 border-b border-default px-3 py-1.5">
              <h2 class="text-xs font-semibold text-highlighted">
                {{ $t('site.apiKeys') }}
              </h2>
              <div class="flex flex-wrap gap-1">
                <UButton size="xs" variant="soft" color="neutral" @click="createKey(['collect'])">
                  {{ $t('site.addCollect') }}
                </UButton>
                <UButton size="xs" variant="soft" color="neutral" @click="createKey(['read'])">
                  {{ $t('site.addRead') }}
                </UButton>
                <UButton size="xs" variant="soft" color="neutral" @click="createKey(['collect', 'read'])">
                  {{ $t('site.addBoth') }}
                </UButton>
              </div>
            </header>

            <div v-if="newKeyFlash" class="flex items-start gap-2 border-b border-default bg-[var(--brand-wash)] px-3 py-2">
              <div class="min-w-0 flex-1">
                <div class="text-[11px] font-semibold text-highlighted">
                  {{ $t('site.keyOnceTitle') }}
                </div>
                <code class="font-mono-tight block break-all text-[11px]">{{ newKeyFlash }}</code>
              </div>
              <UButton
                size="xs"
                square
                variant="soft"
                color="neutral"
                icon="i-lucide-copy"
                :aria-label="$t('docs.copy')"
                :title="$t('docs.copy')"
                @click="copy(newKeyFlash)"
              />
            </div>

            <div class="overflow-x-auto">
              <table v-if="keys.length" class="dt">
                <thead>
                  <tr>
                    <th>{{ $t('site.name') }}</th>
                    <th>{{ $t('site.scopes') }}</th>
                    <th class="hidden sm:table-cell">
                      {{ $t('site.lastUsed') }}
                    </th>
                    <th>{{ $t('site.status') }}</th>
                    <th class="w-20" />
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="k in keys" :key="k.id" :class="k.revokedAt ? 'opacity-55' : ''">
                    <td class="max-w-0 min-w-32">
                      <div class="truncate text-[13px] font-medium text-highlighted">
                        {{ k.name }}
                      </div>
                      <div class="font-mono-tight text-[11px] leading-4 text-muted">
                        {{ k.keyPrefix }}…
                      </div>
                    </td>
                    <td>
                      <div class="flex flex-wrap items-center gap-1">
                        <UBadge
                          v-for="scope in k.scopes.split(',').map(s => s.trim()).filter(Boolean)"
                          :key="scope"
                          size="xs"
                          variant="subtle"
                          color="neutral"
                          class="font-mono-tight"
                        >
                          {{ scope }}
                        </UBadge>
                      </div>
                    </td>
                    <td class="num hidden text-[11px] text-muted sm:table-cell">
                      {{ fmtTime(k.lastUsedAt) }}
                    </td>
                    <td>
                      <UBadge size="xs" variant="subtle" :color="k.revokedAt ? 'neutral' : 'success'">
                        {{ k.revokedAt ? $t('site.statusRevoked') : $t('site.active') }}
                      </UBadge>
                    </td>
                    <td>
                      <UButton
                        v-if="!k.revokedAt"
                        size="xs"
                        :color="armed === k.id ? 'error' : 'neutral'"
                        :variant="armed === k.id ? 'solid' : 'ghost'"
                        @click="revoke(k.id)"
                      >
                        {{ armed === k.id ? $t('site.revokeConfirm') : $t('site.revoke') }}
                      </UButton>
                    </td>
                  </tr>
                </tbody>
              </table>
              <p v-else class="px-3 py-6 text-center text-xs text-muted">
                {{ $t('site.noKeys') }}
              </p>
            </div>
          </section>
        </div>
        </template>

        <RetentionHeatmap v-else-if="siteTab === 'retention'" :site-id="id" />
        <AttributionPanel v-else-if="siteTab === 'attribution'" :site-id="id" :goals="siteGoals" @go-overview="siteTab = 'overview'" />
        <ExperimentsPanel v-else-if="siteTab === 'experiments'" :website-id="id" :goals="siteGoals" />
        <VocPanel v-else-if="siteTab === 'voc'" :website-id="id" />
        <GrowthCockpit v-else ref="cockpitRef" :website-id="id" :goals="siteGoals" @go-overview="siteTab = 'overview'" />

        <ChannelIngestModal
          v-if="canCollect"
          v-model:open="ingestOpen"
          :website-id="id"
          @ingested="onIngested"
        />

        <SiteSettingsModal
          v-model:open="settingsOpen"
          :site="website"
          :server-tz="serverTz"
          @saved="onSettingsSaved"
          @deleted="navigateTo('/')"
        />
      </template>

      <div v-else class="py-20 text-center text-xs text-muted">
        {{ $t('app.loading') }}
      </div>
    </main>
  </div>
</template>
