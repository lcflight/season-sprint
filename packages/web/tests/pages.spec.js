// The app's own list of pages, and what shows while a new user hasn't entered a score yet.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSSRApp, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'

vi.mock('vue-router', async (original) => {
  const real = await original()
  return { ...real, createWebHistory: real.createMemoryHistory }
})
vi.mock('@/tracker/templateFiles', () => ({ loadTemplateFiles: async () => ({}) }))
const needed = vi.hoisted(() => ({ value: true }))
vi.mock('@/composables/useOnboarding', () => ({
  useOnboarding: () => ({ needed: ref(needed.value), isResolved: ref(true), isDashboardVisible: ref(false) }),
}))
vi.mock('@/components/OnboardingPrompt.vue', () => ({ default: { template: '<p>Welcome</p>' } }))
for (const page of ['Settings', 'Ranked', 'WorldTour']) {
  vi.doMock(`@/views/${page}.vue`, () => ({ default: { template: `<p>${page} page</p>` } }))
}

let router
beforeEach(async () => {
  vi.stubGlobal('window', { addEventListener() {}, navigator: {}, location: { hostname: 'example.test' } })
  ;({ default: router } = await import('@/router'))
})
afterEach(() => vi.unstubAllGlobals())

async function open(path) {
  await router.push(path)
  const { default: AppBody } = await import('@/components/AppBody.vue')
  return renderToString(createSSRApp(AppBody).use(router))
}

it('says so when there is no page at an address (#283)', async () => {
  const html = await open('/anything/else')
  expect(html).toContain('Page not found')
  expect(html).toContain('href="/world-tour"')
  expect(router.currentRoute.value.meta.public).toBe(true) // also when signed out
})

it('asks a new user for their score instead of the graphs, but opens Settings (#280)', async () => {
  for (const path of ['/world-tour', '/ranked']) expect(await open(path)).toContain('Welcome')
  const settings = await open('/settings')
  expect(settings).toContain('Settings page')
  expect(settings).not.toContain('Welcome')
})
