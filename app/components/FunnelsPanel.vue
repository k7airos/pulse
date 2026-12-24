<script setup lang="ts">
export interface FunnelStepResult {
  type: 'path' | 'event'
  value: string
  visitors: number
  fromPrevious: number
  fromFirst: number
}
export interface FunnelGroupResult {
  key: string
  truncated: boolean
  steps: FunnelStepResult[]
}
export interface FunnelRow {
  id: string
  name: string
  windowMinutes: number
  steps?: Array<{ type: 'path' | 'event', value: string }>
  result: { truncated: boolean, steps: FunnelStepResult[], groups?: FunnelGroupResult[] }
}

const props = withDefaults(defineProps<{
  funnels: FunnelRow[]
  readonly?: boolean
  groupBy?: string
}>(), {
  groupBy: '',
})

const emit = defineEmits<{
  'create': [funnel: { name: string, steps: Array<{ type: 'path' | 'event', value: string }>, windowMinutes: number }]
  'update': [id: string, funnel: { name: string, steps: Array<{ type: 'path' | 'event', value: string }>, windowMinutes: number }]
  'remove': [id: string]
  'update:groupBy': [value: string]
}>()

const { t } = useI18n()
const { formatNum } = useFormat()
const { dimLabel, valueLabel, mono } = useDim()
const { armed, confirm } = useConfirmClick()

const open = ref(false)
const editingId = ref<string | null>(null)
const name = ref('')
const windowMinutes = ref(1440)
const steps = ref<Array<{ type: 'path' | 'event', value: string }>>([
  { type: 'path', value: '' },
  { type: 'event', value: '' },
])

const groupByModel = computed({
  get: () => props.groupBy || '__none__',
  set: (v: string) => emit('update:groupBy', v === '__none__' ? '' : v),
})

const groupByItems = computed(() => [
  { label: t('funnels.groupNone'), value: '__none__' },
  { label: t('funnels.groupChannel'), value: 'channel' },
  { label: t('funnels.groupUtmSource'), value: 'utm_source' },
  { label: t('funnels.groupDevice'), value: 'device' },
  { label: t('funnels.groupCountry'), value: 'country' },
  { label: t('funnels.groupExperiment'), value: 'experiment' },
])

const groupLabel = computed(() => props.groupBy === 'experiment' ? t('funnels.groupExperiment') : dimLabel(props.groupBy))

const typeItems = computed(() => [
  { label: t('goals.typePath'), value: 'path' as const },
  { label: t('goals.typeEvent'), value: 'event' as const },
])
const windowItems = computed(() => {
  const base = [
    { label: t('funnels.win30m'), value: 30 },
    { label: t('funnels.win1d'), value: 1440 },
    { label: t('funnels.win7d'), value: 10080 },
  ]
  if (!base.some(b => b.value === windowMinutes.value))
    base.push({ label: `${windowMinutes.value} ${t('funnels.minutes')}`, value: windowMinutes.value })
  return base
})

const valid = computed(() =>
  !!name.value.trim()
  && steps.value.length >= 2
  && steps.value.every(s => s.value.trim() && (s.type === 'event' || s.value.trim().startsWith('/'))),
)

function openCreate() {
  editingId.value = null
  name.value = ''
  windowMinutes.value = 1440
  steps.value = [{ type: 'path', value: '' }, { type: 'event', value: '' }]
  open.value = true
}

function openEdit(f: FunnelRow) {
  editingId.value = f.id
  name.value = f.name
  windowMinutes.value = f.windowMinutes
  const srcSteps = f.steps?.length
    ? f.steps
    : f.result.steps.map(s => ({ type: s.type, value: s.value }))
  steps.value = srcSteps.map(s => ({ type: s.type, value: s.value }))
  open.value = true
}

function addStep() {
  if (steps.value.length < 8)
    steps.value.push({ type: 'path', value: '' })
}
function removeStep(i: number) {
  if (steps.value.length > 2)
    steps.value.splice(i, 1)
}
function submit() {
  if (!valid.value)
    return
  const payload = {
    name: name.value.trim(),
    steps: steps.value.map(s => ({ type: s.type, value: s.value.trim() })),
    windowMinutes: windowMinutes.value,
  }
  if (editingId.value)
    emit('update', editingId.value, payload)
  else
    emit('create', payload)
  open.value = false
  editingId.value = null
  name.value = ''
  steps.value = [{ type: 'path', value: '' }, { type: 'event', value: '' }]
}

function pct(r: number) {
  if (!Number.isFinite(r))
    return '0%'
  return `${Math.round(r * 1000) / 10}%`
}
</script>

<template>
  <section class="min-w-0 rounded-lg border border-default bg-default">
    <header class="flex min-h-10 flex-wrap items-center justify-between gap-2 border-b border-default px-3 py-2">
      <div class="min-w-[11rem] flex-1">
        <div class="flex items-center gap-1.5">
          <h2 class="text-xs font-semibold text-highlighted">
            {{ $t('funnels.title') }}
          </h2>
          <MetricHelp :title="$t('funnels.helpTitle')" :text="$t('funnels.helpText')" />
        </div>
        <p class="mt-0.5 text-[11px] leading-snug text-muted">
          {{ $t('funnels.subtitle') }}
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        <USelect
          v-model="groupByModel"
          :items="groupByItems"
          size="xs"
          class="w-32"
          :aria-label="$t('funnels.groupBy')"
        />
        <UButton v-if="!readonly" size="xs" variant="soft" color="neutral" icon="i-lucide-plus" @click="openCreate">
          {{ $t('funnels.add') }}
        </UButton>
      </div>
    </header>

    <div v-if="funnels.length" class="divide-y divide-default">
      <article v-for="f in funnels" :key="f.id" class="group px-3 py-2.5">
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1">
            <h3 class="min-w-0 break-words text-[13px] font-medium text-highlighted">
              {{ f.name }}
              <span class="ml-1 text-[11px] font-normal text-muted">· {{ $t('funnels.within', { n: f.windowMinutes >= 1440 ? `${f.windowMinutes / 1440} ${$t('funnels.days')}` : `${f.windowMinutes} ${$t('funnels.minutes')}` }) }}</span>
            </h3>
            <span
              v-if="f.result.steps.length >= 2"
              class="num inline-flex shrink-0 items-center rounded-full bg-[var(--brand-wash)] px-2 py-0.5 text-[11px] font-medium text-[var(--brand)]"
            >
              {{ $t('funnels.overallRate', { rate: pct(f.result.steps[f.result.steps.length - 1]!.fromFirst) }) }}
            </span>
          </div>
          <div v-if="!readonly" class="flex shrink-0 items-center gap-0.5" :class="armed === f.id ? '' : 'sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100'">
            <UButton
              size="xs"
              square
              variant="ghost"
              color="neutral"
              icon="i-lucide-pencil"
              :aria-label="$t('funnels.edit')"
              :title="$t('funnels.edit')"
              @click="openEdit(f)"
            />
            <UButton
              size="xs"
              :square="armed !== f.id"
              :variant="armed === f.id ? 'solid' : 'ghost'"
              color="error"
              icon="i-lucide-trash-2"
              :aria-label="armed === f.id ? $t('insights.removeConfirm') : $t('goals.remove')"
              :title="$t('goals.remove')"
              @click="confirm(f.id, () => emit('remove', f.id))"
            >
              <template v-if="armed === f.id">
                {{ $t('insights.removeConfirm') }}
              </template>
            </UButton>
          </div>
        </div>
        <div class="mb-1 flex items-center justify-end gap-1.5 px-2 text-[10px] font-medium text-muted sm:gap-2">
          <span class="w-16 shrink-0 text-right sm:w-20">{{ $t('funnels.colVisitors') }}</span>
          <span class="w-11 shrink-0 text-right sm:w-12">{{ $t('funnels.colFromFirst') }}</span>
          <span class="w-14 shrink-0 text-right sm:w-16">{{ $t('funnels.colDropoff') }}</span>
        </div>
        <ol class="space-y-1">
          <li v-for="(s, i) in f.result.steps" :key="i" class="relative flex h-7 items-center gap-1.5 overflow-hidden rounded px-2 text-[13px] sm:gap-2">
            <span
              class="absolute inset-y-0 left-0 rounded bg-[var(--brand-wash)]"
              :style="{ width: `${Math.max(s.fromFirst * 100, s.visitors ? 1.5 : 0)}%` }"
              aria-hidden="true"
            />
            <span class="num relative grid size-4 shrink-0 place-items-center rounded-full bg-default text-[10px] font-bold text-muted">{{ i + 1 }}</span>
            <span class="font-mono-tight relative min-w-0 flex-1 truncate text-highlighted" :title="`${s.type === 'event' ? '⚡' : '↗'} ${s.value}`">{{ s.type === 'event' ? '⚡' : '↗' }} {{ s.value }}</span>
            <span class="num relative w-16 shrink-0 truncate text-right text-xs font-semibold text-highlighted sm:w-20">
              {{ $t('funnels.visitorsUnit', { n: formatNum(s.visitors) }) }}
            </span>
            <template v-if="i === 0">
              <span class="num relative w-[6.625rem] shrink-0 text-right text-[11px] text-muted sm:w-[7.5rem]">
                {{ $t('funnels.stepStart') }}
              </span>
            </template>
            <template v-else>
              <span
                class="num relative w-11 shrink-0 text-right text-[11px] text-muted sm:w-12"
                :title="$t('funnels.fromFirstLabel', { rate: pct(s.fromFirst) })"
              >
                {{ pct(s.fromFirst) }}
              </span>
              <span
                class="num relative w-14 shrink-0 text-right text-[11px] text-[var(--pulse-down)] sm:w-16"
                :title="$t('funnels.dropoffLabel', { rate: pct(1 - s.fromPrevious) })"
              >
                −{{ pct(1 - s.fromPrevious) }}
              </span>
            </template>
          </li>
        </ol>

        <div v-if="groupBy && f.result.groups?.length" class="mt-2.5 space-y-1.5 rounded-md border border-default bg-elevated/50 p-2">
          <div class="text-[11px] font-semibold text-muted">
            {{ $t('funnels.segments') }} ({{ groupLabel }})
          </div>
          <div class="overflow-x-auto">
            <table class="dt">
              <thead>
                <tr>
                  <th>{{ groupLabel }}</th>
                  <th v-for="(s, si) in f.result.steps" :key="si">
                    #{{ si + 1 }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="g in f.result.groups.slice(0, 8)" :key="g.key">
                  <td class="text-highlighted" :class="mono(groupBy) ? 'font-mono-tight' : ''">
                    {{ g.key ? valueLabel(groupBy, g.key) : '—' }}
                  </td>
                  <td v-for="(gs, gsi) in g.steps" :key="gsi" class="num text-muted">
                    {{ formatNum(gs.visitors) }} ({{ pct(gs.fromFirst) }})
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <p v-if="f.result.truncated" class="mt-1 text-[11px] text-muted">
          {{ $t('funnels.truncated') }}
        </p>
      </article>
    </div>
    <p v-else class="px-3 py-6 text-center text-xs text-muted">
      {{ readonly ? $t('funnels.empty') : $t('funnels.emptyHint') }}
    </p>

    <UModal
      v-model:open="open"
      :title="editingId ? $t('funnels.editTitle') : $t('funnels.createTitle')"
      :description="editingId ? $t('funnels.editDesc') : $t('funnels.createDesc')"
    >
      <template #body>
        <form class="space-y-3" @submit.prevent="submit">
          <UFormField :label="$t('goals.name')" required>
            <UInput v-model="name" class="w-full" :placeholder="$t('funnels.namePlaceholder')" autofocus />
          </UFormField>
          <UFormField :label="$t('funnels.steps')" required>
            <div class="space-y-1.5">
              <div v-for="(s, i) in steps" :key="i" class="grid grid-cols-[1.25rem_6.5rem_minmax(0,1fr)_auto] items-center gap-1.5 sm:grid-cols-[1.25rem_7rem_minmax(0,1fr)_auto]">
                <span class="num text-center text-[11px] font-bold text-muted">{{ i + 1 }}</span>
                <USelect v-model="s.type" size="sm" :items="typeItems" class="w-full min-w-0" />
                <UInput v-model="s.value" size="sm" :placeholder="s.type === 'event' ? 'signup' : $t('goals.pathPlaceholder')" class="font-mono-tight w-full min-w-0" />
                <UButton
                  size="sm"
                  square
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-x"
                  :disabled="steps.length <= 2"
                  :aria-label="$t('goals.remove')"
                  :title="$t('goals.remove')"
                  @click="removeStep(i)"
                />
              </div>
              <UButton size="xs" variant="soft" color="neutral" icon="i-lucide-plus" :disabled="steps.length >= 8" @click="addStep">
                {{ $t('funnels.addStep') }}
              </UButton>
            </div>
          </UFormField>
          <UFormField :label="$t('funnels.window')">
            <USelect v-model="windowMinutes" :items="windowItems" class="w-48" />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" @click="open = false">
            {{ $t('dashboard.cancel') }}
          </UButton>
          <UButton color="primary" :disabled="!valid" @click="submit">
            {{ $t('goals.save') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </section>
</template>
