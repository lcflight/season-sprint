// Ranked scores just after a season ended: last season's is no guide any more (#257).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { currentSeasonStart, rankedAnchorFrom } from '@/tracker/rankedAnchor'
import { rankedTotal } from '@/tracker/screenReader'

const api = vi.hoisted(() => ({ getRecords: vi.fn(), upsertRecord: vi.fn(), loadSeasonJson: vi.fn() }))
vi.mock('@/services/api', () => ({
  getAuthorizationHeader: async () => 'Bearer t',
  getRecords: api.getRecords,
  upsertRecord: api.upsertRecord,
  shareBadgeSample: vi.fn(),
  countSharedBadgeSamples: vi.fn(),
  deleteSharedBadgeSamples: vi.fn(),
}))
vi.mock('@/tracker/templateFiles', () => ({ loadTemplateFiles: async () => ({}) }))
vi.mock('@/utils/season', () => ({ loadSeasonJson: api.loadSeasonJson }))

const season = (name, from, to) => ({ name, start: `${from}T00:00:00.000Z`, end: to && `${to}T00:00:00.000Z` })
const S11 = season('Season 11', '2026-07-09', '2026-10-20')
const S12 = season('PRIME TIME', '2026-10-20', '2027-02-04')
const LISTS = [
  ['late', [S11, S12]],
  ['on time', [S11, S12, season('Season 13', '2027-02-04', '2027-05-20')]],
  ['without an end date', [S11, S12, season('Season 13', '2027-02-04', null)]],
]
const day = (date) => Date.parse(`${date}T00:00:00Z`)
const record = (date, winPoints) => ({ id: date, date: `${date}T00:00:00.000Z`, winPoints })

describe.each(LISTS)('with the wiki %s', (_, seasons) => {
  it('the season starts on the last changeover day', () => {
    expect(currentSeasonStart(seasons, day('2027-02-03'))).toBe(day('2026-10-20'))
    expect(currentSeasonStart(seasons, day('2027-02-04'))).toBe(day('2027-02-04'))
    expect(currentSeasonStart(seasons, day('2027-02-06'))).toBe(day('2027-02-04'))
  })

  it("a score isn't worked out from last season's", () => {
    const anchorOn = (date) => rankedAnchorFrom([record('2027-02-02', 31000)], currentSeasonStart(seasons, day(date)))
    expect(rankedTotal(1500, 2499, 4, anchorOn('2027-02-03'))[0]).toBe(31500)
    expect(rankedTotal(1500, 2499, 4, anchorOn('2027-02-05'))[0]).toBe(null)
    const placed = rankedAnchorFrom([record('2027-02-05', 21000)], currentSeasonStart(seasons, day('2027-02-06')))
    expect(rankedTotal(1500, 2499, 4, placed)[0]).toBe(21500)
  })
})

it('a missing date is not a start', () => {
  expect(currentSeasonStart([{ name: 'x', start: null, end: null }], Date.now())).toBe(null)
})

describe('a running tracker', () => {
  let worker, tracker, records
  const settle = () => new Promise((resolve) => setTimeout(resolve, 15))
  const anchor = () => tracker.useScreenTracker().state.rankedAnchor
  /** The same ranked readout twice, placed from the worker's saved score as the real one does. */
  async function read(value, tier) {
    for (let i = 0; i < 2; i++) {
      const reading = { screen: 'modes', header: 'ranked', mode: 'ranked', value, maxValue: 2499, tier, badge: null }
      Object.assign(reading, { shown: { value, maxValue: 2499 }, verdict: 'read', needsBadge: false })
      reading.total = rankedTotal(value, 2499, tier, worker.anchor)[0]
      worker.onmessage({ data: { type: 'reading', ms: 1, width: 1, height: 1, at: Date.now(), reading } })
      await settle()
    }
  }

  beforeEach(async () => {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-03T20:00:00Z') })
    records = [record('2027-02-02', 31000)]
    api.getRecords.mockReset().mockImplementation(async (auth, mode) => (mode === 'ranked' ? [...records] : []))
    api.upsertRecord.mockReset()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} })
    vi.stubGlobal(
      'MediaStreamTrackProcessor',
      class {
        readable = {}
      },
    )
    vi.stubGlobal(
      'Worker',
      class {
        anchor = null
        constructor() {
          worker = this
        }
        postMessage(m) {
          if (m.type === 'init') setTimeout(() => this.onmessage({ data: { type: 'ready' } }))
          if (m.type === 'anchor') this.anchor = m.ranked
        }
        terminate() {}
      },
    )
    tracker = await import('@/composables/useScreenTracker')
    vi.stubGlobal('document', { hidden: false, title: 'Season Sprint' })
  })
  afterEach(() => {
    tracker.stop()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  async function start(seasons) {
    api.loadSeasonJson.mockReset().mockResolvedValue({ seasons })
    const track = { getSettings: () => ({}), addEventListener() {}, stop() {} }
    await tracker.start({ stream: { getVideoTracks: () => [track], getTracks: () => [track] } })
    await settle()
  }

  it.each(LISTS)("drops last season's score when it runs through the change, with the wiki %s", async (_, seasons) => {
    await start(seasons)
    expect(anchor()).toBe(31000)
    vi.setSystemTime(new Date('2027-02-04T12:00:00Z'))
    await read(1500, 4)
    expect(anchor()).toBe(null)
    expect(api.upsertRecord).not.toHaveBeenCalled()
  })

  it('goes on as usual within a season', async () => {
    await start([S11, S12])
    await read(1500, 4)
    expect(api.upsertRecord.mock.calls).toEqual([['2027-02-03', 31500, 'Bearer t', 'ranked']])
  })

  it("keeps the seasons it knows when they can't be fetched again", async () => {
    await start([S11, S12])
    api.loadSeasonJson.mockRejectedValue(new Error('offline'))
    vi.setSystemTime(new Date('2027-02-04T12:00:00Z'))
    await read(1500, 4)
    expect([anchor(), api.upsertRecord.mock.calls]).toEqual([null, []])
  })
})
