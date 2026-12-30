<template>
  <header class="app-top-bar">
    <button v-if="canGoBack" class="atb-back" type="button" aria-label="Back" @click="goBack">
      <svg
        viewBox="0 0 24 24"
        width="24"
        height="24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.25"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M15 5l-7 7 7 7" />
      </svg>
    </button>
    <AppPicker
      v-if="showModes"
      class="atb-modes"
      :model-value="route.path"
      :options="modes"
      label="Game mode"
      @update:model-value="router.push($event)"
    >
      {{ modes.find((m) => m.value === route.path)?.label }}
    </AppPicker>
    <h1 v-else class="atb-title">{{ route.meta.title || 'Season Sprint' }}</h1>

    <div class="atb-user">
      <SignedIn v-if="clerkEnabled"><UserMenu /></SignedIn>
      <UserMenu v-else dev />
    </div>
  </header>
</template>

<script setup lang="ts">
// Top bar of the installed-app layout (see useAppMode). HeaderBar is the
// browser counterpart.
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { SignedIn } from '@clerk/vue'
import AppPicker from '@/components/AppPicker.vue'
import UserMenu from '@/components/UserMenu.vue'
import { useFlags } from '@/composables/useFlags'
import { useOnboarding } from '@/composables/useOnboarding'
import { isClerkEnabled } from '@/services/clerk'

const route = useRoute()
const router = useRouter()
const clerkEnabled = isClerkEnabled()
const { isDashboardVisible } = useOnboarding()

const { flags, loaded } = useFlags()
const noRanked = computed(() => loaded.value && !flags.ranked)
// Same rule as ModeSwitcher: without the flag Ranked is listed but can't be picked.
const modes = computed(() => [
  { value: '/world-tour', label: 'World Tour' },
  { value: '/ranked', label: noRanked.value ? 'Ranked (soon)' : 'Ranked', disabled: noRanked.value },
])
const showModes = computed(() => !!route.meta.modeSwitcher && isDashboardVisible.value)
// Every screen that isn't a mode dashboard was pushed on top of one.
const canGoBack = computed(() => !!route.name && !route.meta.modeSwitcher)

function goBack() {
  // Opened directly (no in-app history): back means home.
  if (window.history.state?.back) router.back()
  else router.replace('/world-tour')
}
</script>

<style scoped>
/* No backdrop-filter or transform here: either would trap the account sheet,
   which is position: fixed inside this bar. */
.app-top-bar {
  position: relative;
  z-index: 45;
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 52px;
  padding: env(safe-area-inset-top) max(16px, env(safe-area-inset-right)) 0 max(16px, env(safe-area-inset-left));
  background: var(--bg);
}
.atb-title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 0;
  text-transform: none;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.atb-back {
  width: 44px;
  height: 44px;
  margin: 0 -8px 0 -12px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--primary);
}
.atb-user {
  display: flex;
  margin-left: auto;
}
.atb-modes {
  min-height: 44px;
  font-size: 17px;
  font-weight: 700;
  color: var(--text-strong);
}
</style>
