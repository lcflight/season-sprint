<template>
  <div class="stats">
    <p v-if="!stats" class="muted">
      {{ stats === null ? "Couldn't load." : 'Loading…' }}
      <button v-if="stats === null" class="btn-ghost" type="button" @click="load">Try again</button>
    </p>
    <template v-else>
      <dl class="tiles">
        <div v-for="[label, n] in totals" :key="label">
          <dt>{{ label }}</dt>
          <dd>{{ n }}</dd>
        </div>
      </dl>

      <div class="charts">
        <figure v-for="chart in charts" :key="chart.title">
          <figcaption>{{ chart.title }}</figcaption>
          <div class="plot">
            <span class="top muted">{{ chart.top }}</span>
            <div v-for="bar in chart.bars" :key="bar.text" class="slot" :title="bar.text">
              <div class="bar" :style="{ height: `${(100 * bar.n) / chart.top}%` }"></div>
            </div>
          </div>
          <div class="ends muted">
            <span>{{ day(stats.weeks[0].start) }}</span>
            <span>This week</span>
          </div>
        </figure>
      </div>

      <dl class="shares">
        <div v-for="[label, n] in shares" :key="label">
          <dt>{{ label }}</dt>
          <dd :class="{ muted: n === null }">{{ n ?? 'Hidden' }}</dd>
        </div>
      </dl>
      <p v-if="shares.some(([, n]) => n === null)" class="note muted">
        Hidden: fewer than 5 people, or it would give away such a number. That could point to somebody.
      </p>

      <details>
        <summary>Weeks as a table</summary>
        <table>
          <thead>
            <tr>
              <th>Week from</th>
              <th>Saved a score</th>
              <th>New accounts</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="w in stats.weeks" :key="w.start">
              <td>{{ day(w.start) }}</td>
              <td>{{ w.active }}</td>
              <td>{{ w.newAccounts }}</td>
            </tr>
          </tbody>
        </table>
      </details>
      <p class="note muted">
        {{ withAdmins ? 'With admins.' : 'Without admins.' }} Weeks start on Monday, UTC. Past weeks are a bit low:
        deleted accounts and scores are gone from them, and so are some changes to older scores.
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { UsageStats, UsageWeek } from '@season-sprint/shared'
import { adminGetStats, getAuthorizationHeader } from '@/services/api'

const props = defineProps<{
  /** Count what admins do, too. */
  withAdmins?: boolean
}>()

// undefined while loading, null if that failed.
const stats = ref<UsageStats | null>()

async function load() {
  stats.value = undefined
  const { withAdmins } = props
  let answer = null
  try {
    const header = await getAuthorizationHeader()
    if (!header) throw new Error('Not authenticated')
    answer = await adminGetStats(withAdmins, header)
  } catch {
    // Says so on the page.
  }
  if (withAdmins === props.withAdmins) stats.value = answer // or the other one is on its way
}
watch(() => props.withAdmins, load, { immediate: true })

const totals = computed((): [string, number][] => {
  const s = stats.value!
  return [
    ['Accounts', s.accounts],
    ['Have a score', s.withScore],
    ['Active, 7 days', s.active7],
    ['Active, 30 days', s.active30],
    ['Deletions waiting', s.deletionsWaiting],
  ]
})
const shares = computed((): [string, number | null][] => {
  const s = stats.value!
  return [
    ['World Tour only, 30 days', s.modes && s.modes.worldTour],
    ['Ranked only, 30 days', s.modes && s.modes.ranked],
    ['Both modes, 30 days', s.modes && s.modes.both],
    ['Have a goal', s.withGoal],
    ['Have an API key', s.withApiKey],
    ['Shared badge pictures', s.withBadgePictures],
  ]
})

/** The weeks start at midnight UTC, which is still Sunday in America. */
const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
const charts = computed(() => {
  const chart = (title: string, count: (w: UsageWeek) => number) => {
    const bars = stats.value!.weeks.map((w) => ({ n: count(w), text: `Week from ${day(w.start)}: ${count(w)}` }))
    return { title, bars, top: Math.max(1, ...bars.map((b) => b.n)) }
  }
  return [
    chart('People who saved a score, per week', (w) => w.active),
    chart('New accounts, per week', (w) => w.newAccounts),
  ]
})
</script>

<style scoped>
dl,
dd,
figure {
  margin: 0;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 12px;
}
dt,
figcaption,
.ends,
.top,
.note {
  font-size: 12px;
}
dt {
  color: var(--muted);
}
.tiles dd {
  font-size: 26px;
  font-weight: 800;
  color: var(--text-strong);
}
.charts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 24px;
  margin: 20px 0;
}
.plot {
  position: relative;
  display: flex;
  height: 110px;
  margin-top: 6px;
  padding-top: 18px;
  border-bottom: 1px solid color-mix(in oklab, var(--muted) 40%, var(--surface));
}
.top {
  position: absolute;
  top: 0;
  left: 0;
}
.slot {
  flex: 1;
  display: flex;
  align-items: flex-end;
  padding: 0 1px;
}
.slot:hover {
  background: color-mix(in oklab, var(--text) 8%, transparent);
}
.bar {
  width: 100%;
  max-width: 24px;
  margin: 0 auto;
  background: var(--accent);
  border-radius: 4px 4px 0 0;
}
.ends {
  display: flex;
  justify-content: space-between;
  margin-top: 4px;
}
.shares > div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 0;
  border-bottom: 1px solid color-mix(in oklab, var(--primary) 12%, var(--surface));
}
.shares dd {
  font-weight: 700;
}
.shares dt {
  font-size: 14px;
  color: var(--text);
}
.muted {
  color: var(--muted);
}
details {
  margin-top: 12px;
}
summary {
  cursor: pointer;
}
table {
  width: 100%;
  border-collapse: collapse;
}
th,
td {
  text-align: left;
  padding: 4px 8px 4px 0;
}
</style>
