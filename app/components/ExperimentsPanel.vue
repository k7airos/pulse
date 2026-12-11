<script setup lang="ts">
import type { GoalRow } from '~/components/GoalsPanel.vue'
import { formatPValue, formatPctRate } from '~/utils/cockpit'

export interface ExperimentVariantDef {
  key: string
  label?: string
  description?: string
}

export interface ExperimentRecord {
  id: string
  scopeId: string
  websiteId: string | null
  name: string
  hypothesis: string | null
  channel: string
  status: 'draft' | 'running' | 'paused' | 'completed'
  controlVariant: string
  variants: ExperimentVariantDef[]
  targetMetric: string
  goalId: string | null
  goalType: 'path' | 'event' | null
  goalValue: string | null
  startDay: string | null
  endDay: string | null
  createdAt: number
  updatedAt: number
}

export interface ExperimentVariantResult {
  key: string
  label?: string
  description?: string
  isControl: boolean
  exposures: number
  impressions: number
  clicks: number
  conversions: number
  ctr: number
  conversionRate: number
  liftPct: number | null
  pValue: number | null
  significant95: boolean
  lowSample: boolean
}

export interface ExperimentResultsResponse {
  experiment: ExperimentRecord
  range: { startDay: string, endDay: string }
  variants: ExperimentVariantResult[]
  totals: { exposures: number, impressions: number, clicks: number, conversions: number }
}

const props = defineProps<{
  websiteId?: string | null
  goals?: GoalRow[]
}>()

const { t } = useI18n()
const toast = useToast()
const { formatNum, formatDelta } = useFormat()
const { api, scopes, error } = usePulseAdmin()

const canAdmin = computed(() => scopes.value.includes('admin'))
const canCollect = computed(() => scopes.value.includes('collect') || scopes.value.includes('admin'))

const experiments = ref<ExperimentRecord[]>([])
const selectedId = ref<string>('')
const results = ref<ExperimentResultsResponse | null>(null)
const statusFilter = ref<string>('all')
const loading = ref(false)
const loadingResults = ref(false)
const localError = ref('')
const modalError = ref('')
const metricsModalError = ref('')

// Create / Edit modal
const formOpen = ref(false)
const editingId = ref<string | null>(null)
const formName = ref('')
const formHypothesis = ref('')
const formChannel = ref('x')
const formStatus = ref<'draft' | 'running' | 'paused' | 'completed'>('running')
const formVariants = ref('control, variant_b')
const formControl = ref('control')
const formTargetMetric = ref('conversion')
const formGoalId = ref<string>('__none__')
const formStartDay = ref('')
const formEndDay = ref('')
const saving = ref(false)

// Metrics modal
const metricsOpen = ref(false)
const metricsDay = ref(new Date().toISOString().slice(0, 10))
const metricsVariant = ref('control')
const metricsExposures = ref<number>(100)
const metricsImpressions = ref<number>(100)
const metricsClicks = ref<number>(10)
const metricsConversions = ref<number>(5)
const metricsMode = ref<'replace' | 'increment'>('replace')
const savingMetrics = ref(false)

const statusFilterItems = computed(() => [
  { label: t('experiments.statusAll'), value: 'all' },
  { label: t('experiments.statusDraft'), value: 'draft' },
  { label: t('experiments.statusRunning'), value: 'running' },
  { label: t('experiments.statusPaused'), value: 'paused' },
  { label: t('experiments.statusCompleted'), value: 'completed' },
])

const statusOptions = computed(() => [
  { label: t('experiments.statusDraft'), value: 'draft' as const },
  { label: t('experiments.statusRunning'), value: 'running' as const },
  { label: t('experiments.statusPaused'), value: 'paused' as const },
  { label: t('experiments.statusCompleted'), value: 'completed' as const },
])

const goalOptions = computed(() => [
  { label: t('experiments.noGoal'), value: '__none__' },
  ...(props.goals || []).map(g => ({ label: g.name, value: g.id })),
])

const selectedExperiment = computed(() =>
  experiments.value.find(e => e.id === selectedId.value) || null,
)

const selectedVariantOptions = computed(() =>
  (selectedExperiment.value?.variants || []).map(v => ({
    label: v.label || v.key,
    value: v.key,
  })),
)

function statusColor(status: string) {
  if (status === 'running')
    return 'success'
  if (status === 'paused')
    return 'warning'
  if (status === 'completed')
    return 'primary'
  return 'neutral'
}

function statusLabel(status: string) {
  if (status === 'draft')
    return t('experiments.statusDraft')
  if (status === 'running')
    return t('experiments.statusRunning')
  if (status === 'paused')
    return t('experiments.statusPaused')
  if (status === 'completed')
    return t('experiments.statusCompleted')
  return status
}

async function loadExperiments() {
  loading.value = true
  localError.value = ''
  try {
    const q = new URLSearchParams()
    if (props.websiteId)
      q.set('websiteId', props.websiteId)
    if (statusFilter.value && statusFilter.value !== 'all')
      q.set('status', statusFilter.value)
    const qs = q.toString() ? `?${q.toString()}` : ''
    const res = await api<{ experiments: ExperimentRecord[] }>(`/v1/experiments${qs}`)
    experiments.value = res.experiments || []
    if (experiments.value.length) {
      if (!experiments.value.some(e => e.id === selectedId.value))
        selectedId.value = experiments.value[0]!.id
      await loadResults(selectedId.value)
    }
    else {
      selectedId.value = ''
      results.value = null
    }
  }
  catch (e: unknown) {
    localError.value = error.value || (e instanceof Error ? e.message : t('errors.requestFailed'))
  }
  finally {
    loading.value = false
  }
}

async function loadResults(expId: string) {
  if (!expId) {
    results.value = null
    return
  }
  loadingResults.value = true
  try {
    results.value = await api<ExperimentResultsResponse>(`/v1/experiments/${encodeURIComponent(expId)}/results`)
  }
  catch (e: unknown) {
    localError.value = error.value || (e instanceof Error ? e.message : t('errors.requestFailed'))
  }
  finally {
    loadingResults.value = false
  }
}

function selectExperiment(expId: string) {
  selectedId.value = expId
  void loadResults(expId)
}

function openCreate() {
  editingId.value = null
  modalError.value = ''
  formName.value = ''
  formHypothesis.value = ''
  formChannel.value = 'x'
  formStatus.value = 'running'
  formVariants.value = 'control, variant_b'
  formControl.value = 'control'
  formTargetMetric.value = 'conversion'
  formGoalId.value = '__none__'
  formStartDay.value = ''
  formEndDay.value = ''
  formOpen.value = true
}

function openEdit(exp: ExperimentRecord) {
  editingId.value = exp.id
  modalError.value = ''
  formName.value = exp.name
  formHypothesis.value = exp.hypothesis || ''
  formChannel.value = exp.channel || 'x'
  formStatus.value = exp.status
  formVariants.value = exp.variants.map(v => v.key).join(', ')
  formControl.value = exp.controlVariant
  formTargetMetric.value = exp.targetMetric || 'conversion'
  formGoalId.value = exp.goalId || '__none__'
  formStartDay.value = exp.startDay || ''
  formEndDay.value = exp.endDay || ''
  formOpen.value = true
}

async function saveExperiment() {
  const variantsList = formVariants.value.split(',').map(s => s.trim()).filter(Boolean)
  if (!formName.value.trim() || variantsList.length < 2) {
    modalError.value = t('errors.requestFailed')
    return
  }

  saving.value = true
  modalError.value = ''
  error.value = ''
  try {
    const includeGoalId = !(editingId.value && !props.websiteId)
    const payload = {
      name: formName.value.trim(),
      hypothesis: formHypothesis.value.trim() || null,
      channel: formChannel.value.trim() || 'x',
      status: formStatus.value,
      variants: variantsList,
      controlVariant: variantsList.includes(formControl.value.trim()) ? formControl.value.trim() : variantsList[0],
      targetMetric: formTargetMetric.value.trim() || 'conversion',
      ...(includeGoalId ? { goalId: props.websiteId && formGoalId.value !== '__none__' ? formGoalId.value : null } : {}),
      startDay: formStartDay.value.trim() || null,
      endDay: formEndDay.value.trim() || null,
    }

    if (editingId.value) {
      await api(`/v1/experiments/${encodeURIComponent(editingId.value)}`, {
        method: 'PATCH',
        body: payload,
      })
    }
    else {
      const created = await api<{ experiment: ExperimentRecord }>('/v1/experiments', {
        method: 'POST',
        body: {
          ...(props.websiteId ? { websiteId: props.websiteId } : {}),
          ...payload,
        },
      })
      selectedId.value = created.experiment.id
    }
    toast.add({ title: t('experiments.saved'), color: 'success' })
    formOpen.value = false
    await loadExperiments()
  }
  catch (e: unknown) {
    modalError.value = error.value || (e instanceof Error ? e.message : t('errors.requestFailed'))
  }
  finally {
    saving.value = false
  }
}

async function patchStatus(exp: ExperimentRecord, nextStatus: ExperimentRecord['status']) {
  try {
    await api(`/v1/experiments/${encodeURIComponent(exp.id)}`, {
      method: 'PATCH',
      body: { status: nextStatus },
    })
    await loadExperiments()
  }
  catch (e: unknown) {
    localError.value = error.value || (e instanceof Error ? e.message : t('errors.requestFailed'))
  }
}

async function removeExperiment(expId: string) {
  try {
    await api(`/v1/experiments/${encodeURIComponent(expId)}`, { method: 'DELETE' })
    toast.add({ title: t('experiments.deleted'), color: 'neutral' })
    await loadExperiments()
  }
  catch (e: unknown) {
    localError.value = error.value || (e instanceof Error ? e.message : t('errors.requestFailed'))
  }
}

function openMetrics() {
  if (!selectedExperiment.value)
    return
  metricsModalError.value = ''
  metricsVariant.value = selectedExperiment.value.variants[0]?.key || 'control'
  metricsDay.value = new Date().toISOString().slice(0, 10)
  metricsOpen.value = true
}

async function saveMetrics() {
  if (!selectedExperiment.value)
    return
  savingMetrics.value = true
  metricsModalError.value = ''
  error.value = ''
  try {
    await api(`/v1/experiments/${encodeURIComponent(selectedExperiment.value.id)}/metrics`, {
      method: 'POST',
      body: {
        day: metricsDay.value.trim(),
        variant: metricsVariant.value,
        exposures: Number(metricsExposures.value || 0),
        impressions: Number(metricsImpressions.value || 0),
        clicks: Number(metricsClicks.value || 0),
        conversions: Number(metricsConversions.value || 0),
        mode: metricsMode.value,
      },
    })
    toast.add({ title: t('experiments.metricsSaved'), color: 'success' })
    metricsOpen.value = false
    await loadResults(selectedExperiment.value.id)
  }
  catch (e: unknown) {
    metricsModalError.value = error.value || (e instanceof Error ? e.message : t('errors.requestFailed'))
  }
  finally {
    savingMetrics.value = false
  }
}

watch(() => [props.websiteId, statusFilter.value], () => void loadExperiments(), { immediate: true })
</script>

<template>
  <div class="space-y-3">
    <!-- Toolbar -->
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="min-w-0 space-y-0.5">
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="text-xs font-semibold text-highlighted">
            {{ $t('experiments.title') }}
          </h2>
          <USelect v-model="statusFilter" :items="statusFilterItems" size="xs" class="w-32" :aria-label="$t('experiments.status')" />
        </div>
        <p class="min-w-0 break-words text-[11px] text-muted">
          {{ $t('experiments.subtitle') }}
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <UButton
          v-if="canCollect && selectedExperiment"
          size="xs"
          variant="outline"
          color="neutral"
          icon="i-lucide-bar-chart-2"
          @click="openMetrics"
        >
          {{ $t('experiments.recordMetrics') }}
        </UButton>
        <UButton
          v-if="canAdmin"
          size="xs"
          color="primary"
          icon="i-lucide-plus"
          @click="openCreate"
        >
          {{ $t('experiments.create') }}
        </UButton>
      </div>
    </div>

    <UAlert v-if="localError" color="error" variant="subtle" :title="localError" />

    <div v-if="loading && !experiments.length" class="py-12 text-center text-xs text-muted">
      {{ $t('app.loading') }}
    </div>

    <div v-else-if="experiments.length" class="grid gap-3 lg:grid-cols-[20rem_1fr]">
      <!-- Experiment List -->
      <div class="min-w-0 divide-y divide-default rounded-lg border border-default bg-default">
        <div
          v-for="exp in experiments"
          :key="exp.id"
          tabindex="0"
          role="button"
          class="cursor-pointer px-3 py-2.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--family-focus)]"
          :class="selectedId === exp.id ? 'bg-[var(--brand-wash)]/55' : 'hover:bg-elevated'"
          @click="selectExperiment(exp.id)"
          @keydown.enter.space.prevent="selectExperiment(exp.id)"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="truncate text-[13px] font-semibold text-highlighted">
                {{ exp.name }}
              </div>
              <div class="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                <span class="font-mono-tight">{{ exp.channel }}</span>
                <span>·</span>
                <span>{{ exp.variants.length }} variants</span>
              </div>
            </div>
            <UBadge size="xs" variant="subtle" :color="statusColor(exp.status)" class="shrink-0">
              {{ statusLabel(exp.status) }}
            </UBadge>
          </div>
          <p v-if="exp.hypothesis" class="mt-1 line-clamp-2 text-[11px] text-muted">
            {{ exp.hypothesis }}
          </p>
        </div>
      </div>

      <!-- Experiment Detail & Variant Comparison -->
      <section v-if="selectedExperiment" class="min-w-0 rounded-lg border border-default bg-default">
        <header class="flex flex-wrap items-center justify-between gap-2 border-b border-default px-3 py-2">
          <div class="min-w-0 max-w-full">
            <div class="flex min-w-0 items-center gap-2">
              <h3 class="truncate text-sm font-semibold text-highlighted">
                {{ selectedExperiment.name }}
              </h3>
              <UBadge size="xs" variant="subtle" :color="statusColor(selectedExperiment.status)" class="shrink-0">
                {{ statusLabel(selectedExperiment.status) }}
              </UBadge>
            </div>
            <p v-if="selectedExperiment.hypothesis" class="mt-0.5 break-words text-[11px] text-muted">
              {{ selectedExperiment.hypothesis }}
            </p>
          </div>

          <div v-if="canAdmin" class="flex flex-wrap items-center gap-1">
            <UButton
              v-if="selectedExperiment.status !== 'running'"
              size="xs"
              variant="soft"
              color="success"
              @click="patchStatus(selectedExperiment, 'running')"
            >
              {{ $t('experiments.start') }}
            </UButton>
            <UButton
              v-if="selectedExperiment.status === 'running'"
              size="xs"
              variant="soft"
              color="warning"
              @click="patchStatus(selectedExperiment, 'paused')"
            >
              {{ $t('experiments.pause') }}
            </UButton>
            <UButton
              v-if="selectedExperiment.status !== 'completed'"
              size="xs"
              variant="soft"
              color="neutral"
              @click="patchStatus(selectedExperiment, 'completed')"
            >
              {{ $t('experiments.complete') }}
            </UButton>
            <UButton
              size="xs"
              square
              variant="ghost"
              color="neutral"
              icon="i-lucide-pencil"
              :aria-label="$t('experiments.edit')"
              :title="$t('experiments.edit')"
              @click="openEdit(selectedExperiment)"
            />
            <UButton
              size="xs"
              square
              variant="ghost"
              color="error"
              icon="i-lucide-trash-2"
              :aria-label="$t('experiments.delete')"
              :title="$t('experiments.delete')"
              @click="removeExperiment(selectedExperiment.id)"
            />
          </div>
        </header>

        <div v-if="loadingResults && !results" class="py-10 text-center text-xs text-muted">
          {{ $t('app.loading') }}
        </div>
        <div v-else-if="results" class="overflow-x-auto">
          <table class="dt">
            <thead>
              <tr>
                <th>{{ $t('experiments.variant') }}</th>
                <th>{{ $t('experiments.exposures') }}</th>
                <th>{{ $t('experiments.impressions') }}</th>
                <th>{{ $t('experiments.clicks') }}</th>
                <th>{{ $t('experiments.conversions') }}</th>
                <th>{{ $t('experiments.ctr') }}</th>
                <th>{{ $t('experiments.convRate') }}</th>
                <th>{{ $t('experiments.lift') }}</th>
                <th>{{ $t('experiments.pValue') }}</th>
                <th>{{ $t('experiments.significance') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="v in results.variants" :key="v.key">
                <td>
                  <div class="flex items-center gap-1.5">
                    <span class="font-medium text-highlighted">{{ v.label || v.key }}</span>
                    <UBadge v-if="v.isControl" size="xs" variant="subtle" color="neutral">
                      {{ $t('experiments.controlBadge') }}
                    </UBadge>
                  </div>
                </td>
                <td class="num">
                  {{ formatNum(v.exposures) }}
                </td>
                <td class="num">
                  {{ formatNum(v.impressions) }}
                </td>
                <td class="num">
                  {{ formatNum(v.clicks) }}
                </td>
                <td class="num font-semibold text-highlighted">
                  {{ formatNum(v.conversions) }}
                </td>
                <td class="num">
                  {{ formatPctRate(v.ctr, 1) }}
                </td>
                <td class="num font-semibold text-highlighted">
                  {{ formatPctRate(v.conversionRate, 2) }}
                </td>
                <td class="num">
                  <span v-if="v.isControl" class="text-muted">0%</span>
                  <span
                    v-else
                    :class="(v.liftPct ?? 0) > 0 ? 'text-[var(--pulse-up)] font-medium' : (v.liftPct ?? 0) < 0 ? 'text-[var(--pulse-down)] font-medium' : 'text-muted'"
                  >
                    {{ formatDelta(v.liftPct) }}
                  </span>
                </td>
                <td class="num text-muted">
                  {{ v.isControl ? '—' : formatPValue(v.pValue) }}
                </td>
                <td>
                  <span v-if="v.isControl" class="text-xs text-muted">—</span>
                  <div v-else class="flex items-center justify-end gap-1">
                    <UBadge
                      size="xs"
                      variant="subtle"
                      :color="v.significant95 ? 'success' : 'neutral'"
                    >
                      {{ v.significant95 ? $t('experiments.significant95') : $t('experiments.notSignificant') }}
                    </UBadge>
                    <UBadge v-if="v.lowSample" size="xs" variant="subtle" color="warning">
                      {{ $t('experiments.lowSample') }}
                    </UBadge>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <div v-else class="rounded-lg border border-default bg-default px-4 py-12 text-center text-xs text-muted">
      {{ $t('experiments.empty') }}
    </div>

    <!-- Create / Edit Experiment Modal -->
    <UModal
      v-model:open="formOpen"
      :title="editingId ? $t('experiments.edit') : $t('experiments.create')"
    >
      <template #body>
        <form id="pulse-exp-form" class="space-y-3" @submit.prevent="saveExperiment">
          <UAlert v-if="modalError" color="error" variant="subtle" :title="modalError" />
          <UFormField :label="$t('experiments.name')" required>
            <UInput v-model="formName" :placeholder="$t('experiments.namePlaceholder')" class="w-full" />
          </UFormField>
          <UFormField :label="$t('experiments.hypothesis')">
            <UInput v-model="formHypothesis" :placeholder="$t('experiments.hypothesisPlaceholder')" class="w-full" />
          </UFormField>
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="$t('experiments.channel')">
              <UInput v-model="formChannel" placeholder="x" class="w-full font-mono-tight" />
            </UFormField>
            <UFormField :label="$t('experiments.status')">
              <USelect v-model="formStatus" :items="statusOptions" class="w-full" />
            </UFormField>
          </div>
          <UFormField :label="$t('experiments.variants')" required>
            <UInput v-model="formVariants" :placeholder="$t('experiments.variantsPlaceholder')" class="w-full font-mono-tight" />
          </UFormField>
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="$t('experiments.controlVariant')">
              <UInput v-model="formControl" placeholder="control" class="w-full font-mono-tight" />
            </UFormField>
            <UFormField :label="$t('experiments.targetMetric')">
              <UInput v-model="formTargetMetric" placeholder="conversion" class="w-full font-mono-tight" />
            </UFormField>
          </div>
          <UFormField v-if="websiteId && goals?.length" :label="$t('experiments.goalOptional')">
            <USelect v-model="formGoalId" :items="goalOptions" class="w-full" />
          </UFormField>
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="$t('experiments.startDay')">
              <UInput v-model="formStartDay" placeholder="YYYY-MM-DD" class="w-full font-mono-tight" />
            </UFormField>
            <UFormField :label="$t('experiments.endDay')">
              <UInput v-model="formEndDay" placeholder="YYYY-MM-DD" class="w-full font-mono-tight" />
            </UFormField>
          </div>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" @click="formOpen = false">
            {{ $t('dashboard.cancel') }}
          </UButton>
          <UButton type="submit" form="pulse-exp-form" color="primary" :loading="saving">
            {{ $t('goals.save') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <!-- Record Variant Metrics Modal -->
    <UModal v-model:open="metricsOpen" :title="$t('experiments.recordMetrics')">
      <template #body>
        <form id="pulse-exp-metrics-form" class="space-y-3" @submit.prevent="saveMetrics">
          <UAlert v-if="metricsModalError" color="error" variant="subtle" :title="metricsModalError" />
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="$t('experiments.day')" required>
              <UInput v-model="metricsDay" placeholder="YYYY-MM-DD" class="w-full font-mono-tight" />
            </UFormField>
            <UFormField :label="$t('experiments.variant')" required>
              <USelect v-model="metricsVariant" :items="selectedVariantOptions" class="w-full" />
            </UFormField>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="$t('experiments.exposures')">
              <UInput v-model.number="metricsExposures" type="number" min="0" class="w-full num" />
            </UFormField>
            <UFormField :label="$t('experiments.impressions')">
              <UInput v-model.number="metricsImpressions" type="number" min="0" class="w-full num" />
            </UFormField>
            <UFormField :label="$t('experiments.clicks')">
              <UInput v-model.number="metricsClicks" type="number" min="0" class="w-full num" />
            </UFormField>
            <UFormField :label="$t('experiments.conversions')">
              <UInput v-model.number="metricsConversions" type="number" min="0" class="w-full num" />
            </UFormField>
          </div>
          <div class="flex gap-2">
            <button
              type="button"
              class="family-action cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
              :class="metricsMode === 'replace' ? 'bg-[var(--brand-wash)] text-[var(--brand)]' : 'text-muted hover:text-highlighted'"
              @click="metricsMode = 'replace'"
            >
              {{ $t('experiments.modeReplace') }}
            </button>
            <button
              type="button"
              class="family-action cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
              :class="metricsMode === 'increment' ? 'bg-[var(--brand-wash)] text-[var(--brand)]' : 'text-muted hover:text-highlighted'"
              @click="metricsMode = 'increment'"
            >
              {{ $t('experiments.modeIncrement') }}
            </button>
          </div>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" @click="metricsOpen = false">
            {{ $t('dashboard.cancel') }}
          </UButton>
          <UButton type="submit" form="pulse-exp-metrics-form" color="primary" :loading="savingMetrics">
            {{ $t('goals.save') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
