<script setup lang="ts">
/** One path to the goal, step by step; the step that loses most people is marked. */
const props = defineProps<{
  title: string
  steps: Array<{ label: string, visitors: number }>
  mono?: boolean
}>()

const { formatNum } = useFormat()

const first = computed(() => props.steps[0]?.visitors || 0)
const lost = (i: number) => i ? props.steps[i - 1]!.visitors - props.steps[i]!.visitors : 0
const worst = computed(() => {
  const losses = props.steps.map((_, i) => lost(i))
  return props.steps.length > 2 && Math.max(...losses) > 0 ? losses.indexOf(Math.max(...losses)) : -1
})
</script>

<template>
  <section class="min-w-0 rounded-lg border border-default bg-default">
    <header class="border-b border-default px-3 py-2">
      <h3 class="truncate text-xs font-semibold text-highlighted">
        {{ title }}
      </h3>
    </header>
    <ol class="space-y-2.5 p-3">
      <li v-for="(s, i) in steps" :key="i">
        <div class="flex items-baseline justify-between gap-3 text-xs">
          <span class="min-w-0 truncate text-highlighted" :class="mono ? 'font-mono-tight' : 'font-medium'" :title="s.label">{{ s.label }}</span>
          <span class="num shrink-0 text-muted">
            <span v-if="i && steps[i - 1]!.visitors" class="mr-2" :class="i === worst ? 'font-medium text-[var(--pulse-down)]' : ''">
              {{ $t('insights.lost', { n: formatNum(lost(i)), rate: pct(lost(i) / steps[i - 1]!.visitors) }) }}
            </span>
            <b class="font-semibold text-highlighted">{{ formatNum(s.visitors) }}</b>
          </span>
        </div>
        <div class="mt-1 h-1.5 min-w-px rounded-r-[3px] bg-[var(--brand)]" :style="{ width: first ? `${s.visitors / first * 100}%` : 0 }" aria-hidden="true" />
      </li>
    </ol>
  </section>
</template>
