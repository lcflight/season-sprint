import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { useGoalSync } from '@/composables/useGoalSync'

const api = vi.hoisted(() => ({ getGoals: vi.fn(), setGoal: vi.fn(), getAuthorizationHeader: vi.fn() }))
vi.mock('@/services/api', () => api)

const store = new Map()
vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) })
let account // the server's goals

/** One browser with the app open. */
function open({ local = '', ready = ref(true) } = {}) {
  const shown = []
  const d = useGoalSync({
    mode: 'ranked',
    ready,
    localBadge: () => shown.at(-1)?.[0] ?? local,
    show: (badge, { live }) => shown.push([badge, live]),
  })
  return { ...d, shown, ready }
}

describe('useGoalSync', () => {
  beforeEach(() => {
    store.clear()
    account = {}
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
})
