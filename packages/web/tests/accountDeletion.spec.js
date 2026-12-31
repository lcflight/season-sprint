// Knowing that the account is going to be deleted, and clearing up afterwards
// (composables/useAccountDeletion.ts, components/DeletionNotice.vue).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  getAccountDeletion: vi.fn(),
  scheduleAccountDeletion: vi.fn(),
  cancelAccountDeletion: vi.fn(),
  getAuthorizationHeader: vi.fn(),
}))
vi.mock('@/services/api', () => api)
const who = vi.hoisted(() => ({ id: 'user_ann' }))
vi.mock('@/services/clerk', () => ({
  isClerkEnabled: () => true,
  getClerkUserSync: () => (who.id ? { id: who.id } : null),
}))
import { useAccountDeletion } from '@/composables/useAccountDeletion'
import DeletionNotice from '@/components/DeletionNotice.vue'
import { start } from './helpers/component'

const DAY = 24 * 60 * 60 * 1000
const inDays = (n) => new Date(Date.now() + n * DAY).toISOString()
const DATES = 'season-sprint:account-deletion:v1'
const { deleteAfter, load, cancel } = useAccountDeletion()

let stored
function signIn(id) {
  who.id = id
  api.getAuthorizationHeader.mockResolvedValue(id ? `Bearer ${id}` : null)
}
beforeEach(() => {
  // Its keys are listed with Object.keys, as with the real one.
  stored = {}
  const methods = {
    getItem: (k) => stored[k] ?? null,
    setItem: (k, v) => void (stored[k] = String(v)),
    removeItem: (k) => void delete stored[k],
  }
  vi.stubGlobal(
    'localStorage',
    new Proxy(stored, { get: (_, name) => methods[name], ownKeys: () => Reflect.ownKeys(stored) }),
  )
  vi.stubGlobal('window', { Clerk: { loaded: true } })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  for (const fn of Object.values(api)) fn.mockReset()
  api.getAccountDeletion.mockResolvedValue({ deleteAfter: null })
  signIn('user_ann')
  deleteAfter.value = null
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('remembers the date, also when the server cannot be reached', async () => {
  const date = inDays(7)
  api.getAccountDeletion.mockResolvedValueOnce({ deleteAfter: date })
  await load()
  expect(deleteAfter.value).toBe(date)
  deleteAfter.value = null
  api.getAccountDeletion.mockRejectedValueOnce(new Error('offline'))
  await load()
  expect(deleteAfter.value).toBe(date)
  // Cancelled on another device
  await load()
  expect([deleteAfter.value, JSON.parse(stored[DATES])]).toEqual([null, {}])
})

it("doesn't show one person's date to the next", async () => {
  let answer
  api.getAccountDeletion.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
  const slow = load()
  await vi.waitFor(() => expect(api.getAccountDeletion).toHaveBeenCalled())
  signIn('user_bob')
  await load()
  answer({ deleteAfter: inDays(7) })
  await slow
  expect(deleteAfter.value).toBe(null)
  signIn(null)
  await load()
  expect(deleteAfter.value).toBe(null)
})

describe('what the browser keeps', () => {
  const ANNS = [
    'season-sprint:world-tour:unsent-scores:v1:user_ann',
    'season-sprint:ranked:goal-unsent:v1:user_ann',
    'season-sprint:screen-tracker:share-badges:user_ann',
    'onboarding.resolved.user_ann',
    'season-sprint:world-tour:goal-owner:v1',
    'season-sprint:world-tour:v1',
  ]
  const OTHERS = [
    'season-sprint:world-tour:unsent-scores:v1:user_bob',
    'onboarding.resolved.user_bob',
    'season-sprint:ranked:goal-owner:v1',
    'season-sprint:ranked:v1',
    'season-sprint:seasons:v1',
  ]
  const kept = () =>
    Object.keys(stored)
      .filter((k) => k !== DATES)
      .sort()
  function fill(date) {
    for (const key of [...ANNS, ...OTHERS]) stored[key] = '{}'
    stored['season-sprint:world-tour:goal-owner:v1'] = '"user_ann"'
    stored['season-sprint:ranked:goal-owner:v1'] = '"user_bob"'
    stored[DATES] = JSON.stringify({ user_ann: date })
  }

  it.each([null, 'user_bob'])('goes once the account is gone, and nothing else does (signed in: %s)', async (user) => {
    fill(inDays(-2))
    signIn(user)
    await load()
    expect(kept()).toEqual([...OTHERS].sort())
    expect(JSON.parse(stored[DATES])).toEqual({})
  })

  it.each([
    ['before the date', () => inDays(1), null, true],
    ['when it may still be failing', () => inDays(-0.5), null, true],
    ['when they are still signed in', () => inDays(-2), 'user_ann', true],
    ["when Clerk can't say who is signed in", () => inDays(-2), null, false],
  ])('stays %s', async (_, date, user, loaded) => {
    window.Clerk.loaded = loaded
    fill(date())
    signIn(user)
    await load()
    expect(kept()).toEqual([...ANNS, ...OTHERS].sort())
  })
})

describe('the notice', () => {
  let page
  const text = async () => (await page.html()).replaceAll('&#39;', "'")
  beforeEach(() => {
    page = start(DeletionNotice)
  })
  afterEach(() => page.stop())

  it('is empty when nothing is going to be deleted', async () => {
    expect(await text()).not.toContain('<p')
  })

  it('cancels it', async () => {
    deleteAfter.value = inDays(3)
    expect(await text()).toContain('Your account will be deleted after')
    api.cancelAccountDeletion.mockResolvedValueOnce({ deleteAfter: null })
    await page.vm.keep()
    expect(api.cancelAccountDeletion.mock.calls).toEqual([['Bearer user_ann']])
    expect(await text()).toContain("Your account won't be deleted.")
  })

  it('never says that it worked when it did not', async () => {
    deleteAfter.value = inDays(3)
    api.cancelAccountDeletion.mockRejectedValueOnce(new Error('offline'))
    await page.vm.keep()
    expect(await text()).toContain('your account will still be deleted')
    expect(await text()).not.toContain("won't be deleted")
    signIn(null)
    await page.vm.keep()
    expect(await text()).toContain("You're signed out")
  })

  it('has no button once the date has passed', async () => {
    deleteAfter.value = inDays(-0.1)
    await vi.waitFor(async () => expect(await text()).toContain('is being deleted'))
    expect(await text()).not.toContain('Keep my account')
  })

  it('can still be cancelled after its date while deletions are paused', async () => {
    api.getAccountDeletion.mockResolvedValueOnce({ deleteAfter: inDays(-1), paused: true })
    await load()
    await vi.waitFor(async () => expect(await text()).toContain('Keep my account'))
    expect(await text()).not.toContain('is being deleted')
  })
})

it('an answer that was under way when it was cancelled is ignored', async () => {
  const date = inDays(7)
  let answer
  api.getAccountDeletion.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
  const slow = load()
  await vi.waitFor(() => expect(api.getAccountDeletion).toHaveBeenCalled())
  api.cancelAccountDeletion.mockResolvedValueOnce({ deleteAfter: null })
  await cancel()
  answer({ deleteAfter: date })
  await slow
  expect(deleteAfter.value).toBe(null)
})
