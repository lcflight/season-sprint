// Clerk's script puts window.Clerk there before it knows who is signed in (#278).
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('waits for Clerk to know who is signed in before asking for a token', async () => {
  vi.useFakeTimers()
  const Clerk = { loaded: false }
  vi.stubGlobal('window', { Clerk, location: { hostname: 'example.test' } })
  const { getAuthToken } = await import('@/services/clerk')
  let token = 'waiting'
  getAuthToken().then((t) => (token = t))
  await vi.advanceTimersByTimeAsync(1000)
  expect(token).toBe('waiting')
  Object.assign(Clerk, { loaded: true, session: { getToken: async () => 'ann' } })
  await vi.advanceTimersByTimeAsync(100)
  expect(token).toBe('ann')
})

it('has no token when Clerk never loads', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { location: { hostname: 'example.test' } })
  const { getAuthToken } = await import('@/services/clerk')
  const token = getAuthToken()
  await vi.advanceTimersByTimeAsync(9000)
  expect(await token).toBeNull()
})
