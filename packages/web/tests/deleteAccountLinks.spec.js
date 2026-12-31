// The ways to the Delete Account page.
import { h } from 'vue'
import { beforeEach, expect, it, vi } from 'vitest'

const push = vi.hoisted(() => vi.fn())
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))
vi.mock('@clerk/vue', () => ({ useClerk: vi.fn(), useUser: vi.fn() }))
vi.mock('@/services/api', () => ({ getFlags: async () => ({ flags: {} }), getAuthorizationHeader: async () => null }))
import UserMenu from '@/components/UserMenu.vue'
import Settings from '@/views/Settings.vue'
import { start } from './helpers/component'

beforeEach(() => {
  vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {} })
  return () => vi.unstubAllGlobals()
})

it('is in the menu under the profile picture', async () => {
  const menu = start(UserMenu, { dev: true })
  menu.vm.toggle()
  expect(await menu.html()).toContain('Delete account')
  menu.vm.deleteAccount()
  expect(push.mock.calls).toEqual([['/delete-account']])
  expect(menu.vm.open).toBe(false)
  menu.stop()
})

it('is on the Settings page', async () => {
  const RouterLink = (props, { slots }) => h('a', { href: props.to }, slots.default())
  RouterLink.props = ['to']
  const page = start({ ...Settings, components: { RouterLink } })
  expect(await page.html()).toMatch(/href="\/delete-account"[^>]*>Delete account/)
  page.stop()
})
