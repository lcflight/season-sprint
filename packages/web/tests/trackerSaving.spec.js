// What the screen tracker saves, and when it asks or refuses instead: the badge
// question (#247), promotions seen after a match (#290), and World Tour totals
// below the saved one (#288), saves that fail (#249), wrong answers (#250) and old
// saved scores (#252).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fansFloor, lastReset, resolvePostCapRead } from '@/tracker/badgeMemory'

const api = vi.hoisted(() => ({ upsertRecord: vi.fn(), getRecords: vi.fn(), seasons: [] }))
vi.mock('@/services/api', () => ({
  getAuthorizationHeader: async () => 'Bearer t',
  getRecords: api.getRecords,
  upsertRecord: api.upsertRecord,
  shareBadgeSample: vi.fn(),
  countSharedBadgeSamples: vi.fn(),
  deleteSharedBadgeSamples: vi.fn(),
}))
vi.mock('@/tracker/templateFiles', () => ({ loadTemplateFiles: async () => ({}) }))
vi.mock('@/utils/season', () => ({ loadSeasonJson: async () => ({ seasons: api.seasons }) }))

const MEMORY = 'season-sprint:screen-tracker:badges:v1'
const SEASONS = [
  { name: '11', start: '2026-07-09T00:00:00.000Z', end: '2026-10-20T00:00:00.000Z' },
  { name: '12', start: '2026-10-20T00:00:00.000Z', end: '2027-02-04T00:00:00.000Z' },
]
const MINUTE = 60000
const GOLD = Array(672).fill(200)
const PLAT = Array(672).fill(120)
const RANKED = Array(672).fill(60)

let worker, server, store, tracker, clock, stopRun
beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T20:00:00Z') })
  clock = 100000
  api.seasons = SEASONS
  server = { 'world-tour': [], ranked: [] }
  store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  })
  vi.stubGlobal(
    'MediaStreamTrackProcessor',
    class {
      readable = {}
    },
  )
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        worker = this
      }
      postMessage(m) {
        if (m.type === 'init') setTimeout(() => this.onmessage({ data: { type: 'ready' } }))
      }
      terminate() {}
    },
  )
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  api.getRecords.mockReset().mockImplementation(async (auth, mode) => [...server[mode]])
  api.upsertRecord.mockReset().mockImplementation(async (date, value, auth, mode) => enter(value, date, mode))
  tracker = await import('@/composables/useScreenTracker')
  vi.stubGlobal('document', { hidden: false, title: 'Season Sprint' })
})
afterEach(() => {
  tracker.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const state = () => tracker.useScreenTracker().state
const settle = () => new Promise((r) => setTimeout(r, 15))
const saves = () => api.upsertRecord.mock.calls.map(([date, value, , mode]) => `${date} ${mode} ${value}`)
/** A score in the database, as the app or the tracker saves it. */
function enter(value, date = '2026-12-26', mode = 'world-tour') {
  const record = { id: date, date: `${date}T00:00:00.000Z`, winPoints: value }
  server[mode] = [record, ...server[mode].filter((r) => r.id !== date)].sort((a, b) => (a.date < b.date ? 1 : -1))
  return { record }
}
const learned = (metals) =>
  store.set(MEMORY, JSON.stringify({ v: 1, metals, pending: [], ranked: { metals: {}, pending: [] } }))
const knowBadges = () =>
  learned({ Gold: { desc: GOLD, n: 3, source: 'learned' }, Platinum: { desc: PLAT, n: 3, source: 'learned' } })

async function start() {
  const track = { getSettings: () => ({}), addEventListener: (e, fn) => (stopRun = fn), stop() {} }
  await tracker.start({ stream: { getVideoTracks: () => [track], getTracks: () => [track] } })
  await settle()
}
function wait(ms) {
  clock += ms
  vi.setSystemTime(Date.now() + ms)
}
async function send(reading, times, ms) {
  for (let i = 0; i < times; i++) {
    wait(ms)
    const data = { type: 'reading', ms: 1, width: 2560, height: 1440, at: Date.now(), reading: { ...reading } }
    worker.onmessage({ data })
  }
  await settle()
}
const thumb = (name) => ({ w: 1, h: 1, data: [0, 0, 0, 255], name })
const base = { tier: null, total: null, needsBadge: false, badge: null, verdict: 'read' }
/** "X / 24,000" on the MODES tab. */
const modes = (value, desc, tier, times = 2) =>
  send(
    {
      ...base,
      screen: 'modes',
      header: 'world_tour',
      mode: 'world-tour',
      value,
      maxValue: 24000,
      shown: { value, maxValue: 24000 },
      needsBadge: true,
      badge: { tier, desc, thumb: thumb(desc === GOLD ? 'gold' : 'plat') },
    },
    times,
    1000,
  )
/** "X / 24,000" after a match, which shows no badge. */
const post = (value, times = 4) =>
  send(
    {
      ...base,
      screen: 'post',
      header: 'world_tour',
      mode: 'world-tour',
      value,
      maxValue: 24000,
      shown: { value, maxValue: 24000 },
      needsBadge: true,
    },
    times,
    200,
  )
/** A World Tour readout below Gold 2, which gives the total by itself. */
const low = (value, maxValue, total, screen = 'modes', times = screen === 'post' ? 4 : 2) =>
  send(
    { ...base, screen, header: 'world_tour', mode: 'world-tour', value, maxValue, shown: { value, maxValue }, total },
    times,
    screen === 'post' ? 200 : 1000,
  )
const ranked = (value, tier, times = 2) =>
  send(
    {
      ...base,
      screen: 'modes',
      header: 'ranked',
      mode: 'ranked',
      value,
      maxValue: 2499,
      tier,
      shown: { value, maxValue: 2499 },
      badge: { tier, desc: RANKED, thumb: thumb('ranked') },
    },
    times,
    1000,
  )
const nothing = () =>
  send({ ...base, screen: '', header: null, mode: null, value: null, maxValue: null, shown: null }, 1, 1000)
const answer = async (label) => {
  tracker.answerBadgePrompt(label)
  await settle()
}

describe('the badge question (#247)', () => {
  it('closes when a newer score is saved, and the late answer replaces nothing', async () => {
    enter(185000, '2026-12-25')
    await start()
    await modes(6450, PLAT, 4)
    expect(state().badgePrompt).toMatchObject({ mode: 'world-tour', value: 6450 })
    await nothing()
    wait(15 * MINUTE)
    await post(9900)
    expect(saves()).toEqual(['2026-12-26 world-tour 189900'])
    expect(state().badgePrompt).toBe(null)
    expect(document.title).toBe('Season Sprint')
    await answer('Platinum 4')
    expect(saves()).toHaveLength(1)
  })

  it('is about one badge: a promotion replaces the picture and the number together', async () => {
    await start()
    await modes(23500, GOLD, 1)
    expect(state().badgePrompt).toMatchObject({ value: 23500, thumb: { name: 'gold' } })
    await nothing()
    await modes(700, PLAT, 4)
    expect(state().badgePrompt).toMatchObject({ value: 700, thumb: { name: 'plat' } })
    await answer('Platinum 4')
    expect(saves()).toEqual(['2026-12-26 world-tour 180700'])
    const { pending } = JSON.parse(store.get(MEMORY))
    expect(pending.map((p) => [p.metal, p.desc[0]])).toEqual([['Platinum', PLAT[0]]])
  })

  it('never takes a number from the other mode', async () => {
    await start()
    await modes(6450, PLAT, 4)
    await ranked(189, 4, 1)
    expect(state().badgePrompt).toMatchObject({ mode: 'world-tour', value: 6450, required: 24000 })
    await ranked(189, 4, 2)
    expect(state().badgePrompt).toMatchObject({ mode: 'ranked', value: 189, required: 2499 })
    expect(state().badgePrompt.choices).toContain('Bronze 4')
    await answer('Gold 4')
    expect(saves()).toEqual(['2026-12-26 ranked 20189'])
  })

  it('saves to the day the reading was made', async () => {
    vi.setSystemTime(new Date('2026-12-26T23:30:00Z'))
    await start()
    await modes(6450, PLAT, 4)
    vi.setSystemTime(new Date('2026-12-27T09:00:00Z'))
    await modes(6450, PLAT, 4) // still on the same screen
    await answer('Platinum 4')
    expect(saves()).toEqual(['2026-12-26 world-tour 186450'])
    await modes(6450, PLAT, 4)
    expect(saves()).toHaveLength(1)
  })

  it('takes a newer number for the same badge, with its day', async () => {
    vi.setSystemTime(new Date('2026-12-26T23:30:00Z'))
    await start()
    await modes(6450, PLAT, 4)
    vi.setSystemTime(new Date('2026-12-27T00:30:00Z'))
    await modes(7000, PLAT, 4)
    expect(state().badgePrompt.value).toBe(7000)
    await answer('Platinum 4')
    expect(saves()).toEqual(['2026-12-27 world-tour 187000'])
  })

  it('needs two matching readings to ask, and to change the question', async () => {
    knowBadges()
    await start()
    await modes(6450, PLAT, null, 1) // the mouse pointer over the tier number
    expect(state().badgePrompt).toBe(null)
    await modes(6450, PLAT, 4)
    expect(state().badgePrompt).toBe(null)
    expect(saves()).toEqual(['2026-12-26 world-tour 186450'])

    await modes(6900, PLAT, null)
    expect(state().badgePrompt.value).toBe(6900)
    await modes(900, PLAT, null, 1)
    expect(state().badgePrompt.value).toBe(6900)
  })

  it('closes when the reading resolves by itself, and the score is saved', async () => {
    knowBadges()
    await start()
    await modes(6450, PLAT, 4)
    await modes(6900, PLAT, null)
    expect(state().badgePrompt).not.toBe(null)
    await modes(6900, PLAT, 4, 4)
    expect(state().badgePrompt).toBe(null)
    expect(saves()).toEqual(['2026-12-26 world-tour 186450', '2026-12-26 world-tour 186900'])
  })

  it('leaves a higher score entered in the app meanwhile, says so, and still learns', async () => {
    await start()
    await modes(6450, PLAT, 4)
    enter(189900)
    await answer('Platinum 4')
    expect(saves()).toEqual([])
    expect(state().notice).toMatchObject({ kind: 'below', total: 186450, saved: 189900 })
    expect(JSON.parse(store.get(MEMORY)).pending).toHaveLength(1)

    await modes(6450, PLAT, 4) // and isn't asked again
    expect(state().badgePrompt).toBe(null)
  })

  it('leaves a score from a later day alone', async () => {
    vi.setSystemTime(new Date('2026-12-26T23:30:00Z'))
    await start()
    await modes(6450, PLAT, 4)
    vi.setSystemTime(new Date('2026-12-27T09:00:00Z'))
    enter(189900, '2026-12-27')
    await answer('Platinum 4')
    expect(saves()).toEqual([])
    expect(state().notice).toMatchObject({ kind: 'answered', badge: 'Platinum 4', saved: 189900, same: false })
  })

  it('waits for a save under way before deciding', async () => {
    enter(185000, '2026-12-25')
    await start()
    await modes(6450, PLAT, 4)
    let finish
    api.upsertRecord.mockImplementationOnce((date, value) => new Promise((r) => (finish = () => r(enter(value, date)))))
    await post(9900)
    await answer('Platinum 4')
    finish()
    await settle()
    expect(saves()).toEqual(['2026-12-26 world-tour 189900'])
    expect(server['world-tour'][0].winPoints).toBe(189900)
  })

  it('says so when that score was already saved', async () => {
    await start()
    await modes(6450, PLAT, 4)
    enter(186450)
    await answer('Platinum 4')
    expect(saves()).toEqual([])
    expect(state().notice).toMatchObject({ kind: 'answered', same: true })
  })

  it('saves a lower ranked score, but not over one entered meanwhile', async () => {
    enter(30189, '2026-12-25', 'ranked')
    await start()
    await ranked(189, 2)
    await answer('Gold 2')
    expect(saves()).toEqual(['2026-12-26 ranked 25189'])

    tracker.stop()
    server.ranked = []
    enter(30189, '2026-12-25', 'ranked')
    await start()
    await ranked(500, 2)
    enter(24000, '2026-12-26', 'ranked')
    await answer('Gold 2')
    expect(saves()).toHaveLength(1)
    expect(state().notice).toMatchObject({ kind: 'answered', saved: 24000, same: false })
  })

  it("keeps last season's reading out of the new season", async () => {
    vi.setSystemTime(new Date('2027-02-03T23:30:00Z'))
    await start()
    await modes(6450, PLAT, 4)
    vi.setSystemTime(new Date('2027-02-05T09:00:00Z')) // the next season has started
    await answer('Platinum 4')
    expect(saves()).toEqual(['2027-02-03 world-tour 186450'])
    await low(500, 2000, 500)
    expect(saves()).toEqual(['2027-02-03 world-tour 186450', '2027-02-05 world-tour 500'])
  })

  it("doesn't replace a higher score of the old season either", async () => {
    vi.setSystemTime(new Date('2027-02-03T23:30:00Z'))
    await start()
    await modes(6450, PLAT, 4)
    enter(189900, '2027-02-03')
    vi.setSystemTime(new Date('2027-02-05T09:00:00Z'))
    await answer('Platinum 4')
    expect(saves()).toEqual([])
  })

  it('stopping with the question open saves nothing and says so', async () => {
    await start()
    await modes(6450, PLAT, 4)
    stopRun()
    expect(state()).toMatchObject({ status: 'idle', badgePrompt: null })
    expect(state().notice).toMatchObject({ kind: 'unnamed', value: 6450, maxValue: 24000 })
    await answer('Platinum 4')
    expect(saves()).toEqual([])
    await start()
    expect(state().notice).toBe(null)
  })

  it('Skip saves nothing and is not asked again, but another badge is', async () => {
    await start()
    await modes(23500, GOLD, 1)
    await answer(null)
    await modes(23600, GOLD, 1)
    expect(state().badgePrompt).toBe(null)
    await modes(700, PLAT, 4)
    expect(state().badgePrompt.value).toBe(700)
    expect(saves()).toEqual([])
  })
})

describe('a promotion seen after a match (#290)', () => {
  it("doesn't add a badge when the saved total is a little too high", async () => {
    enter(184851, '2026-12-25')
    await start()
    await post(4251)
    expect(saves()).toEqual([])
    expect(state().notice).toMatchObject({ kind: 'post', value: 4251, saved: 184851 })

    knowBadges()
    tracker.stop()
    await start()
    await post(4251)
    await modes(4251, PLAT, 4) // the badge is known, and the saved total is what's wrong
    expect(saves()).toEqual([])
    expect(state().badgePrompt).toBe(null)
    expect(state().notice).toMatchObject({ kind: 'below', total: 184251, saved: 184851, badge: 'Platinum 4' })
    wait(2 * MINUTE)
    enter(184051, '2026-12-25') // corrected in the app
    await modes(4251, PLAT, 4)
    await modes(4251, PLAT, 4)
    expect(saves()).toEqual(['2026-12-26 world-tour 184251'])
    expect(state().notice).toBe(null)
  })

  it.each([
    ['Gold 3 to Gold 2', 131800, 150, 132150],
    ['Gold 2 to Gold 1', 155900, 200, 156200],
    ['Gold 1 to Platinum 4', 179500, 700, 180700],
    ['Diamond 1 to Emerald 4', 371000, 900, 372900],
  ])('saves %s', async (name, saved, value, total) => {
    enter(saved, '2026-12-25')
    await start()
    await post(value)
    expect(saves()).toEqual([`2026-12-26 world-tour ${total}`])
    expect(state().notice).toBe(null)
  })

  it('saves promotions one after another, without anyone touching the page', async () => {
    enter(155000, '2026-12-25')
    await start()
    for (const value of [23500, 700, 1200]) {
      await post(value)
      await nothing()
      wait(12 * MINUTE)
    }
    expect(saves().map((s) => s.split(' ')[2])).toEqual(['155500', '156700', '157200'])
  })

  it('limits the gain by the time since a read last agreed with the saved total', () => {
    const at = (minutes) => resolvePostCapRead(2000, 200000, minutes).total // a gain of 6,000
    expect(at(1)).toBe(null)
    expect(at(10)).toBe(206000)
    expect(at(null)).toBe(206000)
    expect(resolvePostCapRead(8000, 200000, 600).total).toBe(212000) // half a badge
    expect(resolvePostCapRead(8001, 200000, 600).total).toBe(null)
    // "/ 24,000" proves this one.
    expect(resolvePostCapRead(500, 110500, 1).total).toBe(132500)
  })

  it('notices a World Tour total entered after the tracker started', async () => {
    await start()
    await post(9900)
    expect(state().notice).toMatchObject({ kind: 'post', saved: null })
    enter(185000)
    wait(12 * MINUTE)
    await post(9900, 1)
    await post(9900)
    expect(saves()).toEqual(['2026-12-26 world-tour 189900'])
    expect(state().notice).toBe(null)
  })
})

describe('promotions on the MODES tab', () => {
  it.each([
    ['Gold 3 to Gold 2', 131800, 150, GOLD, 2, 132150],
    ['Gold 1 to Platinum 4', 179500, 700, PLAT, 4, 180700],
    ['a whole badge after days away', 186450, 9000, PLAT, 3, 213000],
  ])('saves %s', async (name, saved, value, desc, tier, total) => {
    knowBadges()
    enter(saved, '2026-12-20')
    await start()
    await modes(value, desc, tier)
    expect(saves()).toEqual([`2026-12-26 world-tour ${total}`])
    expect(state().badgePrompt).toBe(null)
    expect(state().notice).toBe(null)
  })
})

describe('a World Tour total below the saved one (#288)', () => {
  it.each([
    ['736 of 5,736', 17736, 736, 8000, 12736],
    ['a badge requirement cut short', 300240, 240, 4000, 2240],
  ])('is not saved: %s', async (name, saved, value, max, total) => {
    enter(saved, '2026-12-25')
    await start()
    for (const screen of ['modes', 'post']) await low(value, max, total, screen)
    expect(saves()).toEqual([])
    expect(state().notice).toMatchObject({ kind: 'below', value, maxValue: max, total, saved })
  })

  it('clears the message once a right reading comes in', async () => {
    enter(17736, '2026-12-25')
    await start()
    await low(736, 8000, 12736)
    await low(5900, 8000, 17900)
    expect(saves()).toEqual(['2026-12-26 world-tour 17900'])
    expect(state().notice).toBe(null)
  })

  it.each([
    ['edited', () => enter(17000, '2026-12-25')],
    ['deleted', () => (server['world-tour'] = [])],
  ])('is saved after a wrong saved score is %s, without a restart', async (name, fix) => {
    enter(77736, '2026-12-25')
    await start()
    await low(5736, 8000, 17736)
    expect(state().notice).toMatchObject({ kind: 'below' })
    fix()
    wait(15000)
    await low(5736, 8000, 17736)
    await low(5736, 8000, 17736)
    expect(saves()).toEqual(['2026-12-26 world-tour 17736'])
    expect(state().notice).toBe(null)
  })

  it('asks once if a wrongly learned badge could be why, then leaves it', async () => {
    knowBadges()
    enter(300000, '2026-12-25')
    await start()
    await modes(6450, PLAT, 4)
    expect(state().badgePrompt.value).toBe(6450)
    await answer('Platinum 4')
    await modes(6450, PLAT, 4, 6)
    expect(state().badgePrompt).toBe(null)
    expect(state().notice).toMatchObject({ kind: 'below', total: 186450, saved: 300000 })
    expect(saves()).toEqual([])
  })

  it('leaves ranked alone, where scores go down', async () => {
    enter(27710, '2026-12-25', 'ranked')
    await start()
    const reading = { ...base, screen: 'modes', header: 'ranked', mode: 'ranked', value: 27100, maxValue: 29999 }
    await send({ ...reading, shown: { value: 27100, maxValue: 29999 }, total: 27100 }, 2, 1000)
    expect(saves()).toEqual(['2026-12-26 ranked 27100'])
  })

  it.each([
    ['the tracker starts after the change', '2027-02-05T12:00:00Z', '2027-02-03', SEASONS],
    ["last season's total was saved on the changeover day", '2027-02-04T20:00:00Z', '2027-02-04', SEASONS],
    ["the new season isn't listed yet", '2027-02-06T12:00:00Z', '2027-02-03', SEASONS.slice(0, 2)],
  ])('starts a new season from zero: %s', async (name, now, savedOn, seasons) => {
    api.seasons = name.includes('listed')
      ? seasons
      : [...seasons, { name: '13', start: '2027-02-04T00:00:00.000Z', end: '2027-05-01T00:00:00.000Z' }]
    vi.setSystemTime(new Date(now))
    enter(300240, savedOn)
    await start()
    await low(500, 2000, 500)
    expect(saves()).toEqual([`${now.slice(0, 10)} world-tour 500`])
    expect(state().notice).toBe(null)
  })

  it('starts a new season from zero while the tracker runs through the change', async () => {
    vi.setSystemTime(new Date('2027-02-03T23:00:00Z'))
    enter(300000, '2027-02-02')
    await start()
    await post(500)
    expect(saves()).toEqual(['2027-02-03 world-tour 300500'])
    vi.setSystemTime(new Date('2027-02-04T12:00:00Z'))
    clock += 13 * 60 * MINUTE
    await low(500, 2000, 500)
    expect(saves()[1]).toBe('2027-02-04 world-tour 500')
  })
})

describe('a save that fails (#249)', () => {
  const offline = () => api.upsertRecord.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  /** Skips the wait before the next try. */
  const soon = () =>
    vi.spyOn(global, 'setTimeout').mockImplementation((fn, ms) => realTimeout(fn, ms >= 1000 && ms < 15000 ? 1 : ms))
  const realTimeout = global.setTimeout

  it('says so and is tried again, without another look at the screen', async () => {
    await start()
    offline()
    await low(3053, 18000, 75053)
    expect(saves()).toHaveLength(1)
    expect(state().unsaved).toEqual({ 'world-tour': { value: 75053, day: '2026-12-26', why: 'unsent' } })
    expect(state().lastSaved).toBe(null)
    tracker.stop() // the game is over: it still counts
    expect(state().unsaved['world-tour']).toBeTruthy()

    await start()
    await settle()
    expect(server['world-tour'].map((r) => r.winPoints)).toEqual([75053])
    expect(state().unsaved).toEqual({})
  })

  it('retries by itself after the tracker stopped', async () => {
    soon()
    await start()
    offline()
    api.upsertRecord.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await low(3053, 18000, 75053)
    tracker.stop()
    await vi.waitFor(() => expect(state().lastSaved).toMatchObject({ value: 75053 }))
    expect(state().unsaved).toEqual({})
    expect(server['world-tour'][0].winPoints).toBe(75053)
  })

  it('leaves a score alone that was entered by hand meanwhile', async () => {
    soon()
    await start()
    api.upsertRecord.mockImplementationOnce(async () => {
      enter(80000)
      throw new TypeError('Failed to fetch')
    })
    await low(3053, 18000, 75053)
    await vi.waitFor(() => expect(state().unsaved['world-tour']?.why).toBe('conflict'))
    expect(server['world-tour'][0].winPoints).toBe(80000)
  })

  it("isn't stopped by today's older score when nothing could be fetched at first", async () => {
    soon()
    enter(70000)
    api.getRecords.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    api.getRecords.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await start()
    offline()
    await low(3053, 18000, 75053)
    await vi.waitFor(() => expect(state().lastSaved).toMatchObject({ value: 75053 }))
    expect(server['world-tour'][0].winPoints).toBe(75053)
    expect(state().unsaved).toEqual({})
  })

  it('a changed score is saved right away', async () => {
    await start()
    await low(3053, 18000, 75053)
    wait(MINUTE)
    await low(4000, 18000, 76000)
    await low(4000, 18000, 76000, 'modes', 50)
    expect(saves().map((s) => s.split(' ')[2])).toEqual(['75053', '76000'])
  })
})

describe('a wrong badge answer (#250)', () => {
  /** The page, open next to the tracker. */
  async function page(mode = 'world-tour') {
    const { createScoreSync, currentUser } = await import('@/services/scoreSync')
    const sync = createScoreSync({ user: currentUser(), mode, onChange() {} })
    await sync.refresh()
    return sync
  }

  it('is forgotten when the score is corrected on the page', async () => {
    await start()
    const sync = await page()
    await modes(6450, PLAT, 4)
    await answer('Diamond 4')
    expect(saves()).toEqual(['2026-12-26 world-tour 282450'])
    await sync.set([{ date: '2026-12-26', y: 186450 }])
    await settle()
    expect(state().worldTourAnchor).toBe(186450)
    expect(state().answered).toEqual([])
    await post(9900)
    expect(saves().at(-1)).toBe('2026-12-26 world-tour 189900')
    await modes(9950, PLAT, 4)
    expect(state().badgePrompt).toMatchObject({ value: 9950 })
  })

  it('stays when a score entered on the page agrees with it', async () => {
    await start()
    const sync = await page()
    await modes(6450, PLAT, 4)
    await answer('Platinum 4')
    await sync.set([{ date: '2026-12-26', y: 187000 }])
    await settle()
    expect(state().answered).toEqual(['world-tour'])
    await modes(7100, PLAT, 4)
    expect(saves().at(-1)).toBe('2026-12-26 world-tour 187100')
  })

  it('can be taken back: the same question comes back, and the score is replaced', async () => {
    enter(185000, '2026-12-25')
    await start()
    await modes(6450, PLAT, 4)
    await answer('Diamond 4')
    expect(state().answered).toEqual(['world-tour'])
    tracker.useScreenTracker().fixBadge('world-tour')
    expect(state().badgePrompt).toMatchObject({ value: 6450 })
    expect(state().worldTourAnchor).toBe(185000)
    await answer('Platinum 4')
    expect(saves()).toEqual(['2026-12-26 world-tour 282450', '2026-12-26 world-tour 186450'])
    expect(state().notice).toBe(null)
    await post(9900)
    expect(saves().at(-1)).toBe('2026-12-26 world-tour 189900')
  })

  it('can be taken back after more matches: the MODES tab settles it', async () => {
    await start()
    await modes(6450, PLAT, 4)
    await answer('Diamond 4')
    wait(12 * MINUTE)
    await post(9900)
    expect(saves().at(-1)).toBe('2026-12-26 world-tour 285900')
    tracker.useScreenTracker().fixBadge('world-tour')
    expect(state().notice).toMatchObject({ kind: 'reask' })
    wait(2 * MINUTE)
    await post(12000) // nothing to work this out from
    expect(saves()).toHaveLength(2)
    await modes(12000, PLAT, 4)
    await answer('Platinum 4')
    expect(saves().at(-1)).toBe('2026-12-26 world-tour 192000')
    expect(server['world-tour']).toHaveLength(1)
  })

  it('works for ranked too', async () => {
    await start()
    await ranked(189, 4)
    await answer('Diamond 4')
    tracker.useScreenTracker().fixBadge('ranked')
    await answer('Gold 4')
    expect(saves()).toEqual(['2026-12-26 ranked 40189', '2026-12-26 ranked 20189'])
  })

  it("doesn't make a score that was already saved replaceable", async () => {
    enter(300000, '2026-12-26')
    await start()
    await modes(6450, PLAT, 4)
    await answer('Platinum 4')
    expect(state().notice).toMatchObject({ kind: 'below', answered: true })
    tracker.useScreenTracker().fixBadge('world-tour')
    expect(state().worldTourAnchor).toBe(300000)
    await modes(6450, PLAT, 4)
    await answer('Platinum 4')
    expect(saves()).toEqual([])
  })

  it('unlearns the badge if that answer had taught it', async () => {
    learned({ Diamond: { desc: PLAT, n: 3, source: 'learned' } })
    const { forgetLearned } = await import('@/tracker/badgeMemory')
    const mem = JSON.parse(store.get(MEMORY))
    forgetLearned(mem, GOLD, 'Diamond 4')
    expect(mem.metals.Diamond).toBeTruthy()
    forgetLearned(mem, PLAT, 'Diamond 4')
    expect(mem.metals.Diamond).toBe(undefined)
  })
})

describe('a post-match score after a break (#252)', () => {
  it('waits for the MODES tab instead of assuming the old badge', async () => {
    knowBadges()
    enter(185000, '2026-12-09')
    await start()
    await post(9000)
    expect(saves()).toEqual([])
    expect(state().notice).toMatchObject({ kind: 'post', value: 9000, saved: 185000 })
    await modes(9000, PLAT, 3)
    expect(saves()).toEqual(['2026-12-26 world-tour 213000'])
    expect(state().notice).toBe(null)
    wait(12 * MINUTE)
    await post(11000)
    expect(saves().at(-1)).toBe('2026-12-26 world-tour 215000')
  })

  it.each([
    ['2026-12-26', 1],
    ['2026-12-25', 1],
    ['2026-12-24', 0],
  ])('saved on %s', async (day, times) => {
    enter(185000, day)
    await start()
    await post(9000)
    expect(saves()).toHaveLength(times)
  })
})

describe('fansFloor and lastReset', () => {
  it('follow the season starts and ends', () => {
    expect(lastReset(SEASONS, '2026-10-19')).toBe('2026-07-09')
    expect(lastReset(SEASONS, '2026-10-20')).toBe('2026-10-20')
    expect(lastReset(SEASONS, '2027-03-01')).toBe('2027-02-04')
    expect(lastReset(undefined, '2027-03-01')).toBe('')
    const saved = { day: '2026-10-20', value: 100 }
    expect(fansFloor(saved, SEASONS, '2026-10-20')).toBe(null)
    expect(fansFloor({ ...saved, day: '2026-10-21' }, SEASONS, '2026-10-21')).toBe(100)
    expect(fansFloor(saved, [], '2026-10-21')).toBe(100)
    expect(fansFloor(null, SEASONS, '2026-10-21')).toBe(null)
  })
})
