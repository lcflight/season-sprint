<template>
  <div class="lab">
    <section class="card">
      <div class="head">
        <h2 class="card-title">What badge is this really?</h2>
        <label
          >Show
          <select v-model="kind" @change="loadQueue">
            <option value="prompt">Asked the player</option>
            <option value="auto">Named by the tracker</option>
            <option value="">All pictures</option>
          </select></label
        >
      </div>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="last" class="muted">
        Saved: {{ last.text }}. <button class="btn-ghost" type="button" :disabled="saving" @click="undo">Undo</button>
      </p>
      <p v-if="!queue" class="muted">
        {{ queue === null ? "Couldn't load." : 'Loading…' }}
        <button v-if="queue === null" class="btn-ghost" type="button" @click="loadQueue">Try again</button>
      </p>
      <p v-else-if="!sample" class="muted">Nothing waiting.</p>
      <div v-else class="sample">
        <img v-if="picture" class="picture" :src="picture" alt="The shared badge picture" />
        <div v-else class="picture muted">{{ picture === null ? "Couldn't load the picture." : '' }}</div>
        <div class="verdict">
          <dl>
            <template v-for="[name, value] in facts" :key="name">
              <dt>{{ name }}</dt>
              <dd>{{ value }}</dd>
            </template>
          </dl>
          <div class="choices" role="group" aria-label="Metal">
            <button
              v-for="m in metals"
              :key="m"
              type="button"
              :class="m === metal ? 'btn-primary' : 'btn-ghost'"
              :aria-pressed="m === metal"
              @click="metal = m"
            >
              {{ m }}
            </button>
          </div>
          <div class="choices" role="group" aria-label="Tier">
            <button
              v-for="t in [4, 3, 2, 1]"
              :key="t"
              type="button"
              :class="t === tier ? 'btn-primary' : 'btn-ghost'"
              :aria-label="`Tier ${t}`"
              :aria-pressed="t === tier"
              @click="tier = t"
            >
              {{ t }}
            </button>
          </div>
          <div class="choices">
            <button class="btn-primary" type="button" :disabled="saving || !label" @click="review(label)">
              {{ label ? `Save ${label}` : 'Pick the badge' }}
            </button>
            <button class="btn-ghost" type="button" :disabled="saving" @click="review(null)">Not a badge</button>
            <button v-if="queue.length > 1" class="btn-ghost" type="button" :disabled="saving" @click="later">
              Later
            </button>
            <span class="muted">{{ queue.length }}{{ queue.length === MOST ? ' or more' : '' }} waiting</span>
          </div>
        </div>
      </div>
    </section>

    <section class="card">
      <div class="head">
        <h2 class="card-title">How well badges are read</h2>
        <div class="filters">
          <label
            >Period
            <select v-model.number="days" @change="loadMetrics">
              <option v-for="n in [7, 30, 90, 365]" :key="n" :value="n">Last {{ n }} days</option>
            </select></label
          >
          <label
            >Mode
            <select v-model="mode" @change="loadMetrics">
              <option value="world-tour">World Tour</option>
              <option value="ranked">Ranked</option>
              <option value="">Both</option>
            </select></label
          >
        </div>
      </div>
      <p v-if="!metrics" class="muted">
        {{ metrics === null ? "Couldn't load." : 'Loading…' }}
        <button v-if="metrics === null" class="btn-ghost" type="button" @click="loadMetrics">Try again</button>
      </p>
      <p v-else-if="!metrics.totals.samples" class="muted">Nobody shared a picture in this period.</p>
      <template v-else>
        <dl class="tiles">
          <div v-for="[name, r] in rates" :key="name">
            <dt>{{ name }}</dt>
            <dd>{{ r.rate === null ? '–' : `${Math.round(100 * r.rate)}%` }}</dd>
            <dd class="of">{{ r.hit }} of {{ r.total }}</dd>
          </div>
        </dl>
        <AdminBars title="Badges per day" :names="['Named by the tracker', 'Had to ask']" :bars="perDay" />
        <p class="muted small">
          {{ metrics.totals.samples }} pictures, players: {{ metrics.totals.users }}. Reads where the score alone gives
          the badge aren't in the graph.
        </p>

        <details>
          <summary>How sure the tracker was</summary>
          <div class="two">
            <AdminBars title="Best match" :names="['Right', 'Wrong']" v-bind="scores" @pick="pick('score', $event)" />
            <AdminBars
              title="Lead over the second metal"
              :names="['Right', 'Wrong']"
              v-bind="margins"
              @pick="pick('margin', $event)"
            />
          </div>
          <AdminBadgeReads
            v-if="picked && picked.from !== 'metals'"
            :key="picked.title"
            :title="picked.title"
            :reads="picked.reads"
            @close="picked = null"
          />
          <p class="muted small">
            The tracker names a badge by itself right of both dashed lines: a match of {{ MATCH_MIN }} and a lead of
            {{ MATCH_MARGIN }}. Click a bar left of the line, or one with wrong guesses, to see those reads.
          </p>
        </details>
        <details>
          <summary>Which metals get mixed up</summary>
          <div class="scroll">
            <table class="heat">
              <thead>
                <tr>
                  <th><span class="muted">Really ↓ Guess →</span></th>
                  <th v-for="m in BADGE_METALS" :key="m" scope="col">{{ m }}</th>
                  <th scope="col">Right</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in heat" :key="row.metal">
                  <th scope="row">{{ row.metal }}</th>
                  <td
                    v-for="c in row.cells"
                    :key="c.guess"
                    :class="{ right: c.right, wrong: !c.right && c.count }"
                    :style="{ '--share': `${c.strength}%` }"
                  >
                    <button
                      v-if="!c.right && c.count"
                      type="button"
                      :title="`${mixUp(row.metal, c.guess)}: ${c.count} of ${row.total}`"
                      :aria-label="`${mixUp(row.metal, c.guess)}: ${c.count} of ${row.total}`"
                      :aria-pressed="picked?.title === mixUp(row.metal, c.guess)"
                      @click="pickMetals(row.metal, c.guess)"
                    >
                      {{ c.count }}
                    </button>
                    <span v-else>{{ c.count || '' }}</span>
                  </td>
                  <td class="rate">{{ row.rate }}%</td>
                </tr>
              </tbody>
            </table>
          </div>
          <AdminBadgeReads
            v-if="picked?.from === 'metals'"
            :key="picked.title"
            :title="picked.title"
            :reads="picked.reads"
            @close="picked = null"
          />
          <p class="muted small">
            The tracker's best guess is in the columns, also when it wasn't sure and asked. Click a wrong one to see
            those reads.
          </p>
        </details>
        <details v-for="[title, lists] in more" :key="title">
          <summary>{{ title }}</summary>
          <div class="lists">
            <div v-for="[name, items] in lists" :key="name">
              <strong>{{ name }}</strong>
              <div v-for="[key, count] in items" :key="key">{{ key }}: {{ count }}</div>
              <div v-if="!items.length" class="muted">None</div>
            </div>
          </div>
        </details>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
// Reviewing the badge pictures that players share, and how well the screen tracker reads
// badges. The Badge Lab phone app shows the same.
import { computed, onUnmounted, ref, watch } from 'vue'
import {
  BADGE_METALS,
  MATCH_MARGIN,
  MATCH_MIN,
  type BadgeDoubt,
  type BadgeMetrics,
  type BadgeRate,
  type BadgeSampleInfo,
} from '@season-sprint/shared'
import AdminBadgeReads from '@/components/AdminBadgeReads.vue'
import AdminBars from '@/components/AdminBars.vue'
import {
  adminGetBadgeMetrics,
  adminGetBadgePicture,
  adminListBadgesToReview,
  adminReviewBadge,
  getAuthorizationHeader,
} from '@/services/api'
import { badgeFacts } from '@/utils/badgeFacts'

const props = defineProps<{
  /** Whether its tab is open. The numbers are only loaded then. */
  active: boolean
}>()
const emit = defineEmits<{
  /** How many answers of players wait for a review. */
  waiting: [count: number]
}>()

/** What the server sends at once. */
const MOST = 200

async function auth() {
  const header = await getAuthorizationHeader()
  if (!header) throw new Error('Not authenticated')
  return header
}
const messageOf = (e: unknown) => (e as Error | null)?.message || 'Request failed'

// ── Reviewing ──

const kind = ref('prompt')
// undefined while loading, null if that failed. The first one is on the page.
const queue = ref<BadgeSampleInfo[] | null>()
const sample = computed(() => queue.value?.[0])
const picture = ref<string | null>()
const metal = ref<string | null>(null)
const tier = ref<number | null>(null)
const label = computed(() => (metal.value && tier.value ? `${metal.value} ${tier.value}` : null))
const saving = ref(false)
const error = ref('')
const last = ref<{ sample: BadgeSampleInfo; text: string } | null>(null)

async function loadQueue() {
  const asked = kind.value
  queue.value = undefined
  last.value = null
  error.value = ''
  let answer: BadgeSampleInfo[] | null
  try {
    answer = await adminListBadgesToReview(asked, await auth())
  } catch {
    answer = null
  }
  if (asked === kind.value) queue.value = answer
}
// The number on the tab is always about what players answered.
watch(queue, (q) => {
  if (q && kind.value === 'prompt') emit('waiting', q.length)
})

const metals = computed(() => (sample.value?.mode === 'ranked' ? BADGE_METALS.slice(0, 5) : BADGE_METALS))
const facts = computed(() => badgeFacts(sample.value!))

function forgetPicture() {
  if (picture.value) URL.revokeObjectURL(picture.value)
  picture.value = undefined
}
onUnmounted(forgetPicture)
watch([() => sample.value?.id, () => props.active], async ([id, active], [oldId]) => {
  if (id !== oldId) {
    forgetPicture()
    const s = sample.value
    const known = s && (s.userLabel ?? s.knownLabel ?? s.decidedLabel)
    metal.value = known?.split(' ')[0] ?? s?.predictedMetal ?? null
    tier.value = Number(known?.split(' ')[1]) || (s?.tierRead ?? null)
  }
  if (!id || !active || picture.value) return
  let url: string | null
  try {
    url = URL.createObjectURL(await adminGetBadgePicture(id, await auth()))
  } catch {
    url = null
  }
  if (sample.value?.id === id && !picture.value) picture.value = url
  else if (url) URL.revokeObjectURL(url)
})

function later() {
  queue.value = [...queue.value!.slice(1), queue.value![0]]
}

async function save(work: () => Promise<void>) {
  if (saving.value) return
  saving.value = true
  error.value = ''
  try {
    await work()
  } catch (e) {
    error.value = `That wasn't saved: ${messageOf(e)}`
  }
  saving.value = false
}

/** Null: it isn't a badge. */
async function review(reviewLabel: string | null) {
  const reviewed = sample.value!
  await save(async () => {
    await adminReviewBadge(reviewed.id, { reviewLabel, reviewInvalid: reviewLabel === null }, await auth())
    // There may be more than the server sent at once.
    if (queue.value?.length === 1) await loadQueue()
    else queue.value = queue.value?.filter((s) => s.id !== reviewed.id)
    last.value = { sample: reviewed, text: reviewLabel ?? 'not a badge' }
  })
}

async function undo() {
  const back = last.value!.sample
  await save(async () => {
    await adminReviewBadge(back.id, { reviewLabel: null }, await auth())
    queue.value = [back, ...(queue.value ?? []).filter((s) => s.id !== back.id)]
    last.value = null
  })
}

// ── Numbers ──

const days = ref(30)
const mode = ref('world-tour')
const metrics = ref<BadgeMetrics | null>()

async function loadMetrics() {
  const asked = [days.value, mode.value] as const
  metrics.value = undefined
  picked.value = null
  let answer: BadgeMetrics | null
  try {
    answer = await adminGetBadgeMetrics(...asked, await auth())
  } catch {
    answer = null
  }
  if (asked[0] === days.value && asked[1] === mode.value) metrics.value = answer
}

const rates = computed((): [string, BadgeRate][] => {
  const m = metrics.value!
  return [
    ['Named without asking', m.autoRate],
    ['Right metal', m.matcher.accuracy],
    ['Right tier digit', m.tier.accuracy],
    ['Players were right', m.userAnswers],
  ]
})
/** From the first day with a picture until today, in UTC like the server's days. */
const perDay = computed(() => {
  const { daily } = metrics.value!
  const bars: { label: string; counts: [number, number] }[] = []
  for (let at = Date.parse(daily[0]?.day); at <= Date.now(); at += 24 * 60 * 60 * 1000) {
    const d = daily.find((x) => x.day === new Date(at).toISOString().slice(0, 10))
    const name = new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
    bars.push({ label: name, counts: [d?.auto ?? 0, (d?.prompt ?? 0) + (d?.skipped ?? 0)] })
  }
  return bars
})

// ── The reads behind a bar or a number ──

type Graph = 'score' | 'margin'
const picked = ref<{ from: Graph | 'metals'; bar?: number; title: string; reads: BadgeDoubt[] } | null>(null)
/** Shows them, or hides them when they were already shown. */
function show(next: NonNullable<typeof picked.value>) {
  picked.value = picked.value?.title === next.title ? null : next
}
// A server from before this has no doubts.
const doubts = () => metrics.value?.matcher.doubts ?? []
const isWrong = (r: BadgeDoubt) => r.predictedMetal !== r.truth.split(' ')[0]
/** Left of the line all reads of a bar, and right of it only the wrong ones. */
const readsIn = (graph: Graph, bar: number, line: number) =>
  doubts().filter((r) => (graph === 'score' ? r.scoreBin : r.marginBin) === bar && (bar < line || isWrong(r)))
function pick(graph: Graph, bar: number) {
  const { bars, line } = graph === 'score' ? scores.value : margins.value
  const name = graph === 'score' ? 'Best match' : 'Lead over the second metal'
  show({ from: graph, bar, title: `${name}: ${bars[bar].label.toLowerCase()}`, reads: readsIn(graph, bar, line) })
}
/** The table of guesses: a row for each true metal, its cells stronger the more of the row they are. */
const heat = computed(() => {
  const { confusion } = metrics.value!.matcher
  return BADGE_METALS.filter((m) => confusion[m]).map((metal) => {
    const total = Object.values(confusion[metal]).reduce((sum, n) => sum + n, 0)
    const cells = BADGE_METALS.map((guess) => {
      const count = confusion[metal][guess] ?? 0
      // Even one of many has to stand out from an empty cell.
      return { guess, count, right: guess === metal, strength: count ? Math.round(25 + (60 * count) / total) : 0 }
    })
    return { metal, total, cells, rate: Math.round((100 * (confusion[metal][metal] ?? 0)) / total) }
  })
})
const mixUp = (really: string, guess: string) => `Really ${really}, best guess ${guess}`
function pickMetals(really: string, guess: string) {
  const reads = doubts().filter((r) => r.truth.split(' ')[0] === really && r.predictedMetal === guess)
  show({ from: 'metals', title: mixUp(really, guess), reads })
}

const sureness = (graph: Graph, bins: number[], right: number[], wrong: number[], least: number) => {
  const line = bins.findIndex((b) => b >= least - 1e-9)
  return {
    bars: bins.map((b, i) => ({ label: `From ${b.toFixed(2)}`, counts: [right[i], wrong[i]] as [number, number] })),
    line,
    opens: bins.map((_, i) => readsIn(graph, i, line).length > 0),
    picked: picked.value?.from === graph ? picked.value.bar : undefined,
  }
}
const scores = computed(() => {
  const m = metrics.value!.matcher
  return sureness('score', m.scoreBins, m.scoreRight, m.scoreWrong, MATCH_MIN)
})
const margins = computed(() => {
  const m = metrics.value!.matcher
  return sureness('margin', m.marginBins, m.marginRight, m.marginWrong, MATCH_MARGIN)
})
const more = computed((): [string, [string, [string, number][]][]][] => {
  const m = metrics.value!
  const pairs = (list: { key: string; count: number }[]) => list.map((x): [string, number] => [x.key, x.count])
  const learned = [
    ['New answers', 'pending'],
    ['Same answer on another run', 'confirmed'],
    ['Badge now known', 'promoted'],
    ['Answers that disagreed', 'conflict'],
  ].map(([name, key]): [string, number] => [name, m.learning[key] ?? 0])
  return [
    ['What the tracker learned', [["From players' answers", learned]]],
    [
      'Screens and versions',
      [
        ['Screen', pairs(m.resolutions)],
        ['App version', pairs(m.clientVersions)],
        ['What a badge is, known from', Object.entries(m.totals.truthSources)],
      ],
    ],
  ]
})

loadQueue()
watch(
  () => props.active,
  (active) => {
    if (active && metrics.value === undefined) loadMetrics()
  },
  { immediate: true },
)
</script>

<style scoped>
.card {
  border: 1px solid color-mix(in oklab, var(--primary) 16%, var(--surface));
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 20px;
  background: color-mix(in oklab, var(--surface) 90%, #000);
}
.card-title {
  margin: 0;
  font-size: 14px;
  letter-spacing: 0.06em;
  color: var(--muted);
}
.head,
.filters,
.sample,
.choices,
.lists {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.head {
  justify-content: space-between;
  margin-bottom: 12px;
}
.error {
  color: var(--danger);
  font-weight: 700;
}
.sample {
  align-items: flex-start;
  gap: 24px;
}
.picture {
  flex: none;
  width: 160px;
  height: 229px;
  border-radius: 8px;
  background: #000;
  font-size: 13px;
}
.verdict {
  flex: 1 1 300px;
  min-width: 0;
  display: grid;
  gap: 14px;
}
.choices {
  gap: 6px;
}
dl,
dd {
  margin: 0;
}
.verdict dl {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr);
  gap: 6px 12px;
  font-size: 14px;
}
dt,
.of {
  color: var(--muted);
}
.verdict dd:first-of-type {
  color: var(--text-strong);
  font-weight: 800;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 12px;
  margin-bottom: 20px;
}
.tiles dt,
.tiles .of,
.small {
  font-size: 12px;
}
.tiles dd:not(.of) {
  font-size: 26px;
  font-weight: 800;
  color: var(--text-strong);
}
details {
  padding: 12px 0;
  border-top: 1px solid color-mix(in oklab, var(--primary) 12%, var(--surface));
}
summary {
  cursor: pointer;
  font-weight: 700;
}
.two {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 24px;
  margin-top: 12px;
}
.scroll {
  overflow-x: auto;
}
.heat {
  width: 100%;
  max-width: 680px;
  min-width: 480px;
  margin-top: 12px;
  border-spacing: 4px;
  table-layout: fixed;
  font-size: 13px;
}
.heat th {
  padding: 4px;
  font-size: 12px;
  font-weight: 600;
}
.heat th[scope='row'] {
  text-align: right;
}
.heat td {
  height: 44px;
  padding: 0;
  border-radius: 8px;
  background: color-mix(in oklab, var(--cell, var(--muted)) var(--share), var(--empty));
  --empty: color-mix(in oklab, var(--muted) 9%, var(--surface));
  color: var(--text-strong);
  font-size: 15px;
  font-weight: 800;
  text-align: center;
}
.heat .right {
  --cell: #2f8fc4;
}
.heat .wrong {
  --cell: var(--primary);
}
.heat .rate {
  background: none;
  color: var(--muted);
  font-size: 13px;
}
.heat button {
  width: 100%;
  height: 44px;
  border: 0;
  border-radius: inherit;
  background: none;
  color: inherit;
  font: inherit;
  /* The yellow behind it can be bright. */
  text-shadow: 0 0 4px #000;
  cursor: pointer;
}
.heat button:hover,
.heat button[aria-pressed='true'] {
  box-shadow: 0 0 0 2px var(--text-strong);
}
.lists {
  align-items: flex-start;
  gap: 32px;
  margin-top: 12px;
  font-size: 13px;
}
</style>
