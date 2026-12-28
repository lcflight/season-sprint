// The season list when the server can't be reached (#224).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { loadSeasonJson } from '@/utils/season'
import { useSeasons } from '@/composables/useSeasons'

const LIST = {
  seasons: [
    { name: 'Season 11', start: '2026-07-09T00:00:00.000Z', end: '2026-10-20T00:00:00.000Z' },
    { name: 'PRIME TIME', start: '2026-10-20T00:00:00.000Z', end: '2027-02-04T00:00:00.000Z' },
  ],
  currentSeason: null,
}
const page = { ok: true, json: async () => JSON.parse('<!DOCTYPE html>') }
const json = (body, ok = true) => ({ ok, json: async () => body })
let store
let server
beforeEach(() => {
  store = new Map()
  server = vi.fn()
  vi.stubGlobal('fetch', server)
  vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) })
})
afterEach(() => vi.unstubAllGlobals())

const FAILURES = [
  ['is offline', () => Promise.reject(new Error('offline'))],
  ['answers 503', async () => json({ error: 'Season data unavailable' }, false)],
  ['has no seasons', async () => json({ seasons: [], currentSeason: null })],
  ['sends a web page', async () => page],
]

it.each(FAILURES)('is the last one this browser got, when the server %s', async (_, answer) => {
  server.mockResolvedValue(json(LIST))
  expect(await loadSeasonJson()).toEqual(LIST)
  server.mockImplementation(answer)
  expect(await loadSeasonJson()).toEqual(LIST)
  const newer = { ...LIST, seasons: LIST.seasons.slice(1) }
  server.mockResolvedValue(json(newer))
  await loadSeasonJson()
  server.mockImplementation(answer)
  expect(await loadSeasonJson()).toEqual(newer)
})

it.each(FAILURES)('is no list, rather than an old one, when the server %s on a first visit', async (_, answer) => {
  server.mockImplementation(answer)
  await expect(loadSeasonJson()).rejects.toThrow()
  expect(server.mock.calls.map(([url]) => url)).not.toContain('/data/finals-seasons.json')
  const { seasons, currentSeasonKey, error, load } = useSeasons()
  await load()
  expect([seasons.value, currentSeasonKey.value, error.value]).toEqual([[], '', 'Failed to load seasons'])
})

it('works without storage, or with something else in it', async () => {
  server.mockResolvedValue(json(LIST))
  vi.stubGlobal('localStorage', {
    getItem: () => '{"seasons":"x"}',
    setItem() {
      throw new Error('full')
    },
  })
  expect(await loadSeasonJson()).toEqual(LIST)
  server.mockRejectedValue(new Error('offline'))
  await expect(loadSeasonJson()).rejects.toThrow()
})
