// The season list from the server, or the last one this browser got from it.
import type { SeasonsAnswer } from '@season-sprint/shared'
import { loadStateWithKey, saveStateWithKey } from '@/utils/storage'

// The same for everyone, so not kept per user.
const LAST_KEY = 'season-sprint:seasons:v1'

const isLocalDevHost =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')

const API_BASE = process.env.VUE_APP_API_BASE_URL || (isLocalDevHost ? 'http://localhost:8787' : '')

const hasSeasons = (data: Partial<SeasonsAnswer> | null): data is SeasonsAnswer =>
  Array.isArray(data?.seasons) && data.seasons.length > 0

/** Throws if the server can't be reached and this browser never had a list. */
export async function loadSeasonJson(signal?: AbortSignal): Promise<SeasonsAnswer> {
  try {
    const res = await fetch(`${API_BASE}/seasons`, { signal })
    const data: Partial<SeasonsAnswer> | null = res.ok ? await res.json() : null
    if (hasSeasons(data)) {
      saveStateWithKey(LAST_KEY, data)
      return data
    }
  } catch {
    // Go by the last list.
  }
  const last = loadStateWithKey(LAST_KEY) as Partial<SeasonsAnswer> | null
  if (hasSeasons(last)) return last
  throw new Error("Couldn't load the seasons")
}
