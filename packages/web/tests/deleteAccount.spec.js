// Asking for an account to be deleted (views/DeleteAccount.vue).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ requestAccountDeletion: vi.fn(), getAuthorizationHeader: vi.fn() }))
vi.mock('@/services/api', () => api)
vi.mock('@/services/clerk', () => ({ getClerkUser: async () => ({ email: 'ann@example.test' }) }))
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
    expect(await page.html()).toContain('Sign in to request deletion')
    api.getAuthorizationHeader.mockResolvedValue('Bearer ann')
    useAuth().userId.value = 'user_ann'
    await vi.waitFor(() => expect(page.vm.signedIn).toBe(true))
    expect(await page.html()).toContain('Request deletion')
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
