<template>
  <!-- Always there, so a screen reader notices when a message appears in it. -->
  <div class="unsaved" role="status">
    <div v-if="unsent.length" class="us-note">
      <p>
        <strong>Not saved yet:</strong> {{ list(unsent) }}.
        {{ kept ? "Kept on this device; we'll keep trying to save." : "Keep this page open until it's saved." }}
      </p>
      <button type="button" @click="$emit('retry')">{{ retrying ? 'Trying…' : 'Retry' }}</button>
    </div>
    <div v-if="conflicts.length" class="us-note">
      <p>
        <strong>Changed somewhere else since:</strong> {{ list(conflicts, true) }}. The saved score was kept, not yours.
      </p>
      <button type="button" @click="$emit('overwrite')">Use mine</button>
      <button type="button" class="btn-ghost" @click="$emit('dismiss', 'conflict')">Keep saved</button>
    </div>
    <div v-if="rejected.length" class="us-note">
      <p>
        <strong>Couldn't be saved:</strong> {{ list(rejected) }}. The server didn't accept it, so your saved scores
        haven't changed.
      </p>
      <button type="button" class="btn-ghost" @click="$emit('dismiss', 'rejected')">Dismiss</button>
    </div>
  </div>
</template>

<script setup lang="ts">
// Changes to scores that didn't reach the server, from usePointsData's `unsaved`.

import { type PropType } from 'vue'
import type { Problem, UnsavedScore } from '@/services/scoreSync'

// eslint-disable-next-line no-undef
defineProps({
  unsent: { type: Array as PropType<UnsavedScore[]>, default: () => [] },
  conflicts: { type: Array as PropType<UnsavedScore[]>, default: () => [] },
  rejected: { type: Array as PropType<UnsavedScore[]>, default: () => [] },
  // The unsent ones are stored, so they survive closing the page.
  kept: { type: Boolean, default: true },
  retrying: { type: Boolean, default: false },
})
// eslint-disable-next-line no-undef
defineEmits<{ retry: []; overwrite: []; dismiss: [problem: Problem] }>()

const SHOWN = 3
const dayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
const score = (y: number | null) => (y === null ? 'removed' : y.toLocaleString())

function list(changes: UnsavedScore[], both?: boolean) {
  const items = changes.slice(0, SHOWN).map(({ date, y, saved }) => {
    const day = dayFormat.format(new Date(`${date}T00:00:00Z`))
    return both ? `${day} (saved: ${score(saved)}, yours: ${score(y)})` : `${day} (${score(y)})`
  })
  if (changes.length > SHOWN) items.push(`and ${changes.length - SHOWN} more`)
  return items.join(', ')
}
</script>

<style scoped>
/* Out of the way of the app layout's gaps while there is nothing to say. */
.unsaved:empty {
  position: absolute;
}
.us-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 10px 14px;
  border: 1px solid color-mix(in oklab, #f59e0b 45%, var(--surface));
  border-radius: 8px;
  background: color-mix(in oklab, #f59e0b 12%, var(--surface));
  color: var(--text);
  font-size: 13px;
  line-height: 1.4;
}
.us-note p {
  flex: 1 1 240px;
  margin: 0;
}
</style>
