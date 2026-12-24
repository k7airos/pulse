<script setup lang="ts">
import type { Dim } from '~/composables/useDim'

export interface BreakdownRow {
  x: string
  count: number
  visitors: number
}

const props = defineProps<{
  tabs: Dim[]
  /** Rows the report already returned, keyed by dimension. */
  seed: Partial<Record<Dim, BreakdownRow[]>>
  /** Fetch rows for one dimension under the current range/filters. */
  load: (by: Dim) => Promise<BreakdownRow[]>
  /** Bumps whenever range/filters change so cached tabs are dropped. */
  version: number
  /** Active filters, used to mark rows that are already applied. */
  active?: Partial<Record<string, string>>
  /** Shown instead of "no data" when there are no rows. */
  empty?: string
}>()
const emit = defineEmits<{ pick: [by: Dim, value: string] }>()

const { t } = useI18n()
const { formatNum } = useFormat()
const { dimLabel, valueLabel, mono } = useDim()

const current = ref<Dim>(props.tabs[0]!)
const cache = ref<Partial<Record<Dim, BreakdownRow[]>>>({})
const loading = ref(false)
const failed = ref(false)

async function ensure(by: Dim) {
  if (cache.value[by]) {
    loading.value = false
    return
  }
  const version = props.version
  const stale = () => version !== props.version || by !== current.value
  loading.value = true
  failed.value = false
  try {
    const rows = await props.load(by)
    // The period or a filter changed meanwhile: these rows answer an old question.
    if (version === props.version)
      cache.value = { ...cache.value, [by]: rows }
  }
  catch {
    if (!stale())
      failed.value = true
  }
  finally {
    if (!stale())
      loading.value = false
  }
}

watch(() => [props.version, props.seed], () => {
  cache.value = { ...props.seed }
  void ensure(current.value)
}, { immediate: true })

watch(current, by => void ensure(by))

const rows = computed(() => cache.value[current.value] || [])
const max = computed(() => Math.max(...rows.value.map(r => r.count), 1))
const countLabel = computed(() => current.value === 'event' ? t('site.count') : t('site.pv'))
</script>

<template>
  <section class="flex min-w-0 flex-col rounded-lg border border-default bg-default" :class="tabs.length > 1 ? 'min-h-[15rem]' : 'lg:min-h-[15rem]'">
    <header class="flex min-h-10 items-center justify-between gap-2 border-b border-default px-2 py-1.5">
      <h2 v-if="tabs.length === 1" class="px-1 text-xs font-semibold text-highlighted">
        {{ dimLabel(current) }}
      </h2>
      <div v-else class="flex flex-wrap gap-0.5" role="tablist">
        <button
          v-for="tab in tabs"
          :key="tab"
          type="button"
          role="tab"
          :aria-selected="current === tab"
          class="family-action cursor-pointer rounded-md px-2 py-0.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
          :class="current === tab ? 'bg-[var(--brand-wash)] text-[var(--brand)]' : 'text-muted hover:text-highlighted'"
          @click="current = tab"
        >
          {{ dimLabel(tab) }}
        </button>
      </div>
      <div class="flex shrink-0 gap-4 pr-1 text-[11px] font-semibold text-muted">
        <span>{{ countLabel }}</span>
        <span class="w-10 text-right">{{ $t('site.visitors') }}</span>
      </div>
    </header>

    <ul v-if="rows.length" class="py-1">
      <li v-for="r in rows" :key="r.x">
        <button
          type="button"
          class="relative flex h-7 w-full cursor-pointer items-center gap-3 px-3 text-left text-[13px] hover:bg-elevated focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
          :aria-pressed="active?.[current] === r.x"
          :title="active?.[current] === r.x ? $t('filters.remove') : $t('site.filterBy', { value: valueLabel(current, r.x) })"
          @click="emit('pick', current, r.x)"
        >
          <span
            class="absolute inset-y-0.5 left-1 rounded bg-[var(--brand-wash)]"
            :style="{ width: `calc(${(r.count / max) * 100}% - 0.5rem)` }"
            aria-hidden="true"
          />
          <span
            class="relative min-w-0 flex-1 truncate text-highlighted"
            :class="[mono(current) ? 'font-mono-tight' : '', active?.[current] === r.x ? 'font-semibold text-[var(--brand)]' : '']"
          >{{ valueLabel(current, r.x) }}</span>
          <span class="num relative font-medium text-highlighted">{{ formatNum(r.count) }}</span>
          <span class="num relative w-10 text-right text-muted">{{ formatNum(r.visitors) }}</span>
        </button>
      </li>
    </ul>
    <p v-else-if="loading" class="px-3 py-8 text-center text-xs text-muted">
      {{ $t('app.loading') }}
    </p>
    <p v-else-if="failed" class="px-3 py-8 text-center text-xs text-[var(--pulse-down)]">
      {{ $t('errors.requestFailed') }}
    </p>
    <p v-else class="px-3 py-8 text-center text-xs text-muted">
      {{ empty || $t('site.noData') }}
    </p>
  </section>
</template>
