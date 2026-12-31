// The Admin page's dialog for deleting an account (#317).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  adminGetAccountToDelete: vi.fn(),
  adminDeleteAccount: vi.fn(),
  getAuthorizationHeader: async () => 'Bearer t',
}))
vi.mock('@/services/api', () => api)
import DeleteAccountModal from '@/components/modals/DeleteAccountModal.vue'
import { start } from './helpers/component'

const request = { id: 'r1', email: 'ann@example.com', clerkUserId: 'user_1', reason: null, createdAt: '2026-12-01' }
const saved = {
  email: 'ann@example.com',
  createdAt: '2026-11-01',
  scores: 1200,
  goals: 1,
  apiKeys: 0,
  badgePictures: 2,
}
const settle = () => new Promise((resolve) => setImmediate(resolve))
let page
async function open(account = { isAdmin: false, saved }) {
  api.adminGetAccountToDelete.mockResolvedValue(account)
  page = start(DeleteAccountModal, { request })
  await settle()
  return page.vm
}
beforeEach(() => {
  api.adminGetAccountToDelete.mockReset()
  api.adminDeleteAccount.mockReset().mockResolvedValue({ signIn: 'deleted', data: 'deleted' })
})
afterEach(() => page.stop())

it('says what the account holds', async () => {
  expect((await open()).holds).toBe('1,200 scores, 1 goal, 0 API keys, 2 badge pictures')
})

it('deletes only once the address is typed', async () => {
  const vm = await open()
  for (const typed of ['', 'ann@example.co', 'bob@example.com']) {
    vm.typed = typed
    await vm.submit()
  }
  expect(api.adminDeleteAccount).not.toHaveBeenCalled()
  vm.typed = ' Ann@example.com'
  await Promise.all([vm.submit(), vm.submit()]) // a double click
  expect(api.adminDeleteAccount).toHaveBeenCalledTimes(1)
  expect(api.adminDeleteAccount.mock.calls[0][0]).toBe('r1')
  expect(page.emitted).toEqual([['deleted']])
  expect([vm.done, vm.problem]).toEqual([true, ''])
})

it.each([
  ['Clerk failed', { signIn: 'failed', data: 'kept' }, /data is still here/],
  ['the data is still there', { signIn: 'deleted', data: 'failed' }, /sign-in is deleted, but the data isn't/],
])('says so when %s, and can be tried again', async (_, answer, text) => {
  const vm = await open()
  vm.typed = request.email
  api.adminDeleteAccount.mockResolvedValueOnce(answer)
  await vm.submit()
  expect(vm.problem).toMatch(text)
  expect([vm.done, page.emitted]).toEqual([false, []])
  await vm.submit()
  expect([vm.done, vm.problem, page.emitted]).toEqual([true, '', [['deleted']]])
})

it("doesn't claim to know what happened without an answer", async () => {
  const vm = await open()
  vm.typed = request.email
  api.adminDeleteAccount.mockRejectedValueOnce(new Error('offline'))
  await vm.submit()
  expect(vm.problem).toMatch(/may be deleted/)
  expect([vm.done, vm.deleting]).toEqual([false, false])
})

it.each([
  [404, /request is gone/],
  [409, /admin's/],
  [403, /not signed in as an admin/],
  [400, /refused this \(400\)/],
  [500, /may be deleted/],
])('gives the reason for a %i', async (status, text) => {
  const vm = await open()
  vm.typed = request.email
  api.adminDeleteAccount.mockRejectedValueOnce(Object.assign(new Error('no'), { status }))
  await vm.submit()
  expect(vm.problem).toMatch(text)
  expect([vm.done, page.emitted]).toEqual([false, []])
})

it('stays open until it knows how it went', async () => {
  const vm = await open()
  vm.typed = request.email
  let answer
  api.adminDeleteAccount.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
  const deleting = vm.submit()
  vm.close()
  expect(page.emitted).toEqual([])
  answer({ signIn: 'missing', data: 'missing' })
  await deleting
  vm.close()
  expect(page.emitted).toEqual([['deleted'], ['close']])
})

it('offers another try when the account could not be loaded', async () => {
  api.adminGetAccountToDelete.mockRejectedValueOnce(new Error('down'))
  page = start(DeleteAccountModal, { request })
  await settle()
  expect(page.vm.loadFailed).toMatch(/Couldn't load/)
  api.adminGetAccountToDelete.mockResolvedValue({ isAdmin: false, saved })
  await page.vm.load()
  expect([page.vm.loadFailed, page.vm.account.saved.scores]).toEqual(['', 1200])
})

it.each([
  [true, "They've been told by email", 'copy'],
  [false, 'copy', "They've been told by email"],
])('says whether they were told by email (%s)', async (emailed, shown, hidden) => {
  const vm = await open()
  vm.typed = request.email
  api.adminDeleteAccount.mockResolvedValueOnce({ signIn: 'deleted', data: 'deleted', emailed })
  await vm.submit()
  const text = (await page.html()).replaceAll('&#39;', "'")
  expect(text).toContain(shown)
  expect(text).not.toContain(hidden)
})
