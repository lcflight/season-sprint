<template>
  <section>
    <ModeLayout>
      <template #main>
        <LineGraph
          ref="graphRef"
          storageKey="ranked"
          gamemode="Ranked"
          mode="ranked"
          yAxisLabel="Rank Score"
          unit="RS"
          :goalOptions="rankedThresholds"
          season-controls-to="#season-controls-ranked"
          @season-total="(v) => (seasonTotal = v)"
          @first-day="(v) => (firstDay = v)"
          @read-only="onReadOnly"
        />
      </template>
      <template #aside>
        <!-- Season picker + overlay teleport here from LineGraph -->
        <div v-show="inView('records')" class="season-card">
          <div class="season-card-header">Seasons</div>
          <div id="season-controls-ranked"></div>
        </div>
        <ScreenTrackerCard v-if="showTracker" v-show="inView('records')" mode="ranked" />
        <!-- The app layout has its own add sheet, in LineGraph. -->
        <template v-if="isApp"></template>
        <SetPointsCard
          v-else-if="!readOnly"
          :total="seasonTotal"
          :min-date="firstDay"
          @add-at-date="addCustom"
          @add-today="addToday"
        />
        <p v-else class="past-season-note">
          Viewing a past season — read-only. Switch back to the current season to log points.
        </p>
      </template>
    </ModeLayout>
  </section>
</template>

<script lang="ts">
import { computed, defineComponent } from 'vue'
import LineGraph from '@/components/LineGraph.vue'
import SetPointsCard from '@/components/SetPointsCard.vue'
import ModeLayout from '@/components/ModeLayout.vue'
import ScreenTrackerCard from '@/components/ScreenTrackerCard.vue'
import { useFlags } from '@/composables/useFlags'
import { useAppMode } from '@/composables/useAppMode'
import { useScreenTracker } from '@/composables/useScreenTracker'

// Ranked RS thresholds from THE FINALS wiki (Rank Score to reach tier)
// Bronze (0 → 7,500), Silver (10,000 → 17,500), Gold (20,000 → 27,500),
// Platinum (30,000 → 37,500), Diamond (40,000 → 47,500). Ruby = Top 500.
const RANKED_THRESHOLDS = [
  { badge: 'Bronze 4', points: 0 },
  { badge: 'Bronze 3', points: 2500 },
  { badge: 'Bronze 2', points: 5000 },
  { badge: 'Bronze 1', points: 7500 },
  { badge: 'Silver 4', points: 10000 },
  { badge: 'Silver 3', points: 12500 },
  { badge: 'Silver 2', points: 15000 },
  { badge: 'Silver 1', points: 17500 },
  { badge: 'Gold 4', points: 20000 },
  { badge: 'Gold 3', points: 22500 },
  { badge: 'Gold 2', points: 25000 },
  { badge: 'Gold 1', points: 27500 },
  { badge: 'Platinum 4', points: 30000 },
  { badge: 'Platinum 3', points: 32500 },
  { badge: 'Platinum 2', points: 35000 },
  { badge: 'Platinum 1', points: 37500 },
  { badge: 'Diamond 4', points: 40000 },
  { badge: 'Diamond 3', points: 42500 },
  { badge: 'Diamond 2', points: 45000 },
  { badge: 'Diamond 1', points: 47500 },
]

type Graph = InstanceType<typeof LineGraph> | undefined

export default defineComponent({
  name: 'RankedView',
  components: { LineGraph, SetPointsCard, ScreenTrackerCard, ModeLayout },
  setup() {
    // Screen tracker test build: shown only to users with the flag on.
    const { flags } = useFlags()
    // Phones can't share their screen, so the app layout leaves the card out.
    const { isApp, inView } = useAppMode()
    const { isSupported } = useScreenTracker()
    const showTracker = computed(() => !!flags.screenTracker && (!isApp.value || isSupported()))
    return { rankedThresholds: RANKED_THRESHOLDS, showTracker, isApp, inView }
  },
  data() {
    return { readOnly: false, seasonTotal: 0, firstDay: '' }
  },
  methods: {
    onReadOnly(v: boolean) {
      this.readOnly = !!v
    },
    addCustom({ date, y }: { date: string; y: number }) {
      const graph = this.$refs.graphRef as Graph
      if (graph && typeof graph.addPointAtDate === 'function') {
        graph.addPointAtDate(date, y)
      }
    },
    addToday({ y }: { y: number }) {
      const graph = this.$refs.graphRef as Graph
      if (graph && typeof graph.addWinPoints === 'function') {
        graph.addWinPoints(y)
      }
    },
  },
})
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
