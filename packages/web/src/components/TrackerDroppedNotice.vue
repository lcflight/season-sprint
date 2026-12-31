<template>
  <!-- Always there, so a screen reader notices when the message appears in it. -->
  <div role="status">
    <div v-if="show" class="td-note">
      <p>
        <strong>Your screen tracker stopped unexpectedly {{ when }}.</strong>
        The browser closed or restarted the page. Scores from after that may be missing.
      </p>
      <button v-if="supported" type="button" class="btn-primary" @click="begin">Start tracking</button>
      <button type="button" class="btn-ghost" @click="droppedAt = null">OK</button>
    </div>
  </div>
</template>

<script setup lang="ts">
// Tells people that their tracker was dropped, as they may not have noticed.
import { computed, onMounted, ref, watch } from 'vue'
import { useFlags } from '@/composables/useFlags'
import { useScreenTracker } from '@/composables/useScreenTracker'
import { settleRuns } from '@/tracker/trackerRuns'

const { flags } = useFlags()
const { state, start, isSupported } = useScreenTracker()
const supported = isSupported()
const droppedAt = ref<number | null>(null)
onMounted(async () => (droppedAt.value = await settleRuns()))

const show = computed(() => droppedAt.value !== null && !!flags.screenTracker)
const when = computed(() => {
  const at = new Date(droppedAt.value!)
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (at.toDateString() === new Date().toDateString()) return `at about ${time}`
  return `on ${at.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })} at about ${time}`
})

// Started again, here or in the tracker card.
watch(
  () => state.status,
  (status) => {
    if (status === 'running') droppedAt.value = null
  },
)

function begin() {
  start() // straight from the click, or the browser won't allow it
}
</script>

<style scoped>
.td-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  width: min(1000px, calc(100% - 24px));
  box-sizing: border-box;
  margin: 12px auto 0;
  padding: 10px 14px;
  border: 1px solid color-mix(in oklab, var(--primary) 45%, var(--surface));
  border-radius: 8px;
  background: color-mix(in oklab, var(--primary) 8%, var(--surface));
  color: var(--text);
  font-size: 14px;
  line-height: 1.4;
  text-align: left;
}
.td-note p {
  flex: 1 1 240px;
  margin: 0;
}
</style>
