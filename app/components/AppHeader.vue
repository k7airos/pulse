<script setup lang="ts">
defineProps<{ showLogout?: boolean, minimal?: boolean }>()
const emit = defineEmits<{ logout: [] }>()

const route = useRoute()
const { isLoggedIn, user } = usePulseAdmin()
const accountOpen = ref(false)

const isCockpit = computed(() => route.path === '/cockpit' || route.path.startsWith('/cockpit/'))
const isDocs = computed(() => route.path === '/docs' || route.path.startsWith('/docs/'))
</script>

<template>
  <header
    class="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-default bg-default/95 px-3 backdrop-blur sm:px-4"
  >
    <NuxtLink
      to="/"
      class="flex shrink-0 items-center gap-2 text-highlighted"
      :aria-label="$t('app.name')"
    >
      <span class="grid size-6 place-items-center rounded-md bg-[var(--brand)] text-[var(--on-brand)]">
        <UIcon name="i-lucide-activity" class="size-3.5" />
      </span>
      <span class="text-sm font-semibold tracking-tight">{{ $t('app.name') }}</span>
    </NuxtLink>

    <div class="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-muted">
      <slot name="crumb" />
    </div>

    <div class="flex shrink-0 items-center gap-1">
      <slot name="actions" />
      <UButton
        v-if="!minimal && isLoggedIn"
        :to="isCockpit ? route.fullPath : '/cockpit'"
        :variant="isCockpit ? 'subtle' : 'ghost'"
        :color="isCockpit ? 'primary' : 'neutral'"
        icon="i-lucide-gauge"
        :aria-label="$t('nav.cockpit')"
        :aria-current="isCockpit ? 'page' : undefined"
        :title="$t('nav.cockpit')"
        class="w-8 px-0 sm:w-auto sm:px-2.5"
        :class="isCockpit ? 'font-semibold' : ''"
      >
        <span class="hidden sm:inline">{{ $t('nav.cockpit') }}</span>
      </UButton>
      <UButton
        v-if="!minimal"
        to="/docs"
        :variant="isDocs ? 'subtle' : 'ghost'"
        :color="isDocs ? 'primary' : 'neutral'"
        icon="i-lucide-book-open"
        :aria-label="$t('nav.docs')"
        :aria-current="isDocs ? 'page' : undefined"
        :title="$t('nav.docs')"
        class="hidden sm:inline-flex sm:w-8 sm:px-0 md:w-auto md:px-2.5"
        :class="isDocs ? 'font-semibold' : ''"
      >
        <span class="hidden md:inline">{{ $t('nav.docs') }}</span>
      </UButton>
      <LocaleSwitcher />
      <UColorModeButton variant="ghost" color="neutral" square />
      <UButton
        v-if="showLogout && isLoggedIn"
        variant="ghost"
        color="neutral"
        icon="i-lucide-shield-check"
        :aria-label="$t('account.title')"
        :title="$t('account.title')"
        class="w-8 px-0 md:w-auto md:px-2.5"
        @click="accountOpen = true"
      >
        <span class="hidden max-w-28 truncate text-xs md:inline">{{ user?.username || $t('account.keySession') }}</span>
      </UButton>
      <UButton
        v-if="showLogout"
        variant="ghost"
        color="neutral"
        icon="i-lucide-log-out"
        square
        :aria-label="$t('nav.logout')"
        :title="$t('nav.logout')"
        @click="emit('logout')"
      />
    </div>
  </header>

  <AccountModal v-if="showLogout && isLoggedIn" v-model:open="accountOpen" @logged-out="emit('logout')" />
</template>
