<script setup lang="ts">
export interface GlobalKeyItem {
  id: string
  websiteId: string | null
  name: string
  keyPrefix: string
  scopes: string
  createdAt: number
  revokedAt: number | null
  lastUsedAt: number | null
}

const { t, locale } = useI18n()
const toast = useToast()
const { api, error } = usePulseAdmin()
const origin = useRequestURL().origin

const keys = ref<GlobalKeyItem[]>([])
const loading = ref(false)
const creating = ref(false)
const newName = ref('')
const scopeRead = ref(true)
const scopeCollect = ref(false)
const scopeAdmin = ref(false)
const newKeyFlash = ref('')
const armedRevokeId = ref('')
const revokingId = ref('')

let armTimer: ReturnType<typeof setTimeout> | null = null

const selectedScopes = computed(() => {
  const list: Array<'read' | 'collect' | 'admin'> = []
  if (scopeRead.value)
    list.push('read')
  if (scopeCollect.value)
    list.push('collect')
  if (scopeAdmin.value)
    list.push('admin')
  return list
})

const mcpConfigSnippet = computed(() => {
  if (!newKeyFlash.value)
    return ''
  return JSON.stringify(
    {
      mcpServers: {
        pulse: {
          url: `${origin}/v1/mcp`,
          headers: {
            Authorization: `Bearer ${newKeyFlash.value}`,
          },
        },
      },
    },
    null,
    2,
  )
})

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

function clearFlash() {
  newKeyFlash.value = ''
}

async function reload() {
  loading.value = true
  try {
    const res = await api<{ keys: GlobalKeyItem[] }>('/v1/keys')
    keys.value = res.keys || []
  }
  catch {
    keys.value = []
  }
  finally {
    loading.value = false
  }
}

async function copyText(text: string, successTitle?: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.add({ title: successTitle || t('docs.copied'), color: 'success' })
  }
  catch {
    toast.add({ title: t('docs.copyFail'), color: 'error' })
  }
}

async function createKey() {
  const scopes = selectedScopes.value
  if (!scopes.length) {
    toast.add({ title: t('globalKeys.needScope'), color: 'warning' })
    return
  }

  const shortTs = Date.now().toString(36).slice(-4)
  const name = newName.value.trim() || `global-${scopes.join('-')}-${shortTs}`

  creating.value = true
  try {
    const res = await api<{ key: { key: string } }>('/v1/keys', {
      method: 'POST',
      body: { name, scopes },
    })
    newKeyFlash.value = res.key.key
    newName.value = ''
    toast.add({ title: t('globalKeys.created'), description: t('site.keyCreatedDesc'), color: 'success' })
    await reload()
  }
  catch {
    toast.add({ title: t('errors.requestFailed'), description: error.value, color: 'error' })
  }
  finally {
    creating.value = false
  }
}

async function onRevoke(id: string) {
  if (armedRevokeId.value !== id) {
    armedRevokeId.value = id
    if (armTimer)
      clearTimeout(armTimer)
    armTimer = setTimeout(() => {
      if (armedRevokeId.value === id)
        armedRevokeId.value = ''
    }, 4000)
    return
  }

  armedRevokeId.value = ''
  if (armTimer) {
    clearTimeout(armTimer)
    armTimer = null
  }

  revokingId.value = id
  try {
    await api(`/v1/keys/${encodeURIComponent(id)}`, { method: 'DELETE' })
    toast.add({ title: t('site.revoked'), color: 'neutral' })
    await reload()
  }
  catch {
    toast.add({ title: t('errors.requestFailed'), description: error.value, color: 'error' })
  }
  finally {
    revokingId.value = ''
  }
}

function scopeBadgeColor(scope: string) {
  if (scope === 'admin')
    return 'warning'
  if (scope === 'read')
    return 'primary'
  return 'neutral'
}

onMounted(() => {
  void reload()
})

onBeforeUnmount(() => {
  if (armTimer)
    clearTimeout(armTimer)
})

defineExpose({ reload, clearFlash })
</script>

<template>
  <div class="space-y-4">
    <p class="text-xs text-muted">
      {{ $t('globalKeys.hint') }}
    </p>

    <form class="space-y-3 rounded-lg border border-default bg-elevated/40 p-3" @submit.prevent="createKey">
      <div class="flex flex-wrap items-end gap-2">
        <UFormField :label="$t('globalKeys.nameLabel')" class="min-w-44 flex-1">
          <UInput
            v-model="newName"
            size="sm"
            :placeholder="$t('globalKeys.namePlaceholder')"
            class="w-full"
          />
        </UFormField>
        <UButton
          type="submit"
          size="sm"
          color="primary"
          icon="i-lucide-plus"
          :loading="creating"
          :disabled="!selectedScopes.length"
        >
          {{ $t('globalKeys.create') }}
        </UButton>
      </div>

      <div class="space-y-1.5">
        <div class="text-xs font-medium text-highlighted">
          {{ $t('globalKeys.scopesLabel') }}
        </div>
        <div class="flex flex-wrap gap-x-4 gap-y-2">
          <UCheckbox v-model="scopeRead" :label="$t('globalKeys.scopeRead')" />
          <UCheckbox v-model="scopeCollect" :label="$t('globalKeys.scopeCollect')" />
          <UCheckbox v-model="scopeAdmin" :label="$t('globalKeys.scopeAdmin')" />
        </div>
      </div>

      <UAlert
        v-if="scopeAdmin"
        color="warning"
        variant="subtle"
        icon="i-lucide-shield-alert"
        :title="$t('globalKeys.adminWarning')"
      />
    </form>

    <section
      v-if="newKeyFlash"
      class="space-y-2.5 rounded-lg border border-[var(--brand)]/30 bg-[var(--brand-wash)] p-3"
    >
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0 flex-1">
          <div class="text-xs font-semibold text-highlighted">
            {{ $t('site.keyOnceTitle') }}
          </div>
          <code class="font-mono-tight mt-1 block break-all text-xs text-highlighted">
            {{ newKeyFlash }}
          </code>
        </div>
        <UButton
          size="xs"
          variant="soft"
          color="neutral"
          icon="i-lucide-copy"
          square
          :aria-label="$t('docs.copy')"
          :title="$t('docs.copy')"
          @click="copyText(newKeyFlash)"
        />
      </div>

      <div class="space-y-1.5 border-t border-default/70 pt-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-[11px] font-semibold text-highlighted">
            {{ $t('globalKeys.mcpSnippetLabel') }}
          </span>
          <div class="flex items-center gap-1.5">
            <UButton
              size="xs"
              variant="soft"
              color="primary"
              icon="i-lucide-copy"
              @click="copyText(mcpConfigSnippet, $t('globalKeys.mcpCopied'))"
            >
              {{ $t('globalKeys.copyMcp') }}
            </UButton>
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              @click="clearFlash"
            >
              {{ $t('globalKeys.dismiss') }}
            </UButton>
          </div>
        </div>
        <pre class="font-mono-tight overflow-x-auto rounded-md border border-default bg-default/90 p-2.5 text-[11px] leading-relaxed text-highlighted">{{ mcpConfigSnippet }}</pre>
      </div>
    </section>

    <div class="overflow-x-auto rounded-lg border border-default">
      <table v-if="keys.length" class="dt">
        <thead>
          <tr>
            <th>{{ $t('site.name') }}</th>
            <th>{{ $t('site.scopes') }}</th>
            <th class="hidden sm:table-cell">
              {{ $t('site.lastUsed') }}
            </th>
            <th>{{ $t('site.status') }}</th>
            <th class="w-24" />
          </tr>
        </thead>
        <tbody>
          <tr v-for="k in keys" :key="k.id">
            <td>
              <div class="font-medium text-highlighted">
                {{ k.name }}
              </div>
              <div class="font-mono-tight text-[11px] text-muted">
                {{ k.keyPrefix }}…
              </div>
            </td>
            <td>
              <div class="inline-flex flex-wrap justify-end gap-1">
                <UBadge
                  v-for="s in k.scopes.split(',').map(x => x.trim()).filter(Boolean)"
                  :key="s"
                  size="xs"
                  variant="subtle"
                  :color="scopeBadgeColor(s)"
                >
                  {{ s }}
                </UBadge>
              </div>
            </td>
            <td class="num hidden text-xs text-muted sm:table-cell">
              {{ fmtTime(k.lastUsedAt) }}
            </td>
            <td>
              <UBadge
                size="xs"
                variant="subtle"
                :color="k.revokedAt ? 'neutral' : 'success'"
              >
                {{ k.revokedAt ? $t('site.statusRevoked') : $t('site.active') }}
              </UBadge>
            </td>
            <td>
              <UButton
                v-if="!k.revokedAt"
                size="xs"
                color="error"
                :variant="armedRevokeId === k.id ? 'solid' : 'ghost'"
                :loading="revokingId === k.id"
                @click="onRevoke(k.id)"
              >
                {{ armedRevokeId === k.id ? $t('site.revokeConfirm') : $t('site.revoke') }}
              </UButton>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-else class="px-3 py-6 text-center text-xs text-muted">
        {{ loading ? $t('app.loading') : $t('globalKeys.empty') }}
      </p>
    </div>
  </div>
</template>
