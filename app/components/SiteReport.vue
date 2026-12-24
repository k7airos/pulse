<script setup lang="ts">
import type { BreakdownRow } from '~/components/BreakdownCard.vue'
import type { FunnelRow } from '~/components/FunnelsPanel.vue'
import type { GoalRow } from '~/components/GoalsPanel.vue'
import type { TrendPoint } from '~/components/TrendChart.vue'
import type { Dim } from '~/composables/useDim'

interface Totals { pageviews: number, events: number, visitors: number }
interface Report {
  website: { name: string, domain: string | null, tz: string }
  range: { startDay: string, endDay: string, tz: string }
  filters: Record<string, string>
  totals: Totals
  series: TrendPoint[]
  compare: null | {
    mode: 'prev' | 'year'
    startDay: string
    endDay: string
    totals: Totals
    series: TrendPoint[]
    change: { pageviews: number | null, events: number | null, visitors: number | null }
  }
  panels: Partial<Record<Dim, BreakdownRow[]>>
  goals: GoalRow[]
}

const props = defineProps<{ mode: 'admin' | 'share', siteId?: string, shareId?: string }>()
const emit = defineEmits<{ loaded: [report: Report] }>()

const { t } = useI18n()
const toast = useToast()
const { formatNum } = useFormat()
const { dimLabel, valueLabel } = useDim()
const { api, error } = usePulseAdmin()
const { describeError } = useApiError()

type Compare = 'none' | 'prev' | 'year'
const DIMS: Dim[] = ['path', 'event', 'referrer', 'channel', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'browser', 'os', 'device', 'country', 'language']

// 标签页只放“挑一个看”的同类维度；页面和事件常要对照着看，各占一块；手机上事件紧跟页面
const CARDS: Array<{ tabs: Dim[], class: string }> = [
  { tabs: ['path'], class: 'lg:col-span-3' },
  { tabs: ['referrer', 'channel', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'], class: 'max-lg:order-1 lg:col-span-3' },
  { tabs: ['event'], class: 'lg:col-span-2' },
  { tabs: ['browser', 'os', 'device'], class: 'max-lg:order-1 lg:col-span-2' },
  { tabs: ['country', 'language'], class: 'max-lg:order-1 lg:col-span-2' },
]

// 时间、对比和筛选都写在地址里：刷新、后退和发给别人的链接都停在同一处
const route = useRoute()
const router = useRouter()
const q = (key: string) => typeof route.query[key] === 'string' ? route.query[key] || undefined : undefined
const setQuery = (patch: Record<string, string | undefined>, replace = false) =>
  router[replace ? 'replace' : 'push']({ query: { ...route.query, ...patch } })

const MAX_DAYS = 366
const validRange = (from?: string, to?: string) => isDay(from) && isDay(to) && from <= to && countDays(from, to) <= MAX_DAYS
const custom = computed(() => validRange(q('start'), q('end')) ? { startDay: q('start')!, endDay: q('end')! } : null)
const days = computed(() => {
  const n = Number(q('days'))
  return Number.isInteger(n) && n >= 1 && n <= MAX_DAYS ? n : 7
})
const compare = computed<Compare>({
  get: () => (['none', 'year'] as const).find(c => c === q('compare')) ?? 'prev',
  set: v => void setQuery({ compare: v === 'prev' ? undefined : v }),
})
const filters = computed<Record<string, string>>({
  get: () => Object.fromEntries(DIMS.flatMap(k => q(k) ? [[k, q(k)!]] : [])),
  set: v => void setQuery(Object.fromEntries(DIMS.map(k => [k, v[k]]))),
})

const report = ref<Report | null>(null)
const funnels = ref<FunnelRow[]>([])
const funnelGroupBy = ref('')
const loading = ref(false)
const failure = ref('')
const version = ref(0)
/** What the trend draws. For a single day it keeps the days around it, so the day can be seen in place and changed. */
const chart = shallowRef<Pick<Report, 'range' | 'series' | 'compare'> & { key: string } | null>(null)

const readonly = computed(() => props.mode === 'share')

const presetLabel = (n: number) => [1, 7, 30, 90].includes(n) ? t(`period.short_d${n}`) : t('insights.days', { n })
const periodItems = computed(() => [
  ...[...new Set([1, 7, 30, 90, days.value])].sort((a, b) => a - b).map(n => ({ label: presetLabel(n), value: String(n) })),
  { label: t('period.custom'), value: 'custom' },
])
const period = computed({
  get: () => custom.value ? 'custom' : String(days.value),
  set: v => void setQuery(v === 'custom'
    ? { days: undefined, start: report.value?.range.startDay, end: report.value?.range.endDay }
    : { days: v === '7' ? undefined : v, start: undefined, end: undefined }),
})

// ——— 自定义日期：填完整、填对了才查询 ———
const from = ref('')
const to = ref('')
watch(custom, (c) => {
  from.value = c?.startDay ?? ''
  to.value = c?.endDay ?? ''
}, { immediate: true })
const today = computed(() => report.value ? new Date().toLocaleDateString('en-CA', { timeZone: report.value.range.tz }) : undefined)
const rangeProblem = computed(() => {
  if (!custom.value || !isDay(from.value) || !isDay(to.value))
    return ''
  if (from.value > to.value)
    return t('period.reversed')
  return countDays(from.value, to.value) > MAX_DAYS ? t('period.tooLong', { n: MAX_DAYS }) : ''
})
function applyDates() {
  if (validRange(from.value, to.value))
    void setQuery({ days: undefined, start: from.value, end: to.value }, true)
}

// ——— 点柱子只看那一天，再点一次回到原来的时间 ———
const oneDay = computed(() => custom.value ? custom.value.startDay === custom.value.endDay : days.value === 1)
/** The last period longer than a day, which is where "back" leads. */
const wide = shallowRef<{ days?: string, start?: string, end?: string }>({})
watch([custom, days], () => {
  if (!oneDay.value)
    wide.value = { days: q('days'), start: custom.value?.startDay, end: custom.value?.endDay }
}, { immediate: true })
const wideDays = computed(() => Number(wide.value.days) || 7)
const wideLabel = computed(() => wide.value.start ? `${wide.value.start} → ${wide.value.end}` : presetLabel(wideDays.value))
const selectedDay = computed(() => {
  const r = report.value?.range
  return r && r.startDay === r.endDay ? r.startDay : undefined
})
const backToWide = () => setQuery({ days: undefined, start: undefined, end: undefined, ...wide.value })
function pickDay(day: string) {
  if (day === selectedDay.value)
    void backToWide()
  else
    void setQuery({ days: undefined, start: day, end: day })
}

const compareItems = computed(() => [
  { label: t('compare.none'), value: 'none' as const },
  { label: t('compare.prev'), value: 'prev' as const },
  { label: t('compare.year'), value: 'year' as const },
])

const rangeQuery = computed((): Record<string, string | number> => custom.value ?? { days: days.value })
const baseQuery = computed(() => ({ ...rangeQuery.value, ...filters.value }))

/** The days to draw around a single day: the period it was picked from, or else the two weeks up to it. */
function aroundQuery(): Record<string, string | number> {
  const { start, end } = wide.value
  const day = custom.value?.startDay
  if (!day)
    return { days: start ? 14 : wideDays.value }
  if (start && end && start <= day && day <= end)
    return { startDay: start, endDay: end }
  if (!start && today.value && day <= today.value && day > addDays(today.value, -wideDays.value))
    return { days: wideDays.value }
  return { startDay: addDays(day, -13), endDay: day }
}

function qs(q: Record<string, string | number | undefined>) {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(q)) {
    if (v !== undefined && v !== '')
      p.set(k, String(v))
  }
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** Same JSON from either an API key (admin) or a share link (public). */
function get<T>(path: string, q: Record<string, string | number | undefined>): Promise<T> {
  if (props.mode === 'share')
    return ($fetch as (url: string) => Promise<T>)(`/v1/share/${props.shareId}${path}${qs(q)}`)
  return api<T>(`/v1/websites/${props.siteId}${path}${qs(q)}`)
}

let seq = 0
/** `keepChart`: a single day inside the drawn period needs no new chart. */
async function load(keepChart = false) {
  const mine = ++seq
  loading.value = true
  failure.value = ''
  try {
    const shared = { ...filters.value, compare: compare.value === 'none' ? undefined : compare.value }
    const key = JSON.stringify(shared)
    const c = chart.value
    const day = custom.value?.startDay ?? today.value
    const drawn = keepChart && c?.key === key && !!day && c.range.startDay <= day && day <= c.range.endDay
    const [r, around] = await Promise.all([
      get<Report>('/report', { ...rangeQuery.value, ...shared }),
      // Only decoration: without it the chart shows the day alone.
      oneDay.value && !drawn ? get<Report>('/report', { ...aroundQuery(), ...shared }).catch(() => null) : null,
    ])
    if (mine !== seq)
      return
    report.value = r
    if (!oneDay.value || !drawn)
      chart.value = { ...(around ?? r), key }
    version.value++
    emit('loaded', r)
    void loadFunnels(mine)
  }
  catch (e) {
    if (mine === seq)
      failure.value = describeError(e)
  }
  finally {
    if (mine === seq)
      loading.value = false
  }
}

async function loadFunnels(mine: number) {
  try {
    const q = {
      ...baseQuery.value,
      ...(funnelGroupBy.value ? { groupBy: funnelGroupBy.value } : {}),
    }
    const f = await get<{ funnels: FunnelRow[] }>('/funnels', q)
    if (mine === seq)
      funnels.value = f.funnels
  }
  catch { /* funnels are optional; the report already rendered */ }
}

function loadBreakdown(by: Dim) {
  return get<{ rows: BreakdownRow[] }>('/breakdown', { ...baseQuery.value, by, limit: 10 }).then(r => r.rows)
}

// 点击排行里的一行 = 给整页加筛选；再点同一项会取消
function pick(by: Dim, value: string) {
  const next = { ...filters.value }
  if (next[by] === value)
    delete next[by]
  else
    next[by] = value
  filters.value = next
}
function removeFilter(k: string) {
  const next = { ...filters.value }
  delete next[k]
  filters.value = next
}
const filterChips = computed(() => Object.entries(filters.value).map(([k, v]) => ({ key: k, label: `${dimLabel(k)}: ${valueLabel(k, v)}` })))

watch(() => JSON.stringify([rangeQuery.value, compare.value, filters.value]), () => void load(true))
watch(funnelGroupBy, () => void loadFunnels(seq))
onMounted(() => void load())

// ——— 目标 / 漏斗（仅管理端可写）———
async function mutate(path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown) {
  try {
    await api(`/v1/websites/${props.siteId}${path}`, { method, body: body as Record<string, unknown> })
    await load()
  }
  catch {
    toast.add({ title: t('dashboard.createFail'), description: error.value || t('dashboard.retry'), color: 'error' })
  }
}

// ——— 展示 ———
const kpis = computed(() => {
  const r = report.value
  const c = r?.compare
  return [
    { key: 'pageviews', label: t('metric.pageviews'), help: t('metric.helpPageviews'), value: r?.totals.pageviews, change: c?.change.pageviews, prev: c?.totals.pageviews },
    { key: 'visitors', label: t('metric.visitors'), help: t('metric.helpVisitors'), value: r?.totals.visitors, change: c?.change.visitors, prev: c?.totals.visitors },
    { key: 'events', label: t('metric.events'), help: t('metric.helpEvents'), value: r?.totals.events, change: c?.change.events, prev: c?.totals.events },
  ]
})

const span = (r: { startDay: string, endDay: string }) => r.startDay === r.endDay ? r.startDay : `${r.startDay} → ${r.endDay}`
const rangeLabel = computed(() => report.value ? span(report.value.range) : '')
const compareLabel = (c?: Report['compare']) => c ? `${t(`compare.${c.mode}`)} · ${span(c)}` : ''

defineExpose({ reload: () => load() })
</script>

<template>
  <div class="space-y-3">
    <!-- 工具栏 -->
    <div class="flex flex-wrap items-center gap-2">
      <UTabs v-model="period" :items="periodItems" :content="false" size="sm" variant="pill" class="w-auto" />
      <template v-if="custom">
        <div class="flex w-full items-center gap-2 sm:w-auto">
          <UInput v-model="from" type="date" size="sm" class="min-w-0 flex-1 sm:w-36 sm:flex-none" :max="today" :aria-label="$t('period.from')" :aria-invalid="!!rangeProblem" @change="applyDates" />
          <span class="text-xs text-muted">→</span>
          <UInput v-model="to" type="date" size="sm" class="min-w-0 flex-1 sm:w-36 sm:flex-none" :max="today" :aria-label="$t('period.to')" :aria-invalid="!!rangeProblem" @change="applyDates" />
        </div>
        <UButton v-if="oneDay" size="sm" variant="soft" color="primary" icon="i-lucide-undo-2" class="text-xs" @click="backToWide()">
          {{ $t('period.back', { range: wideLabel }) }}
        </UButton>
      </template>
      <USelect v-model="compare" :items="compareItems" size="sm" class="w-36" :aria-label="$t('compare.label')" />
      <span v-if="!custom" class="num hidden text-xs text-muted md:inline">{{ rangeLabel }}</span>
      <UButton
        class="ml-auto"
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

    <p v-if="rangeProblem" class="text-xs text-[var(--pulse-down)]" role="alert">
      {{ rangeProblem }}
    </p>

    <!-- 已应用的筛选 -->
    <div v-if="filterChips.length" class="flex flex-wrap items-center gap-1.5" :aria-label="$t('filters.active')">
      <span class="text-xs text-muted">{{ $t('filters.active') }}</span>
      <button
        v-for="c in filterChips"
        :key="c.key"
        type="button"
        class="family-action inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--brand-wash)] px-2.5 py-0.5 text-xs font-medium text-[var(--brand)] focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
        :title="$t('filters.remove')"
        @click="removeFilter(c.key)"
      >
        {{ c.label }}
        <UIcon name="i-lucide-x" class="size-3" />
      </button>
      <UButton size="xs" variant="link" color="neutral" @click="filters = {}">
        {{ $t('filters.clear') }}
      </UButton>
    </div>

    <UAlert v-if="failure" color="error" variant="subtle" :title="failure" />

    <template v-if="report">
      <!-- KPI + 趋势 -->
      <section class="overflow-hidden rounded-lg border border-default bg-default" :class="loading ? 'opacity-70 transition-opacity' : ''">
        <div class="grid grid-cols-3 divide-x divide-default border-b border-default">
          <div v-for="k in kpis" :key="k.key" class="min-w-0 px-3 py-2">
            <div class="flex flex-wrap items-center justify-between gap-1 text-[11px] font-medium text-muted">
              <span class="inline-flex min-w-0 items-center gap-1">
                <span>{{ k.label }}</span>
                <MetricHelp :text="k.help" />
              </span>
              <DeltaChip v-if="report.compare" :change="k.change" />
            </div>
            <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span class="num text-xl font-semibold leading-7 text-highlighted">{{ formatNum(k.value) }}</span>
              <span v-if="report.compare" class="num text-[11px] text-muted" :title="compareLabel(report.compare)">{{ formatNum(k.prev) }}</span>
            </div>
          </div>
        </div>
        <div class="px-3 pb-2 pt-2">
          <div class="mb-1 flex flex-wrap items-center justify-between gap-x-4 text-[11px] text-muted">
            <span>{{ $t('site.trend') }}</span>
            <span class="flex flex-wrap items-center gap-3">
              <span class="flex items-center gap-1"><i class="inline-block h-2 w-2 rounded-sm bg-[var(--brand)]" />{{ $t('metric.pageviews') }}</span>
              <span class="flex items-center gap-1"><i class="inline-block h-0.5 w-3 bg-[var(--family-text)] opacity-60" />{{ $t('metric.visitors') }}</span>
              <span v-if="chart?.compare" class="flex items-center gap-1">
                <i class="inline-block h-0 w-3 border-t-[1.5px] border-dashed border-[var(--family-text-muted)]" />{{ compareLabel(chart.compare) }}
              </span>
            </span>
          </div>
          <TrendChart v-if="chart" :points="chart.series" :compare="chart.compare?.series" :height="150" :selected="selectedDay" @pick="pickDay" />
        </div>
      </section>

      <!-- 排行：点击任意一行即作为全局筛选 -->
      <div class="grid gap-3 lg:grid-cols-6">
        <BreakdownCard
          v-for="c in CARDS"
          :key="c.tabs[0]"
          :class="c.class"
          :tabs="c.tabs"
          :seed="report.panels"
          :load="loadBreakdown"
          :version="version"
          :active="filters"
          :empty="c.tabs[0] === 'event' && !filterChips.length ? $t('site.noEvents') : undefined"
          @pick="pick"
        />
      </div>

      <!-- 目标 + 漏斗 -->
      <div class="grid items-start gap-3 lg:grid-cols-2">
        <GoalsPanel
          :goals="report.goals"
          :total-visitors="report.totals.visitors"
          :readonly="readonly"
          @create="g => mutate('/goals', 'POST', g)"
          @remove="id => mutate(`/goals/${id}`, 'DELETE')"
        />
        <FunnelsPanel
          :funnels="funnels"
          :readonly="readonly"
          :group-by="funnelGroupBy"
          @update:group-by="v => (funnelGroupBy = v)"
          @create="f => mutate('/funnels', 'POST', f)"
          @update="(id, f) => mutate(`/funnels/${id}`, 'PATCH', f)"
          @remove="id => mutate(`/funnels/${id}`, 'DELETE')"
        />
      </div>
    </template>

    <div v-else-if="loading" class="py-20 text-center text-xs text-muted">
      {{ $t('app.loading') }}
    </div>
  </div>
</template>
