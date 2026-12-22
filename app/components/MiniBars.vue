<script setup lang="ts">
import type { Bar } from '~/utils/insights'

const props = defineProps<{ title: string, rows: Bar[] }>()
const max = computed(() => Math.max(...props.rows.map(r => r.value), 0) || 1)
</script>

<template>
  <figure class="min-w-0">
    <figcaption class="text-[11px] text-muted">
      {{ title }}
    </figcaption>
    <ul class="mt-1 space-y-1.5">
      <li v-for="(r, i) in rows" :key="i">
        <div class="flex items-baseline justify-between gap-3 text-xs" :class="r.main ? 'font-medium text-highlighted' : 'text-muted'">
          <span class="min-w-0 truncate" :title="r.label">{{ r.label }}</span>
          <span class="num shrink-0">{{ r.text }}</span>
        </div>
        <div
          class="mt-0.5 h-1.5 min-w-px rounded-r-[3px]"
          :class="r.main ? 'bg-[var(--brand)]' : 'bg-[var(--family-text-muted)] opacity-45'"
          :style="{ width: `${(r.value / max) * 100}%` }"
          aria-hidden="true"
        />
      </li>
    </ul>
  </figure>
</template>
