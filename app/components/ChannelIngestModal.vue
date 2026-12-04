<script setup lang="ts">
import { parseOptionalInt } from '~/utils/cockpit'

const props = defineProps<{
  websiteId?: string | null
}>()

const emit = defineEmits<{
  ingested: []
}>()

const open = defineModel<boolean>('open', { default: false })

const { t } = useI18n()
const toast = useToast()
const { api, scopes, error } = usePulseAdmin()

const canAdmin = computed(() => scopes.value.includes('admin'))

type IngestMode = 'daily' | 'snapshot' | 'bulk'
type ChannelKind = 'appstore' | 'github' | 'x' | 'relay' | 'custom'

const mode = ref<IngestMode>('daily')
const availableModes = computed<IngestMode[]>(() =>
  canAdmin.value ? ['daily', 'snapshot', 'bulk'] : ['daily', 'snapshot'],
)
const channel = ref<ChannelKind>('appstore')
const sourceKey = ref('default')
const day = ref(new Date().toISOString().slice(0, 10))
const lagDays = ref<string | number>('')

// App Store daily metrics
const downloads = ref<number>(0)
const impressions = ref<number>(0)
const proceeds = ref<number>(0)

// GitHub daily metrics
const visitors = ref<number>(0)
const views = ref<number>(0)
const stars = ref<number>(0)
const forks = ref<number>(0)

// Relay daily metrics
const dau = ref<number>(0)
const dauPeak = ref<number>(0)

// Custom / X metrics JSON
const metricsJson = ref('{"impressions": 1200, "clicks": 45}')

// Snapshot mode
const snapshotStatus = ref('healthy')
const nodesOnline = ref<number>(10)
const nodesTotal = ref<number>(10)
const poolVersion = ref('v1.8.1')
const criticalAlerts = ref<number>(0)

// Bulk mode
const bulkFormat = ref<'csv' | 'json'>('csv')
const bulkData = ref('day,downloads,impressions\n2026-11-28,120,2400')

const submitting = ref(false)
const localError = ref('')

const channelItems = computed(() => [
  { label: t('ingest.chAppstore'), value: 'appstore' as const },
  { label: t('ingest.chGithub'), value: 'github' as const },
  { label: t('ingest.chX'), value: 'x' as const },
  { label: t('ingest.chRelay'), value: 'relay' as const },
  { label: t('ingest.chCustom'), value: 'custom' as const },
])

const formatItems = [
  { label: 'CSV', value: 'csv' as const },
  { label: 'JSON', value: 'json' as const },
]

const statusItems = [
  { label: 'healthy', value: 'healthy' },
  { label: 'degraded', value: 'degraded' },
  { label: 'critical', value: 'critical' },
]

function buildDailyMetrics(): Record<string, unknown> {
  if (channel.value === 'appstore') {
    return {
      downloads: Number(downloads.value || 0),
      impressions: Number(impressions.value || 0),
      proceeds: Number(proceeds.value || 0),
    }
  }
  if (channel.value === 'github') {
    return {
      visitors: Number(visitors.value || 0),
      uniqueVisitors: Number(visitors.value || 0),
      views: Number(views.value || 0),
      stars: Number(stars.value || 0),
      forks: Number(forks.value || 0),
    }
  }
  if (channel.value === 'relay') {
    return {
      dau: Number(dau.value || 0),
      dauDedup: Number(dau.value || 0),
      dauPeak: Number(dauPeak.value || dau.value || 0),
    }
  }
  const parsed = JSON.parse(metricsJson.value || '{}')
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('Metrics JSON must be an object')
  return parsed as Record<string, unknown>
}

watch([open, canAdmin], ([isOpen, admin]) => {
  if (isOpen)
    localError.value = ''
  if (!admin && mode.value === 'bulk')
    mode.value = 'daily'
})

async function submit() {
  localError.value = ''
  error.value = ''
  submitting.value = true
  try {
    const scopePayload = props.websiteId ? { websiteId: props.websiteId } : {}
    let parsedLag: number | undefined
    if (mode.value === 'daily' || mode.value === 'bulk') {
      const lagStr = String(lagDays.value ?? '').trim()
      parsedLag = parseOptionalInt(lagDays.value, 0, 30)
      if (lagStr !== '' && parsedLag === undefined)
        throw new Error(`${t('ingest.lagDays')}: 0-30`)
    }

    if (mode.value === 'daily') {
      const metrics = buildDailyMetrics()
      const res = await api<{ ok: boolean, accepted: number }>('/v1/channels/ingest', {
        method: 'POST',
        body: {
          ...scopePayload,
          channel: channel.value,
          sourceKey: sourceKey.value.trim() || 'default',
          mode: 'daily',
          day: day.value.trim(),
          ...(parsedLag !== undefined ? { lagDays: parsedLag } : {}),
          metrics,
        },
      })
      toast.add({ title: t('ingest.success', { count: res.accepted || 1 }), color: 'success' })
    }
    else if (mode.value === 'snapshot') {
      await api<{ ok: boolean, accepted: number }>('/v1/channels/ingest', {
        method: 'POST',
        body: {
          ...scopePayload,
          channel: channel.value,
          sourceKey: sourceKey.value.trim() || 'default',
          mode: 'snapshot',
          snapshot: {
            status: snapshotStatus.value,
            summary: {
              nodesOnline: Number(nodesOnline.value || 0),
              nodesTotal: Number(nodesTotal.value || 0),
              poolVersion: poolVersion.value.trim() || undefined,
              alertsCritical: Number(criticalAlerts.value || 0),
              dau: Number(dau.value || 0),
              dauPeak: Number(dauPeak.value || 0),
            },
            items: [],
          },
        },
      })
      toast.add({ title: t('ingest.success', { count: 1 }), color: 'success' })
    }
    else {
      if (!canAdmin.value)
        throw new Error(t('errors.requestFailed'))
      const payloadData = bulkFormat.value === 'json'
        ? JSON.parse(bulkData.value || '[]')
        : bulkData.value
      const res = await api<{ ok: boolean, accepted: number }>('/v1/channels/import', {
        method: 'POST',
        body: {
          ...scopePayload,
          channel: channel.value,
          sourceKey: sourceKey.value.trim() || 'default',
          ...(parsedLag !== undefined ? { lagDays: parsedLag } : {}),
          format: bulkFormat.value,
          data: payloadData,
        },
      })
      toast.add({ title: t('ingest.success', { count: res.accepted || 0 }), color: 'success' })
    }

    open.value = false
    emit('ingested')
  }
  catch (e: unknown) {
    localError.value = error.value || (e instanceof Error ? e.message : t('errors.requestFailed'))
  }
  finally {
    submitting.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="$t('ingest.modalTitle')" :description="$t('ingest.modalDesc')">
    <template #body>
      <form id="pulse-channel-ingest-form" class="space-y-3" @submit.prevent="submit">
        <!-- Mode Switcher -->
        <div class="flex flex-wrap items-center gap-1.5 border-b border-default pb-2">
          <button
            v-for="m in availableModes"
            :key="m"
            type="button"
            class="family-action cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
            :class="mode === m ? 'bg-[var(--brand-wash)] text-[var(--brand)]' : 'text-muted hover:text-highlighted'"
            @click="mode = m"
          >
            {{ m === 'daily' ? $t('ingest.modeDaily') : m === 'snapshot' ? $t('ingest.modeSnapshot') : $t('ingest.modeBulk') }}
          </button>
          <UBadge size="sm" variant="subtle" color="primary" class="ml-auto font-mono-tight">
            {{ channel }}
          </UBadge>
        </div>

        <UAlert v-if="localError" color="error" variant="subtle" :title="localError" />

        <div class="grid gap-3 sm:grid-cols-2">
          <UFormField :label="$t('ingest.channel')" name="channel">
            <USelect v-model="channel" :items="channelItems" class="w-full" />
          </UFormField>
          <UFormField :label="$t('ingest.sourceKey')" name="sourceKey">
            <UInput v-model="sourceKey" name="sourceKey" placeholder="default" class="w-full font-mono-tight" />
          </UFormField>
        </div>

        <template v-if="mode === 'daily'">
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="$t('ingest.day')" name="day" required>
              <UInput v-model="day" name="day" placeholder="YYYY-MM-DD" class="w-full font-mono-tight" />
            </UFormField>
            <UFormField :label="$t('ingest.lagDays')" name="lagDays">
              <UInput v-model.number="lagDays" name="lagDays" type="number" min="0" max="30" placeholder="0" class="w-full num" />
            </UFormField>
          </div>

          <div v-if="channel === 'appstore'" class="grid gap-3 sm:grid-cols-3">
            <UFormField :label="$t('ingest.downloads')" name="downloads">
              <UInput v-model.number="downloads" name="downloads" type="number" min="0" placeholder="downloads" class="w-full num" />
            </UFormField>
            <UFormField :label="$t('ingest.impressions')" name="impressions">
              <UInput v-model.number="impressions" name="impressions" type="number" min="0" placeholder="impressions" class="w-full num" />
            </UFormField>
            <UFormField :label="$t('ingest.proceeds')" name="proceeds">
              <UInput v-model.number="proceeds" name="proceeds" type="number" min="0" step="0.01" placeholder="0" class="w-full num" />
            </UFormField>
          </div>

          <div v-else-if="channel === 'github'" class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="$t('ingest.visitors')" name="visitors">
              <UInput v-model.number="visitors" name="visitors" type="number" min="0" class="w-full num" />
            </UFormField>
            <UFormField :label="$t('ingest.views')" name="views">
              <UInput v-model.number="views" name="views" type="number" min="0" class="w-full num" />
            </UFormField>
            <UFormField :label="$t('ingest.stars')" name="stars">
              <UInput v-model.number="stars" name="stars" type="number" min="0" class="w-full num" />
            </UFormField>
            <UFormField :label="$t('ingest.forks')" name="forks">
              <UInput v-model.number="forks" name="forks" type="number" min="0" class="w-full num" />
            </UFormField>
          </div>

          <div v-else-if="channel === 'relay'" class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="$t('ingest.dau')" name="dau">
              <UInput v-model.number="dau" name="dau" type="number" min="0" class="w-full num" />
            </UFormField>
            <UFormField :label="$t('ingest.dauPeak')" name="dauPeak">
              <UInput v-model.number="dauPeak" name="dauPeak" type="number" min="0" class="w-full num" />
            </UFormField>
          </div>

          <UFormField v-else :label="$t('ingest.metricsJson')" name="metricsJson">
            <UTextarea v-model="metricsJson" :rows="4" class="w-full font-mono-tight" />
          </UFormField>
        </template>

        <template v-else-if="mode === 'snapshot'">
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="$t('ingest.snapshotStatus')" name="snapshotStatus">
              <USelect v-model="snapshotStatus" :items="statusItems" class="w-full" />
            </UFormField>
            <UFormField :label="$t('ingest.poolVersion')" name="poolVersion">
              <UInput v-model="poolVersion" name="poolVersion" class="w-full font-mono-tight" />
            </UFormField>
            <UFormField :label="$t('ingest.nodesOnline')" name="nodesOnline">
              <UInput v-model.number="nodesOnline" name="nodesOnline" type="number" min="0" class="w-full num" />
            </UFormField>
            <UFormField :label="$t('ingest.nodesTotal')" name="nodesTotal">
              <UInput v-model.number="nodesTotal" name="nodesTotal" type="number" min="0" class="w-full num" />
            </UFormField>
            <UFormField :label="$t('ingest.criticalAlerts')" name="criticalAlerts">
              <UInput v-model.number="criticalAlerts" name="criticalAlerts" type="number" min="0" class="w-full num" />
            </UFormField>
            <UFormField :label="$t('ingest.dau')" name="dau">
              <UInput v-model.number="dau" name="dau" type="number" min="0" class="w-full num" />
            </UFormField>
          </div>
        </template>

        <template v-else>
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="$t('ingest.format')" name="bulkFormat">
              <USelect v-model="bulkFormat" :items="formatItems" class="w-full" />
            </UFormField>
            <UFormField :label="$t('ingest.lagDays')" name="lagDays">
              <UInput v-model.number="lagDays" name="lagDays" type="number" min="0" max="30" placeholder="0" class="w-full num" />
            </UFormField>
          </div>
          <UFormField :label="$t('ingest.dataLabel')" name="bulkData">
            <UTextarea v-model="bulkData" :rows="6" class="w-full font-mono-tight" />
          </UFormField>
        </template>
      </form>
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton variant="ghost" color="neutral" @click="open = false">
          {{ $t('dashboard.cancel') }}
        </UButton>
        <UButton type="submit" form="pulse-channel-ingest-form" color="primary" :loading="submitting">
          {{ $t('ingest.submit') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
