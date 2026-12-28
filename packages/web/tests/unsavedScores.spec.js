// The messages about scores that aren't saved, and the graph that shows them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

const { account, live, clerk } = await vi.hoisted(async () => ({
  account: (await import('./helpers/account')).createAccount(),
  live: { run: 0 },
  clerk: {},
}))
vi.mock('@/services/api', () => account.api)
vi.mock('@/services/liveUpdates', () => ({
  connectLiveUpdates: (handlers) =>
    new Promise((ready) => {
      live.handlers = handlers
      live.close = vi.fn()
      live.finish = () => ready({ close: live.close })
    }),
}))
vi.mock('@/services/clerk', () => ({
  isClerkEnabled: () => true,
  getClerkUserSync: () => ({ id: clerk.userId.value }),
}))
vi.mock('@clerk/vue', () => ({ useAuth: () => ({ userId: clerk.userId }) }))
vi.mock('@/utils/season', () => ({ loadSeasonJson: async () => ({ seasons: [] }) }))
import LineGraph from '@/components/LineGraph.vue'
import UnsavedScores from '@/components/UnsavedScores.vue'
import { start } from './helpers/component'

const text = async (component) =>
  (await component.html())
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .replaceAll('&#39;', "'")
const change = (day, y, saved = null) => ({ date: `2026-12-${day}`, y, saved })

describe('the messages', () => {
  let note
  const show = async (props) => {
    note = start(UnsavedScores, props)
    return text(note)
  }
  afterEach(() => note.stop())

  it('are not there when everything is saved, but screen readers can expect them', async () => {
    await show({})
    expect((await note.html()).replace(/<!--.*?-->/g, '')).toMatch(/^<div class="unsaved" role="status"[^>]*><\/div>$/)
  })
  it('say what is not saved yet', async () => {
    const said = await show({ unsent: [change(26, 132500), change(25, null)] })
    expect(said).toContain('Not saved yet: Dec 26 (132,500), Dec 25 (removed).')
    expect(said).toContain('Retry')
  })
  it('stay short after an import', async () => {
    expect(await show({ unsent: [1, 2, 3, 4, 5].map((d) => change(`0${d}`, d)) })).toContain('Dec 3 (3), and 2 more.')
  })
  it('ask for the page to stay open if nothing could be stored', async () => {
    expect(await show({ unsent: [change(26, 5)], kept: false })).toContain("Keep this page open until it's saved.")
  })
  it('show both scores when they differ', async () => {
    const said = await show({ conflicts: [change(26, 132500, 140000)] })
    expect(said).toContain('Dec 26 (saved: 140,000, yours: 132,500)')
    expect(said).toMatch(/Use mine.*Keep saved/)
  })
  it('say when the server refused one', async () => {
    const said = await show({ rejected: [change(26, 1.5)] })
    expect(said).toContain("Couldn't be saved: Dec 26 (1.5).")
    expect(said).toContain('Dismiss')
    expect(said).not.toContain('Retry')
  })
})

describe('on the graph', () => {
  const stored = new Map()
  let graph
  beforeEach(() => {
    account.reset()
    stored.clear()
    clerk.userId = ref('user_A')
    vi.stubGlobal('localStorage', {
      getItem: (k) => stored.get(k) ?? null,
      setItem: (k, v) => stored.set(k, v),
      removeItem: (k) => stored.delete(k),
    })
    vi.stubGlobal('document', {
      readyState: 'complete',
      hidden: false,
      addEventListener() {},
      removeEventListener() {},
    })
    vi.stubGlobal('requestAnimationFrame', (fn) => fn())
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    account.give({ '2026-12-25': 119000 })
  })
  afterEach(() => {
    graph.stop()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  const open = async () => {
    graph = start(LineGraph, { storageKey: 'world-tour' })
    await vi.waitFor(() => expect(graph.vm.isLoaded && graph.vm.goalSettled).toBe(true))
    await nextTick()
  }

  it('says so when a save failed, until Retry worked', async () => {
    await open()
    expect(await text(graph)).not.toContain('Not saved yet')
    account.offline = true
    await graph.vm.addPointAtDate('2026-12-26', 132500)
    expect(await text(graph)).toContain('Not saved yet: Dec 26 (132,500).')
    account.offline = false
    await graph.vm.retryUnsaved()
    expect(await text(graph)).not.toContain('Not saved yet')
    expect(account.saved()['2026-12-26']).toBe(132500)
  })

  it("shows the next person's scores when the account changes with the page open", async () => {
    await open()
    account.offline = true
    await graph.vm.addPointAtDate('2026-12-26', 132500)
    account.offline = false
    account.records = []
    account.give({ '2026-12-20': 7 }) // B's
    clerk.userId.value = 'user_B'
    await vi.waitFor(() => expect(graph.vm.points.map((p) => p.date)).toEqual(['2026-12-20']))
    expect(await text(graph)).not.toContain('Not saved yet')
    expect(account.saved()).toEqual({ '2026-12-20': 7 })
  })

  it('closes a live connection that is only ready after the page was left (#218)', async () => {
    await open()
    graph.stop()
    live.finish()
    await nextTick()
    expect(live.close).toHaveBeenCalled()
    live.handlers.onStatus('connected')
    expect(graph.vm.liveStatus).toBe('disconnected')
  })
})
