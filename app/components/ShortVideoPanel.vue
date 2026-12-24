<script setup lang="ts">
import type { ShortVideoPost, getShortVideoPosts } from '~~/server/utils/store/shortVideo'

const props = defineProps<{
  data: ReturnType<typeof getShortVideoPosts>
  websiteId?: string | null
}>()

const { t, te, locale } = useI18n()
const { formatNum } = useFormat()

type Span = 'all' | 'early' | 'window' | 'later'
const span = ref<Span>('all')
const platform = ref('all')

const platformName = (p: string) => te(`video.platforms.${p}`) ? t(`video.platforms.${p}`) : p
const platformItems = computed(() => [
  { label: t('video.allPlatforms'), value: 'all' },
  ...[...new Set(props.data.posts.map(p => p.platform))].map(p => ({ label: platformName(p), value: p })),
])
// 换了站点，原来选的平台可能没有了
watch(platformItems, (items) => {
  if (!items.some(i => i.value === platform.value))
    platform.value = 'all'
})

function spanOf(p: ShortVideoPost): Span | null {
  if (p.inWindow)
    return 'window'
  if (p.hours === null)
    return null
  return p.hours < props.data.rules.windowFromHours ? 'early' : 'later'
}
const onPlatform = computed(() => props.data.posts.filter(p => platform.value === 'all' || p.platform === platform.value))
const spans = computed(() => (['all', 'early', 'window', 'later'] as const).map(key => ({
  key,
  count: key === 'all' ? onPlatform.value.length : onPlatform.value.filter(p => spanOf(p) === key).length,
})))

/** 同一条片子发在几个平台的排在一起；没对上片子的各自一组 */
const groups = computed(() => {
  const map = new Map<string, { key: string, film: string, posts: ShortVideoPost[] }>()
  for (const p of onPlatform.value) {
    if (span.value !== 'all' && spanOf(p) !== span.value)
      continue
    const film = p.film === '-' ? '' : p.film
    const key = film || `${p.platform}:${p.postId || p.title}`
    const g = map.get(key) || { key, film, posts: [] }
    g.posts.push(p)
    map.set(key, g)
  }
  return [...map.values()].map(g => ({
    ...g,
    title: g.posts.find(p => p.title)?.title || g.film || t('video.untitled'),
    views: g.posts.reduce((sum, p) => sum + (p.views ?? 0), 0),
  }))
})

const metrics = [
  { key: 'views' },
  { key: 'finish', percent: true, signal: 'finish' },
  { key: 'leave', percent: true, signal: 'leave' },
  { key: 'clickBeats', percent: true },
  { key: 'progress', percent: true },
  { key: 'likes' },
  { key: 'comments' },
  { key: 'collects' },
  { key: 'shares' },
  { key: 'follows' },
] as const
type Metric = typeof metrics[number]

function show(p: ShortVideoPost, m: Metric) {
  const v = p[m.key]
  if (v === null)
    return '—'
  return 'percent' in m ? `${Math.round(v * 10) / 10}%` : formatNum(v)
}
function tone(p: ShortVideoPost, m: Metric) {
  if (p[m.key] === null)
    return 'text-muted'
  const signal = m.key === 'views' ? 'stuck' : 'signal' in m ? m.signal : null
  if (signal && p.signals.includes(signal))
    return signal === 'finish' ? 'font-semibold text-warning' : 'font-semibold text-error'
  return m.key === 'views' ? 'font-semibold text-highlighted' : 'text-default'
}

function signalText(p: ShortVideoPost, s: ShortVideoPost['signals'][number]) {
  const r = props.data.rules
  if (s === 'stuck')
    return t('video.signalStuck', { h: r.windowFromHours, n: r.viewsBelow })
  if (s === 'finish')
    return t('video.signalFinish', { n: r.finishBelow })
  // 抖音后台给的是 2 秒跳出，其他平台是 3 秒
  return t('video.signalLeave', { s: p.platform === 'douyin' ? 2 : 3, n: r.leaveAbove })
}

function ageText(p: ShortVideoPost) {
  if (p.hours === null)
    return '—'
  return p.hours <= props.data.rules.windowToHours ? t('video.hours', { n: p.hours }) : t('video.days', { n: Math.floor(p.hours / 24) })
}
/** 数字是几小时前抓的，刚发的片子差几小时就差很多 */
function staleText(p: ShortVideoPost) {
  if (p.hours === null || p.capturedHours === null || p.hours > props.data.rules.windowToHours || p.hours === p.capturedHours)
    return ''
  return t('video.takenAt', { n: p.capturedHours })
}

function fmt(ts: number | null) {
  return ts === null
    ? '—'
    : new Date(ts).toLocaleString(locale.value, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}
</script>

<template>
  <section class="min-w-0 rounded-lg border border-default bg-default" data-testid="short-video-panel">
    <header class="space-y-2.5 border-b border-default px-3 py-3 sm:px-4">
      <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div class="flex items-center gap-1">
          <h2 class="text-xs font-semibold text-highlighted sm:text-sm">
            {{ $t('video.title') }}
          </h2>
          <MetricHelp
            :text="$t('video.help', {
              from: data.rules.windowFromHours, to: data.rules.windowToHours,
              views: data.rules.viewsBelow, leave: data.rules.leaveAbove, finish: data.rules.finishBelow,
            })"
          />
        </div>
        <p v-if="data.posts.length" class="num text-[11px] text-muted">
          {{ $t('video.summary', { posts: data.summary.totalPosts, views: formatNum(data.summary.totalViews), flagged: data.summary.flagged }) }}
          · {{ $t('video.updated', { time: fmt(data.snapshotAt) }) }}
        </p>
      </div>

      <div v-if="data.posts.length" class="flex flex-wrap items-center gap-1.5">
        <button
          v-for="s in spans"
          :key="s.key"
          type="button"
          class="family-action num cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
          :class="span === s.key ? 'border-[var(--brand)] bg-[var(--brand-wash)] text-[var(--brand)]' : 'border-default bg-default text-muted hover:text-highlighted'"
          :aria-pressed="span === s.key"
          @click="span = s.key"
        >
          {{ $t(`video.span.${s.key}`, { from: data.rules.windowFromHours, to: data.rules.windowToHours }) }} {{ s.count }}
        </button>
        <USelect v-model="platform" :items="platformItems" size="xs" class="w-28" :aria-label="$t('video.platform')" />
      </div>
    </header>

    <div v-if="!data.posts.length" class="mx-auto max-w-md space-y-1.5 px-4 py-10 text-center text-[13px] text-muted">
      <p class="font-medium text-highlighted">
        {{ $t('video.empty') }}
      </p>
      <p>{{ websiteId ? $t('video.emptyHint') : $t('video.emptyHintGlobal') }}</p>
      <p class="font-mono-tight break-words">
        channel=custom · mode=snapshot · sourceKey=short_video_posts
      </p>
    </div>
    <p v-else-if="!groups.length" class="px-4 py-10 text-center text-[13px] text-muted">
      {{ $t('video.noMatch') }}
    </p>

    <template v-else>
      <!-- 宽屏：一张表，独立滚动容器保持表头吸顶 -->
      <div
        class="hidden max-h-[max(20rem,calc(100dvh-16.5rem))] overflow-auto rounded-b-lg lg:block"
        data-testid="short-video-scroll"
      >
        <table class="dt video-table">
          <thead>
            <tr>
              <th>{{ $t('video.platform') }}</th>
              <th>{{ $t('video.age') }}</th>
              <th v-for="m in metrics" :key="m.key">
                {{ $t(`video.metric.${m.key}`) }}
              </th>
              <th class="w-full !text-left">
                {{ $t('video.verdict') }}
              </th>
            </tr>
          </thead>
          <tbody v-for="g in groups" :key="g.key">
            <tr>
              <th :colspan="metrics.length + 3" scope="rowgroup" class="group-head">
                <div class="flex min-w-0 items-baseline gap-2">
                  <span class="truncate text-[13px] font-semibold text-highlighted" :title="g.title">{{ g.title }}</span>
                  <span v-if="g.film && g.film !== g.title" class="font-mono-tight shrink-0 font-normal text-muted">{{ g.film }}</span>
                  <span v-if="g.posts.length > 1" class="num ml-auto shrink-0 font-normal text-muted">{{ $t('video.groupViews', { n: formatNum(g.views) }) }}</span>
                </div>
              </th>
            </tr>
            <tr v-for="p in g.posts" :key="`${p.platform}:${p.postId}`">
              <td>
                <a
                  v-if="safeHref(p.url)"
                  :href="safeHref(p.url)!"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 font-medium text-highlighted hover:text-[var(--brand)]"
                >{{ platformName(p.platform) }}<UIcon name="i-lucide-external-link" class="size-3 text-muted" /></a>
                <span v-else class="font-medium text-highlighted">{{ platformName(p.platform) }}</span>
                <div class="num text-[11px] leading-4 text-muted">
                  {{ fmt(p.publishedAt) }}
                </div>
              </td>
              <td class="num" :title="p.hours === null ? undefined : $t('video.hours', { n: p.hours })">
                <span :class="p.inWindow ? 'rounded-full bg-[var(--brand-wash)] px-2 py-0.5 font-semibold text-[var(--brand)]' : ''">{{ ageText(p) }}</span>
                <div v-if="staleText(p)" class="text-[11px] leading-4 text-muted">
                  {{ staleText(p) }}
                </div>
              </td>
              <td v-for="m in metrics" :key="m.key" class="num" :class="tone(p, m)">
                {{ show(p, m) }}
              </td>
              <td class="!text-left">
                <div v-if="p.signals.length" class="flex flex-wrap gap-1">
                  <UBadge v-for="s in p.signals" :key="s" size="sm" class="text-[11px]" variant="subtle" icon="i-lucide-triangle-alert" :color="s === 'finish' ? 'warning' : 'error'">
                    {{ signalText(p, s) }}
                  </UBadge>
                </div>
                <span v-else class="text-[11px] text-muted">{{ $t(`video.verdicts.${p.verdict}`, { h: data.rules.windowFromHours }) }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- 窄屏：每个平台一块，数字不用横着拖 -->
      <div class="divide-y divide-default lg:hidden">
        <article v-for="g in groups" :key="g.key" class="space-y-2 px-3 py-3 sm:px-4">
          <header>
            <h3 class="line-clamp-2 break-words text-[13px] font-semibold text-highlighted">
              {{ g.title }}
            </h3>
            <p v-if="g.film && g.film !== g.title" class="font-mono-tight truncate text-[11px] text-muted">
              {{ g.film }}
            </p>
          </header>
          <div class="grid gap-2 sm:grid-cols-2">
            <div v-for="p in g.posts" :key="`${p.platform}:${p.postId}`" class="min-w-0 rounded-lg border border-default bg-elevated/60 p-2.5">
              <div class="flex items-start justify-between gap-2">
                <div>
                  <a
                    v-if="safeHref(p.url)"
                    :href="safeHref(p.url)!"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex items-center gap-1 text-[13px] font-medium text-highlighted"
                  >{{ platformName(p.platform) }}<UIcon name="i-lucide-external-link" class="size-3 text-muted" /></a>
                  <span v-else class="text-[13px] font-medium text-highlighted">{{ platformName(p.platform) }}</span>
                  <div class="num text-[11px] text-muted">
                    {{ fmt(p.publishedAt) }}
                  </div>
                </div>
                <div class="num shrink-0 text-right text-[13px]">
                  <span :class="p.inWindow ? 'rounded-full bg-[var(--brand-wash)] px-2 py-0.5 font-semibold text-[var(--brand)]' : 'text-muted'">{{ ageText(p) }}</span>
                  <div v-if="staleText(p)" class="mt-0.5 text-[11px] text-muted">
                    {{ staleText(p) }}
                  </div>
                </div>
              </div>
              <div class="mt-2 flex flex-wrap gap-1">
                <UBadge v-for="s in p.signals" :key="s" size="sm" class="text-[11px]" variant="subtle" icon="i-lucide-triangle-alert" :color="s === 'finish' ? 'warning' : 'error'">
                  {{ signalText(p, s) }}
                </UBadge>
                <span v-if="!p.signals.length" class="text-[11px] text-muted">{{ $t(`video.verdicts.${p.verdict}`, { h: data.rules.windowFromHours }) }}</span>
              </div>
              <dl class="num mt-2 grid grid-cols-5 gap-x-1 gap-y-2">
                <div v-for="m in metrics" :key="m.key" class="min-w-0">
                  <dt class="truncate text-[11px] text-muted">
                    {{ $t(`video.metric.${m.key}`) }}
                  </dt>
                  <dd class="text-[13px]" :class="tone(p, m)">
                    {{ show(p, m) }}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </article>
      </div>
    </template>
  </section>
</template>

<style scoped>
.video-table th,
.video-table td {
  padding-inline: 8px;
}

.video-table th:first-child,
.video-table td:first-child {
  padding-left: 16px;
}

.video-table thead {
  position: sticky;
  top: 0;
  z-index: 20;
}

.video-table thead th {
  position: sticky;
  top: 0;
  z-index: 20;
  background-color: var(--family-surface);
  box-shadow: inset 0 -1px 0 var(--family-border);
  border-bottom: 0;
}

.video-table .group-head {
  position: static;
  z-index: auto;
  max-width: 0;
  background-color: var(--family-surface-raised);
  letter-spacing: 0;
}
</style>
