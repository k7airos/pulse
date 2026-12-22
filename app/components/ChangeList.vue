<script setup lang="ts">
import type { listChanges } from '~~/server/utils/store/changes'

type Row = ReturnType<typeof listChanges>['changes'][number]

defineProps<{ changes: Row[], hasGoal: boolean, canDelete?: boolean }>()
const emit = defineEmits<{ remove: [id: string] }>()

const { t } = useI18n()

const RESULT = {
  up: { icon: 'i-lucide-arrow-up', tone: 'text-[var(--pulse-up)]' },
  down: { icon: 'i-lucide-arrow-down', tone: 'text-[var(--pulse-down)]' },
  same: { icon: 'i-lucide-minus', tone: 'text-muted' },
  unknown: { icon: 'i-lucide-minus', tone: 'text-muted' },
}

function bars(r: Row['result'], hasGoal: boolean) {
  const row = (label: string, x: { visitors: number, rate: number }, main = false): Bar => hasGoal
    ? { label, value: x.rate, text: pct(x.rate), main }
    : { label, value: x.visitors, text: String(x.visitors), main }
  return [row(t('insights.before'), r.before!), row(t('insights.after'), r.after!, true)]
}

// 删除要点两次：第一次变成“确认”，3 秒内再点才删
const armed = ref('')
let timer: ReturnType<typeof setTimeout> | undefined
function remove(id: string) {
  clearTimeout(timer)
  if (armed.value === id) {
    armed.value = ''
    emit('remove', id)
    return
  }
  armed.value = id
  timer = setTimeout(() => (armed.value = ''), 3000)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <ul class="divide-y divide-default overflow-hidden rounded-lg border border-default bg-default">
    <li
      v-for="c in changes"
      :key="c.id"
      class="grid gap-x-6 gap-y-2 px-3 py-4 sm:px-4 md:grid-cols-[5.5rem_minmax(0,1fr)_21rem]"
    >
      <time class="num text-xs leading-6 text-muted">{{ c.day }}</time>
      <div class="min-w-0">
        <h3 class="break-words text-[15px] font-semibold leading-6 text-highlighted">
          {{ c.title }}
        </h3>
        <p class="flex flex-wrap items-center gap-x-3 text-xs text-muted">
          {{ c.label ? $t('insights.target', { label: c.label }) : $t('insights.wholeSite') }}
          <span v-if="hasGoal && c.result.status === 'ready'" class="inline-flex items-center gap-1 font-medium" :class="RESULT[c.result.rate!].tone">
            <UIcon :name="RESULT[c.result.rate!].icon" class="size-3.5" />{{ $t(`insights.result.${c.result.rate}`) }}
          </span>
        </p>
        <p class="mt-1.5 max-w-[68ch] text-[13px] leading-relaxed">
          {{ c.summary }}
        </p>
        <UButton
          v-if="canDelete"
          size="xs"
          class="-ml-2 mt-1"
          :variant="armed === c.id ? 'solid' : 'ghost'"
          :color="armed === c.id ? 'error' : 'neutral'"
          @click="remove(c.id)"
        >
          {{ armed === c.id ? $t('insights.removeConfirm') : $t('goals.remove') }}
        </UButton>
      </div>
      <MiniBars v-if="c.result.status === 'ready'" :title="$t(`insights.bars.${hasGoal ? 'rate' : 'visitors'}`)" :rows="bars(c.result, hasGoal)" />
    </li>
  </ul>
</template>
