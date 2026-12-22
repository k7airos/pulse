<script setup lang="ts">
import type { CampaignRow, SegmentRow } from '~~/server/utils/store/insights'

const props = defineProps<{
  title: string
  hint?: string
  rows: Array<SegmentRow | CampaignRow>
  /** Conversion rate everything is compared with; null without a goal. */
  average: number | null
  /** Values are paths or tags. */
  mono?: boolean
  /** Show how many visits saw only this page. */
  bounce?: boolean
  /** Show ad cost, and let it be entered. */
  cost?: 'read' | 'edit'
}>()
const emit = defineEmits<{ cost: [row: CampaignRow] }>()

const { t } = useI18n()
const { formatNum } = useFormat()

// Groups too small to judge may reach far to the right; they must not squeeze the others.
const scale = computed(() => Math.max((props.average ?? 0) * 2, ...props.rows.filter(r => r.verdict !== 'unknown').map(r => r.high)) || 1)
const x = (rate: number) => `${Math.min(rate / scale.value, 1) * 100}%`

const change = (r: SegmentRow) => r.previousVisitors ? (r.visitors - r.previousVisitors) / r.previousVisitors : null
const VERDICT = {
  strong: { icon: 'i-lucide-arrow-up', text: 'text-[var(--pulse-up)]', mark: 'bg-[var(--pulse-up)]' },
  weak: { icon: 'i-lucide-arrow-down', text: 'text-[var(--pulse-down)]', mark: 'bg-[var(--pulse-down)]' },
  average: { icon: '', text: 'text-muted', mark: 'bg-[var(--family-text-secondary)]' },
  unknown: { icon: '', text: 'text-muted', mark: 'bg-[var(--family-text-muted)] opacity-40' },
}
const interval = (r: SegmentRow) => t('insights.interval', { visitors: r.visitors, converted: r.converted, low: pct(r.low), high: pct(r.high) })
</script>

<template>
  <section class="min-w-0 overflow-hidden rounded-lg border border-default bg-default">
    <header class="flex flex-wrap items-baseline gap-x-2 border-b border-default px-3 py-2">
      <h3 class="text-xs font-semibold text-highlighted">
        {{ title }}
      </h3>
      <p v-if="hint" class="text-[11px] text-muted">
        {{ hint }}
      </p>
    </header>
    <div v-if="rows.length" class="overflow-x-auto">
      <table class="dt">
        <thead>
          <tr>
            <th />
            <th>{{ $t('metric.visitors') }}</th>
            <template v-if="average !== null">
              <th class="hidden sm:table-cell">
                {{ $t('insights.converted') }}
              </th>
              <th>{{ $t('insights.rate') }}</th>
              <th class="hidden w-full min-w-40 sm:table-cell">
                <span class="absolute inset-x-3 inset-y-0">
                  <span class="absolute top-1/2 -translate-1/2 font-medium" :style="{ left: `max(2.5rem, ${x(average)})` }">
                    {{ $t('insights.average', { rate: pct(average) }) }}
                  </span>
                </span>
              </th>
            </template>
            <th v-if="bounce" class="hidden md:table-cell">
              {{ $t('insights.bounce') }}
            </th>
            <template v-if="cost">
              <th>{{ $t('insights.spend') }}</th>
              <th v-if="average !== null" class="hidden sm:table-cell">
                {{ $t('insights.costPer') }}
              </th>
            </template>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.value">
            <td class="w-full max-w-0 min-w-28 sm:w-[42%]">
              <div class="truncate text-highlighted" :class="mono ? 'font-mono-tight' : 'text-[13px] font-medium'" :title="r.label">
                {{ r.label }}
              </div>
              <div v-if="average !== null && r.verdict !== 'average'" class="flex items-center gap-0.5 whitespace-normal text-[11px] leading-4" :class="VERDICT[r.verdict].text">
                <UIcon v-if="VERDICT[r.verdict].icon" :name="VERDICT[r.verdict].icon" class="size-3 shrink-0" />
                {{ r.verdict === 'unknown' ? (r.need ? $t('insights.need', { n: r.need }) : $t('insights.unknown')) : $t(`insights.${r.verdict}`) }}
              </div>
            </td>
            <td class="num">
              <span class="text-highlighted">{{ formatNum(r.visitors) }}</span>
              <span v-if="change(r) !== null" class="ml-1.5 hidden md:inline"><DeltaChip :change="change(r)" /></span>
            </td>
            <template v-if="average !== null">
              <td class="num hidden sm:table-cell">
                {{ formatNum(r.converted) }}
              </td>
              <td class="num" :class="r.verdict === 'unknown' ? 'text-muted' : 'font-semibold text-highlighted'">
                {{ pct(r.rate) }}
              </td>
              <td class="relative hidden sm:table-cell">
                <UTooltip :text="interval(r)" :delay-duration="0">
                  <span class="absolute inset-x-3 inset-y-0" role="img" :aria-label="interval(r)">
                    <span class="absolute inset-y-0 border-l-[1.5px] border-dashed border-[var(--family-text-muted)] opacity-60" :style="{ left: x(average) }" />
                    <span class="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full" :class="VERDICT[r.verdict].mark" :style="{ left: x(r.low), right: `calc(100% - ${x(r.high)})` }" />
                    <span
                      class="absolute top-1/2 size-2 -translate-1/2 rounded-full ring-2 ring-[var(--family-surface)]"
                      :class="VERDICT[r.verdict].mark"
                      :style="{ left: x(r.rate) }"
                    />
                  </span>
                </UTooltip>
              </td>
            </template>
            <td v-if="bounce" class="num hidden text-muted md:table-cell">
              {{ pct(r.bounceRate) }}
            </td>
            <template v-if="cost && 'spend' in r">
              <td class="num">
                <button
                  v-if="cost === 'edit'"
                  type="button"
                  class="cursor-pointer rounded underline decoration-dotted underline-offset-4 hover:text-[var(--brand)] focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
                  :class="r.spend ? '' : 'text-xs text-[var(--brand)]'"
                  :aria-label="$t('insights.spendFor', { campaign: r.label })"
                  @click="emit('cost', r)"
                >
                  {{ r.spend ? money(r.spend) : $t('insights.addSpend') }}
                </button>
                <template v-else>
                  {{ r.spend ? money(r.spend) : '—' }}
                </template>
              </td>
              <td v-if="average !== null" class="num hidden sm:table-cell" :class="r.costPer ? 'text-highlighted' : 'text-muted'">
                {{ r.costPer ? money(r.costPer) : '—' }}
              </td>
            </template>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="px-3 py-6 text-center text-xs text-muted">
      {{ $t('site.noData') }}
    </p>
  </section>
</template>
