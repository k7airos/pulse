<script setup lang="ts">
import type { ClientId } from '~/utils/connect'

const props = defineProps<{
  siteId: string
  publicId: string
  /** Hits in the last 30 days; null while unknown. */
  hits: number | null
  canAdmin?: boolean
}>()
const emit = defineEmits<{ check: [] }>()

interface KeyRow { id: string, name: string, keyPrefix: string, scopes: string, revokedAt: number | null, lastUsedAt: number | null }

const { t, locale } = useI18n()
const toast = useToast()
const copy = useCopy()
const { formatNum } = useFormat()
const { api, error, isGlobalAdmin } = usePulseAdmin()
const url = useRequestURL()

const embed = computed(() => `<script defer src="${url.origin}/script.js" data-website-id="${props.publicId}"><\/script>`)

// ——— 密钥 ———
const keys = ref<KeyRow[]>([])
/** Keys for all sites, only loaded once one was made here. */
const sharedKeys = ref<KeyRow[]>([])
const keysPath = (everySite: boolean) => everySite ? '/v1/keys' : `/v1/websites/${props.siteId}/keys`
async function loadKeys() {
  if (!props.canAdmin) // the server only lists keys for admins
    return
  try {
    keys.value = (await api<{ keys: KeyRow[] }>(keysPath(false))).keys
    if (mine.value?.everySite)
      sharedKeys.value = (await api<{ keys: KeyRow[] }>(keysPath(true))).keys
  }
  catch { /* `error` holds the reason */ }
}

async function createKey(name: string, scopes: string[], everySite = false) {
  try {
    const { key } = await api<{ key: { id: string, key: string } }>(keysPath(everySite), { method: 'POST', body: { name, scopes } })
    void loadKeys()
    return key
  }
  catch {
    toast.add({ title: t('dashboard.createFail'), description: error.value || t('dashboard.retry'), color: 'error' })
    return null
  }
}

const plainKey = ref('')
async function createPlainKey(scopes: string[]) {
  plainKey.value = (await createKey(`${scopes.join('-')}-${Date.now().toString(36)}`, scopes))?.key ?? ''
}

// 吊销要点两次：第一次变成“确认”，3 秒内再点才执行
const armed = ref('')
let armTimer: ReturnType<typeof setTimeout> | undefined
async function revoke(id: string) {
  clearTimeout(armTimer)
  if (armed.value !== id) {
    armed.value = id
    armTimer = setTimeout(() => (armed.value = ''), 3000)
    return
  }
  armed.value = ''
  try {
    await api(`/v1/keys/${id}`, { method: 'DELETE' })
    toast.add({ title: t('site.revoked'), color: 'neutral' })
    await loadKeys()
  }
  catch {
    toast.add({ title: t('settings.saveFail'), description: error.value || t('dashboard.retry'), color: 'error' })
  }
}

function fmtTime(ts: number | null) {
  return ts ? new Date(ts).toLocaleString(locale.value, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : t('connect.neverUsed')
}

// ——— 接入 AI ———
const clientId = ref<ClientId>('claude-code')
const client = computed(() => CLIENTS.find(c => c.id === clientId.value)!)
const clientLabel = (id: ClientId) => id === 'claude' || id === 'chatgpt' || id === 'other' ? t(`connect.client.${id}`) : CLIENTS.find(c => c.id === id)!.label
const canWrite = ref(true)
/** One connection for all sites suits clients with a single config file, where a second "pulse" entry would clash. */
const reach = ref<'site' | 'all'>('site')
const siteCount = ref(1)
const creating = ref(false)
/** Keys made here, one per client, so each can be revoked on its own. The server shows them only once. */
const made = ref<Partial<Record<ClientId, { id: string, key: string, everySite: boolean }>>>({})
const mine = computed(() => made.value[clientId.value])
const snippet = computed(() => client.value.snippet?.(`${url.origin}/v1/mcp`, mine.value?.key ?? t('connect.yourKey')) ?? '')
const connected = computed(() => !![...keys.value, ...sharedKeys.value].find(k => k.id === mine.value?.id)?.lastUsedAt)

async function generate() {
  creating.value = true
  const id = clientId.value
  const everySite = reach.value === 'all'
  const key = await createKey(clientLabel(id), canWrite.value ? ['read', 'collect'] : ['read'], everySite)
  if (key)
    made.value = { ...made.value, [id]: { ...key, everySite } }
  creating.value = false
}

const questions = computed(() => ['next', 'budget', 'search', 'leak', 'worked'].map(k => t(`connect.ask.${k}`)))

// 页面开着时自动检查：埋点有没有来数据、刚建的密钥有没有被用过
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  void loadKeys()
  if (isGlobalAdmin.value) {
    api<{ websites: unknown[] }>('/v1/websites')
      .then(r => (siteCount.value = r.websites.length))
      .catch(() => {})
  }
  timer = setInterval(() => {
    if (document.visibilityState !== 'visible')
      return
    if (!props.hits)
      emit('check')
    if (mine.value && !connected.value)
      void loadKeys()
  }, 5000)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  clearTimeout(armTimer)
})
</script>

<template>
  <div class="space-y-3">
    <ol class="divide-y divide-default rounded-lg border border-default bg-default">
      <!-- 1. 埋点 -->
      <li class="grid gap-x-8 gap-y-3 p-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div>
          <h2 class="flex items-baseline gap-2 text-[15px] font-semibold text-highlighted">
            <span class="num text-muted" aria-hidden="true">1</span>{{ $t('connect.trackTitle') }}
          </h2>
          <p class="mt-1.5 inline-flex items-center gap-1.5 text-xs" :class="hits ? 'text-highlighted' : 'text-muted'" role="status">
            <UIcon :name="hits ? 'i-lucide-circle-check' : 'i-lucide-circle-dashed'" class="size-3.5 shrink-0" :class="hits ? 'text-[var(--pulse-up)]' : ''" />
            {{ hits ? $t('connect.receiving', { n: formatNum(hits) }) : $t('connect.noData') }}
          </p>
        </div>
        <div class="min-w-0 space-y-3">
          <div class="space-y-1.5">
            <p class="text-[13px]">
              {{ $t('connect.trackHow') }}
            </p>
            <CodeBlock :code="embed" />
          </div>
          <div class="space-y-1.5">
            <p class="text-[13px]">
              {{ $t('connect.trackGoal') }}
            </p>
            <CodeBlock code="window.pulse?.track('signup')" />
          </div>
        </div>
      </li>

      <!-- 2. AI -->
      <li class="grid gap-x-8 gap-y-3 p-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div>
          <h2 class="flex items-baseline gap-2 text-[15px] font-semibold text-highlighted">
            <span class="num text-muted" aria-hidden="true">2</span>{{ $t('connect.aiTitle') }}
          </h2>
          <p class="mt-1.5 max-w-[42ch] text-xs leading-relaxed text-muted">
            {{ $t('connect.aiDesc') }}
          </p>
        </div>
        <div class="min-w-0 space-y-4">
          <div class="flex flex-wrap gap-1.5" role="group" :aria-label="$t('connect.pickClient')">
            <button
              v-for="c in CLIENTS"
              :key="c.id"
              type="button"
              :aria-pressed="clientId === c.id"
              class="family-action cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
              :class="clientId === c.id ? 'border-[var(--brand)] bg-[var(--brand-wash)] text-[var(--brand)]' : 'border-default text-muted hover:text-highlighted'"
              @click="clientId = c.id"
            >
              {{ clientLabel(c.id) }}
            </button>
          </div>

          <div v-if="clientId === 'chatgpt'" class="space-y-2 text-[13px]">
            <p>{{ $t('connect.how.chatgpt') }}</p>
            <UButton size="sm" variant="soft" :to="{ query: { tab: 'insights' } }">
              {{ $t('connect.openInsights') }}
            </UButton>
          </div>

          <template v-else>
            <UAlert v-if="client.hosted && isPrivateHost(url.hostname)" color="neutral" variant="subtle" icon="i-lucide-triangle-alert" :title="$t('connect.privateHost')" />

            <div v-if="canAdmin && !mine" class="space-y-3">
              <URadioGroup
                v-if="siteCount > 1"
                v-model="reach"
                orientation="horizontal"
                :ui="{ fieldset: 'gap-x-4' }"
                :legend="$t('connect.reach')"
                :items="[{ label: $t('connect.thisSite'), value: 'site' }, { label: $t('connect.allSites', { n: siteCount }), value: 'all' }]"
              />
              <UCheckbox v-model="canWrite" :label="$t('connect.canWrite')" :description="$t('connect.canWriteDesc')" />
              <UButton size="md" color="primary" icon="i-lucide-key-round" :loading="creating" @click="generate">
                {{ $t(client.file || client.hosted || clientId === 'other' ? 'connect.generateConfig' : 'connect.generateCommand') }}
              </UButton>
            </div>

            <template v-else>
              <div class="space-y-1.5">
                <p class="text-[13px]">
                  {{ $t(`connect.how.${clientId}`, { file: client.file ?? '' }) }}
                </p>
                <CodeBlock :key="snippet" :code="snippet" :label="client.file" />
                <p class="text-[11px] text-muted">
                  {{ mine ? $t('connect.keyOnce') : $t('connect.useOwnKey') }}
                  <template v-if="mine?.everySite">
                    {{ $t('connect.sharedKey', { place: $t('globalKeys.button') }) }}
                  </template>
                </p>
              </div>
              <div v-if="client.agent" class="space-y-1.5">
                <p class="text-[13px]">
                  {{ $t('connect.skill') }}
                </p>
                <CodeBlock :code="`npx skills add ${url.origin} -y -a ${client.agent}`" />
              </div>
              <p v-if="mine" class="inline-flex items-center gap-1.5 text-xs" :class="connected ? 'text-highlighted' : 'text-muted'" role="status">
                <UIcon :name="connected ? 'i-lucide-circle-check' : 'i-lucide-circle-dashed'" class="size-3.5 shrink-0" :class="connected ? 'text-[var(--pulse-up)]' : ''" />
                {{ connected ? $t('connect.connected', { client: clientLabel(clientId) }) : $t('connect.waiting') }}
              </p>
            </template>
          </template>
        </div>
      </li>

      <!-- 3. 提问 -->
      <li class="grid gap-x-8 gap-y-3 p-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div>
          <h2 class="flex items-baseline gap-2 text-[15px] font-semibold text-highlighted">
            <span class="num text-muted" aria-hidden="true">3</span>{{ $t('connect.askTitle') }}
          </h2>
          <p class="mt-1.5 max-w-[42ch] text-xs leading-relaxed text-muted">
            {{ $t('connect.askDesc') }}
          </p>
        </div>
        <ul class="min-w-0 space-y-1">
          <li v-for="question in questions" :key="question">
            <button
              type="button"
              class="group flex w-full cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left text-[13px] text-highlighted hover:bg-elevated focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
              :title="$t('docs.copy')"
              @click="copy(question)"
            >
              {{ question }}
              <UIcon name="i-lucide-copy" class="size-3.5 shrink-0 text-muted group-hover:text-highlighted" />
            </button>
          </li>
        </ul>
      </li>
    </ol>

    <!-- 密钥 -->
    <section v-if="canAdmin" class="min-w-0 rounded-lg border border-default bg-default">
      <header class="flex min-h-10 flex-wrap items-center justify-between gap-2 border-b border-default px-3 py-1.5">
        <h2 class="text-xs font-semibold text-highlighted">
          {{ $t('site.apiKeys') }}
        </h2>
        <div class="flex flex-wrap items-center gap-1">
          <UButton size="xs" variant="ghost" color="neutral" icon="i-lucide-plus" @click="createPlainKey(['collect'])">
            {{ $t('site.addCollect') }}
          </UButton>
          <UButton size="xs" variant="ghost" color="neutral" icon="i-lucide-plus" @click="createPlainKey(['read'])">
            {{ $t('site.addRead') }}
          </UButton>
        </div>
      </header>

      <div v-if="plainKey" class="border-b border-default p-3">
        <CodeBlock :code="plainKey" :label="$t('site.keyOnceTitle')" />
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
              <td class="font-mono-tight text-muted">
                {{ k.scopes.split(',').map(s => s.trim()).filter(Boolean).join(' · ') }}
              </td>
              <td class="num hidden text-[11px] text-muted sm:table-cell">
                {{ fmtTime(k.lastUsedAt) }}
              </td>
              <td>
                <span v-if="k.revokedAt" class="text-[11px] text-muted">{{ $t('site.statusRevoked') }}</span>
                <UButton
                  v-else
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
