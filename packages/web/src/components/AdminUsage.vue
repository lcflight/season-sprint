<template>
  <div>
    <p v-if="!counts" class="muted">
      {{ counts === null ? "Couldn't load." : 'Loading…' }}
      <button v-if="counts === null" class="btn-ghost" type="button" @click="load">Try again</button>
    </p>
    <p v-else-if="!counts.since" class="muted">Nothing counted yet.</p>
    <template v-else>
      <table v-for="group in groups" :key="group.title">
        <thead>
          <tr>
            <th scope="col">{{ group.title }}</th>
            <th scope="col">Last 30 days</th>
            <th scope="col">30 days before</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in group.rows" :key="row.label">
            <th scope="row">{{ row.label }}</th>
            <td v-for="(cell, i) in row.cells" :key="i">
              {{ cell.n }} <span v-if="cell.share" class="muted">{{ cell.share }}</span>
            </td>
          </tr>
        </tbody>
      </table>
      <p class="note muted">
        Counted since {{ counts.since }}, {{ withAdmins ? 'with' : 'without' }} admins. "Dropped" is found out on the
        next visit in the same browser. It includes computers that crashed, and misses people who never came back.
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
// How often things were used (#355): totals only.
import { computed, ref, watch } from 'vue'
import type { Counted, UsageCounts } from '@season-sprint/shared'
import { adminGetUsage, getAuthorizationHeader } from '@/services/api'

const props = defineProps<{
  /** Count what admins do, too. */
  withAdmins?: boolean
}>()

// undefined while loading, null if that failed.
const counts = ref<UsageCounts | null>()
async function load() {
  counts.value = undefined
  const { withAdmins } = props
  let answer = null
  try {
    const header = await getAuthorizationHeader()
    if (!header) throw new Error('Not authenticated')
    answer = await adminGetUsage(withAdmins, header)
  } catch {
    // Says so on the page.
  }
  if (withAdmins === props.withAdmins) counts.value = answer // or the other one is on its way
}
watch(() => props.withAdmins, load, { immediate: true })

const ENDINGS: [string, Counted][] = [
  ['Stopped by the player', 'tracker-stopped'],
  ['Screen sharing ended', 'tracker-share-ended'],
  ['Tab closed or reloaded', 'tracker-closed'],
  ['Dropped', 'tracker-dropped'],
]
const groups = computed(() => {
  const periods = [counts.value!.last30, counts.value!.before]
  /** Each number with its share of the total of `of`. */
  const row = (label: string, name: Counted, of: Counted[]) => ({
    label,
    cells: periods.map((p) => {
      const all = of.reduce((sum, other) => sum + p[other], 0)
      return { n: p[name], share: all ? `${Math.round((100 * p[name]) / all)}%` : '' }
    }),
  })
  const shares = (title: string, rows: [string, Counted][]) => ({
    title,
    rows: rows.map(([label, name]) =>
      row(
        label,
        name,
        rows.map(([, other]) => other),
      ),
    ),
  })
  return [
    shares('How scores are saved', [
      ['Screen tracker', 'saved-tracker'],
      ['By hand', 'saved-hand'],
      ['Import', 'saved-import'],
    ]),
    {
      title: 'Screen tracker runs',
      rows: [row('Started', 'tracker-started', []), row('Saved a score', 'tracker-saved', ['tracker-started'])],
    },
    shares('How runs ended', ENDINGS),
    shares('Opened, once a day per browser', [
      ['Installed app', 'opened-installed'],
      ['Browser', 'opened-browser'],
    ]),
  ]
})
</script>

<style scoped>
table {
  width: 100%;
  border-collapse: collapse;
  margin-bottom: 20px;
  table-layout: fixed;
}
th,
td {
  padding: 6px 8px 6px 0;
  text-align: left;
  border-bottom: 1px solid color-mix(in oklab, var(--primary) 12%, var(--surface));
}
tbody th {
  font-weight: 400;
}
td {
  font-weight: 700;
}
thead th:not(:first-child),
.note {
  font-size: 12px;
}
thead th:not(:first-child),
.muted {
  color: var(--muted);
  font-weight: 400;
}
</style>
