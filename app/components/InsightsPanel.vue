<script setup lang="ts">
import type { listChanges } from '~~/server/utils/store/changes'
import type { Area, CampaignRow, Finding, Insights, SegmentRef, SegmentRow } from '~~/server/utils/store/insights'

const props = defineProps<{ siteId: string, canCollect?: boolean, canAdmin?: boolean }>()

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const toast = useToast()
const copy = useCopy()
const { formatNum } = useFormat()
const { api, error } = usePulseAdmin()

const VIEWS = ['all', 'acquisition', 'search', 'conversion', 'changes'] as const
type View = typeof VIEWS[number]
const AREAS: Partial<Record<View, Area[]>> = { acquisition: ['data', 'acquisition'], search: ['data', 'search', 'ai'], conversion: ['data', 'conversion'] }

// The address holds the whole state: a link in an AI answer opens exactly what the answer is about.
const q = (key: string) => typeof route.query[key] === 'string' ? route.query[key] : undefined
const setQuery = (patch: Record<string, string | undefined>) => router.replace({ query: { ...route.query, ...patch } })

const view = computed<View>({
  get: () => VIEWS.find(v => v === q('view')) ?? 'all',
  set: v => void router.push({ query: { ...route.query, view: v === 'all' ? undefined : v } }),
})
const days = computed(() => Number(q('days')) || 28)
const custom = computed(() => !!(q('start') || q('end')))
const period = computed({
  get: () => custom.value ? 'custom' : String(days.value),
  set: v => setQuery(v === 'custom'
    ? { days: undefined, start: data.value?.range.startDay, end: data.value?.range.endDay }
    : { days: v === '28' ? undefined : v, start: undefined, end: undefined }),
})
const periodItems = computed(() => [
  ...[...new Set([7, 28, 90, days.value])].sort((a, b) => a - b).map(n => ({ label: t('insights.days', { n }), value: String(n) })),
  { label: t('period.custom'), value: 'custom' },
])

const data = ref<Insights | null>(null)
const log = ref<ReturnType<typeof listChanges> | null>(null)
const loading = ref(false)
const failure = ref('')

let seq = 0
async function load() {
  const mine = ++seq
  const params = new URLSearchParams({ lang: locale.value })
  for (const [name, key] of [['days', 'days'], ['startDay', 'start'], ['endDay', 'end'], ['goalId', 'goal']] as const) {
    if (q(key))
      params.set(name, q(key)!)
  }
  loading.value = true
  failure.value = ''
  log.value = null
  try {
    const r = await api<Insights>(`/v1/websites/${props.siteId}/insights?${params}`)
    if (mine !== seq)
      return
    data.value = r
    void loadLog()
  }
  catch {
    if (mine === seq)
      failure.value = error.value
  }
  finally {
    if (mine === seq)
      loading.value = false
  }
}

/** Comparing before and after reads months of visits, so only when there is something to compare. */
async function loadLog() {
  if (log.value || !data.value || !(view.value === 'changes' || (view.value === 'all' && data.value.changes.length)))
    return
  const mine = seq
  const params = new URLSearchParams({ lang: locale.value })
  if (data.value.goal)
    params.set('goalId', data.value.goal.id)
  try {
    const r = await api<NonNullable<typeof log.value>>(`/v1/websites/${props.siteId}/changes?${params}`)
    if (mine === seq)
      log.value = r
  }
  catch {
    if (mine === seq)
      failure.value = error.value
  }
}

onMounted(() => void load())
watch([() => props.siteId, () => q('days'), () => q('start'), () => q('end'), () => q('goal'), locale], () => void load())
watch(view, () => void loadLog())

const goalItems = computed(() => (data.value?.goals ?? []).map(g => ({ label: g.name, value: g.id })))
const goalId = computed({ get: () => data.value?.goal?.id, set: v => setQuery({ goal: v }) })

const shown = (v: View) => (data.value?.findings ?? []).filter(f => !AREAS[v] || AREAS[v].includes(f.area))
/** The overview answers "what next": the most important ones first, the rest on request. */
const TOP = 5
const expanded = ref(false)
const listed = computed(() => view.value === 'all' && !expanded.value ? shown('all').slice(0, TOP) : shown(view.value))
const tabs = computed(() => VIEWS.map(v => ({ key: v, label: t(`insights.views.${v}`), count: v === 'changes' ? 0 : shown(v).filter(f => v === 'all' || f.area !== 'data').length })))
const periodText = computed(() => {
  const r = data.value?.range
  return !r ? '' : custom.value ? t('insights.range', { start: r.startDay, end: r.endDay }) : t('insights.lastDays', { n: r.days })
})

/** The rate every group is held against: all visitors of the comparison, not only the biggest group. */
function pool(rows: SegmentRow[]) {
  if (!data.value?.goal)
    return null
  const visitors = rows.reduce((n, r) => n + r.visitors, 0)
  return visitors ? rows.reduce((n, r) => n + r.converted, 0) / visitors : 0
}
const share = (x: { visitors: number, rate: number }) => data.value?.goal
  ? t('insights.visitorsAndRate', { n: formatNum(x.visitors), rate: pct(x.rate) })
  : t('insights.visitorsOnly', { n: formatNum(x.visitors) })
const spendHint = computed(() => {
  const s = data.value?.acquisition.spend
  return !s ? t('insights.spendHint') : s.costPer ? t('insights.spendTotal', { total: money(s.total), costPer: money(s.costPer) }) : t('insights.spendOnly', { total: money(s.total) })
})

function copyFindings(list: Finding[]) {
  if (data.value)
    void copy(insightsPrompt(data.value, list, t), t('insights.copied'))
}

async function write(path: string, method: 'POST' | 'DELETE', body?: unknown) {
  try {
    await api(path, { method, body })
    await load()
    return true
  }
  catch {
    toast.add({ title: t('settings.saveFail'), description: error.value || t('dashboard.retry'), color: 'error' })
    return false
  }
}
const setGoal = (g: { type: 'path' | 'event', value: string }) => write(`/v1/websites/${props.siteId}/goals`, 'POST', { name: g.value, type: g.type, value: g.value })
const removeChange = (id: string) => write(`/v1/websites/${props.siteId}/changes/${id}`, 'DELETE')

// ——— 记一笔 ———
const logOpen = ref(false)
const logSegment = ref<(SegmentRef & { label: string }) | null>(null)
function openLog(f?: Finding) {
  logSegment.value = f?.segment ? { ...f.segment, label: f.label! } : null
  logOpen.value = true
}
const targets = computed(() => {
  const r = data.value
  const group = (dim: SegmentRef['dim'], rows: SegmentRow[] = []) => rows.length
    ? [{ type: 'label' as const, label: t(`insights.dims.${dim}`) }, ...rows.map(x => ({ label: x.label, value: `${dim}:${x.value}` }))]
    : []
  return [
    [{ label: t('insights.wholeSite'), value: 'site' }],
    group('landing', r?.conversion.landings),
    group('channel', r?.acquisition.channels),
    group('campaign', r?.acquisition.campaigns),
    group('referrer', r?.acquisition.referrers),
    group('device', r?.conversion.devices),
  ].filter(g => g.length)
})

// ——— 广告花费 ———
const costRow = ref<CampaignRow | null>(null)
const cost = ref<number>()
const saving = ref(false)
function openCost(row: CampaignRow) {
  cost.value = row.spend ? Number(row.spend.toFixed(2)) : undefined
  costRow.value = row
}
async function saveCost() {
  const range = data.value!.range
  const total = cost.value
  if (typeof total !== 'number' || total < 0)
    return
  saving.value = true
  // One entry per day, so any other period adds up as well.
  const start = Date.parse(`${range.startDay}T00:00:00Z`)
  const ok = await write('/v1/channels/ingest', 'POST', {
    websiteId: props.siteId,
    channel: 'ads',
    sourceKey: costRow.value!.value,
    records: Array.from({ length: range.days }, (_, i) => ({
      day: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      metrics: { spend: total / range.days },
    })),
  })
  saving.value = false
  if (ok)
    costRow.value = null
}
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center gap-2">
      <UTabs v-model="period" :items="periodItems" :content="false" size="sm" variant="pill" class="w-auto" />
      <template v-if="custom && data">
        <UInput :model-value="q('start') ?? data.range.startDay" type="date" size="sm" class="w-36" :aria-label="$t('period.from')" @change="(e: Event) => setQuery({ start: (e.target as HTMLInputElement).value || undefined })" />
        <span class="text-xs text-muted">→</span>
        <UInput :model-value="q('end') ?? data.range.endDay" type="date" size="sm" class="w-36" :aria-label="$t('period.to')" @change="(e: Event) => setQuery({ end: (e.target as HTMLInputElement).value || undefined })" />
      </template>
      <USelect v-if="goalItems.length > 1" v-model="goalId" :items="goalItems" size="sm" class="w-40" :aria-label="$t('attribution.goal')" icon="i-lucide-flag" />
      <div class="ml-auto flex items-center gap-1.5">
        <UButton v-if="data?.totals.visitors && data.findings.length" size="sm" variant="outline" color="neutral" icon="i-lucide-copy" @click="copyFindings(data.findings)">
          {{ $t('insights.copyAll') }}
        </UButton>
        <UButton
          size="sm"
          square
          variant="outline"
          color="neutral"
          icon="i-lucide-refresh-cw"
          :loading="loading"
          :aria-label="$t('nav.refresh')"
          :title="$t('nav.refresh')"
          @click="load()"
        />
      </div>
    </div>

    <UAlert v-if="failure" color="error" variant="subtle" :title="failure" />

    <div v-if="data" class="space-y-4 transition-opacity" :class="loading ? 'opacity-60' : ''">
      <p v-if="data.totals.visitors" class="max-w-[70ch] text-lg leading-relaxed text-highlighted">
        <i18n-t v-if="data.goal" keypath="insights.leadText" :plural="data.totals.visitors" tag="span" scope="global">
          <template #period>
            {{ periodText }}
          </template>
          <template #visitors>
            <b class="num font-semibold">{{ formatNum(data.totals.visitors) }}</b>
          </template>
          <template #converted>
            <b class="num font-semibold">{{ formatNum(data.totals.converted) }}</b>
          </template>
          <template #goal>
            {{ data.goal.name }}
          </template>
          <template #rate>
            <b class="num font-semibold">{{ pct(data.totals.rate) }}</b>
          </template>
        </i18n-t>
        <template v-else>
          {{ $t('insights.leadNoGoal', { period: periodText, visitors: formatNum(data.totals.visitors) }, data.totals.visitors) }}
        </template>
        <span v-if="data.goal && data.totals.previous?.visitors" class="text-muted">
          {{ $t('insights.leadPrevious', { n: data.range.days, rate: pct(data.totals.previous.rate) }) }}
        </span>
      </p>

      <nav class="flex flex-wrap gap-0.5" :aria-label="$t('site.tabs.insights')">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          type="button"
          :aria-current="view === tab.key ? 'page' : undefined"
          class="family-action cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
          :class="view === tab.key ? 'bg-[var(--brand-wash)] text-[var(--brand)]' : 'text-muted hover:text-highlighted'"
          @click="view = tab.key"
        >
          {{ tab.label }}<span v-if="tab.count" class="num ml-1 opacity-70">{{ tab.count }}</span>
        </button>
      </nav>

      <template v-if="view !== 'changes'">
        <FindingList
          v-if="listed.length"
          :findings="listed"
          :show-area="view === 'all'"
          :can-log="canCollect"
          :can-set-goal="canAdmin"
          @log="openLog"
          @copy="f => copyFindings([f])"
          @goal="setGoal"
          @days="n => setQuery({ days: String(n), start: undefined, end: undefined })"
          @connect="router.push({ query: { tab: 'connect' } })"
        />
        <p v-else class="rounded-lg border border-dashed border-default px-4 py-8 text-center text-xs text-muted">
          {{ $t('insights.nothing') }}
        </p>
        <UButton v-if="listed.length < shown(view).length" size="sm" variant="ghost" color="neutral" icon="i-lucide-chevron-down" @click="expanded = true">
          {{ $t('insights.more', { n: shown(view).length - listed.length }) }}
        </UButton>
      </template>

      <template v-if="view === 'all'">
        <template v-if="log?.changes.length">
          <h2 class="flex items-center gap-2 pt-1 text-xs font-semibold text-highlighted">
            {{ $t('insights.recentChanges') }}
            <UButton v-if="log.changes.length > 3" size="xs" variant="link" color="neutral" @click="view = 'changes'">
              {{ $t('insights.allChanges', { n: log.changes.length }) }}
            </UButton>
          </h2>
          <ChangeList :changes="log.changes.slice(0, 3)" :has-goal="!!log.goal" />
        </template>
        <p v-if="data.totals.visitors" class="text-xs text-muted">
          {{ $t('insights.askHint') }}
          <NuxtLink :to="{ query: { tab: 'connect' } }" class="font-medium text-[var(--brand)] hover:underline">
            {{ $t('insights.goConnectAi') }}
          </NuxtLink>
        </p>
      </template>

      <template v-else-if="view === 'acquisition'">
        <SegmentTable :title="$t('insights.channels')" :hint="data.goal ? $t('insights.plotHint') : undefined" :rows="data.acquisition.channels" :average="pool(data.acquisition.channels)" />
        <SegmentTable
          v-if="data.acquisition.campaigns.length"
          :title="$t('insights.campaigns')"
          :hint="spendHint"
          :rows="data.acquisition.campaigns"
          :average="pool(data.acquisition.channels)"
          mono
          :cost="canCollect ? 'edit' : 'read'"
          @cost="openCost"
        />
        <p v-else class="rounded-lg border border-dashed border-default px-4 py-6 text-center text-xs text-muted">
          {{ $t('insights.noCampaigns') }}
        </p>
        <div class="grid items-start gap-3 lg:grid-cols-2">
          <SegmentTable :title="$t('insights.referrers')" :rows="data.acquisition.referrers" :average="pool(data.acquisition.channels)" mono />
          <SegmentTable :title="$t('insights.countries')" :rows="data.acquisition.countries" :average="pool(data.acquisition.countries)" />
        </div>
      </template>

      <template v-else-if="view === 'search'">
        <SegmentTable :title="$t('insights.searchLandings')" :hint="share(data.search)" :rows="data.search.landings" :average="pool(data.search.landings)" mono bounce />
        <div v-if="data.ai.visitors" class="grid items-start gap-3 lg:grid-cols-2">
          <SegmentTable :title="$t('insights.aiEngines')" :hint="share(data.ai)" :rows="data.ai.engines" :average="pool(data.ai.engines)" />
          <SegmentTable :title="$t('insights.aiLandings')" :rows="data.ai.landings" :average="pool(data.ai.landings)" mono />
        </div>
      </template>

      <template v-else-if="view === 'conversion'">
        <div class="grid items-start gap-3 lg:grid-cols-2">
          <StepBars
            v-if="data.goal"
            :title="$t('insights.journey')"
            :steps="[
              { label: $t('insights.arrived'), visitors: data.conversion.journey.visitors },
              { label: $t('insights.engaged'), visitors: data.conversion.journey.engaged },
              { label: $t('insights.reached', { goal: data.goal.name }), visitors: data.conversion.journey.converted },
            ]"
          />
          <StepBars v-for="f in data.conversion.funnels" :key="f.id" :title="$t('insights.funnel', { name: f.name })" :steps="f.steps.map(s => ({ label: s.value, visitors: s.visitors }))" mono />
        </div>
        <SegmentTable :title="$t('insights.landings')" :hint="data.goal ? $t('insights.plotHint') : undefined" :rows="data.conversion.landings" :average="pool(data.conversion.landings)" mono bounce />
        <div class="grid items-start gap-3 lg:grid-cols-2">
          <SegmentTable :title="$t('insights.devices')" :rows="data.conversion.devices" :average="pool(data.conversion.devices)" />
          <section v-if="data.conversion.exits.length" class="min-w-0 overflow-hidden rounded-lg border border-default bg-default">
            <header class="flex flex-wrap items-baseline gap-x-2 border-b border-default px-3 py-2">
              <h3 class="text-xs font-semibold text-highlighted">
                {{ $t('insights.exits') }}
              </h3>
              <p class="text-[11px] text-muted">
                {{ $t('insights.exitsHint') }}
              </p>
            </header>
            <table class="dt">
              <thead>
                <tr>
                  <th />
                  <th>{{ $t('insights.seen') }}</th>
                  <th>{{ $t('insights.leftHere') }}</th>
                  <th>{{ $t('insights.leftRate') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="e in data.conversion.exits" :key="e.path">
                  <td class="font-mono-tight w-full max-w-0 truncate text-highlighted" :title="e.path">
                    {{ e.path }}
                  </td>
                  <td class="num">
                    {{ formatNum(e.seen) }}
                  </td>
                  <td class="num">
                    {{ formatNum(e.left) }}
                  </td>
                  <td class="num font-semibold text-highlighted">
                    {{ pct(e.rate) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </section>
        </div>
      </template>

      <template v-else>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-xs text-muted">
            {{ $t('insights.logDesc') }}
          </p>
          <UButton v-if="canCollect" size="sm" color="primary" icon="i-lucide-pencil-line" @click="openLog()">
            {{ $t('insights.log') }}
          </UButton>
        </div>
        <ChangeList v-if="log?.changes.length" :changes="log.changes" :has-goal="!!log.goal" :can-delete="canAdmin" @remove="removeChange" />
        <p v-else class="rounded-lg border border-dashed border-default px-4 py-8 text-center text-xs text-muted">
          {{ log ? $t('insights.noChanges') : $t('app.loadingData') }}
        </p>
      </template>
    </div>
    <p v-else-if="loading" class="py-20 text-center text-xs text-muted">
      {{ $t('app.loadingData') }}
    </p>

    <LogChangeModal v-if="canCollect" v-model:open="logOpen" :site-id="siteId" :targets="targets" :segment="logSegment" @saved="load()" />
    <UModal
      v-if="canCollect"
      :open="!!costRow"
      :title="$t('insights.spendTitle')"
      :description="$t('insights.spendDesc', { campaign: costRow?.label ?? '', start: data?.range.startDay ?? '', end: data?.range.endDay ?? '' })"
      @update:open="v => { if (!v) costRow = null }"
    >
      <template #body>
        <form id="pulse-ad-cost" @submit.prevent="saveCost">
          <UFormField :label="$t('insights.spendTotalLabel')" :help="$t('insights.spendHelp')">
            <UInput v-model="cost" type="number" min="0" step="any" inputmode="decimal" class="num w-full" autofocus />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" @click="costRow = null">
            {{ $t('dashboard.cancel') }}
          </UButton>
          <UButton type="submit" form="pulse-ad-cost" color="primary" :loading="saving" :disabled="typeof cost !== 'number'">
            {{ $t('goals.save') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
