<script setup lang="ts">
import type { AuthSessionItem } from '~/composables/usePulseAdmin'
import type GlobalKeysPanel from './GlobalKeysPanel.vue'

const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ loggedOut: [] }>()

const { t, locale } = useI18n()
const toast = useToast()
const {
  user,
  authType,
  scopes,
  isGlobalAdmin,
  error,
  changePassword,
  fetchSessions,
  revokeSession,
  logoutAll,
  logout,
} = usePulseAdmin()

const activeTab = ref<'account' | 'keys'>('account')
const keysPanelRef = ref<InstanceType<typeof GlobalKeysPanel> | null>(null)

const tabItems = computed(() => [
  { label: t('account.tabAccount'), value: 'account', icon: 'i-lucide-shield-check' },
  { label: t('globalKeys.tabTitle'), value: 'keys', icon: 'i-lucide-key-round' },
])

const sessions = ref<AuthSessionItem[]>([])
const loadingSessions = ref(false)
const currentPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const changingPassword = ref(false)
const passwordError = ref('')
const busyAction = ref('')

function fmtTime(ts: number | null) {
  if (!ts)
    return '—'
  return new Date(ts).toLocaleString(locale.value, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

async function loadSessions() {
  if (!isGlobalAdmin.value)
    return
  loadingSessions.value = true
  try {
    sessions.value = await fetchSessions()
  }
  catch {
    sessions.value = []
  }
  finally {
    loadingSessions.value = false
  }
}

watch(open, (v) => {
  if (!v) {
    activeTab.value = 'account'
    keysPanelRef.value?.clearFlash()
    if (passwordError.value) {
      passwordError.value = ''
      error.value = ''
    }
    return
  }
  activeTab.value = 'account'
  passwordError.value = ''
  currentPassword.value = ''
  newPassword.value = ''
  confirmPassword.value = ''
  void loadSessions()
})

watch(activeTab, (tab) => {
  if (tab === 'keys') {
    void nextTick(() => {
      void keysPanelRef.value?.reload()
    })
  }
})

async function onChangePassword() {
  passwordError.value = ''
  if (newPassword.value.length < 12) {
    passwordError.value = t('setup.passwordTooShort')
    return
  }
  if (newPassword.value !== confirmPassword.value) {
    passwordError.value = t('setup.passwordMismatch')
    return
  }
  changingPassword.value = true
  try {
    await changePassword(currentPassword.value, newPassword.value)
    currentPassword.value = ''
    newPassword.value = ''
    confirmPassword.value = ''
    toast.add({ title: t('account.passwordUpdated'), color: 'success' })
    await loadSessions()
  }
  catch {
    passwordError.value = error.value || t('errors.requestFailed')
  }
  finally {
    changingPassword.value = false
  }
}

async function onRevoke(sessionId: string) {
  busyAction.value = sessionId
  try {
    const res = await revokeSession(sessionId)
    toast.add({ title: t('sessions.revoked'), color: 'neutral' })
    if (res.revokedCurrent) {
      open.value = false
      emit('loggedOut')
      return
    }
    await loadSessions()
  }
  catch {
    toast.add({ title: t('errors.requestFailed'), description: error.value, color: 'error' })
  }
  finally {
    busyAction.value = ''
  }
}

async function onLogoutAll() {
  busyAction.value = 'all'
  try {
    await logoutAll()
    toast.add({ title: t('sessions.logoutAllOk'), color: 'neutral' })
    open.value = false
    emit('loggedOut')
  }
  catch {
    toast.add({ title: t('errors.requestFailed'), description: error.value, color: 'error' })
  }
  finally {
    busyAction.value = ''
  }
}

async function onLogout() {
  await logout()
  open.value = false
  emit('loggedOut')
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="$t('account.title')"
    :ui="{ content: activeTab === 'keys' ? 'sm:max-w-2xl' : 'sm:max-w-lg' }"
  >
    <template #body>
      <div class="space-y-4">
        <UTabs
          v-if="isGlobalAdmin"
          v-model="activeTab"
          :items="tabItems"
          :content="false"
          size="sm"
          variant="pill"
        />

        <GlobalKeysPanel v-if="isGlobalAdmin && activeTab === 'keys'" ref="keysPanelRef" />

        <div v-else class="space-y-5">
          <section class="rounded-lg border border-default bg-elevated/40 p-3">
            <div class="text-xs font-semibold text-highlighted">
              {{ $t('account.profile') }}
            </div>
            <div v-if="authType === 'session' && user" class="mt-1.5 space-y-0.5 text-xs">
              <div class="break-all font-medium text-highlighted">
                {{ user.username }}
              </div>
              <div v-if="user.email" class="break-all text-muted">
                {{ user.email }}
              </div>
            </div>
            <div v-else class="mt-1.5 space-y-1 text-xs">
              <div class="font-medium text-highlighted">
                {{ $t('account.keySession') }}
              </div>
              <div class="font-mono-tight text-[11px] text-muted">
                {{ $t('site.scopes') }}: {{ scopes.join(', ') }}
              </div>
              <p class="text-[11px] text-muted">
                {{ $t('login.keyMemoryNote') }}
              </p>
            </div>
          </section>

          <section v-if="authType === 'session'" class="space-y-3 border-t border-default pt-4">
            <h3 class="text-xs font-semibold text-highlighted">
              {{ $t('account.changePassword') }}
            </h3>
            <form class="space-y-2.5" @submit.prevent="onChangePassword">
              <UFormField :label="$t('account.currentPassword')">
                <UInput v-model="currentPassword" type="password" autocomplete="current-password" class="w-full" />
              </UFormField>
              <UFormField :label="$t('account.newPassword')" :hint="$t('setup.passwordHint')">
                <UInput v-model="newPassword" type="password" autocomplete="new-password" class="w-full" />
              </UFormField>
              <UFormField :label="$t('account.confirmPassword')">
                <UInput v-model="confirmPassword" type="password" autocomplete="new-password" class="w-full" />
              </UFormField>
              <UAlert v-if="passwordError" color="error" variant="subtle" :title="passwordError" />
              <UButton type="submit" color="primary" :loading="changingPassword" :disabled="!currentPassword || !newPassword">
                {{ $t('account.changePassword') }}
              </UButton>
            </form>
          </section>

          <section v-if="isGlobalAdmin" class="space-y-2.5 border-t border-default pt-4">
            <div class="flex items-center justify-between">
              <h3 class="text-xs font-semibold text-highlighted">
                {{ $t('sessions.devices') }}
              </h3>
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-lucide-refresh-cw"
                square
                :aria-label="$t('nav.refresh')"
                :title="$t('nav.refresh')"
                :loading="loadingSessions"
                @click="loadSessions"
              />
            </div>

            <div v-if="sessions.length" class="divide-y divide-default rounded-lg border border-default">
              <div
                v-for="s in sessions"
                :key="s.id"
                class="flex items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <span class="truncate font-medium text-highlighted">{{ s.deviceLabel }}</span>
                    <UBadge v-if="s.current" size="xs" color="primary" variant="subtle" class="shrink-0">
                      {{ $t('sessions.currentDevice') }}
                    </UBadge>
                    <UBadge v-if="s.revokedAt" size="xs" color="neutral" variant="subtle" class="shrink-0">
                      {{ $t('sessions.revokedStatus') }}
                    </UBadge>
                  </div>
                  <div class="num text-[11px] text-muted">
                    {{ $t('sessions.lastSeen') }}: {{ fmtTime(s.lastSeenAt) }} · {{ $t('sessions.expiresAt') }}: {{ fmtTime(s.expiresAt) }}
                  </div>
                </div>
                <UButton
                  v-if="!s.revokedAt"
                  size="xs"
                  variant="ghost"
                  color="error"
                  class="shrink-0"
                  :loading="busyAction === s.id"
                  @click="onRevoke(s.id)"
                >
                  {{ $t('sessions.revoke') }}
                </UButton>
              </div>
            </div>
            <p v-else class="text-xs text-muted">
              {{ $t('sessions.noSessions') }}
            </p>
          </section>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full flex-wrap items-center justify-between gap-2">
        <UButton
          v-if="isGlobalAdmin && activeTab === 'account'"
          variant="soft"
          color="error"
          :loading="busyAction === 'all'"
          @click="onLogoutAll"
        >
          {{ $t('sessions.logoutAll') }}
        </UButton>
        <div class="ml-auto flex gap-2">
          <UButton variant="ghost" color="neutral" @click="open = false">
            {{ $t('dashboard.close') }}
          </UButton>
          <UButton variant="outline" color="neutral" icon="i-lucide-log-out" @click="onLogout">
            {{ $t('nav.logout') }}
          </UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>
