<template>
  <section>
    <ModeLayout>
      <template #main>
        <LineGraph
          ref="graphRef"
          storageKey="world-tour"
          gamemode="World Tour"
          :goalOptions="thresholds"
          :seasonGoalOptions="seasonThresholds"
          headerDisclaimer="Based on World Tour wiki thresholds."
          season-controls-to="#season-controls-world-tour"
          @win-points="onWinPoints"
          @read-only="onReadOnly"
          @season-goals="onSeasonGoals"
          @season-total="(v) => (seasonTotal = v)"
          @first-day="(v) => (firstDay = v)"
        />
      </template>
      <template #aside>
        <!-- Season picker + overlay teleport here from LineGraph -->
        <div v-show="inView('records')" class="season-card">
          <div class="season-card-header">Seasons</div>
          <div id="season-controls-world-tour"></div>
        </div>
        <ScreenTrackerCard v-if="showTracker" v-show="inView('records')" mode="world-tour" />
        <!-- The app layout has its own add sheet, in LineGraph. -->
        <template v-if="isApp"></template>
        <template v-else-if="!readOnly">
          <SetPointsCard
            :fans="fans"
            :total="seasonTotal"
            :min-date="firstDay"
            :title="fans ? 'Set fans' : 'Set points'"
            @add-at-date="addCustom"
            @add-today="addToday"
          />
        </template>
        <p v-else class="past-season-note">
          Viewing a past season — read-only. Switch back to the current season to log points.
        </p>
      </template>
    </ModeLayout>
  </section>
</template>
<script>
import { ref, computed } from 'vue'
import LineGraph from '@/components/LineGraph.vue'
import SetPointsCard from '@/components/SetPointsCard.vue'
import ScreenTrackerCard from '@/components/ScreenTrackerCard.vue'
import { useFlags } from '@/composables/useFlags'
import { useAppMode } from '@/composables/useAppMode'
import { useScreenTracker } from '@/composables/useScreenTracker'
import ModeLayout from '@/components/ModeLayout.vue'
import { useRankInfo } from '@/composables/useRankInfo'
// worldTourRanks.json is the table for Season 11 and earlier; seasons whose
// thresholds changed are listed in worldTourRanksBySeason.json.
import WT_THRESHOLDS from '@/data/worldTourRanks.json'
import WT_THRESHOLDS_BY_SEASON from '@/data/worldTourRanksBySeason.json'

export default {
  name: 'WorldTourView',
  components: { LineGraph, SetPointsCard, ScreenTrackerCard, ModeLayout },
  setup() {
    const winPoints = ref(0)
    const thresholds = computed(() => WT_THRESHOLDS)
    const seasonThresholds = WT_THRESHOLDS_BY_SEASON
    const { rankInfo, toNext, progressPct } = useRankInfo(winPoints, thresholds)
    // Screen tracker test build: shown only to users with the flag on.
    const { flags } = useFlags()
    // Phones can't share their screen, so the app layout leaves the card out.
    const { isApp, inView } = useAppMode()
    const { isSupported } = useScreenTracker()
    const showTracker = computed(() => !!flags.screenTracker && (!isApp.value || isSupported()))
    return { winPoints, thresholds, seasonThresholds, rankInfo, toNext, progressPct, showTracker, isApp, inView }
  },
  data() {
    return {
      readOnly: false,
      firstDay: '', // of the live season
      seasonTotal: 0, // this season's only, unlike winPoints
      // Season 12+ counts fans (see utils/fans.js); set from the viewed season.
      fans: true,
    }
  },
  methods: {
    onWinPoints(v) {
      this.winPoints = Number(v) || 0
    },
    onReadOnly(v) {
      this.readOnly = !!v
    },
    onSeasonGoals(goals) {
      // Ignore the fallback table shown before the season list loads.
      if (goals?.resolved) this.fans = !!goals.fans
    },
    addCustom({ date, y }) {
      const graph = this.$refs.graphRef
      if (graph && typeof graph.addPointAtDate === 'function') {
        graph.addPointAtDate(date, y)
      }
    },
    addToday({ y }) {
      const graph = this.$refs.graphRef
      if (graph && typeof graph.addWinPoints === 'function') {
        graph.addWinPoints(y)
      }
    },
  },
}
</script>

<style scoped>
.past-season-note {
  font-size: 0.85rem;
  opacity: 0.75;
  line-height: 1.4;
}
.season-card {
  border: 1px solid color-mix(in oklab, var(--primary) 18%, var(--surface));
  border-radius: 12px;
  padding: 12px;
  background: color-mix(in oklab, var(--surface) 90%, #000);
}
.season-card-header {
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--muted);
  font-weight: 900;
  margin-bottom: 8px;
}
</style>
