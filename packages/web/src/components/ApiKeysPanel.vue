<template>
  <div class="api-keys-panel">
    <p class="muted key-intro">
      A key lets a script of your own read and change your scores. It's shown only once, so copy it before you leave
      this page.
    </p>

    <!-- Create form -->
    <form class="create-row" @submit.prevent="onCreate">
      <input
        v-model.trim="newName"
        type="text"
        placeholder="Key name (e.g. laptop)"
        maxlength="64"
        aria-label="Key name"
      />
      <button type="submit" class="btn-primary" :disabled="!newName || creating">
        {{ creating ? '...' : 'Create' }}
      </button>
    </form>

    <!-- Newly created key (show once) -->
    <div v-if="justCreated" class="created-key-banner">
      <div class="setting-title">New key created — copy it now</div>
      <div class="key-display">
        <code>{{ justCreated.key }}</code>
        <button class="btn-ghost" @click="copyKey">{{ copied ? 'Copied' : 'Copy' }}</button>
      </div>
      <p v-if="copyFailed" class="error" role="alert">Couldn't copy it. Select the key and copy it yourself.</p>
    </div>

    <!-- Error -->
    <p v-if="error" class="error" role="alert">{{ error }}</p>

    <!-- Key list -->
    <p v-if="isLoading" class="muted">Loading...</p>
    <p v-else-if="isLoaded && !apiKeys.length" class="muted">No API keys yet.</p>
    <ul v-else-if="apiKeys.length" class="points-ul">
      <li v-for="key in apiKeys" :key="key.id">
        <div class="key-info">
          <span class="key-name">{{ key.name }}</span>
          <code class="key-prefix">{{ key.keyPrefix }}...</code>
          <span class="muted key-date">{{ formatDate(key.createdAt) }}</span>
        </div>
        <div class="row-actions">
          <button class="btn-ghost btn-danger" @click="onRevoke(key.id)">Revoke</button>
        </div>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useApiKeys } from '@/composables/useApiKeys'
import type { CreateApiKeyAnswer } from '@season-sprint/shared'

const { apiKeys, isLoading, isLoaded, error, load, create, revoke } = useApiKeys()

const newName = ref('')
const creating = ref(false)
const justCreated = ref<CreateApiKeyAnswer | null>(null) // the only time the key itself is known
const copied = ref(false)
const copyFailed = ref(false)

onMounted(load)

async function onCreate() {
  if (creating.value || !newName.value || newName.value.length > 64) return
  creating.value = true
  const result = await create(newName.value)
  if (result?.key) {
    justCreated.value = result
    copied.value = copyFailed.value = false
    newName.value = ''
  }
  creating.value = false
}

async function onRevoke(keyId: string) {
  if ((await revoke(keyId)) && justCreated.value?.id === keyId) justCreated.value = null
}

async function copyKey() {
  try {
    await navigator.clipboard.writeText(justCreated.value!.key)
    copied.value = true
    copyFailed.value = false
  } catch {
    copied.value = false
    copyFailed.value = true
  }
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString()
}
</script>

<style scoped>
.key-intro {
  font-size: 12px;
  margin-bottom: 12px;
}

.create-row {
  display: flex;
  gap: 8px;
  margin-bottom: 16px;
}

.create-row input {
  flex: 1;
}

.created-key-banner {
  margin-bottom: 16px;
  padding: 12px;
  border-radius: 10px;
  border: 1px solid color-mix(in oklab, var(--success) 40%, var(--surface));
  background: color-mix(in oklab, var(--success) 6%, var(--surface));
}

.key-display {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.key-display code {
  flex: 1;
  padding: 8px;
  border-radius: 6px;
  background: color-mix(in oklab, var(--surface) 80%, #000);
  font-size: 12px;
  word-break: break-all;
  color: var(--text-strong);
}

.key-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}

.key-name {
  font-weight: 800;
  text-transform: uppercase;
  font-size: 12px;
  letter-spacing: 0.03em;
  color: var(--text-strong);
}

.key-prefix {
  font-size: 12px;
  color: var(--muted);
}

.key-date {
  font-size: 11px;
}

.error {
  color: var(--danger);
  font-size: 12px;
  margin-bottom: 8px;
}

@media (max-width: 480px) {
  .create-row {
    flex-direction: column;
  }
  .key-info {
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
  }
}
</style>
