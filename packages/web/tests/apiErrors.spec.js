// What a failed request tells the code that has to decide whether to try again.
import { beforeEach, expect, it, vi } from 'vitest'

process.env.VUE_APP_API_BASE_URL = 'https://api.test'
const clerk = vi.hoisted(() => ({ getAuthToken: vi.fn(async () => 'tok') }))
vi.mock('@/services/clerk.js', () => clerk)
const fetch = vi.fn()
vi.stubGlobal('fetch', fetch)
const api = await import('@/services/api')

const requests = [
  ['getRecords', 'Bearer t'],
  ['upsertRecord', '2026-12-26', 5, 'Bearer t'],
  ['deleteRecord', 'a', 'Bearer t'],
  ['deleteAllRecords', 'Bearer t'],
  ['bulkUpsertRecords', [{ date: '2026-12-26', winPoints: 5 }], 'Bearer t'],
]
beforeEach(() => {
  fetch.mockReset()
})

it.each(requests)('%s says what the server answered', async (name, ...args) => {
  fetch.mockResolvedValue({ ok: false, status: 429 })
  await expect(api[name](...args)).rejects.toMatchObject({ status: 429 })
})

it.each(requests)('%s gives up when there is no answer', async (name, ...args) => {
  fetch.mockResolvedValue({ ok: true, json: async () => ({}) })
  await api[name](...args)
  expect(fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal)
})

it('turns down a score that makes no sense like the server would, without asking it', async () => {
  await expect(api.upsertRecord('2026-12-26', 'abc', 'Bearer t')).rejects.toMatchObject({ status: 400 })
  expect(fetch).not.toHaveBeenCalled()
})

it('has no status when the server was not reached', async () => {
  fetch.mockRejectedValue(new TypeError('Failed to fetch'))
  const error = await api.getRecords('Bearer t').catch((e) => e)
  expect(error.status).toBeUndefined()
})

it('can ask for a token that is not from the cache', async () => {
  expect(await api.getAuthorizationHeader()).toBe('Bearer tok')
  expect(clerk.getAuthToken).toHaveBeenLastCalledWith(undefined)
  await api.getAuthorizationHeader({ fresh: true })
  expect(clerk.getAuthToken).toHaveBeenLastCalledWith({ skipCache: true })
})
