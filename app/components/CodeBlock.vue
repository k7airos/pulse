<script setup lang="ts">
/** A snippet to copy; one click selects all of it where the clipboard is blocked. */
defineProps<{ code: string, label?: string }>()
const copy = useCopy()
</script>

<template>
  <div class="relative min-w-0 overflow-hidden rounded-md border border-default bg-muted">
    <p v-if="label" class="font-mono-tight truncate pl-3 pr-20 pt-2 text-[11px] text-muted">
      {{ label }}
    </p>
    <pre class="font-mono-tight select-all whitespace-pre-wrap break-all py-2 pl-3 pr-20 text-[12px] leading-relaxed text-highlighted">{{ code }}</pre>
    <UButton size="xs" variant="ghost" color="neutral" icon="i-lucide-copy" class="absolute right-1 top-1" @click="copy(code)">
      {{ $t('docs.copy') }}
    </UButton>
  </div>
</template>
