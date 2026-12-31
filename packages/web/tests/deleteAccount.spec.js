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
const session = vi.hoisted(() => ({
  startVerification: vi.fn(),
  prepareFirstFactorVerification: vi.fn(),
  attemptFirstFactorVerification: vi.fn(),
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
const PASSWORD = { strategy: 'password' }
const EMAIL = { strategy: 'email_code', emailAddressId: 'e1', safeIdentifier: 'a***@example.test', primary: true }
const refused = (code, status = 422) => Object.assign(new Error('no'), { status, errors: [{ code }] })
const offer = (...factors) =>
  session.startVerification.mockResolvedValue({ status: 'needs_first_factor', supportedFirstFactors: factors })
let page
beforeEach(async () => {
  vi.stubGlobal('window', { Clerk: { loaded: true, session }, location: { origin: 'https://example.test' } })
  useAccountDeletion().deleteAfter.value = null
  api.scheduleAccountDeletion.mockReset().mockResolvedValue({ deleteAfter: DATE })
  api.getAuthorizationHeader
    .mockReset()
    .mockImplementation(async ({ fresh } = {}) => (fresh ? 'Bearer new' : 'Bearer old'))
  for (const fn of Object.values(session)) fn.mockReset()
  session.attemptFirstFactorVerification.mockResolvedValue({ status: 'complete' })
  offer(PASSWORD, EMAIL)
  page = start(DeleteAccount)
  await vi.waitFor(() => expect(page.vm.checking).toBe(false))
})
afterEach(() => {
  page.stop()
  vi.unstubAllGlobals()
})

it('schedules it once the password is right, with a token that says so', async () => {
  const { vm } = page
  vm.reason = ' bye '
  await vm.begin()
  expect(await page.html()).toContain('Your password')
  await vm.submit() // nothing typed yet
  expect(session.attemptFirstFactorVerification).not.toHaveBeenCalled()

  vm.answer = 'wrong'
  session.attemptFirstFactorVerification.mockRejectedValueOnce(refused('form_password_incorrect'))
  await vm.submit()
  expect(vm.error).toBe("That isn't your password.")
  expect(api.scheduleAccountDeletion).not.toHaveBeenCalled()

  vm.answer = ' secret '
  await vm.submit()
  expect(session.attemptFirstFactorVerification).toHaveBeenLastCalledWith({
    strategy: 'password',
    password: ' secret ',
  })
  expect(api.scheduleAccountDeletion.mock.calls).toEqual([['bye', 'Bearer new']])
  expect([vm.deleteAfter, vm.error, vm.answer, vm.methods]).toEqual([DATE, '', '', null])
  expect(await page.html()).not.toContain('Delete my account')
})

it('takes a code from an email instead', async () => {
  const { vm } = page
  await vm.begin()
  expect(session.prepareFirstFactorVerification).not.toHaveBeenCalled()
  vm.answer = 'half a passw'
  await vm.useCode()
  expect(session.prepareFirstFactorVerification.mock.calls).toEqual([
    [{ strategy: 'email_code', emailAddressId: 'e1' }],
  ])
  expect(vm.answer).toBe('')
  expect(await page.html()).toContain('The code we sent to a***@example.test')
  vm.answer = ' 123456 '
  await vm.submit()
  expect(session.attemptFirstFactorVerification.mock.calls).toEqual([[{ strategy: 'email_code', code: '123456' }]])
  expect(vm.deleteAfter).toBe(DATE)
})

it('sends a code right away to somebody without a password', async () => {
  offer({ ...EMAIL, primary: false, emailAddressId: 'e0' }, EMAIL)
  await page.vm.begin()
  expect(session.prepareFirstFactorVerification.mock.calls).toEqual([
    [{ strategy: 'email_code', emailAddressId: 'e1' }],
  ])
  expect(page.vm.method).toBe('email_code')
  expect(await page.html()).not.toContain('Use my password')
})

it('never goes on without confirming', async () => {
  const { vm } = page
  offer()
  await vm.begin()
  expect([vm.methods, vm.error]).toEqual([null, expect.stringMatching(/Email us instead/)])
  offer(PASSWORD)
  session.startVerification.mockRejectedValueOnce(new Error('offline'))
  await vm.begin()
  expect([vm.methods, vm.error]).toEqual([null, expect.stringMatching(/Couldn't check it/)])
  await vm.begin()
  vm.answer = 'x'
  session.attemptFirstFactorVerification.mockResolvedValueOnce({ status: 'needs_second_factor' })
  await vm.submit()
  expect(vm.confirmed).toBe(false)
  expect(api.scheduleAccountDeletion).not.toHaveBeenCalled()
})

it("doesn't ask again when only the last step failed, unless that took too long", async () => {
  const { vm } = page
  await vm.begin()
  vm.answer = 'secret'
  api.scheduleAccountDeletion.mockRejectedValueOnce(new Error('offline'))
  await vm.submit()
  expect([vm.confirmed, vm.answer, vm.deleteAfter]).toEqual([true, '', null])
  expect(vm.error).toMatch(/can't tell whether that worked/)
  api.scheduleAccountDeletion.mockRejectedValueOnce(refused('', 403))
  await vm.submit()
  expect([vm.confirmed, vm.methods]).toEqual([false, null])
  expect(vm.error).toMatch(/couldn't tell that it's you/)
  expect(session.attemptFirstFactorVerification).toHaveBeenCalledTimes(1)
})

it.each([
  [401, /signed out/],
  [409, /admin's account/],
  [400, /1,000 characters/],
  [500, /can't tell whether that worked/],
])('explains a %s', async (status, text) => {
  api.scheduleAccountDeletion.mockRejectedValueOnce(refused('', status))
  await page.vm.begin()
  page.vm.answer = 'secret'
  await page.vm.submit()
  expect(page.vm.error).toMatch(text)
  expect([page.vm.deleteAfter, page.vm.busy]).toEqual([null, false])
})

describe('signing in', () => {
  beforeEach(async () => {
    clerk.loaded = true
    clerk.openSignIn.mockReset()
    push.mockReset()
    api.getAuthorizationHeader.mockReset().mockResolvedValue(null)
    page.stop()
    page = start(DeleteAccount)
    await vi.waitFor(() => expect(page.vm.checking).toBe(false))
  })

  it('shows the form once it turns out that somebody is signed in', async () => {
    expect(await page.html()).toContain('Sign in to delete your own account')
    api.getAuthorizationHeader.mockResolvedValue('Bearer ann')
    useAuth().userId.value = 'user_ann'
    await vi.waitFor(() => expect(page.vm.signedIn).toBe(true))
    expect(await page.html()).toContain('Delete my account')
  })
  it("doesn't take one person's confirmation for the next", async () => {
    api.getAuthorizationHeader.mockResolvedValue('Bearer ann')
    await page.vm.begin()
    page.vm.confirmed = true
    useAuth().userId.value = 'user_bob'
    await vi.waitFor(() => expect(page.vm.methods).toBe(null))
    expect(page.vm.confirmed).toBe(false)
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
