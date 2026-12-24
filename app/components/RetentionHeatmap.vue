<script setup lang="ts">
import type { ResonanceSeries } from '~/utils/cockpit'
import { formatPctRate } from '~/utils/cockpit'

interface RetentionResponse {
  startDay: string
  endDay: string
  granularity: 'day' | 'week'
  summary: {
    dauToday: number
    dauAvg: number
    dauPeak: number
    wau: number
    mau: number
    stickiness: number
  }
  daily: Array<{ day: string, dau: number, wau: number, mau: number }>
  cohorts: Array<{
    cohortDay: string
    size: number
    counts: Record<number, number>
    rates: Record<number, number>
  }>
  averageRates: Record<number, number>
}

const props = defineProps<{
  siteId: string
}>()

const { t } = useI18n()
const { formatNum } = useFormat()
const { api, error } = usePulseAdmin()

const range = ref<'7d' | '14d' | '30d' | '90d'>('30d')
const granularity = ref<'day' | 'week'>('day')
const loading = ref(false)
const localError = ref('')
const data = ref<RetentionResponse | null>(null)

const rangeOptions = computed(() => ([7, 14, 30, 90] as const).map(n => ({ label: t('insights.days', { n }), value: `${n}d` as const })))

const granularityOptions = computed(() => [
  { label: t('retention.granularityDay'), value: 'day' as const },
  { label: t('retention.granularityWeek'), value: 'week' as const },
])

let seq = 0
async function load() {
  const mine = ++seq
  loading.value = true
  localError.value = ''
  try {
    const r = await api<RetentionResponse>(
      `/v1/websites/${encodeURIComponent(props.siteId)}/retention?range=${range.value}&granularity=${granularity.value}`,
    )
    if (mine === seq)
      data.value = r
  }
  catch (e: unknown) {
    if (mine === seq)
      localError.value = error.value || (e instanceof Error ? e.message : t('errors.requestFailed'))
  }
  finally {
    if (mine === seq)
      loading.value = false
  }
}

watch(() => [props.siteId, range.value, granularity.value], () => void load(), { immediate: true })

const offsets = computed(() => {
  if (!data.value)
    return []
  const keys = new Set<number>()
  for (const k of Object.keys(data.value.averageRates || {}))
    keys.add(Number(k))
  for (const c of data.value.cohorts || []) {
    for (const k of Object.keys(c.rates || {}))
      keys.add(Number(k))
  }
  const sorted = [...keys].filter(Number.isFinite).sort((a, b) => a - b)
  if (sorted.length)
    return sorted
  return granularity.value === 'week' ? [0, 1, 2, 3, 4] : [0, 1, 3, 7, 14, 30]
})

const trendDays = computed(() => (data.value?.daily || []).map(d => d.day))
const trendSeries = computed<ResonanceSeries[]>(() => {
  const rows = data.value?.daily || []
  return [
    { key: 'dau', label: 'DAU', color: 'var(--brand)', values: rows.map(r => r.dau) },
    { key: 'wau', label: 'WAU', color: '#3b82f6', values: rows.map(r => r.wau) },
    { key: 'mau', label: 'MAU', color: 'var(--pulse-up)', values: rows.map(r => r.mau) },
  ]
})

function heatStyle(rate: number | undefined) {
  if (rate === undefined || !Number.isFinite(rate))
    return undefined
  const pct = Math.min(Math.max(Math.round(rate * 65), 4), 65)
  return { backgroundColor: `color-mix(in srgb, var(--brand) ${pct}%, transparent)` }
}
</script>

<template>
  <div class="space-y-3">
    <!-- Toolbar -->
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex min-w-0 flex-wrap items-center gap-2">
        <h2 class="text-xs font-semibold text-highlighted">
          {{ $t('retention.title') }}
        </h2>
        <span v-if="data" class="num text-[11px] text-muted">
          {{ data.startDay }} → {{ data.endDay }}
        </span>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <USelect v-model="range" :items="rangeOptions" size="xs" class="w-20" :aria-label="$t('cockpit.scopeLabel')" />
        <USelect v-model="granularity" :items="granularityOptions" size="xs" class="w-24" :aria-label="`${$t('retention.granularityDay')} / ${$t('retention.granularityWeek')}`" />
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
      </div>
    </div>

    <UAlert v-if="localError" color="error" variant="subtle" :title="localError" />

    <div v-if="loading && !data" class="py-12 text-center text-xs text-muted">
      {{ $t('app.loadingData') }}
    </div>

    <template v-else-if="data">
      <!-- DAU / WAU / MAU / Stickiness KPI Strip -->
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <article class="min-w-0 rounded-lg border border-default bg-default p-3">
          <div class="flex flex-wrap items-center gap-1 text-[11px] text-muted">
            <span>{{ $t('retention.dauToday') }}</span>
            <MetricHelp :text="$t('retention.helpDau')" />
          </div>
          <div class="num mt-1 text-lg font-semibold text-highlighted">
            {{ formatNum(data.summary.dauToday) }}
          </div>
        </article>
        <article class="min-w-0 rounded-lg border border-default bg-default p-3">
          <div class="text-[11px] text-muted">
            {{ $t('retention.dauAvg') }}
          </div>
          <div class="num mt-1 text-lg font-semibold text-highlighted">
            {{ Number.isFinite(data.summary.dauAvg) ? Math.round(data.summary.dauAvg * 10) / 10 : '—' }}
          </div>
        </article>
        <article class="min-w-0 rounded-lg border border-default bg-default p-3">
          <div class="text-[11px] text-muted">
            {{ $t('retention.dauPeak') }}
          </div>
          <div class="num mt-1 text-lg font-semibold text-highlighted">
            {{ formatNum(data.summary.dauPeak) }}
          </div>
        </article>
        <article class="min-w-0 rounded-lg border border-default bg-default p-3">
          <div class="flex flex-wrap items-center gap-1 text-[11px] text-muted">
            <span>{{ $t('retention.wau') }}</span>
            <MetricHelp :text="$t('retention.helpWau')" />
          </div>
          <div class="num mt-1 text-lg font-semibold text-highlighted">
            {{ formatNum(data.summary.wau) }}
          </div>
        </article>
        <article class="min-w-0 rounded-lg border border-default bg-default p-3">
          <div class="flex flex-wrap items-center gap-1 text-[11px] text-muted">
            <span>{{ $t('retention.mau') }}</span>
            <MetricHelp :text="$t('retention.helpMau')" />
          </div>
          <div class="num mt-1 text-lg font-semibold text-highlighted">
            {{ formatNum(data.summary.mau) }}
          </div>
        </article>
        <article class="min-w-0 rounded-lg border border-default bg-default p-3">
          <div class="flex flex-wrap items-center gap-1 text-[11px] text-muted">
            <span>{{ $t('retention.stickiness') }}</span>
            <MetricHelp :text="$t('retention.helpStickiness')" />
          </div>
          <div class="num mt-1 text-lg font-semibold text-[var(--brand)]">
            {{ formatPctRate(data.summary.stickiness, 1) }}
          </div>
        </article>
      </div>

      <!-- Daily Stickiness Trend -->
      <section v-if="data.daily.length" class="rounded-lg border border-default bg-default p-3">
        <h3 class="mb-2 text-xs font-semibold text-highlighted">
          {{ $t('retention.trendTitle') }}
        </h3>
        <DualAxisChart
          mode="multi"
          chart-key="retention-trend"
          :days="trendDays"
          :series="trendSeries"
          :height="170"
          :hint-text="$t('cockpit.hoverHint')"
        />
      </section>

      <!-- Cohort Retention Heatmap Matrix -->
      <section class="rounded-lg border border-default bg-default">
        <header class="flex items-center gap-1.5 border-b border-default px-3 py-2">
          <h3 class="text-xs font-semibold text-highlighted">
            {{ $t('retention.matrixTitle') }}
          </h3>
          <MetricHelp :text="$t('retention.helpMatrix')" />
        </header>
        <div v-if="data.cohorts.length" class="overflow-x-auto">
          <table class="dt">
            <thead>
              <tr>
                <th>{{ $t('retention.cohort') }}</th>
                <th>{{ $t('retention.size') }}</th>
                <th v-for="off in offsets" :key="`h-${off}`">
                  {{ data.granularity === 'week' ? `W${off}` : `D${off}` }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr class="bg-elevated/60 font-semibold">
                <td class="text-highlighted">
                  {{ $t('retention.avgRow') }}
                </td>
                <td class="num text-muted">
                  —
                </td>
                <td v-for="off in offsets" :key="`avg-${off}`" class="num text-highlighted">
                  {{ data.averageRates[off] !== undefined ? formatPctRate(data.averageRates[off], 1) : '—' }}
                </td>
              </tr>
              <tr v-for="row in data.cohorts" :key="row.cohortDay">
                <td class="num font-medium text-highlighted">
                  {{ row.cohortDay }}
                </td>
                <td class="num text-muted">
                  {{ formatNum(row.size) }}
                </td>
                <td
                  v-for="off in offsets"
                  :key="`${row.cohortDay}-${off}`"
                  class="num text-highlighted"
                  :style="heatStyle(row.rates[off])"
                >
                  {{ row.rates[off] !== undefined ? formatPctRate(row.rates[off], 0) : '—' }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="px-4 py-10 text-center text-xs text-muted">
          {{ $t('retention.empty') }}
        </p>
      </section>
    </template>
  </div>
</template>
