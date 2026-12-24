<script setup lang="ts">
import type { DualAxisPoint, ResonanceSeries } from '~/utils/cockpit'
import { niceTicks, normalizeSeries, safeNum } from '~/utils/cockpit'

const props = withDefaults(defineProps<{
  mode: 'dual' | 'multi'
  chartKey?: string
  points?: DualAxisPoint[]
  barLabel?: string
  lineLabel?: string
  barColor?: string
  lineColor?: string
  series?: ResonanceSeries[]
  days?: string[]
  height?: number
  hintText?: string
  legendText?: string
}>(), {
  chartKey: 'dual',
  points: () => [],
  barLabel: '',
  lineLabel: '',
  barColor: '#3b82f6',
  lineColor: 'var(--brand)',
  series: () => [],
  days: () => [],
  height: 220,
  hintText: '',
  legendText: '',
})

const { formatNum } = useFormat()

// 按实际宽度画，不整体缩放：否则手机上的字小到看不清，宽屏两侧又空着
const root = ref<HTMLElement>()
const W = ref(800)
let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(([e]) => {
    if (e!.contentRect.width)
      W.value = Math.round(e!.contentRect.width)
  })
  observer.observe(root.value!)
})
onBeforeUnmount(() => observer?.disconnect())
const H = computed(() => props.height ?? 220)
// 右侧只有双轴图才有刻度
const PAD = computed(() => ({ l: 42, r: props.mode === 'dual' ? 44 : 12, t: 14, b: 26 }))
const plotW = computed(() => W.value - PAD.value.l - PAD.value.r)
const plotH = computed(() => H.value - PAD.value.t - PAD.value.b)

const itemCount = computed(() => {
  if (props.mode === 'multi')
    return props.days.length
  return props.points.length
})

const slot = computed(() => plotW.value / Math.max(itemCount.value, 1))
const bw = computed(() => Math.max(Math.min(slot.value * 0.56, 30), 2))

const maxBar = computed(() => {
  const vals = props.points.map(p => safeNum(p.barValue, 0))
  return Math.max(...vals, 1)
})

const maxLine = computed(() => {
  const vals = props.points.map(p => safeNum(p.lineValue, 0))
  return Math.max(...vals, 1)
})

const leftTicks = computed(() => {
  if (props.mode === 'multi')
    return [100, 75, 50, 25, 0]
  return niceTicks(maxBar.value, 4)
})

const rightTicks = computed(() => {
  if (props.mode === 'multi')
    return []
  return niceTicks(maxLine.value, 4)
})

function cx(i: number) {
  return PAD.value.l + slot.value * i + slot.value / 2
}

function yBar(val: number) {
  const top = leftTicks.value[0] || maxBar.value || 1
  const ratio = Math.min(Math.max(safeNum(val, 0) / top, 0), 1)
  return PAD.value.t + plotH.value - ratio * plotH.value
}

function yLine(val: number) {
  const top = rightTicks.value[0] || maxLine.value || 1
  const ratio = Math.min(Math.max(safeNum(val, 0) / top, 0), 1)
  return PAD.value.t + plotH.value - ratio * plotH.value
}

function yNorm(ratio: number) {
  const r = Math.min(Math.max(safeNum(ratio, 0), 0), 1)
  return PAD.value.t + plotH.value - r * plotH.value
}

const dualPolyline = computed(() => {
  if (!props.points.length)
    return ''
  return props.points
    .map((p, i) => `${cx(i).toFixed(1)},${yLine(safeNum(p.lineValue, 0)).toFixed(1)}`)
    .join(' ')
})

const normalizedSeries = computed(() => {
  return props.series.map((s) => {
    const norm = normalizeSeries(s.values)
    const pts = props.days.map((_, i) => `${cx(i).toFixed(1)},${yNorm(norm[i] ?? 0).toFixed(1)}`).join(' ')
    return {
      ...s,
      norm,
      polyline: pts,
    }
  })
})

const xLabels = computed(() => {
  const list = props.mode === 'multi'
    ? props.days
    : props.points.map(p => p.label)
  const n = list.length
  if (!n)
    return []
  const step = Math.max(Math.ceil(n / Math.min(7, Math.max(Math.floor(plotW.value / 44), 1))), 1)
  return list
    .map((d, i) => ({
      i,
      x: cx(i),
      text: d.length >= 10 ? d.slice(5, 10) : d,
    }))
    .filter(item => item.i === n - 1 || (item.i % step === 0 && (n - 1 - item.i) * slot.value >= 40))
})

const hoverIdx = ref<number | null>(null)
const hoveredDual = computed(() => hoverIdx.value === null ? null : props.points[hoverIdx.value] || null)
const hoveredDay = computed(() => {
  if (hoverIdx.value === null)
    return null
  return props.mode === 'multi'
    ? props.days[hoverIdx.value] || null
    : props.points[hoverIdx.value]?.label || null
})
</script>

<template>
  <div ref="root" class="relative w-full select-none">
    <svg
      :viewBox="`0 0 ${W} ${H}`"
      preserveAspectRatio="xMidYMid meet"
      class="block w-full overflow-visible"
      :style="{ height: `${H}px` }"
      :data-chart-mode="chartKey"
      role="img"
      :aria-label="chartKey"
      @mouseleave="hoverIdx = null"
    >
      <!-- Horizontal Gridlines + Y-axis labels -->
      <g v-for="(tick, idx) in leftTicks" :key="`grid-${idx}`">
        <line
          :x1="PAD.l"
          :x2="W - PAD.r"
          :y1="PAD.t + (plotH * idx) / Math.max(leftTicks.length - 1, 1)"
          :y2="PAD.t + (plotH * idx) / Math.max(leftTicks.length - 1, 1)"
          stroke="var(--family-border)"
          stroke-width="1"
          :stroke-dasharray="idx === leftTicks.length - 1 ? '' : '3 4'"
        />
        <text
          :x="PAD.l - 6"
          :y="PAD.t + (plotH * idx) / Math.max(leftTicks.length - 1, 1) + 3"
          text-anchor="end"
          fill="var(--family-text-muted)"
          font-size="10"
          class="num"
        >
          {{ mode === 'multi' ? `${tick}%` : formatNum(tick) }}
        </text>
        <text
          v-if="mode === 'dual' && rightTicks[idx] !== undefined"
          :x="W - PAD.r + 6"
          :y="PAD.t + (plotH * idx) / Math.max(leftTicks.length - 1, 1) + 3"
          text-anchor="start"
          fill="var(--family-text-muted)"
          font-size="10"
          class="num"
        >
          {{ formatNum(rightTicks[idx]) }}
        </text>
      </g>

      <!-- Dual Mode: Bars + Line + Hollow Circles -->
      <template v-if="mode === 'dual'">
        <g v-for="(p, i) in points" :key="`bar-${p.label}-${i}`">
          <rect
            :x="cx(i) - bw / 2"
            :y="yBar(safeNum(p.barValue, 0))"
            :width="bw"
            :height="Math.max(PAD.t + plotH - yBar(safeNum(p.barValue, 0)), safeNum(p.barValue, 0) > 0 ? 2 : 0)"
            rx="3"
            :fill="barColor"
            :opacity="hoverIdx === null || hoverIdx === i ? 0.88 : 0.35"
          />
          <rect
            :x="PAD.l + slot * i"
            :y="PAD.t"
            :width="slot"
            :height="plotH"
            fill="transparent"
            @mouseenter="hoverIdx = i"
          />
        </g>

        <polyline
          v-if="points.length > 1"
          :points="dualPolyline"
          fill="none"
          :stroke="lineColor"
          stroke-width="2"
          stroke-linejoin="round"
          stroke-linecap="round"
        />

        <circle
          v-for="(p, i) in points"
          :key="`pt-${p.label}-${i}`"
          :cx="cx(i)"
          :cy="yLine(safeNum(p.lineValue, 0))"
          :r="hoverIdx === i ? 4.5 : 3.2"
          fill="var(--family-surface)"
          :stroke="lineColor"
          stroke-width="2"
          class="pointer-events-none"
        />
      </template>

      <!-- Multi-Series Resonance Mode -->
      <template v-else>
        <g v-for="s in normalizedSeries" :key="`series-${s.key}`">
          <polyline
            v-if="days.length > 1"
            :points="s.polyline"
            fill="none"
            :stroke="s.color"
            :stroke-dasharray="s.dashed ? '6 5' : undefined"
            stroke-width="2"
            stroke-linejoin="round"
            stroke-linecap="round"
          />
          <circle
            v-for="(d, i) in days"
            :key="`m-${s.key}-${d}-${i}`"
            :cx="cx(i)"
            :cy="yNorm(s.norm[i] ?? 0)"
            :r="hoverIdx === i ? 4 : 2.5"
            fill="var(--family-surface)"
            :stroke="s.color"
            stroke-width="1.8"
            class="pointer-events-none"
          />
        </g>
        <rect
          v-for="(d, i) in days"
          :key="`hit-${d}-${i}`"
          :x="PAD.l + slot * i"
          :y="PAD.t"
          :width="slot"
          :height="plotH"
          fill="transparent"
          @mouseenter="hoverIdx = i"
        />
      </template>

      <!-- X-Axis Day Labels -->
      <text
        v-for="tk in xLabels"
        :key="`x-${tk.i}`"
        :x="tk.x"
        :y="H - 6"
        text-anchor="middle"
        fill="var(--family-text-muted)"
        font-size="10"
        class="num"
      >
        {{ tk.text }}
      </text>
    </svg>

    <!-- Hover Tooltip -->
    <div
      v-if="hoveredDay && hoverIdx !== null"
      class="pointer-events-none absolute top-2 z-10 rounded-md border border-default bg-default px-2.5 py-1.5 text-[11px] shadow-[var(--family-shadow-panel)]"
      :style="{ left: `clamp(4px, calc(${((cx(hoverIdx) / W) * 100).toFixed(1)}% - 75px), calc(100% - 190px))` }"
    >
      <div class="num font-semibold text-highlighted">
        {{ hoveredDay }}
      </div>
      <template v-if="mode === 'dual' && hoveredDual">
        <div class="num flex items-center gap-1.5 text-muted">
          <span class="inline-block size-2 rounded-sm" :style="{ backgroundColor: barColor }" />
          <span>{{ barLabel }}:</span>
          <b class="text-highlighted">{{ formatNum(safeNum(hoveredDual.barValue, 0)) }}</b>
        </div>
        <div class="num flex items-center gap-1.5 text-muted">
          <span class="inline-block size-2 rounded-full border-2" :style="{ borderColor: lineColor }" />
          <span>{{ lineLabel }}:</span>
          <b class="text-highlighted">{{ formatNum(safeNum(hoveredDual.lineValue, 0)) }}</b>
        </div>
      </template>
      <template v-else>
        <div v-for="s in series" :key="`tip-${s.key}`" class="num flex items-center gap-1.5 text-muted">
          <span class="inline-block size-2 rounded-full" :style="{ backgroundColor: s.color }" />
          <span>{{ s.label }}:</span>
          <b class="text-highlighted">{{ formatNum(safeNum(s.values[hoverIdx], 0)) }}</b>
        </div>
      </template>
    </div>

    <!-- Legend Footer -->
    <div class="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
      <span>{{ hintText }}</span>
      <div v-if="mode === 'multi' && series.length" class="flex flex-wrap items-center gap-3">
        <span v-for="s in series" :key="`leg-${s.key}`" class="inline-flex items-center gap-1">
          <i class="inline-block h-0.5 w-3 rounded-full" :style="{ backgroundColor: s.color }" />
          {{ s.label }}
        </span>
      </div>
      <span v-else-if="legendText">{{ legendText }}</span>
    </div>
  </div>
</template>
