<template>
  <div v-if="show" class="modal-backdrop">
    <div
      class="modal tl-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tl-title"
    >
      <header class="modal-header">
        <h3 id="tl-title">Start the screen tracker?</h3>
      </header>
      <section class="modal-body tl-body">
        <template v-if="supported">
          <p>
            The tracker reads your World Tour and ranked scores from the lobby
            and post-match screens while you play, and saves them for you.
          </p>
          <ul>
            <li>
              Your browser will ask what to share: pick
              <strong>Entire screen</strong>, the monitor the game is on.
            </li>
            <li>
              The reading happens in this tab, on your computer. Your screen is
              never recorded or uploaded. {{ savedText }}
            </li>
            <li>Keep this tab open while you play. It can stay in the background.</li>
          </ul>
        </template>
        <p v-else>
          This browser can't share its screen with a web page, so the screen
          tracker can't run here. Try Chrome or Edge on a desktop computer.
        </p>
      </section>
      <footer class="modal-footer">
        <button class="btn-ghost" @click="dismiss">
          {{ supported ? "Not now" : "Close" }}
        </button>
        <button v-if="supported" class="btn-primary" autofocus @click="begin">
          Start tracking
        </button>
      </footer>
    </div>
  </div>
</template>

<script setup>
// Shown only when the app was opened with "?track" (e.g. from a Steam launch
// option, see tracker/launchParam.js). A normal visit never sees it.
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useFlags } from "@/composables/useFlags";
import { useScreenTracker } from "@/composables/useScreenTracker";
import { clearTrackerLaunch, trackerLaunchPending } from "@/tracker/launchParam";

const { flags, loaded } = useFlags();
const { state, start, isSupported } = useScreenTracker();
const route = useRoute();
const router = useRouter();
const supported = isSupported();
const pending = ref(trackerLaunchPending());
const savedText = computed(() =>
  state.shareBadges
    ? "Only the scores it reads are saved, plus small badge pictures, which you've chosen to share."
    : "Only the scores it reads are saved."
);

const show = computed(
  () =>
    pending.value &&
    loaded.value &&
    !!flags.screenTracker &&
    !["starting", "running"].includes(state.status)
);

// Without the tracker flag there's nothing to offer: drop the request.
watch(
  () => loaded.value && !flags.screenTracker,
  (noTracker) => {
    if (noTracker && pending.value) dismiss();
  },
  { immediate: true }
);

function dismiss() {
  pending.value = false;
  clearTrackerLaunch();
}

function begin() {
  dismiss();
  // Straight from the click: browsers only allow screen sharing in response
  // to a user gesture.
  start();
  if (!["WorldTour", "Ranked"].includes(route.name)) router.push("/world-tour");
}
</script>

<style scoped>
.tl-modal {
  width: min(520px, 95vw);
}
.tl-body {
  text-align: left;
  font-size: 14px;
  line-height: 1.45;
}
.tl-body p {
  margin: 0 0 10px;
}
.tl-body ul {
  margin: 0;
  padding-left: 18px;
}
.tl-body li + li {
  margin-top: 6px;
}
</style>
