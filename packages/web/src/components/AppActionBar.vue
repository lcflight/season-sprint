<template>
  <nav class="app-action-bar" aria-label="Main">
    <button
      type="button"
      class="aab-side"
      :aria-label="onRecords ? 'Back to main screen' : 'Records and seasons'"
      @click="toggle"
    >
      <svg
        viewBox="0 0 24 24"
        width="26"
        height="26"
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path v-if="onRecords" d="M15 5l-7 7 7 7" />
        <path v-else d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
      </svg>
    </button>
    <button v-if="addLabel" type="button" class="aab-add" @click="add">{{ addLabel }}</button>
  </nav>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAppMode } from '@/composables/useAppMode'

const route = useRoute()
const router = useRouter()
const { activeView, adding, addLabel } = useAppMode()
const onRecords = computed(() => activeView.value === 'records')

// This button is right under the sheet's Save: the second tap of a double one lands here.
const DOUBLE_TAP_MS = 500
let closedAt = -Infinity
watch(adding, (open) => !open && (closedAt = performance.now()), { flush: 'sync' })
function add() {
  if (performance.now() - closedAt > DOUBLE_TAP_MS) adding.value = true
}

function toggle() {
  if (!onRecords.value) router.push({ path: route.path, query: { view: 'records' } })
  else if (window.history.state?.back) router.back()
  else router.replace(route.path)
}
</script>

<style scoped>
.app-action-bar {
  /* Not positioned: dialogs from the scrolling pane have to cover it. */
  flex: none;
  display: grid;
  grid-template-columns: 60px minmax(0, 1fr);
  gap: 10px;
  padding: 10px max(16px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom))
    max(16px, env(safe-area-inset-left));
  background: var(--bg);
}
.app-action-bar button {
  height: 60px;
  padding: 0;
  border: 0;
  border-radius: 18px;
}
.aab-side {
  background: color-mix(in oklab, var(--text) 9%, var(--bg));
}
.aab-add {
  background: var(--primary);
  color: var(--bg);
  font-size: 19px;
  font-weight: 800;
  letter-spacing: 0;
  text-transform: none;
}
</style>
