// A ranked season-total read ("27,710 / 29,999") is saved as it is: no saved
// score needed, and no "which badge is this?" question.
import { afterEach, expect, it, vi } from 'vitest'
import { rankedTotal } from '@/tracker/screenReader'

const { upsertRecord } = vi.hoisted(() => ({ upsertRecord: vi.fn(async () => ({ record: { id: 'x' } })) }))
vi.mock('@/services/api', () => ({
  getAuthorizationHeader: async () => 'Bearer t',
  getRecords: async () => [],
  upsertRecord,
  shareBadgeSample: vi.fn(),
  countSharedBadgeSamples: vi.fn(),
  deleteSharedBadgeSamples: vi.fn(),
}))
vi.mock('@/tracker/templateFiles', () => ({ loadTemplateFiles: async () => ({}) }))
vi.mock('@/utils/season', () => ({ loadSeasonJson: async () => ({ seasons: [] }) }))

afterEach(() => vi.unstubAllGlobals())

it('saves a ranked season total without a saved score or a badge question', async () => {
  let worker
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
  const { start, stop, useScreenTracker } = await import('@/composables/useScreenTracker')
  // After the import: Vue looks for a real document as it loads.
  vi.stubGlobal('document', { hidden: false, title: '' })
  const track = { getSettings: () => ({}), addEventListener() {}, stop() {} }
  await start({ stream: { getVideoTracks: () => [track], getTracks: () => [track] } })
  await new Promise((r) => setTimeout(r)) // the saved scores arrive

  for (let at = 1; at <= 2; at++) {
    const reading = {
      screen: 'modes',
      header: 'ranked',
      mode: 'ranked',
      value: 27710,
      maxValue: 29999,
      tier: 1,
      total: rankedTotal(27710, 29999, 1, null)[0],
      badge: { tier: 1, desc: new Float32Array(400).fill(0.1), thumb: null },
      verdict: 'ranked: 27710 / 29999',
    }
    worker.onmessage({ data: { type: 'reading', ms: 1, width: 2560, height: 1440, at, reading } })
  }
  await vi.waitFor(() => expect(upsertRecord).toHaveBeenCalledTimes(1))
  expect(upsertRecord.mock.calls[0].slice(1)).toEqual([27710, 'Bearer t', 'ranked'])
  expect(useScreenTracker().state.badgePrompt).toBe(null)
  stop()
})
