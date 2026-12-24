<script setup lang="ts">
import type { GoalRow } from '~/components/GoalsPanel.vue'
import { formatMultiplier, formatPctRate } from '~/utils/cockpit'

interface AttributionResponse {
  startDay: string
  endDay: string
  model: 'session' | 'first_touch' | 'last_non_direct'
  goalMode?: 'none' | 'single' | 'all'
  goal?: { id: string, name: string, type: 'path' | 'event', value: string } | null
  totalConversions?: number
  totalConvertingVisitors?: number
  channels: Array<{
    channel: string
    visitors: number
    sessions: number
    pageviews: number
    conversions: number
    convertingVisitors?: number
    conversionRate: number
    visitorConversionRate?: number
  }>
  utmCampaigns: Array<{
    utmSource: string | null
    utmMedium: string | null
    utmCampaign: string | null
    utmTerm: string | null
    utmContent: string | null
    visitors: number
    sessions: number
    pageviews: number
    conversions: number
    convertingVisitors?: number
    conversionRate: number
    visitorConversionRate?: number
  }>
  zeroLink: {
    days: number
    source: 'site' | 'github' | 'combined'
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
    daily: Array<{ day: string, numerator: number, denominator: number, multiplier: number | null }>
  }
}

const props = withDefaults(defineProps<{
  siteId: string
  goals?: GoalRow[]
}>(), {
  goals: () => [],
})

const emit = defineEmits<{
  goOverview: []
}>()

const { t } = useI18n()
const { formatNum } = useFormat()
const { valueLabel } = useDim()
const { api, error } = usePulseAdmin()

function defaultGoalId(goals: GoalRow[]) {
  return goals.length === 1 ? goals[0]!.id : goals.length > 1 ? '__all_goals__' : '__none__'
}

const model = ref<'session' | 'first_touch' | 'last_non_direct'>('session')
const userSelectedGoal = ref(false)
const goalId = ref<string>(defaultGoalId(props.goals))
const days = ref<number>(14)
const zlSource = ref<'site' | 'github' | 'combined'>('site')
const loading = ref(false)
const localError = ref('')
const data = ref<AttributionResponse | null>(null)

const modelOptions = computed(() => [
  { label: t('attribution.modelSession'), value: 'session' as const },
  { label: t('attribution.modelFirstTouch'), value: 'first_touch' as const },
  { label: t('attribution.modelLastNonDirect'), value: 'last_non_direct' as const },
])

const goalOptions = computed(() => {
  if (!props.goals.length)
    return [{ label: t('attribution.trafficOnly'), value: '__none__' }]
  return [
    ...(props.goals.length > 1 ? [{ label: t('attribution.allGoalsSum'), value: '__all_goals__' }] : []),
    ...props.goals.map(g => ({ label: `${g.name} (${g.value})`, value: g.id })),
    { label: t('attribution.trafficOnly'), value: '__none__' },
  ]
})

const activeModelHelp = computed(() => {
  if (model.value === 'first_touch')
    return t('attribution.modelHelpFirstTouch')
  if (model.value === 'last_non_direct')
    return t('attribution.modelHelpLastNonDirect')
  return t('attribution.modelHelpSession')
})

const activeModelLabel = computed(() => {
  const m = data.value?.model ?? model.value
  if (m === 'first_touch')
    return t('attribution.modelFirstTouch')
  if (m === 'last_non_direct')
    return t('attribution.modelLastNonDirect')
  return t('attribution.modelSession')
})

const dayOptions = computed(() => [7, 14, 30].map(n => ({ label: t('insights.days', { n }), value: n })))

const sourceOptions = computed(() => [
  { label: t('attribution.sourceSite'), value: 'site' as const },
  { label: t('attribution.sourceGithub'), value: 'github' as const },
  { label: t('attribution.sourceCombined'), value: 'combined' as const },
])

let seq = 0
async function load() {
  const mine = ++seq
  loading.value = true
  localError.value = ''
  try {
    const q = new URLSearchParams({
      days: String(days.value),
      model: model.value,
      source: zlSource.value,
    })
    if (goalId.value === '__all_goals__')
      q.set('allGoals', '1')
    else if (goalId.value && goalId.value !== '__none__')
      q.set('goalId', goalId.value)
    const r = await api<AttributionResponse>(
      `/v1/websites/${encodeURIComponent(props.siteId)}/attribution?${q.toString()}`,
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

// 只有真的收到过 t.co 访问才有意义；换过口径之后保持显示，免得选项自己消失
const showZeroLink = computed(() => zlSource.value !== 'site' || (data.value?.zeroLink.breakdown.tCo ?? 0) > 0)

watch(() => props.siteId, () => {
  userSelectedGoal.value = false
  goalId.value = defaultGoalId(props.goals)
})

watch(() => props.goals, (goals) => {
  if (!userSelectedGoal.value) {
    goalId.value = defaultGoalId(goals)
  }
  else if (goalId.value !== '__none__' && goalId.value !== '__all_goals__' && !goals.some(g => g.id === goalId.value)) {
    userSelectedGoal.value = false
    goalId.value = defaultGoalId(goals)
  }
})

watch(() => [props.siteId, model.value, goalId.value, days.value, zlSource.value], () => void load(), { immediate: true })
</script>

<template>
  <div class="space-y-3">
    <!-- Controls -->
    <div class="space-y-1.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <h2 class="text-xs font-semibold text-highlighted">
            {{ $t('attribution.title') }}
          </h2>
          <span v-if="data" class="num text-[11px] text-muted">
            {{ data.startDay }} → {{ data.endDay }}
          </span>
        </div>
        <div class="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          <USelect v-model="model" :items="modelOptions" size="xs" class="w-36 min-w-0 max-w-full" :aria-label="$t('attribution.model')" />
          <USelect
            v-model="goalId"
            :items="goalOptions"
            size="xs"
            class="w-44 min-w-0 max-w-full"
            :aria-label="$t('attribution.goal')"
            @update:model-value="userSelectedGoal = true"
          />
          <USelect v-if="showZeroLink" v-model="zlSource" :items="sourceOptions" size="xs" class="w-32 min-w-0 max-w-full" :aria-label="$t('attribution.zeroLinkSource')" />
          <USelect v-model="days" :items="dayOptions" size="xs" class="w-20 min-w-0 max-w-full" :aria-label="$t('cockpit.scopeLabel')" />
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

      <p class="min-w-0 break-words text-[11px] text-muted">
        {{ activeModelHelp }}
      </p>
    </div>

    <UAlert v-if="localError" color="error" variant="subtle" :title="localError" />

    <div v-if="loading && !data" class="py-12 text-center text-xs text-muted">
      {{ $t('app.loadingData') }}
    </div>

    <template v-else-if="data">
      <!-- Zero-Link Summary Card -->
      <section v-if="showZeroLink" class="rounded-lg border border-default bg-default p-3.5">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0 max-w-full">
            <div class="flex flex-wrap items-center gap-1.5">
              <h3 class="text-xs font-semibold text-highlighted">
                {{ $t('attribution.zeroLinkCard') }}
              </h3>
              <MetricHelp :text="$t('attribution.zeroLinkHelp')" />
              <span class="rounded border border-default bg-elevated px-2 py-0.5 text-[11px] text-[var(--brand)]">
                {{ data.zeroLink.formula }}
              </span>
            </div>
            <div class="num mt-2 text-2xl font-bold text-highlighted">
              {{ formatMultiplier(data.zeroLink.multiplier) }}
            </div>
          </div>

          <div class="grid max-w-full grid-cols-3 gap-3 text-right">
            <div class="min-w-0">
              <div class="text-[11px] text-muted">
                {{ $t('attribution.officialDirect') }}
              </div>
              <div class="num text-sm font-semibold text-highlighted">
                {{ formatNum(data.zeroLink.breakdown.direct) }}
              </div>
            </div>
            <div class="min-w-0">
              <div class="text-[11px] text-muted">
                {{ $t('attribution.organicSearch') }}
              </div>
              <div class="num text-sm font-semibold text-highlighted">
                {{ formatNum(data.zeroLink.breakdown.organicSearch) }}
              </div>
            </div>
            <div class="min-w-0">
              <div class="text-[11px] text-muted">
                {{ $t('attribution.tcoReferrer') }}
              </div>
              <div class="num text-sm font-semibold text-highlighted">
                {{ formatNum(data.zeroLink.breakdown.tCo) }}
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- Goal Mode Banner / Summary -->
      <div
        v-if="(data.goalMode ?? 'none') === 'none'"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-default bg-elevated/60 px-3 py-2 text-xs text-muted"
      >
        <span class="min-w-0 flex-1 break-words">
          {{ props.goals.length === 0 ? $t('attribution.noGoalsConfigured') : $t('attribution.noGoalBanner') }}
        </span>
        <UButton
          v-if="props.goals.length === 0"
          size="xs"
          variant="soft"
          color="primary"
          class="shrink-0"
          @click="emit('goOverview')"
        >
          {{ $t('attribution.goConfigureGoals') }}
        </UButton>
      </div>
      <div
        v-else
        class="rounded-lg border border-default bg-elevated/50 px-3 py-1.5 text-[11px] text-muted"
      >
        {{ $t('attribution.activeGoalSummary', {
          goal: data.goal ? `${data.goal.name} (${data.goal.value})` : $t('attribution.allGoalsSum'),
          visitors: formatNum(data.totalConvertingVisitors ?? 0),
          count: formatNum(data.totalConversions ?? 0),
        }) }}
      </div>

      <!-- Omni-Channel Table -->
      <section class="rounded-lg border border-default bg-default">
        <header class="flex flex-wrap items-center justify-between gap-2 border-b border-default px-3 py-2">
          <h3 class="text-xs font-semibold text-highlighted">
            {{ $t('attribution.omniChannel') }}
          </h3>
          <span class="text-[11px] text-muted">{{ activeModelLabel }}</span>
        </header>
        <div v-if="data.channels.length" class="overflow-x-auto">
          <table class="dt">
            <thead>
              <tr>
                <th>{{ $t('attribution.channel') }}</th>
                <th>{{ $t('attribution.visitors') }}</th>
                <th>{{ $t('attribution.sessions') }}</th>
                <th>{{ $t('attribution.pageviews') }}</th>
                <th>
                  <span class="inline-flex items-center justify-end gap-1">
                    {{ $t('attribution.convVisitors') }}
                    <MetricHelp :text="$t('attribution.rateHelp')" />
                  </span>
                </th>
                <th>{{ $t('attribution.rate') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in data.channels" :key="row.channel">
                <td class="font-medium text-highlighted">
                  {{ valueLabel('channel', row.channel) }}
                </td>
                <td class="num">
                  {{ formatNum(row.visitors) }}
                </td>
                <td class="num">
                  {{ formatNum(row.sessions) }}
                </td>
                <td class="num">
                  {{ formatNum(row.pageviews) }}
                </td>
                <td
                  v-if="(data.goalMode ?? 'none') === 'none'"
                  class="num text-muted"
                  :title="$t('attribution.convUnselected')"
                >
                  —
                </td>
                <td v-else class="num">
                  <span class="font-semibold text-highlighted">{{ formatNum(row.convertingVisitors ?? row.conversions) }}</span>
                  <span class="ml-1 text-[11px] text-muted">({{ $t('attribution.convTriggers', { n: formatNum(row.conversions) }) }})</span>
                </td>
                <td
                  v-if="(data.goalMode ?? 'none') === 'none'"
                  class="num text-muted"
                  :title="$t('attribution.convUnselected')"
                >
                  —
                </td>
                <td v-else class="num text-muted">
                  {{ formatPctRate(row.visitorConversionRate ?? row.conversionRate, 1) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="px-4 py-8 text-center text-xs text-muted">
          {{ $t('attribution.noChannels') }}
        </p>
      </section>

      <!-- UTM Campaigns Table -->
      <section class="rounded-lg border border-default bg-default">
        <header class="border-b border-default px-3 py-2">
          <h3 class="text-xs font-semibold text-highlighted">
            {{ $t('attribution.utmCampaigns') }}
          </h3>
        </header>
        <div v-if="data.utmCampaigns.length" class="overflow-x-auto">
          <table class="dt">
            <thead>
              <tr>
                <th>{{ $t('attribution.utmSource') }}</th>
                <th>{{ $t('attribution.utmMedium') }}</th>
                <th>{{ $t('attribution.utmCampaign') }}</th>
                <th>{{ $t('attribution.utmTerm') }}</th>
                <th>{{ $t('attribution.utmContent') }}</th>
                <th>{{ $t('attribution.visitors') }}</th>
                <th>{{ $t('attribution.sessions') }}</th>
                <th>
                  <span class="inline-flex items-center justify-end gap-1">
                    {{ $t('attribution.convVisitors') }}
                    <MetricHelp :text="$t('attribution.rateHelp')" />
                  </span>
                </th>
                <th>{{ $t('attribution.rate') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(u, idx) in data.utmCampaigns" :key="idx">
                <td class="font-mono-tight text-highlighted">
                  {{ u.utmSource || '—' }}
                </td>
                <td class="font-mono-tight text-muted">
                  {{ u.utmMedium || '—' }}
                </td>
                <td class="font-mono-tight font-medium text-highlighted">
                  {{ u.utmCampaign || '—' }}
                </td>
                <td class="font-mono-tight text-muted">
                  {{ u.utmTerm || '—' }}
                </td>
                <td class="font-mono-tight text-muted">
                  {{ u.utmContent || '—' }}
                </td>
                <td class="num">
                  {{ formatNum(u.visitors) }}
                </td>
                <td class="num">
                  {{ formatNum(u.sessions) }}
                </td>
                <td
                  v-if="(data.goalMode ?? 'none') === 'none'"
                  class="num text-muted"
                  :title="$t('attribution.convUnselected')"
                >
                  —
                </td>
                <td v-else class="num">
                  <span class="font-semibold text-highlighted">{{ formatNum(u.convertingVisitors ?? u.conversions) }}</span>
                  <span class="ml-1 text-[11px] text-muted">({{ $t('attribution.convTriggers', { n: formatNum(u.conversions) }) }})</span>
                </td>
                <td
                  v-if="(data.goalMode ?? 'none') === 'none'"
                  class="num text-muted"
                  :title="$t('attribution.convUnselected')"
                >
                  —
                </td>
                <td v-else class="num text-muted">
                  {{ formatPctRate(u.visitorConversionRate ?? u.conversionRate, 1) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="px-4 py-8 text-center text-xs text-muted">
          {{ $t('attribution.noUtm') }}
        </p>
      </section>
    </template>
  </div>
</template>
