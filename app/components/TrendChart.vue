<script setup lang="ts">
export interface TrendPoint {
  day: string
  pageviews: number
  visitors: number
  events: number
}

const props = defineProps<{
  points: TrendPoint[]
  /** Same-length series of the comparison period (drawn as a dashed line). */
  compare?: TrendPoint[] | null
  height?: number
  /** The day the rest of the page is narrowed to. */
  selected?: string
}>()
const emit = defineEmits<{ pick: [day: string] }>()
const { t, locale } = useI18n()
const { formatNum } = useFormat()

const W = 800
const H = computed(() => props.height ?? 160)
const PAD = { t: 8, b: 4 }

const max = computed(() => axisTop(Math.max(
  ...props.points.map(p => p.pageviews),
  ...(props.compare || []).map(p => p.pageviews),
)))
const slot = computed(() => W / Math.max(props.points.length, 1))
const bw = computed(() => Math.max(Math.min(slot.value - 2, 28), 1))
const plotH = computed(() => H.value - PAD.t - PAD.b)

function barY(v: number) {
  return PAD.t + plotH.value - (Math.min(v, max.value) / max.value) * plotH.value
}
function cx(i: number) {
  return slot.value * i + slot.value / 2
}

const uvLine = computed(() => props.points.map((p, i) => `${cx(i).toFixed(1)},${barY(p.visitors).toFixed(1)}`).join(' '))
const cmpLine = computed(() =>
  (props.compare || []).slice(0, props.points.length).map((p, i) => `${cx(i).toFixed(1)},${barY(p.pageviews).toFixed(1)}`).join(' '),
)

const hover = ref<number | null>(null)
const hp = computed(() => hover.value === null ? null : props.points[hover.value] || null)
const hc = computed(() => hover.value === null ? null : props.compare?.[hover.value] || null)
const lit = (i: number) => hover.value === i || props.points[i]!.day === props.selected || (hover.value === null && !props.selected)

/** Beside the bar, on the side with more room, so it never covers the bar it describes. */
const tipSide = computed(() => {
  const i = hover.value ?? 0
  const n = props.points.length
  return i < n / 2
    ? { left: `calc(${((i + 1) / n) * 100}% + 4px)` }
    : { right: `calc(${((n - i) / n) * 100}% + 4px)` }
})

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(locale.value, { weekday: 'short', timeZone: 'UTC' })

// 横轴只标 4–6 个日期，避免挤压
const ticks = computed(() => {
  const step = Math.max(Math.ceil(props.points.length / 6), 1)
  return props.points.map((p, i) => ({ i, label: p.day.slice(5) })).filter(x => x.i % step === 0)
})

// 整张图只占一个 Tab 位，左右键在日期之间移动
const focused = ref<number | null>(null)
const tabStop = computed(() => {
  const i = focused.value ?? props.points.findIndex(p => p.day === props.selected)
  return i >= 0 && i < props.points.length ? i : props.points.length - 1
})
function move(e: KeyboardEvent, to: number) {
  const days = (e.currentTarget as HTMLElement).parentElement!.children
  ;(days[Math.min(Math.max(to, 0), days.length - 1)] as HTMLElement).focus()
}
function onFocus(e: FocusEvent, i: number) {
  focused.value = i
  if ((e.target as HTMLElement).matches(':focus-visible'))
    hover.value = i
}
// 手指点完没有“移开”，浮层会一直挡着，所以只跟随鼠标
function onEnter(e: PointerEvent, i: number) {
  if (e.pointerType === 'mouse')
    hover.value = i
}
</script>

<template>
  <div class="relative pl-9">
    <span
      v-for="g in [0, 0.5, 1]"
      :key="g"
      class="num absolute left-0 w-7 -translate-y-1/2 text-right text-[10px] leading-none text-muted"
      :style="{ top: `${PAD.t + plotH * g}px` }"
      aria-hidden="true"
    >{{ formatNum(max * (1 - g)) }}</span>
    <div class="relative" @pointerleave="hover = null">
      <svg
        :viewBox="`0 0 ${W} ${H}`"
        preserveAspectRatio="none"
        class="block w-full"
        :style="{ height: `${H}px` }"
        aria-hidden="true"
      >
        <line
          v-for="g in [0, 0.5, 1]"
          :key="g"
          x1="0"
          :x2="W"
          :y1="PAD.t + plotH * g"
          :y2="PAD.t + plotH * g"
          stroke="var(--family-border)"
          stroke-width="1"
          vector-effect="non-scaling-stroke"
          :stroke-dasharray="g === 1 ? '' : '3 4'"
        />
        <rect
          v-for="(p, i) in points"
          :key="p.day"
          :x="cx(i) - bw / 2"
          :y="barY(p.pageviews)"
          :width="bw"
          :height="Math.max(PAD.t + plotH - barY(p.pageviews), p.pageviews ? 1 : 0)"
          rx="1.5"
          fill="var(--brand)"
          :opacity="lit(i) ? 0.9 : 0.35"
        />
        <polyline
          v-if="compare && compare.length > 1"
          :points="cmpLine"
          fill="none"
          stroke="var(--family-text-muted)"
          stroke-width="1.5"
          stroke-dasharray="4 3"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
        />
        <polyline
          v-if="points.length > 1"
          :points="uvLine"
          fill="none"
          stroke="var(--family-text)"
          stroke-width="1.5"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
          opacity="0.55"
        />
      </svg>
      <div class="absolute inset-0 flex" role="group" :aria-label="t('site.trendAria')">
        <button
          v-for="(p, i) in points"
          :key="p.day"
          type="button"
          class="h-full min-w-0 flex-1 rounded-sm focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
          :class="p.day === selected ? 'bg-[var(--brand)]/8' : ''"
          :tabindex="i === tabStop ? 0 : -1"
          :aria-pressed="p.day === selected"
          :aria-label="`${p.day} · ${t('metric.pageviews')} ${p.pageviews} · ${t('metric.visitors')} ${p.visitors} · ${t('metric.events')} ${p.events}`"
          @click="emit('pick', p.day)"
          @pointerenter="onEnter($event, i)"
          @focus="onFocus($event, i)"
          @blur="hover = null"
          @keydown.left.prevent="move($event, i - 1)"
          @keydown.right.prevent="move($event, i + 1)"
          @keydown.home.prevent="move($event, 0)"
          @keydown.end.prevent="move($event, points.length - 1)"
        />
      </div>
      <div
        v-if="hp"
        class="pointer-events-none absolute top-1 z-10 whitespace-nowrap rounded-md border border-default bg-default px-2 py-1 text-[11px] shadow-[var(--family-shadow-panel)]"
        :style="tipSide"
      >
        <div class="num font-medium text-highlighted">
          {{ hp.day }} {{ weekday(hp.day) }}
        </div>
        <div class="num text-muted">
          {{ t('metric.pageviews') }} <b class="text-highlighted">{{ formatNum(hp.pageviews) }}</b>
          · {{ t('metric.visitors') }} <b class="text-highlighted">{{ formatNum(hp.visitors) }}</b>
          · {{ t('metric.events') }} <b class="text-highlighted">{{ formatNum(hp.events) }}</b>
        </div>
        <div v-if="hc" class="num text-muted">
          {{ hc.day }} · {{ t('metric.pageviews') }} <b class="text-highlighted">{{ formatNum(hc.pageviews) }}</b>
        </div>
        <div class="text-[var(--brand)]">
          {{ hp.day === selected ? t('site.dayBack') : t('site.dayPick') }}
        </div>
      </div>
    </div>
    <div class="pointer-events-none relative mt-0.5 h-3.5 text-[10px] text-muted">
      <span
        v-for="tk in ticks"
        :key="tk.i"
        class="num absolute -translate-x-1/2 whitespace-nowrap"
        :style="{ left: `${(cx(tk.i) / W) * 100}%` }"
      >{{ tk.label }}</span>
    </div>
  </div>
</template>
