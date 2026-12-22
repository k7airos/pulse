<script setup lang="ts">
import type { SegmentRef } from '~~/server/utils/store/insights'

const props = defineProps<{
  siteId: string
  /** What the change can be aimed at, grouped; the first entry is the whole site. */
  targets: Array<Array<{ label: string, value?: string, type?: 'label' }>>
  /** Taken from the finding that led to the change. */
  segment?: (SegmentRef & { label: string }) | null
}>()
const emit = defineEmits<{ saved: [] }>()
const open = defineModel<boolean>('open', { default: false })

const { t } = useI18n()
const toast = useToast()
const { api, error } = usePulseAdmin()

const today = () => new Date().toLocaleDateString('sv-SE') // YYYY-MM-DD
const title = ref('')
const day = ref('')
const target = ref('')
const saving = ref(false)
const failure = ref('')

const items = computed(() => {
  const s = props.segment
  const value = s ? `${s.dim}:${s.value}` : ''
  return s && !props.targets.flat().some(o => o.value === value) ? [...props.targets, [{ label: s.label, value }]] : props.targets
})

watch(open, (v) => {
  if (!v)
    return
  title.value = ''
  day.value = today()
  failure.value = ''
  target.value = props.segment ? `${props.segment.dim}:${props.segment.value}` : 'site'
})

async function save() {
  if (!title.value.trim() || saving.value)
    return
  saving.value = true
  failure.value = ''
  const i = target.value.indexOf(':')
  try {
    await api(`/v1/websites/${props.siteId}/changes`, {
      method: 'POST',
      body: {
        title: title.value.trim(),
        // The server knows which day "today" is in the timezone of the site.
        ...(day.value && day.value !== today() ? { day: day.value } : {}),
        segment: i > 0 ? { dim: target.value.slice(0, i), value: target.value.slice(i + 1) } : null,
      },
    })
    open.value = false
    toast.add({ title: t('insights.logged'), color: 'success' })
    emit('saved')
  }
  catch {
    failure.value = error.value
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="$t('insights.log')" :description="$t('insights.logDesc')">
    <template #body>
      <form id="pulse-log-change" class="space-y-3" @submit.prevent="save">
        <UAlert v-if="failure" color="error" variant="subtle" :title="failure" />
        <UFormField :label="$t('insights.logTitle')" required>
          <UInput v-model="title" maxlength="200" :placeholder="$t('insights.logPlaceholder')" class="w-full" autofocus />
        </UFormField>
        <div class="grid gap-3 sm:grid-cols-2">
          <UFormField :label="$t('insights.logTarget')">
            <USelectMenu v-model="target" :items="items" value-key="value" class="w-full" :search-input="{ placeholder: $t('insights.searchTarget') }" />
          </UFormField>
          <UFormField :label="$t('insights.logDay')">
            <UInput v-model="day" type="date" :max="today()" class="w-full" />
          </UFormField>
        </div>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton variant="ghost" color="neutral" @click="open = false">
          {{ $t('dashboard.cancel') }}
        </UButton>
        <UButton type="submit" form="pulse-log-change" color="primary" :loading="saving" :disabled="!title.trim()">
          {{ $t('goals.save') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
