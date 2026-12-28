import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useSeasons, UPCOMING_SEASON_KEY } from '@/composables/useSeasons'
import { loadSeasonJson } from '@/utils/season'
import { seasonsWithDataKeys } from '@/utils/chart'

vi.mock('@/utils/season', () => ({ loadSeasonJson: vi.fn() }))

const DAY = 24 * 60 * 60 * 1000
const iso = (offsetDays) => new Date(Date.now() + offsetDays * DAY).toISOString()

describe('useSeasons — current season selection', () => {
  beforeEach(() => vi.mocked(loadSeasonJson).mockReset())

  it('uses the season the server reports as current', async () => {
    vi.mocked(loadSeasonJson).mockResolvedValue({
      seasons: [
        { name: 'Season 11', start: iso(-200), end: iso(-100) },
        { name: 'Season 12', start: iso(-100), end: iso(10) },
      ],
      currentSeason: { name: 'Season 12', start: iso(-100), end: iso(10) },
    })
    const { seasons, currentSeasonKey, load } = useSeasons()
    await load()
    expect(currentSeasonKey.value).toBe('Season 12')
    expect(seasons.value.some((s) => s.upcoming)).toBe(false)
  })

  // The wiki lags behind a new season: the server knows only seasons that
  // have ended. Falling back to the last one would plot new-season points
  // against last season's window, so an empty "Upcoming season" is shown.
  it('adds an upcoming placeholder when every known season has ended', async () => {
    vi.mocked(loadSeasonJson).mockResolvedValue({
      seasons: [
        { name: 'Season 10', start: iso(-200), end: iso(-100) },
        { name: 'Season 11', start: iso(-100), end: iso(-1) },
      ],
      currentSeason: null,
    })
    const { seasons, currentSeasonKey, load } = useSeasons()
    await load()
    expect(currentSeasonKey.value).toBe(UPCOMING_SEASON_KEY)
    const upcoming = seasons.value.at(-1)
    expect(upcoming).toMatchObject({ key: UPCOMING_SEASON_KEY, name: 'Upcoming season', upcoming: true })

    // A point logged today belongs to the placeholder, not last season — so
    // last season isn't credited with new-season data.
    const s11 = seasons.value.find((s) => s.key === 'Season 11')
    const keys = seasonsWithDataKeys([{ date: iso(0).slice(0, 10), y: 5736 }], seasons.value)
    expect(keys.has(UPCOMING_SEASON_KEY)).toBe(true)
    expect(keys.has(s11.key)).toBe(false)
  })

  it('falls back to the latest season when none is current but it has not ended', async () => {
    vi.mocked(loadSeasonJson).mockResolvedValue({
      seasons: [{ name: 'Season 11', start: iso(5), end: iso(100) }],
      currentSeason: null,
    })
    const { seasons, currentSeasonKey, load } = useSeasons()
    await load()
    expect(currentSeasonKey.value).toBe('Season 11')
    expect(seasons.value.some((s) => s.upcoming)).toBe(false)
  })
})

// The wiki gives plain dates, which the server sends as midnight UTC. They must
// stay the same dates wherever the player is.
describe.each([
  ['Honolulu', 'Pacific/Honolulu', 10],
  ['Los Angeles', 'America/Los_Angeles', 8],
  ['New York', 'America/New_York', 5],
  ['London', 'Europe/London', 0],
  ['Tokyo', 'Asia/Tokyo', -9],
  ['Auckland', 'Pacific/Auckland', -13],
])('season dates in %s', (_, zone, hoursBehindUtc) => {
  const season = (name, from, to) => ({ name, start: `${from}T00:00:00.000Z`, end: `${to}T00:00:00.000Z` })
  const S11 = season('Season 11', '2026-07-09', '2026-10-20')
  const S12 = season('PRIME TIME', '2026-10-20', '2027-02-04')
  /** Load the seasons at a local date and time, with the season the server would call current. */
  async function at(day, hour, list = [S11, S12]) {
    vi.useRealTimers()
    const now = new Date(`${day}T${String(hour).padStart(2, '0')}:00:00`) // local
    vi.useFakeTimers({ now, toFake: ['Date'] })
    const current = list.filter((s) => new Date(s.start) <= now && now <= new Date(s.end)).pop() || null
    vi.mocked(loadSeasonJson).mockResolvedValue({ seasons: list, currentSeason: current })
    const s = useSeasons()
    await s.load()
    return { seasons: s.seasons.value, current: s.currentSeasonKey.value }
  }

  beforeEach(() => {
    process.env.TZ = zone
  })
  afterEach(() => {
    vi.useRealTimers()
    process.env.TZ = 'UTC'
  })

  it('are the dates on the wiki', async () => {
    const { seasons } = await at('2026-12-26', 12)
    expect(new Date('2026-12-26T00:00:00Z').getTimezoneOffset()).toBe(hoursBehindUtc * 60)
    expect(seasons.map((s) => s.start)).toEqual(['2026-07-09', '2026-10-20'])
  })

  it("end the last listed season the day before the wiki's date, which is the next one's first day", async () => {
    const { seasons, current } = await at('2027-02-03', 12)
    expect([seasons[1].end, current]).toEqual(['2027-02-03', 'PRIME TIME'])
    // The same once the next season is listed, so nothing jumps.
    const listed = await at('2027-02-03', 12, [S11, S12, season('Season 13', '2027-02-04', '2027-05-20')])
    expect([listed.seasons[1].end, listed.current]).toEqual(['2027-02-03', 'PRIME TIME'])
  })

  it('are the same from the copy kept in the website, which starts days at 04:00 or 05:00 UTC', async () => {
    const { seasons } = await at('2026-04-10', 12, [
      { name: 'Season 9', start: '2025-12-10T05:00:00.000Z', end: '2026-03-26T04:00:00.000Z' },
      { name: 'Season 10', start: '2026-03-26T04:00:00.000Z', end: '2026-06-21T04:00:00.000Z' },
    ])
    expect(seasons.map((s) => s.start)).toEqual(['2025-12-10', '2026-03-26'])
  })

  it('give the day a season changes to the new one only', async () => {
    const { seasons } = await at('2026-12-26', 12)
    expect(seasons[0].end).toBe('2026-10-19')
    const on = (date) => [...seasonsWithDataKeys([{ date, y: 1 }], seasons)]
    expect(on('2026-10-19')).toEqual(['Season 11'])
    expect(on('2026-10-20')).toEqual(['PRIME TIME'])
  })

  it.each([
    ['late on the last day', '2026-10-19', 23, 'Season 11'],
    ['early on the first day', '2026-10-20', 1, 'PRIME TIME'],
    ['late on the first day', '2026-10-20', 23, 'PRIME TIME'],
  ])('switch season by the local date: %s', async (_when, day, hour, expected) => {
    expect((await at(day, hour)).current).toBe(expected)
  })

  it('wait for the wiki when the last known season is over', async () => {
    expect((await at('2027-02-03', 23)).current).toBe('PRIME TIME')
    const { seasons, current } = await at('2027-02-04', 23)
    expect(current).toBe(UPCOMING_SEASON_KEY)
    expect([...seasonsWithDataKeys([{ date: '2027-02-04', y: 1 }], seasons)]).toEqual([UPCOMING_SEASON_KEY])
  })
})
