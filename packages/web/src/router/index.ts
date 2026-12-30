import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'

import WorldTour from '@/views/WorldTour.vue'
import NotFound from '@/views/NotFound.vue'
import { guardPages, reloadAfterUpdate } from './guards'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    /** Can be seen without signing in. */
    public?: boolean
    /** Only for people who have this feature flag. */
    flag?: string
    /** Only for admins. */
    admin?: boolean
    /** Shows a game mode, so the switch between them is there. */
    modeSwitcher?: boolean
  }
}

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/world-tour' },
  { path: '/world-tour', name: 'WorldTour', component: WorldTour, meta: { modeSwitcher: true } },
  // Ranked is gated by the `ranked` feature flag (see guards.ts).
  {
    path: '/ranked',
    name: 'Ranked',
    component: () => import('@/views/Ranked.vue'),
    meta: { flag: 'ranked', modeSwitcher: true },
  },
  // Admin panel — only for admins.
  // Settings page (graph display options + API keys). The ranked graph
  // section is gated internally by the `ranked` flag.
  {
    path: '/settings',
    name: 'Settings',
    component: () => import('@/views/Settings.vue'),
    meta: { title: 'Settings' },
  },
  {
    path: '/admin',
    name: 'Admin',
    component: () => import('@/views/Admin.vue'),
    meta: { admin: true, title: 'Admin' },
  },
  // Public — must be reachable without signing in (Play/App Store review,
  // and visitors deciding whether to sign up in the first place).
  {
    path: '/privacy',
    name: 'Privacy',
    component: () => import('@/views/Privacy.vue'),
    meta: { public: true, title: 'Privacy Policy' },
  },
  {
    path: '/delete-account',
    name: 'DeleteAccount',
    component: () => import('@/views/DeleteAccount.vue'),
    meta: { public: true, title: 'Delete account' },
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'NotFound',
    component: NotFound,
    meta: { public: true, title: 'Page not found' },
  },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to) {
    // Respect an in-page anchor (e.g. /privacy#data-deletion) instead of
    // always snapping to the top — applies on initial load too.
    if (to.hash) {
      return { el: to.hash }
    }
    return { top: 0 }
  },
})

guardPages(router)
reloadAfterUpdate(router)

export default router
