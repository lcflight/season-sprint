// The Badge Lab tab on the Admin page: reviewing shared badge pictures, and the numbers.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  adminListBadgesToReview: vi.fn(),
  adminGetBadgePicture: vi.fn(),
  adminReviewBadge: vi.fn(),
  adminGetBadgeMetrics: vi.fn(),
  getAuthorizationHeader: async () => 'Bearer t',
}))
vi.mock('@/services/api', () => api)
import AdminBadgeLab from '@/components/AdminBadgeLab.vue'
import AdminBadgeReads from '@/components/AdminBadgeReads.vue'
import AdminBars from '@/components/AdminBars.vue'
import { start } from './helpers/component'

const down = () => Promise.reject(new Error('Request failed: 500'))
const settle = () => new Promise((resolve) => setImmediate(resolve))
const badge = (id, more = {}) => ({
  id,
  user: 'u-3f2a',
  mode: 'world-tour',
  kind: 'prompt',
  required: 24000,
  inRank: 6450,
  tierRead: 4,
  predictedMetal: 'Diamond',
  predictedScore: 0.95,
  secondMetal: 'Platinum',
  secondScore: 0.88,
  knownLabel: null,
  userLabel: 'Diamond 4',
  decidedLabel: 'Diamond 4',
  captureWidth: 2560,
  captureHeight: 1440,
  createdAt: '2026-12-31T12:00:00.000Z',
  ...more,
})
const rate = (hit, total) => ({ hit, total, rate: total ? hit / total : null })
const doubt = (id, more) => ({ ...badge(id), user: undefined, scoreBin: 0, marginBin: 0, ...more })
const doubts = [
  doubt('x', { truth: 'Diamond 4', predictedMetal: 'Platinum' }),
  doubt('y', { truth: 'Diamond 3', predictedMetal: 'Platinum' }),
  // Right, and only its lead was too small.
  doubt('z', { truth: 'Diamond 2', scoreBin: 1 }),
]
const metrics = {
  days: 30,
  mode: 'world-tour',
  totals: { samples: 3, users: 1, sessions: 1, truthSources: { user: 3 } },
  autoRate: rate(2, 3),
  matcher: {
    accuracy: rate(1, 3),
    confusion: { Diamond: { Diamond: 1, Platinum: 2 } },
    scoreBins: [0.88, 0.9, 0.92],
    scoreRight: [0, 1, 0],
    scoreWrong: [2, 0, 0],
    marginBins: [0.02, 0.03],
    marginRight: [0, 1],
    marginWrong: [2, 0],
    doubts,
  },
  tier: { accuracy: rate(0, 0), missing: rate(0, 0) },
  userAnswers: rate(0, 0),
  learning: { pending: 2 },
  daily: [
    { day: '2026-12-28', known: 5, auto: 2, prompt: 0, skipped: 0 },
    { day: '2026-12-30', known: 0, auto: 0, prompt: 1, skipped: 1 },
  ],
  resolutions: [{ key: '2560x1440', count: 3 }],
  clientVersions: [],
}

let page
beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T12:00:00Z') })
  let n = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++n}`)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  api.adminListBadgesToReview.mockResolvedValue([badge('a'), badge('b', { userLabel: 'Platinum 3' })])
  api.adminGetBadgePicture.mockImplementation(async (id) => new Blob([id]))
  api.adminReviewBadge.mockResolvedValue({ ok: true })
  api.adminGetBadgeMetrics.mockResolvedValue(metrics)
})
afterEach(() => {
  page.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
})
async function open(active = true) {
  page = start(AdminBadgeLab, { active })
  await settle()
  return page.vm
}
const html = async () => (await page.html()).replaceAll('&#39;', "'")

it('starts with what the player said, and saves that or a correction', async () => {
  const vm = await open()
  expect([vm.label, vm.picture]).toEqual(['Diamond 4', 'blob:1'])
  expect(await html()).toContain('Save Diamond 4')
  await vm.review(vm.label)
  await settle()
  expect(api.adminReviewBadge).toHaveBeenLastCalledWith(
    'a',
    { reviewLabel: 'Diamond 4', reviewInvalid: false },
    'Bearer t',
  )
  expect([vm.sample.id, vm.label, vm.picture]).toEqual(['b', 'Platinum 3', 'blob:2'])
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1')
  vm.tier = 4
  await vm.review(vm.label)
  expect(api.adminReviewBadge).toHaveBeenLastCalledWith(
    'b',
    { reviewLabel: 'Platinum 4', reviewInvalid: false },
    'Bearer t',
  )
  // That was the last one it had, so it asks for more.
  expect(api.adminListBadgesToReview).toHaveBeenCalledTimes(2)
})

it('says when it is not a badge, and takes a review back', async () => {
  const vm = await open()
  await vm.review(null)
  expect(api.adminReviewBadge).toHaveBeenLastCalledWith('a', { reviewLabel: null, reviewInvalid: true }, 'Bearer t')
  expect(await html()).toContain('Saved: not a badge.')
  await vm.undo()
  expect(api.adminReviewBadge).toHaveBeenLastCalledWith('a', { reviewLabel: null }, 'Bearer t')
  expect([vm.queue.map((s) => s.id), vm.last]).toEqual([['a', 'b'], null])
})

it('keeps the badge when the review is not saved', async () => {
  const vm = await open()
  api.adminReviewBadge.mockImplementation(down)
  await vm.review(vm.label)
  expect([vm.sample.id, vm.saving, vm.last]).toEqual(['a', false, null])
  expect(await html()).toContain("That wasn't saved: Request failed: 500")
})

it("doesn't make up a badge that nobody named", async () => {
  const nothing = { userLabel: null, decidedLabel: null, predictedMetal: null, secondMetal: null, tierRead: null }
  api.adminListBadgesToReview.mockResolvedValue([badge('a', { ...nothing, mode: 'ranked' })])
  const vm = await open()
  expect(vm.label).toBeNull()
  const text = await html()
  for (const part of ['Skipped the question', "Doesn't know any yet", "Couldn't be read", 'Pick the badge'])
    expect(text).toContain(part)
  expect(vm.metals).not.toContain('Emerald') // Ranked has none
})

it('tells the tab how many answers wait, and loads the numbers and pictures only when it is open', async () => {
  const vm = await open(false)
  expect(page.emitted).toEqual([['waiting', 2]])
  expect(api.adminGetBadgeMetrics).not.toHaveBeenCalled()
  expect(api.adminGetBadgePicture).not.toHaveBeenCalled()
  vm.kind = 'auto'
  api.adminListBadgesToReview.mockResolvedValue([badge('c', { kind: 'auto' })])
  await vm.loadQueue()
  await settle()
  expect(page.emitted).toHaveLength(1) // those aren't answers
})

it('ignores an answer to an earlier choice', async () => {
  const vm = await open()
  let late
  api.adminGetBadgeMetrics.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)))
  vm.days = 7
  const first = vm.loadMetrics()
  await settle()
  vm.days = 90
  await vm.loadMetrics()
  late({ ...metrics, days: 7, totals: { ...metrics.totals, samples: 99 } })
  await first
  expect(vm.metrics.totals.samples).toBe(3)
})

it('shows the numbers, with a day for every day', async () => {
  const vm = await open()
  expect(vm.perDay.map((b) => b.counts)).toEqual([
    [2, 0],
    [0, 0],
    [0, 2],
    [0, 0],
  ])
  expect([vm.scores.line, vm.margins.line]).toEqual([1, 1])
  const text = await html()
  expect(text).toContain('67%')
  expect(text).toMatch(/Right tier digit<\/dt><dd[^>]*>–</) // nothing to count isn't 0%
  expect(text).toMatch(/class="right"[^>]*><span[^>]*>1</)
  expect(vm.heat.map((r) => [r.metal, r.total, r.rate])).toEqual([['Diamond', 3, 33]])
  expect(text).toContain('aria-label="Really Diamond, best guess Platinum: 2 of 3"')
})

it('shows the reads behind a bar or a wrong guess, and hides them again', async () => {
  const vm = await open()
  const ids = () => vm.picked?.reads.map((r) => r.id)
  // Right of the line only wrong guesses open.
  expect([vm.scores.opens, vm.margins.opens]).toEqual([
    [true, false, false],
    [true, false],
  ])
  vm.pick('score', 0)
  expect([ids(), vm.scores.picked, vm.margins.picked]).toEqual([['x', 'y'], 0, undefined])
  vm.pick('margin', 0)
  expect(ids()).toEqual(['x', 'y', 'z'])
  vm.pickMetals('Diamond', 'Platinum')
  expect([vm.picked.title, ids()]).toEqual(['Really Diamond, best guess Platinum', ['x', 'y']])
  vm.pickMetals('Diamond', 'Platinum')
  expect(vm.picked).toBeNull()
  vm.pick('score', 0)
  await vm.loadMetrics()
  expect(vm.picked).toBeNull()
})

it('says what happened with a read, and loads a few pictures at a time', async () => {
  const reads = Array.from({ length: 14 }, (_, i) => doubt(`r${i}`, { truth: 'Emerald 4', decidedLabel: 'Emerald 4' }))
  page = start(AdminBadgeReads, { title: 'T', reads })
  await settle()
  expect(api.adminGetBadgePicture).toHaveBeenCalledTimes(12)
  const text = await html()
  expect(text).toContain('Had to ask, saved as Emerald 4')
  expect(text).toContain('Show more (2)')
  page.vm.most += 12
  await settle()
  expect(api.adminGetBadgePicture).toHaveBeenCalledTimes(14)
  page.stop()
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(14)
})

it("says so when it can't load, and can be tried again", async () => {
  api.adminListBadgesToReview.mockImplementationOnce(down)
  api.adminGetBadgeMetrics.mockImplementationOnce(down)
  api.adminGetBadgePicture.mockImplementationOnce(down)
  const vm = await open()
  expect((await html()).match(/Couldn't load\./g)).toHaveLength(2)
  await vm.loadQueue()
  await vm.loadMetrics()
  await settle()
  const text = await html()
  expect(text).not.toContain("Couldn't load.")
  expect(text).toContain("Couldn't load the picture.")
})

it('stacks both counts on one scale', async () => {
  const bars = [
    { label: 'Mon', counts: [3, 1] },
    { label: 'Tue', counts: [0, 2] },
  ]
  page = start(AdminBars, { title: 'T', names: ['Right', 'Wrong'], bars, line: 1 })
  const text = await page.html()
  expect([...text.matchAll(/height:([\d.]+%)/g)].map((m) => m[1])).toEqual(['25%', '75%', '50%'])
  expect(text).toContain('title="Mon: Right 3, Wrong 1"')
  expect(text).toContain('left:50%')
})
