<script setup lang="ts">
import { safeHref } from '~/utils/cockpit'

export interface VocItemRecord {
  id: string
  scopeId: string
  websiteId: string | null
  externalId: string | null
  source: string
  author: string | null
  title: string | null
  content: string
  url: string | null
  sentiment: 'positive' | 'neutral' | 'negative'
  category: string
  priority: 'low' | 'medium' | 'high' | 'critical'
  status: 'new' | 'triaged' | 'planned' | 'in_progress' | 'resolved' | 'ignored'
  tags: string[]
  day: string
  createdAt: number
  updatedAt: number
}

interface VocResponse {
  items: VocItemRecord[]
  total: number
  limit: number
  offset: number
  summary: {
    bySentiment: Record<string, number>
    bySource: Record<string, number>
    byCategory: Record<string, number>
    byStatus: Record<string, number>
  }
}

const props = defineProps<{
  websiteId?: string | null
}>()

const { t } = useI18n()
const toast = useToast()
const { api, scopes, error } = usePulseAdmin()

const canAdmin = computed(() => scopes.value.includes('admin'))
const canCollect = computed(() => scopes.value.includes('collect') || scopes.value.includes('admin'))

const items = ref<VocItemRecord[]>([])
const total = ref(0)
const summary = ref<VocResponse['summary']>({
  bySentiment: {},
  bySource: {},
  byCategory: {},
  byStatus: {},
})

const q = ref('')
const filterSource = ref('all')
const filterSentiment = ref('all')
const filterStatus = ref('all')
const filterPriority = ref('all')
const loading = ref(false)
const localError = ref('')
const modalError = ref('')

// Create modal
const createOpen = ref(false)
const newSource = ref('x')
const newSentiment = ref<'positive' | 'neutral' | 'negative'>('neutral')
const newCategory = ref('feedback')
const newPriority = ref<'low' | 'medium' | 'high' | 'critical'>('medium')
const newTitle = ref('')
const newAuthor = ref('')
const newUrl = ref('')
const newTags = ref('')
const newContent = ref('')
const saving = ref(false)

const sourceOptions = computed(() => [
  { label: t('voc.srcX'), value: 'x' },
  { label: t('voc.srcGithub'), value: 'github' },
  { label: t('voc.srcDiscord'), value: 'discord' },
  { label: t('voc.srcWechat'), value: 'wechat' },
  { label: t('voc.srcAppstore'), value: 'appstore' },
  { label: t('voc.srcSupport'), value: 'support' },
  { label: t('voc.srcTelegram'), value: 'telegram' },
  { label: t('voc.srcOther'), value: 'other' },
])

const sentimentOptions = computed(() => [
  { label: t('voc.sentPositive'), value: 'positive' as const },
  { label: t('voc.sentNeutral'), value: 'neutral' as const },
  { label: t('voc.sentNegative'), value: 'negative' as const },
])

const categoryOptions = computed(() => [
  { label: t('voc.catFeedback'), value: 'feedback' },
  { label: t('voc.catFeature'), value: 'feature' },
  { label: t('voc.catBug'), value: 'bug' },
  { label: t('voc.catUx'), value: 'ux' },
  { label: t('voc.catPricing'), value: 'pricing' },
  { label: t('voc.catPraise'), value: 'praise' },
  { label: t('voc.catQuestion'), value: 'question' },
  { label: t('voc.catPerformance'), value: 'performance' },
  { label: t('voc.catOther'), value: 'other' },
])

const priorityOptions = computed(() => [
  { label: t('voc.priLow'), value: 'low' as const },
  { label: t('voc.priMedium'), value: 'medium' as const },
  { label: t('voc.priHigh'), value: 'high' as const },
  { label: t('voc.priCritical'), value: 'critical' as const },
])

const statusOptions = computed(() => [
  { label: t('voc.stNew'), value: 'new' as const },
  { label: t('voc.stTriaged'), value: 'triaged' as const },
  { label: t('voc.stPlanned'), value: 'planned' as const },
  { label: t('voc.stInProgress'), value: 'in_progress' as const },
  { label: t('voc.stResolved'), value: 'resolved' as const },
  { label: t('voc.stIgnored'), value: 'ignored' as const },
])

const allPrefix = computed(() => ({ label: t('voc.all'), value: 'all' }))

function sentimentColor(s: string) {
  if (s === 'positive')
    return 'success'
  if (s === 'negative')
    return 'error'
  return 'neutral'
}

function priorityColor(p: string) {
  if (p === 'critical')
    return 'error'
  if (p === 'high')
    return 'warning'
  return 'neutral'
}

async function loadVoc() {
  loading.value = true
  localError.value = ''
  try {
    const params = new URLSearchParams({ limit: '50', offset: '0' })
    if (props.websiteId)
      params.set('websiteId', props.websiteId)
    if (filterSource.value !== 'all')
      params.set('source', filterSource.value)
    if (filterSentiment.value !== 'all')
      params.set('sentiment', filterSentiment.value)
    if (filterStatus.value !== 'all')
      params.set('status', filterStatus.value)
    if (filterPriority.value !== 'all')
      params.set('priority', filterPriority.value)
    if (q.value.trim())
      params.set('q', q.value.trim())

    const res = await api<VocResponse>(`/v1/voc?${params.toString()}`)
    items.value = res.items || []
    total.value = res.total || 0
    summary.value = res.summary || { bySentiment: {}, bySource: {}, byCategory: {}, byStatus: {} }
  }
  catch (e: unknown) {
    localError.value = error.value || (e instanceof Error ? e.message : t('errors.requestFailed'))
  }
  finally {
    loading.value = false
  }
}

function openCreateModal() {
  modalError.value = ''
  error.value = ''
  createOpen.value = true
}

watch(createOpen, (isOpen) => {
  if (isOpen) {
    modalError.value = ''
    error.value = ''
  }
})

async function createVoc() {
  if (!newContent.value.trim())
    return
  saving.value = true
  modalError.value = ''
  error.value = ''
  try {
    const tags = newTags.value.split(',').map(s => s.trim()).filter(Boolean)
    await api('/v1/voc', {
      method: 'POST',
      body: {
        ...(props.websiteId ? { websiteId: props.websiteId } : {}),
        source: newSource.value,
        sentiment: newSentiment.value,
        category: newCategory.value,
        priority: newPriority.value,
        title: newTitle.value.trim() || undefined,
        author: newAuthor.value.trim() || undefined,
        url: newUrl.value.trim() || undefined,
        tags,
        content: newContent.value.trim(),
      },
    })
    toast.add({ title: t('voc.created'), color: 'success' })
    createOpen.value = false
    newTitle.value = ''
    newAuthor.value = ''
    newUrl.value = ''
    newTags.value = ''
    newContent.value = ''
    await loadVoc()
  }
  catch (e: unknown) {
    modalError.value = error.value || (e instanceof Error ? e.message : t('errors.requestFailed'))
  }
  finally {
    saving.value = false
  }
}

async function triage(item: VocItemRecord, patch: Partial<Pick<VocItemRecord, 'status' | 'priority' | 'sentiment'>>) {
  try {
    await api(`/v1/voc/${encodeURIComponent(item.id)}`, {
      method: 'PATCH',
      body: patch,
    })
    toast.add({ title: t('voc.updated'), color: 'success' })
    await loadVoc()
  }
  catch (e: unknown) {
    localError.value = error.value || (e instanceof Error ? e.message : t('errors.requestFailed'))
  }
}

async function removeVoc(vocId: string) {
  try {
    await api(`/v1/voc/${encodeURIComponent(vocId)}`, { method: 'DELETE' })
    toast.add({ title: t('voc.deleted'), color: 'neutral' })
    await loadVoc()
  }
  catch (e: unknown) {
    localError.value = error.value || (e instanceof Error ? e.message : t('errors.requestFailed'))
  }
}

watch(
  () => [props.websiteId, filterSource.value, filterSentiment.value, filterStatus.value, filterPriority.value],
  () => void loadVoc(),
  { immediate: true },
)
</script>

<template>
  <div class="space-y-3">
    <!-- Header + Rollups -->
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="min-w-0 space-y-0.5">
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="text-xs font-semibold text-highlighted">
            {{ $t('voc.title') }}
          </h2>
          <span class="num rounded-full border border-default bg-default px-2 py-0.5 text-[11px] text-muted">
            {{ total }}
          </span>
          <UBadge
            v-for="(cnt, key) in summary.bySentiment"
            :key="`sent-${key}`"
            size="xs"
            variant="subtle"
            :color="sentimentColor(String(key))"
          >
            {{ key }}: {{ cnt }}
          </UBadge>
        </div>
        <p class="min-w-0 break-words text-[11px] text-muted">
          {{ $t('voc.subtitle') }}
        </p>
      </div>

      <UButton
        v-if="canCollect"
        size="xs"
        color="primary"
        icon="i-lucide-plus"
        @click="openCreateModal()"
      >
        {{ $t('voc.add') }}
      </UButton>
    </div>

    <!-- Filter Bar -->
    <div class="flex flex-wrap items-center gap-2 rounded-lg border border-default bg-default p-2.5">
      <UInput
        v-model="q"
        size="xs"
        icon="i-lucide-search"
        :placeholder="$t('voc.searchPlaceholder')"
        class="min-w-44 flex-1"
        @keyup.enter="loadVoc()"
      />
      <USelect v-model="filterSource" size="xs" :items="[allPrefix, ...sourceOptions]" class="w-28" :aria-label="$t('voc.source')" />
      <USelect v-model="filterSentiment" size="xs" :items="[allPrefix, ...sentimentOptions]" class="w-28" :aria-label="$t('voc.sentiment')" />
      <USelect v-model="filterStatus" size="xs" :items="[allPrefix, ...statusOptions]" class="w-28" :aria-label="$t('voc.status')" />
      <USelect v-model="filterPriority" size="xs" :items="[allPrefix, ...priorityOptions]" class="w-28" :aria-label="$t('voc.priority')" />
      <UButton
        size="xs"
        square
        variant="outline"
        color="neutral"
        icon="i-lucide-refresh-cw"
        :aria-label="$t('nav.refresh')"
        :title="$t('nav.refresh')"
        @click="loadVoc()"
      />
    </div>

    <UAlert v-if="localError" color="error" variant="subtle" :title="localError" />

    <div v-if="loading && !items.length" class="py-10 text-center text-xs text-muted">
      {{ $t('app.loading') }}
    </div>

    <div v-else-if="items.length" class="divide-y divide-default rounded-lg border border-default bg-default">
      <article v-for="item in items" :key="item.id" class="space-y-2 px-3 py-2.5">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0 max-w-full flex-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <UBadge size="xs" variant="subtle" color="primary" class="font-mono-tight">
                {{ item.source }}
              </UBadge>
              <UBadge size="xs" variant="subtle" :color="sentimentColor(item.sentiment)">
                {{ item.sentiment }}
              </UBadge>
              <UBadge size="xs" variant="subtle" :color="priorityColor(item.priority)">
                {{ item.priority }}
              </UBadge>
              <span class="text-[11px] text-muted">{{ item.category }}</span>
              <span v-if="item.author" class="text-[11px] font-medium text-highlighted">{{ item.author }}</span>
              <span class="num text-[11px] text-muted">{{ item.day }}</span>
            </div>
            <h3 v-if="item.title" class="mt-1 break-words text-[13px] font-semibold text-highlighted">
              {{ item.title }}
            </h3>
            <p class="mt-0.5 break-words whitespace-pre-wrap text-[13px] text-highlighted">
              {{ item.content }}
            </p>
            <div v-if="item.tags.length || safeHref(item.url)" class="mt-1 flex flex-wrap items-center gap-1.5">
              <span
                v-for="tag in item.tags"
                :key="tag"
                class="rounded bg-elevated px-1.5 py-0.5 text-[10px] text-muted"
              >
                #{{ tag }}
              </span>
              <a
                v-if="safeHref(item.url)"
                :href="safeHref(item.url)!"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-0.5 text-[11px] text-[var(--brand)] hover:underline"
              >
                <UIcon name="i-lucide-external-link" class="size-3" />
                link
              </a>
            </div>
          </div>

          <div v-if="canAdmin" class="flex flex-wrap items-center gap-1">
            <USelect
              :model-value="item.status"
              :items="statusOptions"
              size="xs"
              class="w-28"
              :aria-label="$t('voc.status')"
              @update:model-value="v => triage(item, { status: v as VocItemRecord['status'] })"
            />
            <USelect
              :model-value="item.priority"
              :items="priorityOptions"
              size="xs"
              class="w-24"
              :aria-label="$t('voc.priority')"
              @update:model-value="v => triage(item, { priority: v as VocItemRecord['priority'] })"
            />
            <UButton
              size="xs"
              square
              variant="ghost"
              color="error"
              icon="i-lucide-trash-2"
              :aria-label="$t('goals.remove')"
              :title="$t('goals.remove')"
              @click="removeVoc(item.id)"
            />
          </div>
        </div>
      </article>
    </div>

    <div v-else class="rounded-lg border border-default bg-default px-4 py-12 text-center text-xs text-muted">
      {{ $t('voc.empty') }}
    </div>

    <!-- Create VOC Modal -->
    <UModal v-model:open="createOpen" :title="$t('voc.add')">
      <template #body>
        <form id="pulse-voc-form" class="space-y-3" @submit.prevent="createVoc">
          <UAlert v-if="modalError" color="error" variant="subtle" :title="modalError" />
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="$t('voc.source')">
              <USelect v-model="newSource" :items="sourceOptions" class="w-full" />
            </UFormField>
            <UFormField :label="$t('voc.sentiment')">
              <USelect v-model="newSentiment" :items="sentimentOptions" class="w-full" />
            </UFormField>
            <UFormField :label="$t('voc.category')">
              <USelect v-model="newCategory" :items="categoryOptions" class="w-full" />
            </UFormField>
            <UFormField :label="$t('voc.priority')">
              <USelect v-model="newPriority" :items="priorityOptions" class="w-full" />
            </UFormField>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="$t('voc.titleLabel')">
              <UInput v-model="newTitle" class="w-full" />
            </UFormField>
            <UFormField :label="$t('voc.authorLabel')">
              <UInput v-model="newAuthor" class="w-full" />
            </UFormField>
          </div>
          <UFormField :label="$t('voc.contentLabel')" required>
            <UTextarea v-model="newContent" :rows="4" :placeholder="$t('voc.contentPlaceholder')" class="w-full" />
          </UFormField>
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="$t('voc.urlLabel')">
              <UInput v-model="newUrl" placeholder="https://..." class="w-full font-mono-tight" />
            </UFormField>
            <UFormField :label="$t('voc.tagsLabel')">
              <UInput v-model="newTags" placeholder="onboarding, billing" class="w-full" />
            </UFormField>
          </div>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" @click="createOpen = false">
            {{ $t('dashboard.cancel') }}
          </UButton>
          <UButton type="submit" form="pulse-voc-form" color="primary" :loading="saving" :disabled="!newContent.trim()">
            {{ $t('goals.save') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
