<template>
  <div v-if="state.badgePrompt" class="modal-backdrop">
    <div class="modal tb-modal" role="dialog" aria-modal="true" aria-labelledby="tb-title">
      <header class="modal-header">
        <h3 id="tb-title">
          Which {{ state.badgePrompt.mode === 'ranked' ? 'ranked' : 'World Tour' }} badge is this?
        </h3>
      </header>
      <section class="modal-body tb">
        <div class="tb-top">
          <canvas ref="badgeCanvas" class="tb-img" aria-label="Your badge, as the tracker sees it"></canvas>
          <p v-if="state.badgePrompt.mode === 'ranked'" class="tb-text">
            The game shows
            <strong>{{ state.badgePrompt.value.toLocaleString() }} / 2,499</strong>, your score within the tier, so the
            tracker needs your league and tier to save it. Pick the badge on the left of the Rank Score panel.
          </p>
          <p v-else class="tb-text">
            From Gold 2 up every badge needs 24,000 fans, so the tracker has to know your badge to save
            <strong>{{ state.badgePrompt.value.toLocaleString() }} / 24,000</strong>. Pick the badge on the left of the
            World Tour panel.
          </p>
        </div>
        <p class="tb-sub">
          <template v-if="state.badgePrompt.confirmations">
            You've named this badge on {{ state.badgePrompt.confirmations }} earlier run{{
              state.badgePrompt.confirmations === 1 ? '' : 's'
            }}.
          </template>
          After the same answer on {{ CONFIRM_RUNS }} different runs, the tracker recognises it by itself.
        </p>
        <div v-for="g in badgeGroups" :key="g.metal" class="tb-row">
          <span class="tb-metal">{{ g.metal }}</span>
          <button v-for="label in g.labels" :key="label" class="btn-ghost tb-btn" @click="answerBadgePrompt(label)">
            {{ label.slice(-1) }}
          </button>
        </div>
      </section>
      <footer class="modal-footer">
        <button class="btn-ghost" @click="answerBadgePrompt(null)"> Not sure — skip </button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
// "Which badge is this?" from the screen tracker. In AppBody, so it shows on every
// page while the tracker runs.
import { computed, nextTick, ref, watch } from 'vue'
import { useScreenTracker } from '@/composables/useScreenTracker'
import { CONFIRM_RUNS } from '@/tracker/badgeMemory'

const { state, answerBadgePrompt } = useScreenTracker()

// The prompt's badge buttons, one row per metal: Gold 2, Gold 1, Platinum 4 …
const badgeGroups = computed(() => {
  const groups: { metal: string; labels: string[] }[] = []
  for (const label of state.badgePrompt?.choices || []) {
    const metal = label.split(' ')[0]
    if (!groups.length || groups[groups.length - 1].metal !== metal) groups.push({ metal, labels: [] })
    groups[groups.length - 1].labels.push(label)
  }
  return groups
})

const badgeCanvas = ref<HTMLCanvasElement | null>(null)
watch(
  () => state.badgePrompt?.thumb,
  async (thumb) => {
    if (!thumb) return
    await nextTick()
    const c = badgeCanvas.value
    if (!c) return
    c.width = thumb.w
    c.height = thumb.h
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(thumb.data), thumb.w, thumb.h), 0, 0)
  },
  { immediate: true },
)
</script>

<style scoped>
.tb-modal {
  max-height: 90vh;
  overflow-y: auto;
}
.tb-text {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.4;
  color: var(--muted);
}
.tb-sub {
  margin: 0 0 6px;
  font-size: 13px;
  color: var(--muted);
}
.tb-top {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-bottom: 10px;
}
.tb-img {
  width: 96px;
  height: 137px;
  flex: none;
  border-radius: 8px;
  background: #000;
  image-rendering: auto;
}
.tb-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}
.tb-metal {
  width: 76px;
  font-size: 13px;
  font-weight: 700;
}
.tb-btn {
  min-width: 44px;
  height: 36px;
}
</style>
