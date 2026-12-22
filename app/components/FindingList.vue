<script setup lang="ts">
import type { Finding } from '~~/server/utils/store/insights'

type Candidate = { type: 'path' | 'event', value: string, visitors: number }

defineProps<{
  findings: Finding[]
  /** Say which part of the diagnosis each finding belongs to. */
  showArea?: boolean
  canLog?: boolean
  canSetGoal?: boolean
}>()
const emit = defineEmits<{
  log: [finding: Finding]
  copy: [finding: Finding]
  goal: [goal: Candidate]
  days: [days: number]
  connect: []
}>()

const { t } = useI18n()
const bars = (f: Finding) => evidenceBars(f, t)
</script>

<template>
  <ol class="divide-y divide-default overflow-hidden rounded-lg border border-default bg-default">
    <li
      v-for="(f, i) in findings"
      :key="f.id"
      class="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3 gap-y-3 px-3 py-4 sm:px-4 md:grid-cols-[1.5rem_minmax(0,1fr)_21rem] md:gap-x-6"
    >
      <span class="num text-lg leading-6 text-muted" aria-hidden="true">{{ i + 1 }}</span>
      <div class="min-w-0">
        <h3 class="text-[15px] font-semibold leading-6 text-highlighted">
          {{ f.title }}
        </h3>
        <p class="mt-1 max-w-[68ch] text-[13px] leading-relaxed">
          {{ f.action }}
        </p>
        <div v-if="f.kind === 'no_goal' && canSetGoal && (f.data.candidates as Candidate[]).length" class="mt-2.5 flex flex-wrap gap-1.5">
          <UButton v-for="c in (f.data.candidates as Candidate[])" :key="`${c.type}:${c.value}`" size="xs" variant="soft" @click="emit('goal', c)">
            {{ $t('insights.setGoal', { value: c.value, n: c.visitors }, c.visitors) }}
          </UButton>
        </div>
        <div class="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-muted">
          <span v-if="f.impact" class="num font-medium text-highlighted">{{ $t('insights.impact', f.impact) }}</span>
          <span v-if="f.confidence === 'medium'" class="inline-flex items-center gap-1">
            <UIcon name="i-lucide-search" class="size-3" />{{ $t('insights.lead') }}
          </span>
          <span v-if="showArea && f.area !== 'data'">{{ $t(`insights.area.${f.area}`) }}</span>
          <span class="-ml-2 flex items-center gap-0.5">
            <UButton v-if="f.kind === 'no_data'" size="xs" variant="ghost" @click="emit('connect')">
              {{ $t('insights.goConnect') }}
            </UButton>
            <UButton v-else-if="f.kind === 'low_sample'" size="xs" variant="ghost" color="neutral" @click="emit('days', 90)">
              {{ $t('insights.see90') }}
            </UButton>
            <UButton v-else-if="canLog && f.area !== 'data'" size="xs" variant="ghost" color="neutral" icon="i-lucide-pencil-line" @click="emit('log', f)">
              {{ $t('insights.log') }}
            </UButton>
            <UButton v-if="f.kind !== 'no_data'" size="xs" variant="ghost" color="neutral" icon="i-lucide-copy" @click="emit('copy', f)">
              {{ $t('insights.copyOne') }}
            </UButton>
          </span>
        </div>
      </div>
      <div class="col-start-2 min-w-0 md:col-start-3">
        <MiniBars v-if="bars(f)" v-bind="bars(f)!" />
        <p class="text-[11px] leading-relaxed text-muted" :class="bars(f) ? 'mt-2' : ''">
          {{ f.evidence }}
        </p>
      </div>
    </li>
  </ol>
</template>
