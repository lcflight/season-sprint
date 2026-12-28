import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { useGoalSync } from '@/composables/useGoalSync'

const api = vi.hoisted(() => ({ getGoals: vi.fn(), setGoal: vi.fn(), getAuthorizationHeader: vi.fn() }))
vi.mock('@/services/api', () => api)
const who = vi.hoisted(() => ({ user: 'ann' }))
vi.mock('@/services/scoreSync', () => ({ currentUser: () => who.user }))

const store = new Map()
vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) })
let account // the server's goals

/** One browser with the app open. */
function open({ local = '', ready = ref(true) } = {}) {
  const shown = []
  const browser = { goal: local }
  const d = useGoalSync({
    mode: 'ranked',
    ready,
    localBadge: () => browser.goal,
    show(badge, { live }) {
      browser.goal = badge
      shown.push([badge, live])
    },
    forget: () => (browser.goal = ''),
  })
  return { ...d, shown, ready, browser }
}

describe('useGoalSync', () => {
  beforeEach(() => {
    store.clear()
    account = {}
    who.user = 'ann'
    api.getAuthorizationHeader.mockReset().mockResolvedValue('Bearer t')
    api.getGoals.mockReset().mockImplementation(async () => ({ ...account }))
    api.setGoal.mockReset().mockImplementation(async (mode, badge) => {
      account[mode] = badge
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it("shows the account's goal instead of this browser's", async () => {
    account.ranked = 'Gold 2'
    const d = open({ local: 'Silver 1' })
    expect(d.settled.value).toBe(false)
    await d.sync()
    expect(d.shown).toEqual([['Gold 2', false]])
    expect(d.settled.value).toBe(true)
    expect(api.setGoal).not.toHaveBeenCalled()
  })

  it('gives an account without a goal the one this browser has', async () => {
    await open({ local: 'Silver 1' }).sync()
    expect(account.ranked).toBe('Silver 1')
  })

  it('sends nothing when nobody has picked a goal', async () => {
    await open().sync()
    expect(api.setGoal).not.toHaveBeenCalled()
  })

  it('follows a change made on another device', async () => {
    account.ranked = 'Gold 2'
    const d = open()
    await d.sync()
    d.receive('Gold 1')
    d.receive('Gold 1')
    expect(d.shown).toEqual([
      ['Gold 2', false],
      ['Gold 1', true],
    ])
  })

  it('keeps a pick made offline and sends it on the next visit', async () => {
    account.ranked = 'Gold 2'
    api.setGoal.mockRejectedValueOnce(new Error('offline'))
    await open().pick('Diamond 4')
    expect(account.ranked).toBe('Gold 2')
    await open().sync()
    expect(account.ranked).toBe('Diamond 4')
  })

  it('ends on the last of several quick picks, ignoring echoes of the earlier ones', async () => {
    const d = open()
    const sent = d.pick('Gold 2')
    d.pick('Gold 1')
    d.receive('Gold 2')
    await sent
    expect(account.ranked).toBe('Gold 1')
    expect(d.shown).toEqual([])
  })

  it('ignores an answer older than a pick', async () => {
    let answer
    api.getGoals.mockReturnValue(new Promise((r) => (answer = r)))
    const d = open()
    const synced = d.sync()
    await nextTick()
    await d.pick('Gold 1')
    answer({ ranked: 'Bronze 1' })
    await synced
    expect(d.shown).toEqual([])
    expect(account.ranked).toBe('Gold 1')
  })

  it("waits for the live season's ranks, and shows the goal again after a past season", async () => {
    account.ranked = 'Gold 2'
    const d = open({ ready: ref(false) })
    await d.sync()
    expect(d.shown).toEqual([])
    d.ready.value = true
    await nextTick()
    expect(d.shown).toEqual([['Gold 2', false]])
  })

  it('settles even if the server cannot be reached', async () => {
    api.getGoals.mockRejectedValue(new Error('offline'))
    const d = open({ local: 'Silver 1' })
    await d.sync()
    expect(d.settled.value).toBe(true)
    expect(api.setGoal).not.toHaveBeenCalled()
  })

  describe('when somebody else signs in on the same browser', () => {
    /** Ann uses the app, with 'Silver 1' as her goal; then Bob signs in. */
    async function annThenBob() {
      await open({ local: 'Silver 1' }).sync()
      who.user = 'bob'
      account = {}
      api.setGoal.mockClear()
    }

    it("doesn't give them the first person's goal", async () => {
      await annThenBob()
      const d = open({ local: 'Silver 1' })
      await d.sync()
      expect([account, d.browser.goal]).toEqual([{}, ''])
    })

    it("doesn't replace their goal with one the first person never got sent", async () => {
      api.setGoal.mockRejectedValueOnce(new Error('offline'))
      await open().pick('Diamond 4')
      who.user = 'bob'
      account = { ranked: 'Gold 2' }
      const bob = open({ local: 'Diamond 4' })
      await bob.sync()
      expect([account.ranked, bob.browser.goal]).toEqual(['Gold 2', 'Gold 2'])
      // It's still there for Ann.
      who.user = 'ann'
      account = { ranked: 'Bronze 1' }
      const ann = open({ local: 'Gold 2' })
      await ann.sync()
      expect([account.ranked, ann.browser.goal]).toEqual(['Diamond 4', 'Diamond 4'])
    })

    it('keeps what they pick before the goals are in', async () => {
      await annThenBob()
      const d = open({ local: 'Gold 1' })
      await d.pick('Gold 1')
      await d.sync()
      expect([account.ranked, d.browser.goal]).toEqual(['Gold 1', 'Gold 1'])
    })

    it('notices without the page being opened again', async () => {
      account.ranked = 'Silver 1'
      const d = open()
      await d.sync()
      who.user = 'bob'
      account = {}
      await d.sync()
      expect([account, d.browser.goal]).toEqual([{}, ''])
    })

    it("doesn't send a pick with the next person's sign-in", async () => {
      const d = open()
      let signIn
      api.getAuthorizationHeader.mockReturnValueOnce(new Promise((r) => (signIn = r)))
      const sent = d.pick('Diamond 4')
      who.user = 'bob'
      signIn('Bearer bob')
      await sent
      expect(api.setGoal).not.toHaveBeenCalled()
    })
  })

  it("doesn't send this browser's goal when it can't tell who is signed in", async () => {
    who.user = null
    await open({ local: 'Silver 1' }).sync()
    expect(api.setGoal).not.toHaveBeenCalled()
  })
})
