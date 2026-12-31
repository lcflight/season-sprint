// The Admin page when a request fails (#233).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({}))
vi.mock('@/services/api', () => {
  const names = ['ListFlags', 'CreateFlag', 'ToggleFlag', 'SearchUsers', 'SetUserOverride', 'ClearUserOverride']
  names.push('SetUserAdmin', 'ListDeletionRequests', 'DismissDeletionRequest')
  names.push('GetAccountToDelete', 'DeleteAccount')
  for (const name of names) api[`admin${name}`] = vi.fn()
  return Object.assign(api, { getAuthorizationHeader: async () => 'Bearer t' })
})
vi.mock('vue-router', () => ({ useRouter: () => ({ replace: vi.fn() }) }))
import { useFlags } from '@/composables/useFlags'
import Admin from '@/views/Admin.vue'
import { start } from './helpers/component'

const down = () => Promise.reject(new Error('Request failed: 500'))
const settle = () => new Promise((resolve) => setImmediate(resolve))
let page
beforeEach(() => {
  vi.clearAllMocks()
  api.adminListFlags.mockResolvedValue([{ key: 'maintenance', description: '', enabledGlobally: false }])
  api.adminListDeletionRequests.mockResolvedValue([])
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
