<script setup lang="ts">
import type { GoalRow } from '~/components/GoalsPanel.vue'
import { formatMultiplier, formatPctRate } from '~/utils/cockpit'

interface AttributionResponse {
  startDay: string
  endDay: string
  model: 'session' | 'first_touch' | 'last_non_direct'
  channels: Array<{
    channel: string
    visitors: number
    sessions: number
    pageviews: number
    conversions: number
    conversionRate: number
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
    conversionRate: number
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

const { t } = useI18n()
const { formatNum } = useFormat()
const { valueLabel } = useDim()
const { api, error } = usePulseAdmin()

const model = ref<'session' | 'first_touch' | 'last_non_direct'>('session')
const goalId = ref<string>('__all__')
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

const goalOptions = computed(() => [
  { label: t('attribution.allGoals'), value: '__all__' },
  ...props.goals.map(g => ({ label: g.name, value: g.id })),
])

const dayOptions = [
  { label: '7d', value: 7 },
  { label: '14d', value: 14 },
  { label: '30d', value: 30 },
]

const sourceOptions = computed(() => [
  { label: t('attribution.sourceSite'), value: 'site' as const },
  { label: t('attribution.sourceGithub'), value: 'github' as const },
  { label: t('attribution.sourceCombined'), value: 'combined' as const },
])

async function load() {
  loading.value = true
  localError.value = ''
  try {
    const q = new URLSearchParams({
      days: String(days.value),
      model: model.value,
      source: zlSource.value,
    })
    if (goalId.value && goalId.value !== '__all__')
      q.set('goalId', goalId.value)
    data.value = await api<AttributionResponse>(
      `/v1/websites/${encodeURIComponent(props.siteId)}/attribution?${q.toString()}`,
    )
  }
  catch (e: unknown) {
    localError.value = error.value || (e instanceof Error ? e.message : t('errors.requestFailed'))
  }
  finally {
    loading.value = false
  }
}

watch(() => [props.siteId, model.value, goalId.value, days.value, zlSource.value], () => void load(), { immediate: true })
</script>

<template>
  <div class="space-y-3">
    <!-- Controls -->
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-xs font-semibold text-highlighted">
        {{ $t('attribution.title') }}
      </h2>
      <div class="flex flex-wrap items-center gap-1.5">
        <USelect v-model="model" :items="modelOptions" size="xs" class="w-36" :aria-label="$t('attribution.model')" />
        <USelect v-model="goalId" :items="goalOptions" size="xs" class="w-40" :aria-label="$t('attribution.goal')" />
        <USelect v-model="zlSource" :items="sourceOptions" size="xs" class="w-32" :aria-label="$t('attribution.zeroLinkSource')" />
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
      </div>
    </div>

    <UAlert v-if="localError" color="error" variant="subtle" :title="localError" />

    <div v-if="loading && !data" class="py-12 text-center text-xs text-muted">
      {{ $t('app.loadingData') }}
    </div>

    <template v-else-if="data">
      <!-- Zero-Link Summary Card -->
      <section class="rounded-lg border border-default bg-default p-3.5">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0 max-w-full">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="text-xs font-semibold text-highlighted">
                {{ $t('attribution.zeroLinkCard') }}
              </h3>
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

      <!-- Omni-Channel Table -->
      <section class="rounded-lg border border-default bg-default">
        <header class="flex items-center justify-between border-b border-default px-3 py-2">
          <h3 class="text-xs font-semibold text-highlighted">
            {{ $t('attribution.omniChannel') }}
          </h3>
          <span class="font-mono-tight text-[11px] text-muted">{{ data.model }}</span>
        </header>
        <div v-if="data.channels.length" class="overflow-x-auto">
          <table class="dt">
            <thead>
              <tr>
                <th>{{ $t('attribution.channel') }}</th>
                <th>{{ $t('attribution.visitors') }}</th>
                <th>{{ $t('attribution.sessions') }}</th>
                <th>{{ $t('attribution.pageviews') }}</th>
                <th>{{ $t('attribution.conversions') }}</th>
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
                <td class="num font-semibold text-highlighted">
                  {{ formatNum(row.conversions) }}
                </td>
                <td class="num text-muted">
                  {{ formatPctRate(row.conversionRate, 1) }}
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
                <th>{{ $t('attribution.conversions') }}</th>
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
                <td class="num font-semibold text-highlighted">
                  {{ formatNum(u.conversions) }}
                </td>
                <td class="num text-muted">
                  {{ formatPctRate(u.conversionRate, 1) }}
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
