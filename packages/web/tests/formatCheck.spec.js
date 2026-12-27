import { afterEach, describe, expect, it, vi } from 'vitest'
import { finish } from '@/tracker/screenReader'
import { createFormatCheck, unknownFormat } from '@/tracker/formatCheck'

vi.mock('@/services/api', () => ({
  getAuthorizationHeader: async () => null,
  getRecords: async () => [],
  upsertRecord: vi.fn(),
  shareBadgeSample: vi.fn(),
  countSharedBadgeSamples: vi.fn(),
  deleteSharedBadgeSamples: vi.fn(),
}))
vi.mock('@/tracker/templateFiles', () => ({ loadTemplateFiles: async () => ({}) }))

// What the reader makes of "value / maxValue" on the MODES tab.
const read = (mode, value, maxValue, anchor = null) =>
  finish(
    {
      screen: 'modes',
      header: mode,
      mode,
      value,
      maxValue,
      tier: null,
      total: null,
      needsBadge: false,
      badge: null,
      verdict: mode,
    },
    anchor,
  )
const nothing = () => ({ screen: '', mode: null, total: null, shown: null, needsBadge: false, verdict: '' })

describe('unknownFormat', () => {
  it('flags numbers the reader refuses', () => {
    expect(unknownFormat(read('world-tour', 500, 25000))).toEqual({ value: 500, maxValue: 25000 })
    expect(unknownFormat(read('ranked', 500, 2999))).toEqual({ value: 500, maxValue: 2999 })
  })

  it('accepts known numbers, even when the total needs more than the readout', () => {
    expect(unknownFormat(read('world-tour', 500, 8000))).toBe(null)
    expect(unknownFormat(read('world-tour', 500, 24000))).toBe(null) // badge needed
    const maxed = read('world-tour', 444000, 444000)
    expect(unknownFormat(maxed)).toBe(null)
    expect(maxed.total).toBe(444000)
    expect(unknownFormat(read('ranked', 189, 2499))).toBe(null) // no saved score to place it
    expect(unknownFormat(nothing())).toBe(null)
  })
})

describe('createFormatCheck', () => {
  it('needs the same unknown max to stay up', () => {
    const c = createFormatCheck()
    const seen = []
    for (let at = 0; at <= 3000; at += 500) seen.push(c.check(read('ranked', 500 + at, 2999), at))
    expect(seen).toEqual([null, null, null, null, null, null, 'unknown'])
  })

  it('needs several reads, not just time', () => {
    const c = createFormatCheck()
    c.check(read('ranked', 500, 2999), 0)
    expect(c.check(read('ranked', 500, 2999), 60000)).toBe(null)
  })

  it('starts over after a different or missing read', () => {
    for (const other of [nothing(), read('ranked', 500, 3999), read('ranked', 189, 2499)]) {
      const c = createFormatCheck()
      for (let at = 0; at < 3000; at += 500) c.check(read('ranked', 500, 2999), at)
      c.check(other, 2900)
      expect(c.check(read('ranked', 500, 2999), 3000)).toBe(null)
    }
  })
})

describe('the tracker', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('warns, keeps the warning after leaving the screen, and clears it on a good read', async () => {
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
    const { state } = useScreenTracker()
    const send = (reading, at) =>
      worker.onmessage({ data: { type: 'reading', ms: 1, width: 2560, height: 1440, at, reading } })

    for (let at = 0; at <= 4000; at += 500) send(read('world-tour', 500, 25000), at)
    expect(state.formatWarnings).toEqual({ 'world-tour': { value: 500, maxValue: 25000 } })
    expect(state.log.filter((l) => l.text.includes('look different'))).toHaveLength(1)

    send(nothing(), 4500)
    send(read('ranked', 189, 2499), 5000) // the other mode is fine
    expect(state.formatWarnings['world-tour']).toBeTruthy()

    send(read('world-tour', 500, 8000), 5500)
    expect(state.formatWarnings).toEqual({})
    stop()
  })
})
