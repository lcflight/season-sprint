// The API keys panel (#281).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ getApiKeys: vi.fn(), createApiKey: vi.fn(), revokeApiKey: vi.fn() }))
vi.mock('@/services/api', () => ({ ...api, getAuthorizationHeader: async () => 'Bearer t' }))
import ApiKeysPanel from '@/components/ApiKeysPanel.vue'
import { start } from './helpers/component'

const settle = () => new Promise((resolve) => setImmediate(resolve))
const key = (n) => ({
  id: `k${n}`,
  key: `sk_${n}`,
  name: `key ${n}`,
  keyPrefix: 'sk_',
  createdAt: '2026-12-28T00:00:00Z',
})
let page, writeText
beforeEach(() => {
  let made = 0
  api.getApiKeys.mockReset().mockResolvedValue([])
  api.createApiKey.mockReset().mockImplementation(async () => key(++made))
  api.revokeApiKey.mockReset().mockResolvedValue({ revoked: true })
  writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  page.stop()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
async function open() {
  page = start(ApiKeysPanel)
  await settle()
  return page.vm
}
async function create(vm, name = 'laptop') {
  vm.newName = name
  await vm.onCreate()
}

it('makes one key when Enter is pressed twice', async () => {
  const vm = await open()
  vm.newName = 'laptop'
  await Promise.all([vm.onCreate(), vm.onCreate()])
  expect(api.createApiKey).toHaveBeenCalledTimes(1)
  expect(await page.html()).toContain('sk_1')
})

it('only says "Copied" when it was', async () => {
  const vm = await open()
  await create(vm)
  writeText.mockRejectedValueOnce(new Error('refused'))
  await vm.copyKey()
  expect(await page.html()).toMatch(/>Copy<[^]*Select the key and copy it yourself/)
  await vm.copyKey()
  expect(writeText).toHaveBeenLastCalledWith('sk_1')
  expect(await page.html()).toContain('>Copied<')
  expect(await page.html()).not.toContain('copy it yourself')
})

it('stops showing a new key once that one is revoked', async () => {
  api.getApiKeys.mockResolvedValue([key(9)])
  const vm = await open()
  await create(vm)
  await vm.onRevoke('k9')
  expect(vm.justCreated.id).toBe('k1')
  api.revokeApiKey.mockRejectedValueOnce(new Error('offline'))
  await vm.onRevoke('k1')
  expect(vm.justCreated.id).toBe('k1')
  await vm.onRevoke('k1')
  expect(await page.html()).not.toContain('New key created')
})

it('says there is a limit, and keeps showing the key before', async () => {
  const vm = await open()
  await create(vm)
  api.createApiKey.mockRejectedValueOnce(Object.assign(new Error('no'), { status: 400 }))
  await create(vm, 'eleventh')
  expect(vm.error).toContain('up to 10 API keys')
  expect(vm.justCreated.key).toBe('sk_1')
  api.createApiKey.mockRejectedValueOnce(new Error('offline'))
  await create(vm, 'eleventh')
  expect(vm.error).toBe('Failed to create API key.')
})

it('only says there are no keys when it knows', async () => {
  api.getApiKeys.mockRejectedValueOnce(new Error('offline'))
  const vm = await open()
  expect(await page.html()).toContain('Failed to load API keys.')
  expect(await page.html()).not.toContain('No API keys yet.')
  await vm.load?.()
  page.stop()
  await open()
  expect(await page.html()).toContain('No API keys yet.')
})
