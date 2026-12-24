<script setup lang="ts">
export interface GoalRow {
  id: string
  name: string
  type: 'path' | 'event'
  value: string
  conversions: number
  visitors: number
  rate: number
}

defineProps<{ goals: GoalRow[], totalVisitors?: number, readonly?: boolean }>()
const emit = defineEmits<{
  create: [goal: { name: string, type: 'path' | 'event', value: string }]
  remove: [id: string]
}>()

const { t } = useI18n()
const { formatNum } = useFormat()
const { armed, confirm } = useConfirmClick()

const adding = ref(false)
const name = ref('')
const type = ref<'path' | 'event'>('event')
const value = ref('')

const typeItems = computed(() => [
  { label: t('goals.typeEvent'), value: 'event' as const },
  { label: t('goals.typePath'), value: 'path' as const },
])
const valid = computed(() => !!name.value.trim() && !!value.value.trim() && (type.value === 'event' || value.value.trim().startsWith('/')))

function submit() {
  if (!valid.value)
    return
  emit('create', { name: name.value.trim(), type: type.value, value: value.value.trim() })
  name.value = ''
  value.value = ''
  adding.value = false
}

function pct(r: number) {
  if (!Number.isFinite(r))
    return '0%'
  return `${(Math.round(r * 1000) / 10).toString()}%`
}
</script>

<template>
  <section class="min-w-0 rounded-lg border border-default bg-default">
    <header class="flex min-h-10 flex-wrap items-center justify-between gap-2 border-b border-default px-3 py-2">
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5">
          <h2 class="text-xs font-semibold text-highlighted">
            {{ $t('goals.title') }}
          </h2>
          <MetricHelp :title="$t('goals.helpTitle')" :text="$t('goals.helpText')" />
        </div>
        <p class="mt-0.5 text-[11px] leading-snug text-muted">
          {{ $t('goals.subtitle') }}
        </p>
      </div>
      <UButton v-if="!readonly" size="xs" variant="soft" color="neutral" icon="i-lucide-plus" class="shrink-0" @click="adding = !adding">
        {{ $t('goals.add') }}
      </UButton>
    </header>

    <form v-if="adding" class="grid gap-2 border-b border-default bg-elevated/50 p-3 sm:grid-cols-[minmax(0,1fr)_8rem_minmax(0,1fr)_auto]" @submit.prevent="submit">
      <UInput v-model="name" size="sm" :placeholder="$t('goals.namePlaceholder')" :aria-label="$t('goals.name')" class="w-full min-w-0" />
      <USelect v-model="type" size="sm" :items="typeItems" :aria-label="$t('goals.type')" class="w-full min-w-0" />
      <UInput
        v-model="value"
        size="sm"
        :placeholder="type === 'event' ? 'signup' : $t('goals.pathPlaceholder')"
        :aria-label="$t('goals.value')"
        class="font-mono-tight w-full min-w-0"
      />
      <UButton type="submit" size="sm" color="primary" :disabled="!valid">
        {{ $t('goals.save') }}
      </UButton>
    </form>

    <ul v-if="goals.length" class="divide-y divide-default">
      <li v-for="g in goals" :key="g.id" class="group relative px-3 py-2">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <div class="min-w-0 max-w-full">
            <span class="break-all text-[13px] font-medium text-highlighted">{{ g.name }}</span>
            <span class="font-mono-tight ml-2 break-all text-[11px] text-muted">{{ g.type === 'event' ? '⚡' : '↗' }} {{ g.value }}</span>
          </div>
          <div class="ml-auto flex max-w-full flex-wrap items-baseline justify-end gap-x-2.5 gap-y-0.5">
            <span class="num text-[11px] text-muted">
              <template v-if="totalVisitors && totalVisitors > 0">
                {{ $t('goals.rateOfSite', { visitors: formatNum(g.visitors), total: formatNum(totalVisitors) }) }}
              </template>
              <template v-else>
                {{ formatNum(g.visitors) }} {{ $t('metric.visitors') }}
              </template>
              <span class="opacity-75"> · {{ $t('goals.triggersCount', { n: formatNum(g.conversions) }) }}</span>
            </span>
            <span class="num text-sm font-semibold text-highlighted">{{ pct(g.rate) }}</span>
            <UButton
              v-if="!readonly"
              size="xs"
              :square="armed !== g.id"
              :variant="armed === g.id ? 'solid' : 'ghost'"
              color="error"
              icon="i-lucide-trash-2"
              :aria-label="armed === g.id ? $t('insights.removeConfirm') : $t('goals.remove')"
              :title="$t('goals.remove')"
              :class="armed === g.id ? '' : 'sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100'"
              @click="confirm(g.id, () => emit('remove', g.id))"
            >
              <template v-if="armed === g.id">
                {{ $t('insights.removeConfirm') }}
              </template>
            </UButton>
          </div>
        </div>
        <div class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-elevated">
          <div class="h-full rounded-full bg-[var(--brand)]" :style="{ width: `${Math.min(g.rate, 1) * 100}%` }" />
        </div>
      </li>
    </ul>
    <p v-else class="px-3 py-6 text-center text-xs text-muted">
      {{ readonly ? $t('goals.empty') : $t('goals.emptyHint') }}
    </p>
  </section>
</template>
