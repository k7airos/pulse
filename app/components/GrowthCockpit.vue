<script setup lang="ts">
import type { GoalRow } from '~/components/GoalsPanel.vue'
import type { DualAxisPoint, ResonanceSeries } from '~/utils/cockpit'
import { formatMultiplier, formatPctRate, safeNum } from '~/utils/cockpit'

interface ZeroLinkDetail {
  days: number
  source: string
  formula: string
  numerator: number
  denominator: number
  multiplier: number | null
  breakdown: {
    officialAndSearch: number
    socialLink: number
    direct: number
    organicSearch: number
    tCo: number
  }
}

interface RelaySnapshot {
  id: string
  sourceKey: string
  snapshotAt: number
  status: string
  summary: Record<string, unknown>
  items: Array<Record<string, unknown>>
}

interface CockpitPayload {
  scopeId: string
  range: { days: number, startDay: string, endDay: string }
  header: {
    title: string
    nodesOnline: number
    nodesTotal: number
    patrolStatus: string
    criticalAlerts: number
    poolVersion: string | null
    latestSnapshotAt: number | null
    compareSnapshotAt: number | null
  }
  kpis: {
    appstore: {
      windowLabel: string
      startDay: string
      endDay: string
      downloads: number
      downloadsDeltaPct: number | null
      impressions: number
      impressionsDeltaPct: number | null
      conversionRate: number
      lagDays: number
    }
    github: {
      stars: number
      forks: number
      visitors7d: number
      visitorsDeltaPct: number | null
      views7d: number
      viewsDeltaPct: number | null
    }
    zeroLink: {
      windowLabel: string
      multiplier: number | null
      formula: string
      numerator: number
      denominator: number
      source: string
    }
    relay: {
      dauToday: number
      dauDeltaPct: number | null
      dauPeak: number
      lagNotice: string
      ascLagDays: number
    }
  }
  charts: {
    ascDaily: Array<{ day: string, downloads: number, impressions: number }>
    githubDaily: Array<{ day: string, visitors: number, views: number, stars: number }>
    resonanceDaily: Array<{ day: string, siteUv: number, appstoreDownloads: number, relayDau: number, githubVisitors: number }>
  }
  zeroLinkDetails: {
    site: ZeroLinkDetail
    github14d: ZeroLinkDetail
    combined: ZeroLinkDetail
  }
  relay: {
    latestSnapshot: RelaySnapshot | null
    history: RelaySnapshot[]
  }
  funnelSummary: {
    externalTop: {
      appstoreImpressions: number
      appstoreDownloads: number
      githubVisitors: number
      githubViews: number
    }
    siteTotals: {
      pageviews: number
      events: number
      visitors: number
    }
    goalConversions: number
    goalConvertingVisitors?: number
    goalCount?: number
    goalBreakdown?: Array<{
      id: string
      name: string
      type: 'path' | 'event'
      value: string
      conversions: number
      visitors: number
      rate: number
    }>
  }
  experimentsSummary: {
    total: number
    running: number
    completed: number
  }
  vocSummary: {
    total: number
  }
}

const props = withDefaults(defineProps<{
  websiteId?: string | null
  goals?: GoalRow[]
  initialDays?: number
}>(), {
  websiteId: null,
  goals: () => [],
  initialDays: 7,
})

const emit = defineEmits<{
  loaded: [payload: CockpitPayload]
  goOverview: []
}>()

const { t, locale } = useI18n()
const { formatNum } = useFormat()
const { api, scopes, error } = usePulseAdmin()

const canCollect = computed(() => scopes.value.includes('collect') || scopes.value.includes('admin'))

const days = ref<number>(props.initialDays)
const activeTab = ref<'relay' | 'funnel' | 'experiments' | 'voc'>('funnel')
const chartMode = ref<'asc' | 'github' | 'resonance'>('asc')
const loading = ref(false)
const localError = ref('')
const data = ref<CockpitPayload | null>(null)
const ingestOpen = ref(false)

const dayOptions = [
  { label: '7d', value: 7 },
  { label: '14d', value: 14 },
  { label: '30d', value: 30 },
]

async function load() {
  loading.value = true
  localError.value = ''
  try {
    const endpoint = props.websiteId
      ? `/v1/websites/${encodeURIComponent(props.websiteId)}/cockpit?days=${days.value}`
      : `/v1/cockpit?days=${days.value}`
    const res = await api<CockpitPayload>(endpoint)
    data.value = res
    emit('loaded', res)
  }
  catch (e: unknown) {
    localError.value = error.value || (e instanceof Error ? e.message : t('errors.requestFailed'))
  }
  finally {
    loading.value = false
  }
}

watch(() => [props.websiteId, days.value], () => void load(), { immediate: true })

function fmtTs(ts: number | null) {
  if (!ts)
    return '—'
  return new Date(ts).toLocaleString(locale.value, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

const patrolText = computed(() => {
  const s = data.value?.header.patrolStatus || 'unknown'
  if (s === 'healthy' || s === 'ok')
    return t('cockpit.patrolHealthy')
  if (s === 'degraded' || s === 'warning')
    return t('cockpit.patrolDegraded')
  if (s === 'critical' || s === 'error')
    return t('cockpit.patrolCritical')
  return t('cockpit.patrolUnknown')
})

const dualPoints = computed<DualAxisPoint[]>(() => {
  const charts = data.value?.charts
  if (!charts)
    return []
  if (chartMode.value === 'github') {
    return charts.githubDaily.map(r => ({
      label: r.day,
      barValue: r.visitors,
      lineValue: r.stars,
    }))
  }
  return charts.ascDaily.map(r => ({
    label: r.day,
    barValue: r.downloads,
    lineValue: r.impressions,
  }))
})

const resonanceDays = computed(() => (data.value?.charts.resonanceDaily || []).map(r => r.day))
const resonanceSeries = computed<ResonanceSeries[]>(() => {
  const rows = data.value?.charts.resonanceDaily || []
  return [
    { key: 'siteUv', label: t('cockpit.siteUv'), color: 'var(--brand)', values: rows.map(r => r.siteUv) },
    { key: 'appstoreDownloads', label: t('cockpit.appstoreDownloads'), color: '#3b82f6', values: rows.map(r => r.appstoreDownloads) },
    { key: 'relayDau', label: t('cockpit.relayDau'), color: 'var(--pulse-up)', values: rows.map(r => r.relayDau) },
    { key: 'githubVisitors', label: t('cockpit.githubVisitors'), color: '#f59e0b', values: rows.map(r => r.githubVisitors) },
  ]
})

const relayNodes = computed(() => data.value?.relay.latestSnapshot?.items || [])

function nodeField(item: Record<string, unknown>, keys: string[], fallback = '—') {
  for (const k of keys) {
    const v = item[k]
    if (v !== undefined && v !== null && v !== '')
      return String(v)
  }
  return fallback
}

defineExpose({ reload: load })
</script>

<template>
  <div class="space-y-3">
    <!-- Top Header & Live Status Strip -->
    <section class="rounded-lg border border-default bg-default p-3 sm:p-4">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="min-w-0 flex-1 space-y-1.5">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <h1 class="min-w-0 max-w-full truncate text-base font-semibold text-highlighted">
              {{ data?.header.title || $t('cockpit.title') }}
            </h1>
            <span
              v-if="data"
              class="num inline-flex items-center gap-1.5 rounded-full border border-default bg-elevated px-2.5 py-0.5 text-[11px] font-medium text-highlighted"
            >
              <span
                class="size-1.5 rounded-full"
                :class="data.header.nodesOnline > 0 ? 'bg-[var(--pulse-up)]' : 'bg-[var(--family-border)]'"
                aria-hidden="true"
              />
              {{ $t('cockpit.nodesOnline', { online: data.header.nodesOnline, total: data.header.nodesTotal }) }}
            </span>
          </div>

          <div v-if="data" class="flex flex-wrap items-center gap-1.5">
            <span class="inline-flex items-center gap-1 rounded-full border border-default bg-elevated px-2.5 py-0.5 text-[11px] text-highlighted">
              <span class="size-1.5 rounded-full bg-[#3b82f6]" aria-hidden="true" />
              {{ patrolText }}
            </span>
            <span class="num inline-flex items-center gap-1 rounded-full border border-default bg-elevated px-2.5 py-0.5 text-[11px] text-highlighted">
              <span
                class="size-1.5 rounded-full"
                :class="data.header.criticalAlerts > 0 ? 'bg-[var(--pulse-down)]' : 'bg-[var(--pulse-up)]'"
                aria-hidden="true"
              />
              {{ $t('cockpit.criticalAlerts', { count: data.header.criticalAlerts }) }}
            </span>
            <span
              v-if="data.header.poolVersion"
              class="font-mono-tight inline-flex max-w-full items-center break-all rounded-full border border-default bg-elevated px-2.5 py-0.5 text-[11px] text-muted"
            >
              {{ $t('cockpit.poolVersion', { version: data.header.poolVersion }) }}
            </span>
          </div>

          <p v-if="data" class="num text-[11px] text-muted">
            <template v-if="data.header.latestSnapshotAt">
              {{ $t('cockpit.latestSnapshot') }}: {{ fmtTs(data.header.latestSnapshotAt) }}
              <template v-if="data.header.compareSnapshotAt">
                · {{ $t('cockpit.compareSnapshot') }}: {{ fmtTs(data.header.compareSnapshotAt) }}
              </template>
            </template>
            <template v-else>
              {{ $t('cockpit.noSnapshot') }}
            </template>
          </p>
        </div>

        <div class="flex shrink-0 flex-wrap items-center gap-1.5">
          <USelect v-model="days" :items="dayOptions" size="xs" class="w-20" :aria-label="$t('cockpit.scopeLabel')" />
          <UButton
            size="xs"
            square
            variant="outline"
            color="neutral"
            icon="i-lucide-refresh-cw"
            :loading="loading"
            :aria-label="$t('nav.refresh')"
            :title="$t('nav.refresh')"
            @click="load()"
          />
          <UButton
            v-if="canCollect"
            size="xs"
            color="primary"
            icon="i-lucide-upload"
            @click="ingestOpen = true"
          >
            {{ $t('ingest.trigger') }}
          </UButton>
        </div>
      </div>

      <!-- 4 Sub-Tabs: MUST be native <button type="button"> for role="button" selector parity -->
      <nav class="mt-3 flex items-center gap-1 overflow-x-auto border-b border-default">
        <button
          type="button"
          class="shrink-0 cursor-pointer whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--family-focus)]"
          :class="activeTab === 'relay' ? 'border-[var(--brand)] text-[var(--brand)] font-semibold' : 'border-transparent text-muted hover:text-highlighted'"
          @click="activeTab = 'relay'"
        >
          {{ $t('cockpit.tabRelay') }}
        </button>
        <button
          type="button"
          class="shrink-0 cursor-pointer whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--family-focus)]"
          :class="activeTab === 'funnel' ? 'border-[var(--brand)] text-[var(--brand)] font-semibold' : 'border-transparent text-muted hover:text-highlighted'"
          @click="activeTab = 'funnel'"
        >
          {{ $t('cockpit.tabFunnel') }}
        </button>
        <button
          type="button"
          class="shrink-0 cursor-pointer whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--family-focus)]"
          :class="activeTab === 'experiments' ? 'border-[var(--brand)] text-[var(--brand)] font-semibold' : 'border-transparent text-muted hover:text-highlighted'"
          @click="activeTab = 'experiments'"
        >
          {{ $t('cockpit.tabExperiments') }}
        </button>
        <button
          type="button"
          class="shrink-0 cursor-pointer whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--family-focus)]"
          :class="activeTab === 'voc' ? 'border-[var(--brand)] text-[var(--brand)] font-semibold' : 'border-transparent text-muted hover:text-highlighted'"
          @click="activeTab = 'voc'"
        >
          {{ $t('cockpit.tabVoc') }}
        </button>
      </nav>
    </section>

    <UAlert v-if="localError" color="error" variant="subtle" :title="localError" />

    <div v-if="loading && !data" class="py-16 text-center text-xs text-muted">
      {{ $t('app.loadingData') }}
    </div>

    <template v-else-if="data">
      <!-- TAB 1: RELAY NODES -->
      <div v-if="activeTab === 'relay'" class="space-y-3">
        <section class="rounded-lg border border-default bg-default">
          <header class="flex items-center justify-between border-b border-default px-3.5 py-2.5">
            <h2 class="text-xs font-semibold text-highlighted">
              {{ $t('cockpit.relayNodes') }}
            </h2>
            <span class="num text-[11px] text-muted">
              {{ $t('cockpit.nodesOnline', { online: data.header.nodesOnline, total: data.header.nodesTotal }) }}
            </span>
          </header>
          <div v-if="relayNodes.length" class="overflow-x-auto">
            <table class="dt">
              <thead>
                <tr>
                  <th>{{ $t('cockpit.nodeName') }}</th>
                  <th>{{ $t('cockpit.nodeRegion') }}</th>
                  <th>{{ $t('cockpit.nodeStatus') }}</th>
                  <th>{{ $t('cockpit.nodeLatency') }}</th>
                  <th>{{ $t('cockpit.nodeUsers') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(item, idx) in relayNodes" :key="idx">
                  <td class="font-medium text-highlighted">
                    {{ nodeField(item, ['name', 'node', 'id', 'host'], `node-${idx + 1}`) }}
                  </td>
                  <td class="text-muted">
                    {{ nodeField(item, ['region', 'zone', 'country']) }}
                  </td>
                  <td>
                    <UBadge size="xs" variant="subtle" :color="nodeField(item, ['status']) === 'online' || nodeField(item, ['status']) === 'healthy' ? 'success' : 'neutral'">
                      {{ nodeField(item, ['status'], 'online') }}
                    </UBadge>
                  </td>
                  <td class="num text-muted">
                    {{ nodeField(item, ['latencyMs', 'latency', 'rtt']) }}
                  </td>
                  <td class="num font-semibold text-highlighted">
                    {{ nodeField(item, ['dau', 'online', 'users'], '0') }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="px-4 py-10 text-center text-xs text-muted">
            {{ $t('cockpit.noRelayData') }}
          </p>
        </section>

        <section v-if="data.relay.history.length" class="rounded-lg border border-default bg-default">
          <header class="border-b border-default px-3.5 py-2.5">
            <h2 class="text-xs font-semibold text-highlighted">
              {{ $t('cockpit.relayHistory') }}
            </h2>
          </header>
          <div class="overflow-x-auto">
            <table class="dt">
              <thead>
                <tr>
                  <th>{{ $t('cockpit.snapshotTime') }}</th>
                  <th>{{ $t('cockpit.sourceKey') }}</th>
                  <th>{{ $t('cockpit.nodeStatus') }}</th>
                  <th>{{ $t('cockpit.nodeUsers') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="snap in data.relay.history" :key="snap.id">
                  <td class="num text-highlighted">
                    {{ fmtTs(snap.snapshotAt) }}
                  </td>
                  <td class="font-mono-tight text-muted">
                    {{ snap.sourceKey }}
                  </td>
                  <td>
                    <UBadge size="xs" variant="subtle" :color="snap.status === 'healthy' ? 'success' : 'neutral'">
                      {{ snap.status }}
                    </UBadge>
                  </td>
                  <td class="num font-semibold text-highlighted">
                    {{ formatNum(safeNum(snap.summary?.dauDedup ?? snap.summary?.dau, 0)) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- TAB 2: FULL-FUNNEL (DEFAULT) -->
      <div v-else-if="activeTab === 'funnel'" class="space-y-3">
        <!-- 2x2 KPI Summary Grid -->
        <div class="grid grid-cols-2 gap-2.5 sm:gap-3">
          <!-- KPI 1: App Store -->
          <article class="min-w-0 rounded-lg border border-default bg-default p-2.5 sm:p-3.5">
            <div class="flex flex-wrap items-start justify-between gap-1.5">
              <div class="flex min-w-0 items-center gap-1">
                <h2 class="min-w-0 text-[11px] font-medium leading-4 text-muted sm:text-xs">
                  {{ $t('cockpit.appstoreTitle', { days: data.range.days }) }}
                </h2>
                <MetricHelp :text="$t('cockpit.appstoreHelp', { n: data.kpis.appstore.lagDays ?? data.kpis.relay.ascLagDays ?? 2 })" />
              </div>
              <span class="num max-w-full shrink-0 truncate rounded-md border border-default bg-elevated px-1.5 py-0.5 text-[10px] text-muted">
                {{ data.kpis.appstore.windowLabel }}
              </span>
            </div>
            <div class="mt-2 flex flex-wrap items-baseline gap-1.5">
              <span class="num text-xl font-bold leading-none text-highlighted sm:text-2xl">
                {{ formatNum(data.kpis.appstore.downloads) }}
              </span>
              <DeltaChip :change="data.kpis.appstore.downloadsDeltaPct" />
            </div>
            <p class="num mt-1.5 flex flex-wrap items-center gap-1 text-[11px] text-muted">
              <span>{{ $t('cockpit.impressions') }} {{ formatNum(data.kpis.appstore.impressions) }}</span>
              <DeltaChip :change="data.kpis.appstore.impressionsDeltaPct" />
              <span>· {{ $t('cockpit.conversion') }} {{ formatPctRate(data.kpis.appstore.conversionRate, 1) }}</span>
            </p>
          </article>

          <!-- KPI 2: GitHub -->
          <article class="min-w-0 rounded-lg border border-default bg-default p-2.5 sm:p-3.5">
            <div class="flex flex-wrap items-start justify-between gap-1.5">
              <div class="flex min-w-0 items-center gap-1">
                <h2 class="min-w-0 text-[11px] font-medium leading-4 text-muted sm:text-xs">
                  {{ $t('cockpit.githubTitle', { days: data.range.days }) }}
                </h2>
                <MetricHelp :text="$t('cockpit.githubHelp', { days: data.range.days })" />
              </div>
              <span class="num max-w-full shrink-0 truncate rounded-md border border-default bg-elevated px-1.5 py-0.5 text-[10px] font-medium text-highlighted">
                {{ data.kpis.github.stars }} ★ / {{ data.kpis.github.forks }}F
              </span>
            </div>
            <div class="mt-2 flex flex-wrap items-baseline gap-1.5">
              <span class="num text-xl font-bold leading-none text-highlighted sm:text-2xl">
                {{ data.kpis.github.visitors7d }}u
              </span>
              <DeltaChip :change="data.kpis.github.visitorsDeltaPct" />
            </div>
            <p class="num mt-1.5 flex flex-wrap items-center gap-1 text-[11px] text-muted">
              <span>{{ $t('cockpit.views', { days: data.range.days }) }} {{ formatNum(data.kpis.github.views7d) }}</span>
              <DeltaChip :change="data.kpis.github.viewsDeltaPct" />
            </p>
          </article>

          <!-- KPI 3: Zero-Link Multiplier -->
          <article class="min-w-0 rounded-lg border border-default bg-default p-2.5 sm:p-3.5">
            <div class="flex flex-wrap items-start justify-between gap-1.5">
              <div class="flex min-w-0 items-center gap-1">
                <h2 class="min-w-0 text-[11px] font-medium leading-4 text-muted sm:text-xs">
                  {{ $t('cockpit.zeroLinkTitle') }}
                </h2>
                <MetricHelp :text="$t('cockpit.zeroLinkHelp')" />
              </div>
              <span class="num max-w-full shrink-0 truncate rounded-md border border-default bg-elevated px-1.5 py-0.5 text-[10px] text-muted">
                14d Referrers
              </span>
            </div>
            <div class="mt-2 flex flex-wrap items-baseline gap-1.5">
              <span class="num text-xl font-bold leading-none text-highlighted sm:text-2xl">
                {{ formatMultiplier(data.kpis.zeroLink.multiplier) }}
              </span>
              <span class="text-[11px] font-medium text-[var(--brand)]">
                {{ $t('cockpit.officialAndSearch') }} / t.co
              </span>
            </div>
            <p class="mt-1.5 truncate text-[11px] text-muted">
              <template v-if="data.kpis.zeroLink.denominator > 0">
                <span class="num">{{ formatNum(data.kpis.zeroLink.numerator) }} / {{ formatNum(data.kpis.zeroLink.denominator) }}</span>
                · {{ $t('cockpit.zeroLinkHint') }}
              </template>
              <template v-else>
                {{ $t('cockpit.zeroLinkDenomZero') }}
              </template>
            </p>
          </article>

          <!-- KPI 4: Relay Today DAU + ASC Lag Notice -->
          <article class="min-w-0 rounded-lg border border-default bg-default p-2.5 sm:p-3.5">
            <div class="flex flex-wrap items-start justify-between gap-1.5">
              <div class="flex min-w-0 items-center gap-1">
                <h2 class="min-w-0 text-[11px] font-medium leading-4 text-muted sm:text-xs">
                  {{ $t('cockpit.relayTitle') }}
                </h2>
                <MetricHelp :text="$t('cockpit.relayHelp')" />
              </div>
              <span class="num max-w-full shrink-0 truncate rounded-md border border-default bg-elevated px-1.5 py-0.5 text-[10px] text-muted">
                {{ $t('cockpit.peak', { n: formatNum(data.kpis.relay.dauPeak) }) }}
              </span>
            </div>
            <div class="mt-2 flex flex-wrap items-baseline gap-1.5">
              <span class="num text-xl font-bold leading-none text-highlighted sm:text-2xl">
                {{ formatNum(data.kpis.relay.dauToday) }}
              </span>
              <DeltaChip :change="data.kpis.relay.dauDeltaPct" />
            </div>
            <p class="num mt-1.5 truncate text-[11px] text-muted">
              {{ $t('cockpit.lagNotice', { n: data.kpis.relay.ascLagDays ?? data.kpis.appstore.lagDays }) }}
            </p>
          </article>
        </div>

        <!-- Switchable Dual-Axis / 3-End Resonance Chart Card -->
        <section class="rounded-lg border border-default bg-default p-3 sm:p-4">
          <div class="mb-3 space-y-2">
            <div>
              <h2 class="text-xs font-semibold text-highlighted sm:text-sm">
                {{ chartMode === 'asc' ? $t('cockpit.chartAscTitle') : chartMode === 'github' ? $t('cockpit.chartGithubTitle') : $t('cockpit.chartResonanceTitle') }}
              </h2>
              <p class="mt-0.5 text-[11px] text-muted">
                {{ chartMode === 'asc' ? $t('cockpit.chartAscSub', { days: data.range.days }) : chartMode === 'github' ? $t('cockpit.chartGithubSub') : $t('cockpit.chartResonanceSub') }}
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                class="family-action cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
                :class="chartMode === 'asc' ? 'border-[var(--brand)] bg-[var(--brand-wash)] text-[var(--brand)]' : 'border-default bg-default text-muted hover:text-highlighted'"
                @click="chartMode = 'asc'"
              >
                {{ $t('cockpit.chartAsc') }}
              </button>
              <button
                type="button"
                class="family-action cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
                :class="chartMode === 'github' ? 'border-[var(--brand)] bg-[var(--brand-wash)] text-[var(--brand)]' : 'border-default bg-default text-muted hover:text-highlighted'"
                @click="chartMode = 'github'"
              >
                {{ $t('cockpit.chartGithub') }}
              </button>
              <button
                type="button"
                class="family-action cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
                :class="chartMode === 'resonance' ? 'border-[var(--brand)] bg-[var(--brand-wash)] text-[var(--brand)]' : 'border-default bg-default text-muted hover:text-highlighted'"
                @click="chartMode = 'resonance'"
              >
                {{ $t('cockpit.chartResonance') }}
              </button>
            </div>
          </div>

          <DualAxisChart
            v-if="chartMode !== 'resonance'"
            mode="dual"
            :chart-key="chartMode"
            :points="dualPoints"
            :bar-label="chartMode === 'asc' ? $t('cockpit.downloads') : $t('cockpit.githubVisitors')"
            :line-label="chartMode === 'asc' ? $t('cockpit.impressions') : $t('cockpit.stars')"
            :bar-color="chartMode === 'asc' ? '#3b82f6' : 'var(--brand)'"
            :line-color="chartMode === 'asc' ? 'var(--brand)' : '#10b981'"
            :hint-text="$t('cockpit.hoverHint')"
            :legend-text="chartMode === 'asc' ? $t('cockpit.legendAsc') : $t('cockpit.legendGithub')"
          />
          <DualAxisChart
            v-else
            mode="multi"
            chart-key="resonance"
            :days="resonanceDays"
            :series="resonanceSeries"
            :hint-text="$t('cockpit.hoverHint')"
          />
        </section>

        <!-- Zero-Link Attribution & Funnel Summary Cards -->
        <div class="grid gap-3 lg:grid-cols-2">
          <section class="min-w-0 rounded-lg border border-default bg-default p-3 sm:p-4">
            <header class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-xs font-semibold text-highlighted">
                {{ $t('cockpit.zeroLinkBreakdown') }}
              </h3>
              <span class="max-w-full truncate rounded-md border border-default bg-elevated px-2 py-0.5 text-[11px] text-[var(--brand)]">
                {{ $t('cockpit.officialAndSearch') }} / t.co
              </span>
            </header>
            <div class="grid grid-cols-3 gap-2">
              <div
                v-for="item in [
                  { key: 'site', label: $t('cockpit.zeroLinkSite'), d: data.zeroLinkDetails.site },
                  { key: 'github', label: $t('cockpit.zeroLinkGithub'), d: data.zeroLinkDetails.github14d },
                  { key: 'combined', label: $t('cockpit.zeroLinkCombined'), d: data.zeroLinkDetails.combined },
                ]"
                :key="item.key"
                class="min-w-0 rounded-lg border border-default bg-elevated/60 p-2.5"
              >
                <div class="text-[11px] text-muted">
                  {{ item.label }}
                </div>
                <div class="num mt-1 text-base font-semibold text-highlighted">
                  {{ formatMultiplier(item.d.multiplier) }}
                </div>
                <div class="num mt-0.5 text-[10px] text-muted">
                  {{ formatNum(item.d.numerator) }} / {{ formatNum(item.d.denominator) }}
                </div>
              </div>
            </div>
          </section>

          <section class="min-w-0 rounded-lg border border-default bg-default p-3 sm:p-4">
            <header class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <h3 class="text-xs font-semibold text-highlighted">
                  {{ $t('cockpit.funnelSummaryTitle') }}
                </h3>
                <MetricHelp :text="$t('cockpit.goalCompletionsHelp')" />
              </div>
              <div class="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                <span class="num">
                  {{ $t('cockpit.goalCompletions') }}:
                  <b class="text-highlighted">{{ $t('cockpit.goalTriggersAndVisitors', {
                    count: formatNum(data.funnelSummary.goalConversions),
                    visitors: formatNum(data.funnelSummary.goalConvertingVisitors ?? 0),
                  }) }}</b>
                </span>
                <UBadge v-if="(data.funnelSummary.goalCount ?? 0) > 0" size="xs" variant="subtle" color="neutral">
                  {{ $t('cockpit.goalCountBadge', { n: data.funnelSummary.goalCount ?? 0 }) }}
                </UBadge>
              </div>
            </header>
            <div class="grid grid-cols-2 gap-2.5">
              <div class="min-w-0 rounded-lg border border-default bg-elevated/60 p-2.5">
                <div class="text-[11px] font-medium text-muted">
                  {{ $t('cockpit.externalExposure') }}
                </div>
                <div class="num mt-1.5 space-y-1 text-xs">
                  <div class="flex justify-between">
                    <span class="text-muted">ASC {{ $t('cockpit.impressions') }}</span>
                    <b class="text-highlighted">{{ formatNum(data.funnelSummary.externalTop.appstoreImpressions) }}</b>
                  </div>
                  <div class="flex justify-between">
                    <span class="text-muted">ASC {{ $t('cockpit.downloads') }}</span>
                    <b class="text-highlighted">{{ formatNum(data.funnelSummary.externalTop.appstoreDownloads) }}</b>
                  </div>
                  <div class="flex justify-between">
                    <span class="text-muted">GitHub UV</span>
                    <b class="text-highlighted">{{ formatNum(data.funnelSummary.externalTop.githubVisitors) }}</b>
                  </div>
                </div>
              </div>

              <div class="min-w-0 rounded-lg border border-default bg-elevated/60 p-2.5">
                <div class="text-[11px] font-medium text-muted">
                  {{ $t('cockpit.siteEngagement') }}
                </div>
                <div class="num mt-1.5 space-y-1 text-xs">
                  <div class="flex justify-between">
                    <span class="text-muted">{{ $t('metric.visitors') }}</span>
                    <b class="text-highlighted">{{ formatNum(data.funnelSummary.siteTotals.visitors) }}</b>
                  </div>
                  <div class="flex justify-between">
                    <span class="text-muted">{{ $t('metric.pageviews') }}</span>
                    <b class="text-highlighted">{{ formatNum(data.funnelSummary.siteTotals.pageviews) }}</b>
                  </div>
                  <div class="flex justify-between">
                    <span class="text-muted">{{ $t('metric.events') }}</span>
                    <b class="text-highlighted">{{ formatNum(data.funnelSummary.siteTotals.events) }}</b>
                  </div>
                </div>
              </div>
            </div>

            <div
              v-if="data.funnelSummary.goalBreakdown?.length"
              class="mt-2.5 rounded-lg border border-default bg-elevated/40 p-2.5"
            >
              <div class="mb-1.5 text-[11px] font-medium text-muted">
                {{ $t('cockpit.goalBreakdownTitle', { start: data.range.startDay, end: data.range.endDay }) }}
              </div>
              <ul class="divide-y divide-default">
                <li
                  v-for="g in data.funnelSummary.goalBreakdown"
                  :key="g.id"
                  class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5 text-xs first:pt-0 last:pb-0"
                >
                  <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span class="min-w-0 break-words font-medium text-highlighted">{{ g.name }}</span>
                    <span class="font-mono-tight max-w-full truncate rounded bg-default px-1.5 py-0.5 text-[11px] text-muted">
                      {{ g.type === 'event' ? '⚡' : '↗' }} {{ g.value }}
                    </span>
                  </div>
                  <div class="num min-w-0 text-[11px] text-muted">
                    <span class="font-semibold text-highlighted">{{ formatNum(g.visitors) }}</span>
                    {{ $t('metric.visitors') }} ({{ formatPctRate(g.rate, 1) }}) · {{ $t('goals.triggersCount', { n: formatNum(g.conversions) }) }}
                  </div>
                </li>
              </ul>
            </div>
            <div
              v-else-if="(data.funnelSummary.goalCount ?? 0) === 0"
              class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-default bg-elevated/30 px-2.5 py-2 text-[11px] text-muted"
            >
              <span class="min-w-0 flex-1 break-words">{{ $t('cockpit.noGoalsHint') }}</span>
              <UButton v-if="props.websiteId" size="xs" variant="link" class="shrink-0" @click="emit('goOverview')">
                {{ $t('attribution.goConfigureGoals') }}
              </UButton>
            </div>
          </section>
        </div>
      </div>

      <!-- TAB 3: X & EXPERIMENTS -->
      <ExperimentsPanel v-else-if="activeTab === 'experiments'" :website-id="websiteId" :goals="goals" />

      <!-- TAB 4: COMMUNITY & VOC -->
      <VocPanel v-else :website-id="websiteId" />
    </template>

    <ChannelIngestModal v-if="canCollect" v-model:open="ingestOpen" :website-id="websiteId" @ingested="load()" />
  </div>
</template>
