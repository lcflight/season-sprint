<template>
  <div v-if="isStuck" class="sign-in-stuck" role="alert">
    <h1>Couldn't load sign-in</h1>
    <p v-if="isOffline">You're offline. This page tries again once you're back online.</p>
    <p v-else>Check your connection. An ad blocker or privacy extension can also block it.</p>
    <button type="button" class="btn-primary" @click="retry">Try again</button>
  </div>
  <div v-else class="auth-loading" role="status" aria-live="polite">
    <span class="auth-spinner" aria-hidden="true"></span>
    <span class="auth-loading-sr">Loading…</span>
  </div>
</template>

<script setup lang="ts">
// Shown while Clerk loads. If that takes too long it says so; when Clerk turns up
// after all, App.vue replaces this with the app.
import { onBeforeUnmount, onMounted, ref } from 'vue'

const PATIENCE_MS = 10_000

const isStuck = ref(false)
const isOffline = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

function giveUp() {
  isOffline.value = navigator.onLine === false
  isStuck.value = true
}
// Clerk only loads along with the page.
const retry = () => window.location.reload()

onMounted(() => {
  if (navigator.onLine === false) giveUp()
  else timer = setTimeout(giveUp, PATIENCE_MS)
  window.addEventListener('online', retry)
})
onBeforeUnmount(() => {
  clearTimeout(timer)
  window.removeEventListener('online', retry)
})
</script>

<style scoped>
.sign-in-stuck {
  display: grid;
  justify-items: center;
  align-content: center;
  gap: 12px;
  min-height: 50vh;
  padding: 24px 16px;
}
.sign-in-stuck h1 {
  margin: 0;
  font-size: 22px;
  color: var(--text-strong);
}
.sign-in-stuck p {
  margin: 0;
  max-width: 28em;
  line-height: 1.5;
}
</style>
