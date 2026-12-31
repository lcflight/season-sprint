// Deleting your own account (views/DeleteAccount.vue).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  getAccountDeletion: vi.fn(),
  scheduleAccountDeletion: vi.fn(),
  cancelAccountDeletion: vi.fn(),
  getAuthorizationHeader: vi.fn(),
}))
vi.mock('@/services/api', () => api)
vi.mock('@/services/clerk', () => ({
  getClerkUser: async () => ({ email: 'ann@example.test' }),
  getClerkUserSync: () => ({ id: 'user_ann' }),
  isClerkEnabled: () => true,
}))
const clerk = vi.hoisted(() => ({ loaded: true, openSignIn: vi.fn() }))
vi.mock('@clerk/vue', async () => {
  const { ref } = await import('vue')
  const userId = ref()
  return { useAuth: () => ({ userId }), useClerk: () => ({ value: clerk }) }
})
const push = vi.hoisted(() => vi.fn())
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))
import { useAuth } from '@clerk/vue'
import DeleteAccount from '@/views/DeleteAccount.vue'
import { useAccountDeletion } from '@/composables/useAccountDeletion'
import { start } from './helpers/component'

const DATE = '2027-01-06T15:40:00.000Z'
let page
beforeEach(async () => {
  useAccountDeletion().deleteAfter.value = null
  api.scheduleAccountDeletion.mockReset().mockResolvedValue({ deleteAfter: DATE })
  api.getAuthorizationHeader.mockReset().mockResolvedValueOnce('Bearer old').mockResolvedValue('Bearer new')
  page = start(DeleteAccount)
  await vi.waitFor(() => expect(page.vm.checking).toBe(false))
})
afterEach(() => page.stop())

it("needs the account's address typed", async () => {
  for (const typed of ['', 'bob@example.test', 'ann']) {
    page.vm.typed = typed
    await page.vm.submit()
  }
  expect(api.scheduleAccountDeletion).not.toHaveBeenCalled()
  expect(await page.html()).toContain('7 days')
})

it('sends a sign-in token from now, not from when the page opened', async () => {
  page.vm.typed = ' Ann@Example.test '
  page.vm.reason = ' bye '
  await page.vm.submit()
  expect(api.scheduleAccountDeletion.mock.calls).toEqual([['Ann@Example.test', 'bye', 'Bearer new']])
  expect([page.vm.deleteAfter, page.vm.error, page.vm.typed]).toEqual([DATE, '', ''])
  expect(await page.html()).not.toContain('Delete my account')
})

it('says so when the user has been signed out meanwhile', async () => {
  api.getAuthorizationHeader.mockReset().mockResolvedValue(null)
  page.vm.typed = 'ann@example.test'
  await page.vm.submit()
  expect(api.scheduleAccountDeletion).not.toHaveBeenCalled()
  expect(page.vm.error).toMatch(/signed out/)
})

it.each([
  [401, /signed out/],
  [409, /admin's account/],
  [400, /isn't your account's email/],
  [500, /can't tell whether that worked/],
  [undefined, /can't tell whether that worked/],
])('explains a %s', async (status, text) => {
  api.scheduleAccountDeletion.mockRejectedValueOnce(Object.assign(new Error('no'), { status }))
  page.vm.typed = 'ann@example.test'
  await page.vm.submit()
  expect(page.vm.error).toMatch(text)
  expect([page.vm.deleteAfter, page.vm.submitting, page.vm.typed]).toEqual([null, false, 'ann@example.test'])
})

describe('signing in', () => {
  beforeEach(async () => {
    vi.stubGlobal('window', { location: { origin: 'https://example.test' } })
    clerk.loaded = true
    clerk.openSignIn.mockReset()
    push.mockReset()
    api.getAuthorizationHeader.mockReset().mockResolvedValue(null)
    page.stop()
    page = start(DeleteAccount)
    await vi.waitFor(() => expect(page.vm.checking).toBe(false))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('shows the form once it turns out that somebody is signed in', async () => {
    expect(await page.html()).toContain('Sign in to delete your own account')
    api.getAuthorizationHeader.mockResolvedValue('Bearer ann')
    useAuth().userId.value = 'user_ann'
    await vi.waitFor(() => expect(page.vm.signedIn).toBe(true))
    expect(await page.html()).toContain('Delete my account')
  })
  it('leads back to this page', () => {
    page.vm.signIn()
    expect(clerk.openSignIn.mock.calls[0][0]).toMatchObject({
      fallbackRedirectUrl: 'https://example.test/delete-account',
      signUpFallbackRedirectUrl: 'https://example.test/delete-account',
    })
    expect(push).not.toHaveBeenCalled()
  })
  it('goes to the page that explains it when sign-in could not load', () => {
    clerk.loaded = false
    page.vm.signIn()
    expect(clerk.openSignIn).not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith('/')
  })
})
