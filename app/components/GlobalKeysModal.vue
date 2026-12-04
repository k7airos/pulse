<script setup lang="ts">
import type GlobalKeysPanel from './GlobalKeysPanel.vue'

const open = defineModel<boolean>('open', { default: false })
const panelRef = ref<InstanceType<typeof GlobalKeysPanel> | null>(null)

watch(open, (v) => {
  if (v) {
    void nextTick(() => {
      void panelRef.value?.reload()
    })
  }
  else {
    panelRef.value?.clearFlash()
  }
})
</script>

<template>
  <UModal
    v-model:open="open"
    :title="$t('globalKeys.title')"
    :description="$t('globalKeys.description')"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <GlobalKeysPanel ref="panelRef" />
    </template>

    <template #footer>
      <div class="flex w-full justify-end">
        <UButton variant="ghost" color="neutral" @click="open = false">
          {{ $t('dashboard.close') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
