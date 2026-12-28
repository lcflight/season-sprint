// Asking for an account to be deleted (views/DeleteAccount.vue).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ requestAccountDeletion: vi.fn(), getAuthorizationHeader: vi.fn() }))
vi.mock('@/services/api', () => api)
vi.mock('@/services/clerk', () => ({ getClerkUser: async () => ({ email: 'ann@example.test' }) }))
import DeleteAccount from '@/views/DeleteAccount.vue'
import { start } from './helpers/component'

let page
beforeEach(async () => {
  api.requestAccountDeletion.mockReset().mockResolvedValue({})
  api.getAuthorizationHeader.mockReset().mockResolvedValueOnce('Bearer old').mockResolvedValue('Bearer new')
  page = start(DeleteAccount)
  await vi.waitFor(() => expect(page.vm.checking).toBe(false))
})
afterEach(() => page.stop())

it('sends a sign-in token from now, not from when the page opened', async () => {
  page.vm.reason = ' bye '
  await page.vm.submit()
  expect(api.requestAccountDeletion.mock.calls).toEqual([['bye', 'Bearer new']])
  expect([page.vm.submitted, page.vm.error]).toEqual([true, ''])
})

it('says so when the user has been signed out meanwhile', async () => {
  api.getAuthorizationHeader.mockReset().mockResolvedValue(null)
  await page.vm.submit()
  expect(api.requestAccountDeletion).not.toHaveBeenCalled()
  expect([page.vm.submitted, page.vm.error]).toEqual([false, "You're signed out. Sign in again to request deletion."])
})
