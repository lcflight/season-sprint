import { ref } from 'vue'
import type { Season, SeasonsAnswer } from '@season-sprint/shared'
import { loadSeasonJson } from '@/utils/season'
import { addDays, dateToMs, formatDate, serverDay } from '@/utils/date'

// Key of the placeholder season shown when today is after a season and before the
// next one, or when the wiki hasn't listed the new one yet.
export const UPCOMING_SEASON_KEY = '__upcoming__'

/** A season as the graph uses it: days as YYYY-MM-DD, and their midnights here. */
export interface SeasonWindow {
  key: string
  name: string
  start: string
  end: string
  startMs: number
  endMs: number
  /** Neither its end nor the next season is known: a guess. */
  endEstimated?: boolean
  /** The placeholder: it has no dates. */
  upcoming?: boolean
}

const TYPICAL_DAYS = 105 // Seasons 9 to 12 took 103 to 107

/**
 * Loads the full season list (current + historical) and exposes it in a
 * normalized, date-input-friendly shape for the graph to point at.
 *
 * The backend already returns every season from the wiki, and the user's
 * records span all of them, so "viewing a past season" is just pointing the
 * existing chart geometry at a different [start, end] window.
 */
export function useSeasons() {
  const seasons = ref<SeasonWindow[]>([]) // ascending by start date
  const currentSeasonKey = ref('')
  const loading = ref(false)
  const error = ref('')

  function displayName(name: string) {
    const nm = String(name || '').trim()
    if (!nm) return ''
    return /^\d+$/.test(nm) ? `Season ${nm}` : nm
  }

  // Convert a wiki season ({ name, start, end }) into a window the chart can
  // consume directly, with YYYY-MM-DD dates.
  function normalize(s: Season): SeasonWindow | null {
    const start = s?.start ? serverDay(s.start) : ''
    const end = s?.end ? serverDay(s.end) : ''
    if (!start || (end && end <= start)) return null
    return {
      key: String(s.name),
      name: displayName(s.name),
      start,
      end,
      startMs: dateToMs(start),
      endMs: dateToMs(end),
    }
  }

  // A season without an end date runs until the next one. If that isn't listed
  // either, it's taken to last as long as most do, and at least another week.
  function fillInEnds(list: SeasonWindow[], today: number) {
    list.forEach((s, i) => {
      if (s.end) return
      const next = list[i + 1]
      const usual = addDays(s.start, TYPICAL_DAYS).getTime()
      const end = next ? dateToMs(next.start) : Math.max(usual, addDays(new Date(today), 7).getTime())
      s.endEstimated = !next
      s.endMs = end
      s.end = formatDate(new Date(end))
    })
  }

  // The wiki ends a season on the day the next one starts. That day's score is
  // from the new season, so the old one stops the day before: also the last one
  // listed, whose next season isn't on the wiki yet.
  function endBeforeNext(list: SeasonWindow[]) {
    list.forEach((s, i) => {
      if (s.upcoming || (list[i + 1] && list[i + 1].startMs !== s.endMs)) return
      s.end = formatDate(addDays(s.end, -1))
      s.endMs = dateToMs(s.end)
    })
  }

  /** The list from the server, for show(). Null if there is none. */
  async function fetchSeasons(signal?: AbortSignal): Promise<SeasonsAnswer | null> {
    loading.value = true
    error.value = ''
    try {
      return await loadSeasonJson(signal)
    } catch {
      error.value = 'Failed to load seasons'
      return null
    } finally {
      loading.value = false
    }
  }

  function show(data: SeasonsAnswer | null) {
    const list = Array.isArray(data?.seasons) ? data.seasons.map(normalize).filter((s) => s !== null) : []
    list.sort((a, b) => a.startMs - b.startMs)
    const today = dateToMs(formatDate(new Date()))
    fillInEnds(list, today)

    // The season on today's date here. Not the server's `currentSeason`: that goes
    // by UTC, and by the day the wiki was last read.
    const current = list.filter((s) => s.startMs <= today && today < s.endMs).pop()
    const ended = list.filter((s) => s.endMs <= today).pop()
    const next = list.find((s) => s.startMs > today)

    if (current) {
      currentSeasonKey.value = current.key
    } else if (ended) {
      // Between two seasons, or a new one has started but the server hasn't
      // picked it up yet. Show an empty "Upcoming season" rather than falling
      // back to the old one, whose window would compare new-season points
      // against last season's. It has no real dates; startMs/endMs only make it
      // own any points logged after the old season's last day, so they aren't
      // offered as past-season data.
      list.splice(list.indexOf(ended) + 1, 0, {
        key: UPCOMING_SEASON_KEY,
        name: 'Upcoming season',
        start: '',
        end: '',
        startMs: ended.endMs,
        endMs: next ? next.startMs - 1 : Infinity,
        upcoming: true,
      })
      currentSeasonKey.value = UPCOMING_SEASON_KEY
    } else {
      // Nothing has started yet.
      currentSeasonKey.value = next ? next.key : ''
    }
    endBeforeNext(list)
    seasons.value = list
  }

  async function load(signal?: AbortSignal) {
    const data = await fetchSeasons(signal)
    if (data) show(data)
    return data
  }

  return { seasons, currentSeasonKey, loading, error, fetchSeasons, show, load }
}
