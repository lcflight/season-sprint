// The Stats card on the Admin page (#355).
import { afterEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ adminGetStats: vi.fn(), getAuthorizationHeader: async () => 'Bearer t' }))
vi.mock('@/services/api', () => api)
import AdminStats from '@/components/AdminStats.vue'
import { start } from './helpers/component'

const weeks = [
  { start: '2026-12-21T00:00:00.000Z', newAccounts: 0, active: 8 },
  { start: '2026-12-28T00:00:00.000Z', newAccounts: 0, active: 4 },
]
const stats = { accounts: 14, withScore: 12, active7: 7, active30: 11, deletionsWaiting: 2, weeks }
const shown = { modes: { worldTour: 0, ranked: 5, both: 6 }, withGoal: 9, withApiKey: 0, withBadgePictures: 5 }
let page
afterEach(() => page.stop())
async function open() {
  page = start(AdminStats)
  await new Promise((resolve) => setImmediate(resolve))
  return (await page.html()).replaceAll('&#39;', "'")
}

it('draws the weeks on a scale of their own, also when they are empty', async () => {
  api.adminGetStats.mockResolvedValue({ ...stats, ...shown })
  const html = await open()
  expect([...html.matchAll(/height:([\d.]+%)/g)].map((m) => m[1])).toEqual(['100%', '50%', '0%', '0%'])
  expect(html).toMatch(/title="Week from [^"]*21[^"]*: 8"/) // the day in UTC, wherever the reader is
  expect(html).not.toContain('Hidden')
})

it('says that a number is hidden, and never takes it for 0', async () => {
  api.adminGetStats.mockResolvedValue({ ...stats, ...shown, modes: null, withGoal: null })
  const html = await open()
  expect(html.match(/>Hidden</g)).toHaveLength(4)
  expect(html).toContain('Hidden: fewer than 5')
  expect(html).toMatch(/API key<\/dt><dd[^>]*>0</)
})

it('can be tried again when it fails', async () => {
  api.adminGetStats.mockRejectedValueOnce(new Error('down'))
  expect(await open()).toContain("Couldn't load.")
  api.adminGetStats.mockResolvedValue({ ...stats, ...shown })
  await page.vm.load()
  expect(await page.html()).toContain('Accounts')
})
