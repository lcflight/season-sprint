<template>
  <div class="tracker-card">
    <div class="tc-header"> Screen tracker <span class="tc-beta">Beta</span> </div>

    <p v-for="(w, m) in state.formatWarnings" :key="m" class="tc-warn" role="alert">
      <strong>Your {{ MODE_NAMES[m] }} score isn't being saved.</strong>
      The game shows {{ readout(w) }}, which the tracker doesn't recognise. The game may have changed how it shows
      scores. Enter your score by hand until the tracker is updated.
    </p>

    <div role="status">
      <p v-if="notice?.kind === 'below'" class="tc-warn">
        <strong>Your World Tour score wasn't saved.</strong>
        The game shows {{ readout(notice) }} ({{ notice.badge }}), which makes {{ notice.total.toLocaleString() }} fans.
        Your saved score is higher ({{ notice.saved.toLocaleString() }}), and fans never go down within a season. If the
        saved score is wrong, edit or delete it, then open the <strong>MODES</strong> tab in the game again.
        <template v-if="notice.answered">
          If {{ notice.badge }} isn't your badge,
          <button type="button" class="tc-link" @click="fixBadge(notice.mode)">name it again</button>.
        </template>
      </p>
      <p v-else-if="notice?.kind === 'post'" class="tc-warn">
        <strong>Your last World Tour match isn't saved yet.</strong>
        The game showed {{ readout(notice) }} but not which badge, and
        {{
          notice.saved === null
            ? "there's no saved score to work it out from."
            : `it can't be worked out from your saved ${notice.saved.toLocaleString()} fans.`
        }}
        Open the <strong>MODES</strong> tab in the game, which shows your badge, and the tracker will read it there.
      </p>
      <p v-else-if="notice?.kind === 'answered'" class="tc-text">
        Thanks, {{ notice.badge }} is noted.
        <template v-if="notice.same">That score was already saved.</template>
        <template v-else>
          A newer score ({{ notice.saved.toLocaleString() }} {{ UNITS[notice.mode] }}) is already saved, so it stays.
        </template>
      </p>
      <p v-else-if="notice?.kind === 'unnamed'" class="tc-warn">
        <strong>Your {{ MODE_NAMES[notice.mode] }} score {{ readout(notice) }} wasn't saved.</strong>
        The tracker stopped before its badge was named. Start it again and open the <strong>MODES</strong> tab, or enter
        your score by hand.
      </p>
      <p v-else-if="notice?.kind === 'reask'" class="tc-warn">
        Open the <strong>MODES</strong> tab in the game with {{ MODE_NAMES[notice.mode] }} selected, and the tracker
        will ask for your badge again.
      </p>
      <p v-for="(u, m) in state.unsaved" :key="m" class="tc-warn">
        <strong>Your {{ MODE_NAMES[m] }} score of {{ u.value.toLocaleString() }} {{ UNITS[m] }} isn't saved.</strong>
        <template v-if="u.why === 'unsent'">
          Season Sprint can't be reached, or you're signed out. It keeps trying.
        </template>
        <template v-else-if="u.why === 'conflict'">
          The score for that day was changed somewhere else meanwhile, so that one was kept.
        </template>
        <template v-else>The server didn't accept it. Check your score, and enter it by hand if it's wrong.</template>
      </p>
    </div>

    <template v-if="!supported">
      <p class="tc-text">
        This browser can't share its screen with a web page. Try Chrome or Edge on a desktop computer.
      </p>
    </template>

    <template v-else-if="state.status === 'running'">
      <p class="tc-status">
        <span class="tc-dot" aria-hidden="true"></span>
        {{ statusText }}
      </p>
      <p v-if="state.lastSaved" class="tc-text">
        Last saved: {{ state.lastSaved.value.toLocaleString() }}
        {{ UNITS[state.lastSaved.mode] }}
        <template v-if="state.lastSaved.mode !== mode"> ({{ MODE_NAMES[state.lastSaved.mode] }}) </template>
        at {{ timeOf(state.lastSaved.at) }}
        <template v-if="state.answered.includes(state.lastSaved.mode)">
          · <button type="button" class="tc-link" @click="fixBadge(state.lastSaved.mode)">Wrong badge?</button>
        </template>
      </p>
      <p v-if="mode === 'ranked' && state.rankedAnchor === null" class="tc-text">
        No ranked score saved this season yet. Open the MODES tab with Ranked selected and the tracker will save it.
      </p>
      <p v-else-if="mode === 'ranked'" class="tc-text">
        Your saved ranked score:
        {{ state.rankedAnchor.toLocaleString() }} RS.
      </p>
      <p v-if="state.path === 'fallback'" class="tc-warn">
        This browser may pause reading while this tab is in the background. Chrome or Edge keep reading.
      </p>
      <div class="tc-row">
        <button class="btn-ghost" @click="stop">Stop</button>
        <button class="btn-ghost" @click="showDetails = !showDetails">
          {{ showDetails ? 'Hide details' : 'Details' }}
        </button>
      </div>
    </template>

    <template v-else>
      <p v-if="mode === 'ranked'" class="tc-text">
        Reads your rank score from the lobby <strong>MODES</strong> tab while you play, so you don't have to enter it.
        No app to install.
      </p>
      <p v-else class="tc-text">
        Reads your World Tour score from the lobby and post-match screens while you play, so you don't have to enter it.
        No app to install.
      </p>
      <p v-if="state.status === 'error'" class="tc-warn">{{ state.error }}</p>
      <div class="tc-row">
        <button class="btn-primary" :disabled="state.status === 'starting'" @click="showNotice = true">
          {{ state.status === 'starting' ? 'Starting…' : 'Start screen tracker' }}
        </button>
        <button v-if="state.log.length" class="btn-ghost" @click="showDetails = !showDetails">
          {{ showDetails ? 'Hide details' : 'Details' }}
        </button>
      </div>
    </template>

    <details class="tc-launch">
      <summary>Start it with the game (Steam)</summary>
      <p class="tc-hint">
        Add this to THE FINALS' launch options and Season Sprint opens when the game starts, asking whether to start the
        tracker. You still click
        <strong>Start tracking</strong> and pick your screen, since browsers don't let a site share your screen by
        itself.
      </p>
      <div class="tc-os" role="group" aria-label="Your system">
        <button
          v-for="o in LAUNCH_OS"
          :key="o.id"
          class="btn-ghost"
          :class="{ 'tc-os-on': launchOs === o.id }"
          :aria-pressed="launchOs === o.id"
          @click="launchOs = o.id"
        >
          {{ o.label }}
        </button>
      </div>
      <div class="tc-code">
        <code>{{ launchOption }}</code>
        <button class="btn-ghost" @click="copyLaunchOption">
          {{ copied ? 'Copied' : 'Copy' }}
        </button>
      </div>
      <ol class="tc-steps">
        <li>In Steam, right-click <strong>THE FINALS</strong> → <strong>Properties…</strong></li>
        <li>On <strong>General</strong>, paste it into <strong>Launch Options</strong>.</li>
        <li>
          Already have launch options? Keep them: put the part before
          <code>%command%</code> in front of yours, or after them if they don't use <code>%command%</code>.
        </li>
      </ol>
      <p class="tc-hint"> If the game stops starting, clear the launch option and tell us your setup. </p>
    </details>

    <div class="tc-share">
      <label class="tc-share-toggle">
        <input type="checkbox" :checked="state.shareBadges" @change="setShareBadges($event.target.checked)" />
        <span>Share badge pictures to help improve badge reading</span>
      </label>
      <p class="tc-hint">
        Off by default. When on, the tracker sends a small picture of your World Tour or ranked badge (nothing else from
        your screen), what it read and the badge you pick when it asks. Only the developer sees them.
        <template v-if="state.sharedCount !== null"> You've shared {{ state.sharedCount }}. </template>
      </p>
      <div v-if="state.shareBadges || state.sharedCount" class="tc-row">
        <button class="btn-ghost" :disabled="deletingShared || state.sharedCount === 0" @click="deleteShared">
          {{ deletingShared ? 'Deleting…' : 'Delete my shared pictures' }}
        </button>
      </div>
    </div>

    <div v-if="showDetails" class="tc-details">
      <template v-if="state.status === 'running'">
        <canvas
          ref="previewCanvas"
          class="tc-preview"
          width="320"
          height="180"
          aria-label="What the tracker sees"
        ></canvas>
        <p v-if="previewDark" class="tc-warn">
          The captured picture is almost black. Try borderless or windowed mode, or share a different screen.
        </p>
        <div class="tc-row">
          <button class="btn-ghost" :disabled="saving" @click="saveSnapshot">
            {{ saving ? 'Saving…' : 'Save snapshot' }}
          </button>
        </div>
        <p class="tc-hint">
          Saves the captured frame to your computer only, so you can share it when reporting a problem.
        </p>
      </template>
      <dl>
        <dt>Capture</dt>
        <dd>
          {{ state.width ? `${state.width}×${state.height}` : '—' }}
          {{ state.surface ? `(${state.surface})` : '' }}
        </dd>
        <dt>Reader</dt>
        <dd>
          {{ state.path === 'stream' ? 'worker stream' : state.path || '—' }}, {{ state.reads }} reads,
          {{ state.readMs }} ms each
        </dd>
        <dt>HDR display</dt>
        <dd>{{ state.hdr ? 'yes' : 'no' }}</dd>
        <dt>Background gap</dt>
        <dd>
          {{ state.maxHiddenGapMs ? `${(state.maxHiddenGapMs / 1000).toFixed(1)} s` : '—' }}
        </dd>
        <dt>Ranked from</dt>
        <dd>
          {{ state.rankedAnchor !== null ? `${state.rankedAnchor.toLocaleString()} RS (last saved)` : 'none saved' }}
        </dd>
        <dt>Last read</dt>
        <dd>{{ state.verdict || '—' }}</dd>
      </dl>
      <ul class="tc-log">
        <li v-for="(l, i) in state.log" :key="i">
          <span class="tc-time">{{ timeOf(l.at) }}</span> {{ l.text }}
        </li>
      </ul>
    </div>

    <div v-if="state.badgePrompt" class="modal-backdrop">
      <div class="modal tc-modal" role="dialog" aria-modal="true" aria-labelledby="tc-badge-title">
        <header class="modal-header">
          <h3 id="tc-badge-title">
            Which {{ state.badgePrompt.mode === 'ranked' ? 'ranked' : 'World Tour' }} badge is this?
          </h3>
        </header>
        <section class="modal-body tc-badge">
          <div class="tc-badge-top">
            <canvas ref="badgeCanvas" class="tc-badge-img" aria-label="Your badge, as the tracker sees it"></canvas>
            <p v-if="state.badgePrompt.mode === 'ranked'" class="tc-text">
              The game shows
              <strong>{{ state.badgePrompt.value.toLocaleString() }} / 2,499</strong>, your score within the tier, so
              the tracker needs your league and tier to save it. Pick the badge on the left of the Rank Score panel.
            </p>
            <p v-else class="tc-text">
              From Gold 2 up every badge needs 24,000 fans, so the tracker has to know your badge to save
              <strong>{{ state.badgePrompt.value.toLocaleString() }} / 24,000</strong>. Pick the badge on the left of
              the World Tour panel.
            </p>
          </div>
          <p class="tc-sub">
            <template v-if="state.badgePrompt.confirmations">
              You've named this badge on {{ state.badgePrompt.confirmations }} earlier run{{
                state.badgePrompt.confirmations === 1 ? '' : 's'
              }}.
            </template>
            After the same answer on {{ CONFIRM_RUNS }} different runs, the tracker recognises it by itself.
          </p>
          <div v-for="g in badgeGroups" :key="g.metal" class="tc-badge-row">
            <span class="tc-badge-metal">{{ g.metal }}</span>
            <button
              v-for="label in g.labels"
              :key="label"
              class="btn-ghost tc-badge-btn"
              @click="answerBadgePrompt(label)"
            >
              {{ label.slice(-1) }}
            </button>
          </div>
        </section>
        <footer class="modal-footer">
          <button class="btn-ghost" @click="answerBadgePrompt(null)"> Not sure — skip </button>
        </footer>
      </div>
    </div>

    <div v-if="showNotice" class="modal-backdrop" @click.self="showNotice = false">
      <div class="modal tc-modal" role="dialog" aria-modal="true" aria-labelledby="tc-notice-title">
        <header class="modal-header">
          <h3 id="tc-notice-title">Before you share your screen</h3>
        </header>
        <section class="modal-body tc-notice">
          <h4>Privacy</h4>
          <ul>
            <li>
              Your browser will ask which screen to share. Season Sprint only uses it to read your World Tour and ranked
              scores from the lobby
              <strong>MODES</strong> tab and the post-match score screen.
            </li>
            <li>
              The reading happens in this browser tab, on your computer. Your screen is
              <strong>never recorded, uploaded or sent anywhere</strong>. Only the score it reads is saved to your
              account, the same as entering it yourself. (If you turn on <em>Share badge pictures</em>, small pictures
              of your World Tour or ranked badge are sent too. It's off unless you turn it on.)
            </li>
            <li>
              Stop at any time with <strong>Stop</strong> here or your browser's <strong>Stop sharing</strong> button.
              Closing or reloading this tab stops it too.
            </li>
          </ul>

          <h4>It may not work on every setup</h4>
          <p class="tc-sub">
            This is an early test, and screen sharing behaves differently across browsers, systems and game settings.
          </p>
          <ul>
            <li>
              Works best in <strong>Chrome or Edge</strong> on a desktop computer. Other browsers may pause reading
              while this tab is in the background.
            </li>
            <li> Share your <strong>entire screen</strong> (the monitor the game is on), not a single window. </li>
            <li>
              Run the game in <strong>borderless or windowed</strong> mode. In exclusive fullscreen some computers share
              a black screen.
            </li>
            <li>
              Needs a game resolution of 1600×900 or higher. Ranked is read from the <strong>MODES</strong> tab only,
              not the post-match screen.
            </li>
            <li> Keep this tab open while you play. It can stay in the background. </li>
            <li> If it doesn't work for you, you can always enter scores by hand. </li>
          </ul>
        </section>
        <footer class="modal-footer">
          <button class="btn-ghost" @click="showNotice = false">Cancel</button>
          <button class="btn-primary" @click="begin">Share screen</button>
        </footer>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useScreenTracker } from '@/composables/useScreenTracker'
import { CONFIRM_RUNS } from '@/tracker/badgeMemory'

// Which tab the card is on. The tracker itself reads both modes either way;
// this only picks the wording.
// eslint-disable-next-line no-undef
const props = defineProps({
  mode: {
    type: String,
    default: 'world-tour',
    validator: (m) => ['world-tour', 'ranked'].includes(m),
  },
})
const mode = computed(() => props.mode)
const UNITS = { 'world-tour': 'fans', ranked: 'RS' }
const MODE_NAMES = { 'world-tour': 'World Tour', ranked: 'Ranked' }

const {
  state,
  start,
  stop,
  isSupported,
  onPreview,
  requestPreview,
  snapshot,
  answerBadgePrompt,
  fixBadge,
  setShareBadges,
  refreshSharedCount,
  deleteSharedBadges,
} = useScreenTracker()

// The prompt's badge buttons, one row per metal: Gold 2, Gold 1, Platinum 4 …
const badgeGroups = computed(() => {
  const groups = []
  for (const label of state.badgePrompt?.choices || []) {
    const metal = label.split(' ')[0]
    if (!groups.length || groups[groups.length - 1].metal !== metal) groups.push({ metal, labels: [] })
    groups[groups.length - 1].labels.push(label)
  }
  return groups
})

const notice = computed(() => state.notice)

const badgeCanvas = ref(null)
watch(
  () => state.badgePrompt?.thumb,
  async (thumb) => {
    if (!thumb) return
    await nextTick()
    const c = badgeCanvas.value
    if (!c) return
    c.width = thumb.w
    c.height = thumb.h
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(thumb.data), thumb.w, thumb.h), 0, 0)
  },
  { immediate: true },
)

// Steam launch option that opens the app with ?track (see TrackerLaunchPrompt).
const LAUNCH_OS = [
  { id: 'windows', label: 'Windows' },
  { id: 'linux', label: 'Linux' },
]
const launchOs = ref(/linux|x11|cros/i.test(navigator.userAgent) ? 'linux' : 'windows')
const launchUrl = `${window.location.origin}/?track`
const launchOption = computed(() =>
  launchOs.value === 'linux' ? `xdg-open "${launchUrl}" & %command%` : `cmd /c start "" "${launchUrl}" & %command%`,
)
const copied = ref(false)
let copiedTimer = null
async function copyLaunchOption() {
  try {
    await navigator.clipboard.writeText(launchOption.value)
  } catch {
    // Clipboard blocked: select the text so it can be copied by hand.
    const code = document.querySelector('.tc-code code')
    if (code) window.getSelection()?.selectAllChildren(code)
    return
  }
  copied.value = true
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => (copied.value = false), 2000)
}

const deletingShared = ref(false)
async function deleteShared() {
  deletingShared.value = true
  try {
    await deleteSharedBadges()
  } catch {
    // Logged by the tracker.
  } finally {
    deletingShared.value = false
  }
}
onMounted(() => {
  refreshSharedCount().catch(() => {})
})
const supported = isSupported()
const showNotice = ref(false)
const showDetails = ref(false)

// Live preview in Details: what the tracker is capturing, refreshed every 2s.
const PREVIEW_MS = 2000
const previewCanvas = ref(null)
const previewDark = ref(false)
let previewTimer = null
const offPreview = onPreview((bitmap, meanLuma) => {
  const c = previewCanvas.value
  if (c) {
    c.width = bitmap.width
    c.height = bitmap.height
    c.getContext('2d').drawImage(bitmap, 0, 0)
  }
  bitmap.close()
  // A failed capture (exclusive fullscreen, wrong GPU) is solid black, ~0.
  previewDark.value = meanLuma < 3
})

watch(
  () => showDetails.value && state.status === 'running',
  (on) => {
    clearInterval(previewTimer)
    previewTimer = null
    previewDark.value = false
    if (!on) return
    requestPreview()
    previewTimer = setInterval(requestPreview, PREVIEW_MS)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  clearInterval(previewTimer)
  offPreview()
})

const saving = ref(false)
async function saveSnapshot() {
  saving.value = true
  try {
    const blob = await snapshot()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
    a.href = url
    a.download = `season-sprint-capture-${stamp}.png`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  } catch {
    // Stopped while waiting for a frame; nothing to save.
  } finally {
    saving.value = false
  }
}

const statusText = computed(() => {
  const v = state.verdict || ''
  if (!state.reads) return 'Starting…'
  if (v.startsWith('not on the MODES tab')) return 'Watching for the MODES tab or a post-match score'
  if (v.includes('too low')) return 'Game resolution too low to read'
  if (state.badgePrompt) return 'Waiting for you to name your badge'
  if (v.includes('fans this season')) return 'Reading your World Tour score'
  if (v.startsWith('ranked:') && v.includes('not saving')) return "Read your ranked score, but couldn't place it"
  if (v.startsWith('ranked:')) return 'Reading your ranked score'
  return 'Watching'
})

function readout({ value, maxValue }) {
  const x = value.toLocaleString()
  return maxValue === null ? x : `${x} / ${maxValue.toLocaleString()}`
}

function timeOf(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function begin() {
  showNotice.value = false
  // Must run straight from the click: browsers only allow screen sharing in
  // response to a user gesture.
  start()
}
</script>

<style scoped>
.tracker-card {
  border: 1px solid color-mix(in oklab, var(--primary) 18%, var(--surface));
  border-radius: 12px;
  padding: 12px;
  background: color-mix(in oklab, var(--surface) 90%, #000);
}
.tc-header {
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--muted);
  font-weight: 900;
  margin-bottom: 6px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.tc-beta {
  font-size: 10px;
  letter-spacing: 0.04em;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in oklab, var(--primary) 30%, transparent);
  color: var(--text, inherit);
}
.tc-text,
.tc-status,
.tc-warn {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.4;
}
.tc-text {
  color: var(--muted);
}
.tc-warn {
  color: var(--warning, #f5a524);
}
.tc-link {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  min-height: 0;
  letter-spacing: normal;
  text-transform: none;
  text-decoration: underline;
  cursor: pointer;
}
.tc-status {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
}
.tc-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--success, #30a46c);
  box-shadow: 0 0 0 3px color-mix(in oklab, var(--success, #30a46c) 30%, transparent);
  flex: none;
}
.tc-row {
  display: flex;
  gap: 8px;
  margin-top: 10px;
  flex-wrap: wrap;
}
.tc-row button {
  height: 32px;
  padding: 6px 10px;
  line-height: 1;
}
.tc-details {
  margin-top: 10px;
  font-size: 12px;
  color: var(--muted);
}
.tc-preview {
  display: block;
  width: 100%;
  height: auto;
  border-radius: 8px;
  background: #000;
  margin-bottom: 6px;
}
.tc-hint {
  margin: 4px 0 8px;
  font-size: 12px;
  line-height: 1.4;
}
.tc-details dl {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 2px 8px;
  margin: 0 0 8px;
}
.tc-details dt {
  font-weight: 700;
}
.tc-details dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.tc-log {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 180px;
  overflow-y: auto;
}
.tc-log li {
  padding: 2px 0;
  overflow-wrap: anywhere;
}
.tc-time {
  font-variant-numeric: tabular-nums;
  opacity: 0.7;
}
.tc-modal {
  max-height: 90vh;
  overflow-y: auto;
}
.tc-notice h4 {
  margin: 4px 0 6px;
  font-size: 14px;
}
.tc-notice h4 + ul,
.tc-notice .tc-sub + ul {
  margin-top: 0;
}
.tc-notice ul {
  padding-left: 18px;
  margin: 0 0 14px;
  line-height: 1.45;
  font-size: 14px;
}
.tc-notice li + li {
  margin-top: 4px;
}
.tc-notice a {
  color: var(--primary);
}
.tc-sub {
  margin: 0 0 6px;
  font-size: 13px;
  color: var(--muted);
}

.tc-launch {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid color-mix(in oklab, var(--primary) 12%, transparent);
  font-size: 13px;
}
.tc-launch summary {
  cursor: pointer;
  font-weight: 700;
}
.tc-launch .tc-hint {
  color: var(--muted);
}
.tc-os {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin: 6px 0;
}
.tc-os button {
  height: 30px;
  padding: 4px 10px;
}
.tc-os-on {
  border-color: var(--primary) !important;
  box-shadow: inset 0 0 0 1px var(--primary);
}
.tc-code {
  display: flex;
  gap: 6px;
  align-items: stretch;
}
.tc-code code {
  flex: 1;
  min-width: 0;
  padding: 6px 8px;
  border-radius: 8px;
  background: color-mix(in oklab, var(--surface) 70%, #000);
  font-size: 12px;
  overflow-wrap: anywhere;
  user-select: all;
}
.tc-code button {
  height: auto;
  padding: 4px 10px;
}
.tc-steps {
  margin: 8px 0 0;
  padding-left: 18px;
  line-height: 1.45;
  color: var(--muted);
}
.tc-steps code {
  font-size: 12px;
}
.tc-share {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid color-mix(in oklab, var(--primary) 12%, transparent);
}
.tc-share-toggle {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.tc-share-toggle input {
  margin-top: 2px;
}
.tc-share .tc-hint {
  color: var(--muted);
}
.tc-badge-top {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-bottom: 10px;
}
.tc-badge-img {
  width: 96px;
  height: 137px;
  flex: none;
  border-radius: 8px;
  background: #000;
  image-rendering: auto;
}
.tc-badge-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}
.tc-badge-metal {
  width: 76px;
  font-size: 13px;
  font-weight: 700;
}
.tc-badge-btn {
  min-width: 44px;
  height: 36px;
}

@media (max-width: 480px) {
  .tc-row button {
    height: 44px;
    flex: 1 1 100%;
  }
}
</style>
