<script setup lang="ts">
defineProps<{
  text: string
  title?: string
  ariaLabel?: string
}>()
</script>

<template>
  <UPopover mode="hover" :content="{ side: 'top', align: 'center', sideOffset: 6 }">
    <button
      type="button"
      class="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:text-highlighted focus-visible:outline-2 focus-visible:outline-[var(--family-focus)]"
      :aria-label="ariaLabel || title || text"
    >
      <UIcon name="i-lucide-circle-help" class="size-3.5" />
    </button>

    <template #content>
      <div class="max-w-xs space-y-1 p-2.5 text-xs leading-relaxed text-default">
        <div v-if="title" class="font-semibold text-highlighted">
          {{ title }}
        </div>
        <p class="whitespace-pre-line text-muted">
          {{ text }}
        </p>
      </div>
    </template>
  </UPopover>
</template>
