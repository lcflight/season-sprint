// The Admin page when a request fails (#233).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({}))
vi.mock('@/services/api', () => {
  const names = ['ListFlags', 'CreateFlag', 'ToggleFlag', 'SearchUsers', 'SetUserOverride', 'ClearUserOverride']
  names.push('SetUserAdmin', 'ListDeletionRequests', 'DismissDeletionRequest')
  names.push('GetAccountToDelete', 'DeleteAccount', 'ListGoneAccounts', 'DeleteGoneAccount')
  names.push('GetDeletionsPause', 'ResumeDeletions', 'GetStats')
  names.push('ListBadgesToReview', 'GetBadgePicture', 'ReviewBadge', 'GetBadgeMetrics')
  for (const name of names) api[`admin${name}`] = vi.fn()
  return Object.assign(api, { getAuthorizationHeader: async () => 'Bearer t' })
})
const route = vi.hoisted(() => ({ query: {} }))
vi.mock('vue-router', () => ({ useRouter: () => ({ replace: vi.fn() }), useRoute: () => route }))
import { useFlags } from '@/composables/useFlags'
import Admin from '@/views/Admin.vue'
import { start } from './helpers/component'

const down = () => Promise.reject(new Error('Request failed: 500'))
const settle = () => new Promise((resolve) => setImmediate(resolve))
let page
beforeEach(() => {
  vi.clearAllMocks()
  route.query = {}
  api.adminListFlags.mockResolvedValue([{ key: 'maintenance', description: '', enabledGlobally: false }])
  api.adminListDeletionRequests.mockResolvedValue([])
  api.adminGetDeletionsPause.mockResolvedValue({ pausedAt: null, cameBack: [], lost: [] })
  api.adminListGoneAccounts.mockResolvedValue([])
  api.adminGetStats.mockImplementation(down)
  useFlags().isAdmin.value = true
})
afterEach(() => page.stop())
async function open() {
  page = start(Admin)
  await settle()
  return page.vm
}
const html = async () => (await page.html()).replaceAll('&#39;', "'")

it('puts a switch back when the change is not saved', async () => {
  const vm = await open()
  const user = { id: 'u', isAdmin: false, flagOverrides: [{ flagKey: 'ranked', enabled: true }] }
  for (const name of ['ToggleFlag', 'SetUserAdmin', 'SetUserOverride']) api[`admin${name}`].mockImplementation(down)
  const [flag, admin, override] = [{ checked: true }, { checked: true }, { value: 'off' }]
  await vm.toggleGlobal(vm.flags[0], flag)
  await vm.setAdmin(user, admin)
  await vm.changeOverride(user, 'ranked', override)
  expect([flag.checked, admin.checked, override.value]).toEqual([false, false, 'on'])
  expect(vm.error).toBe('Request failed: 500')

  api.adminToggleFlag.mockResolvedValue({ enabledGlobally: true })
  flag.checked = true
  await vm.toggleGlobal(vm.flags[0], flag)
  expect([flag.checked, vm.flags[0].enabledGlobally, vm.error]).toEqual([true, true, ''])
})

it('says which account asked to be deleted, if known', async () => {
  const request = { id: 'r', email: 'ann@example.com', createdAt: '2026-12-01T00:00:00.000Z' }
  api.adminListDeletionRequests.mockResolvedValue([{ ...request, clerkUserId: 'user_1' }])
  await open()
  expect(await html()).toContain('user_1')
  page.stop()
  api.adminListDeletionRequests.mockResolvedValue([{ ...request, clerkUserId: null }])
  await open()
  expect(await html()).not.toContain('Account:')
  expect(await html()).not.toContain('Delete account')
})

it('leaves a deletion that is waiting alone, and offers help with one that is stuck', async () => {
  const HOUR = 60 * 60 * 1000
  const show = async (ms) => {
    const deleteAfter = new Date(Date.now() + ms).toISOString()
    const request = { id: 'r', email: 'ann@example.com', clerkUserId: 'user_1', createdAt: '2026-12-01T00:00:00Z' }
    api.adminListDeletionRequests.mockResolvedValue([{ ...request, deleteAfter }])
    page?.stop()
    await open()
    const text = await html()
    return ['by itself', 'keeps failing', 'Delete account…', 'Keep account'].map((t) => text.includes(t))
  }
  expect(await show(100 * HOUR)).toEqual([true, false, false, false])
  expect(await show(-5 * HOUR)).toEqual([true, false, false, false])
  expect(await show(-25 * HOUR)).toEqual([false, true, true, true])
})

it('drops every request of a deleted account', async () => {
  const from = (id, clerkUserId) => ({ id, clerkUserId, email: `${id}@example.com`, createdAt: '2026-12-01T00:00:00Z' })
  api.adminListDeletionRequests.mockResolvedValue([from('a', 'user_1'), from('b', 'user_2'), from('c', 'user_1')])
  const vm = await open()
  vm.forgetRequests('user_1')
  expect(vm.deletionRequests.map((r) => r.id)).toEqual(['b'])
})

it('only says there are no deletion requests when it knows', async () => {
  api.adminListDeletionRequests.mockImplementation(down)
  const vm = await open()
  expect(await html()).not.toContain('No pending requests.')
  expect(await html()).toContain("Couldn't load.")
  api.adminListDeletionRequests.mockResolvedValue([])
  await vm.loadDeletionRequests()
  expect(await html()).toContain('No pending requests.')
  expect(await html()).not.toContain("Couldn't load.")
})

it('shows that deletions are paused and what resuming does', async () => {
  await open()
  expect(await html()).not.toContain('Deletions are paused')
  page.stop()
  const none = { pausedAt: null, cameBack: [], lost: [] }
  api.adminGetDeletionsPause.mockResolvedValue({
    pausedAt: '2027-01-01T06:00:00.000Z',
    cameBack: [
      { id: '1', email: 'ann@example.com', hasSignIn: true },
      { id: '2', email: 'bob@example.com', hasSignIn: false },
      { id: '3', email: 'carl@example.com', hasSignIn: null },
    ],
    lost: [{ id: '4', email: 'dora@example.com', deleteAfter: '2027-01-05T00:00:00.000Z' }],
  })
  const vm = await open()
  const shown = (await html())
    .split(/<[^>]*>/)
    .join('')
    .replace(/\s+/g, ' ')
  expect(shown).toMatch(/ann@example.com ?: cancelled their deletion, so they keep/)
  expect(shown).toMatch(/bob@example.com ?: was deleted already/)
  expect(shown).toMatch(/carl@example.com ?: Clerk didn't say/)
  expect(shown).toMatch(/dora@example.com ?: asked to be deleted, but the request was lost/)

  api.adminResumeDeletions.mockImplementationOnce(down)
  await vm.resumeDeletions()
  expect([!!vm.pause.pausedAt, vm.error, vm.resuming]).toEqual([true, 'Request failed: 500', false])
  api.adminResumeDeletions.mockResolvedValue(none)
  await vm.resumeDeletions()
  expect(await html()).not.toContain('Deletions are paused')
})

it("says so when it can't check whether deletions are paused", async () => {
  api.adminGetDeletionsPause.mockImplementation(down)
  await open()
  expect(await html()).toContain("Couldn't check")
})

it('shows accounts without a sign-in only if there are any, and deletes one', async () => {
  await open()
  expect(await html()).not.toContain('Accounts without a sign-in')
  page.stop()
  const ann = { id: 'a', email: 'ann@example.com', createdAt: '2026-12-01T00:00:00.000Z', scores: 1, isAdmin: false }
  api.adminListGoneAccounts.mockResolvedValue([ann, { ...ann, id: 'b', email: 'boss@example.com', isAdmin: true }])
  const vm = await open()
  expect(await html()).toContain('ann@example.com')
  expect((await html()).split('Delete data…').length).toBe(2) // not for the admin
  expect(await html()).not.toContain('Delete for good')
  vm.confirming = 'a'
  expect(await html()).toContain('Delete for good')

  api.adminDeleteGoneAccount.mockImplementationOnce(down)
  await vm.deleteGone(ann)
  expect([vm.goneAccounts.length, vm.error, vm.deletingGone]).toEqual([2, 'Request failed: 500', false])
  api.adminDeleteGoneAccount.mockResolvedValue({ deleted: true })
  await vm.deleteGone(ann)
  expect(api.adminDeleteGoneAccount).toHaveBeenLastCalledWith('a', 'Bearer t')
  expect([vm.goneAccounts.map((a) => a.id), vm.error]).toEqual([['b'], ''])
})

it("says so when accounts without a sign-in can't be looked up", async () => {
  api.adminListGoneAccounts.mockImplementation(down)
  await open()
  expect(await html()).toContain("Couldn't load.")
})

it('shows only the tab in the address, or the stats', async () => {
  const tabs = ['stats', 'flags', 'users', 'badges', 'deletions']
  for (const asked of [undefined, 'nonsense', ...tabs]) {
    route.query = { tab: asked }
    page?.stop()
    await open()
    // Only the five parts have a style: empty, or hidden.
    const parts = [...(await html()).matchAll(/<div[^>]* style="([^"]*)"/g)].map((m) => m[1] === '')
    expect(parts).toEqual(tabs.map((t) => t === (tabs.includes(asked) ? asked : 'stats')))
  }
})

it('marks the deletions when something there needs an admin, or could not be checked', async () => {
  const request = { id: 'r', email: 'ann@example.com', clerkUserId: 'user_1', createdAt: '2026-12-01T00:00:00Z' }
  const inDays = (n) => new Date(Date.now() + n * 24 * 60 * 60 * 1000).toISOString()
  const marked = async (name, answer) => {
    if (name) api[name].mockImplementationOnce(answer === down ? down : async () => answer)
    page?.stop()
    return (await open()).deletionsNeedYou
  }
  expect(await marked()).toBe(false)
  expect(await marked('adminListDeletionRequests', [{ ...request, deleteAfter: inDays(3) }])).toBe(false) // by itself
  expect(await marked('adminListDeletionRequests', [{ ...request, deleteAfter: inDays(-2) }])).toBe(true)
  expect(await marked('adminListDeletionRequests', [{ ...request, deleteAfter: null }])).toBe(true)
  expect(await marked('adminGetDeletionsPause', { pausedAt: inDays(-1), cameBack: [], lost: [] })).toBe(true)
  expect(await marked('adminListGoneAccounts', [{ ...request, scores: 1, isAdmin: false }])).toBe(true)
  for (const name of ['adminListDeletionRequests', 'adminGetDeletionsPause', 'adminListGoneAccounts'])
    expect(await marked(name, down)).toBe(true)
})
