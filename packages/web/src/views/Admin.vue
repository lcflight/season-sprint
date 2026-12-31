<template>
  <section v-if="isAdmin" class="admin">
    <header class="admin-head">
      <h1 class="admin-title">Admin</h1>
      <router-link class="btn-ghost back-link" to="/">Back</router-link>
    </header>

    <div class="admin-body">
      <nav class="tabs" aria-label="Admin">
        <router-link
          v-for="t in TABS"
          :key="t.id"
          class="tab"
          :class="{ active: t.id === tab }"
          :aria-current="t.id === tab ? 'page' : undefined"
          :to="{ query: { tab: t.id } }"
          replace
        >
          {{ t.label }}
          <span v-if="t.id === 'badges' && badgesWaiting" class="tab-count" title="Waiting for a review">{{
            badgesWaiting
          }}</span>
          <span v-if="t.id === 'deletions' && deletionsNeedYou" class="tab-alert" title="Needs your attention">!</span>
        </router-link>
      </nav>

      <div class="panel">
        <p v-if="error" class="admin-error">{{ error }}</p>

        <!-- Hidden, not removed, so a half-typed form is still there on the way back. -->
        <div v-show="tab === 'stats'" class="card">
          <div class="stats-head">
            <h2 class="card-title">Stats</h2>
            <label><input v-model="withAdmins" type="checkbox" /> Include admin usage</label>
          </div>
          <AdminStats :with-admins="withAdmins" />
          <h2 class="card-title used-title">How it's used</h2>
          <AdminUsage :with-admins="withAdmins" />
        </div>

        <!-- Global flags -->
        <div v-show="tab === 'flags'" class="card">
          <h2 class="card-title">Feature flags</h2>
          <table v-if="flags?.length" class="flag-table">
            <thead>
              <tr>
                <th>Key</th>
                <th>Description</th>
                <th>Global</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="f in flags" :key="f.key">
                <td class="mono">{{ f.key }}</td>
                <td>{{ f.description }}</td>
                <td>
                  <label class="switch">
                    <input
                      type="checkbox"
                      :checked="f.enabledGlobally"
                      @change="toggleGlobal(f, $event.target as HTMLInputElement)"
                    />
                    <span>{{ f.enabledGlobally ? 'On' : 'Off' }}</span>
                  </label>
                </td>
              </tr>
            </tbody>
          </table>
          <p v-else class="muted">{{ emptyText(flags, 'No flags yet.') }}</p>

          <form class="create-flag" @submit.prevent="createFlag">
            <input v-model.trim="newKey" type="text" placeholder="flag key (e.g. ranked)" />
            <input v-model.trim="newDescription" type="text" placeholder="description" />
            <button class="btn-primary" type="submit" :disabled="!newKey"> Create / update </button>
          </form>
        </div>

        <!-- Per-user overrides -->
        <div v-show="tab === 'users'" class="card">
          <h2 class="card-title">Users</h2>
          <form class="user-search" @submit.prevent="searchUsers">
            <input v-model.trim="searchEmail" type="text" placeholder="search by email…" />
            <button type="submit">Search</button>
          </form>

          <div v-for="u in users" :key="u.id" class="user-row">
            <div class="user-head">
              <span class="user-email">{{ u.email }}</span>
              <label
                class="switch"
                :class="{ 'switch-locked': u.allowlisted }"
                :title="
                  u.allowlisted
                    ? 'Admin via ADMIN_CLERK_USER_IDS allowlist — set in worker config, not editable here'
                    : ''
                "
              >
                <input
                  type="checkbox"
                  :checked="u.isAdmin || u.allowlisted"
                  :disabled="u.allowlisted"
                  @change="setAdmin(u, $event.target as HTMLInputElement)"
                />
                <span>Admin{{ u.allowlisted ? ' (allowlist)' : '' }}</span>
              </label>
            </div>
            <div class="user-flags">
              <label v-for="f in flags" :key="f.key" class="user-flag">
                <span class="mono">{{ f.key }}</span>
                <select
                  :value="overrideState(u, f.key)"
                  @change="changeOverride(u, f.key, $event.target as HTMLSelectElement)"
                >
                  <option value="inherit">Inherit ({{ f.enabledGlobally ? 'on' : 'off' }})</option>
                  <option value="on">Force on</option>
                  <option value="off">Force off</option>
                </select>
              </label>
            </div>
          </div>
          <p v-if="searched && !users.length" class="muted">No users found.</p>
        </div>

        <AdminBadgeLab
          v-show="tab === 'badges'"
          :active="tab === 'badges'"
          @waiting="(n: number) => (badgesWaiting = n)"
        />

        <div v-show="tab === 'deletions'">
          <!-- Only there if deletions are paused, or if that couldn't be checked. -->
          <div v-if="pause === null || pause?.pausedAt" class="card">
            <h2 class="card-title">Deletions are paused</h2>
            <template v-if="pause?.pausedAt">
              <p class="muted">
                The database looks restored to an earlier moment, noticed on
                {{ new Date(pause.pausedAt).toLocaleString() }}. Nobody's account is deleted until you resume deletions.
                Resuming does this first:
              </p>
              <ul>
                <li v-for="r in pause.cameBack" :key="r.id">
                  <strong>{{ r.email }}</strong>
                  <template v-if="r.hasSignIn">: cancelled their deletion, so they keep their account.</template>
                  <template v-else-if="r.hasSignIn === false">: was deleted already, and will be again.</template>
                  <template v-else>: Clerk didn't say whether they cancelled. Try again later.</template>
                </li>
                <li v-for="r in pause.lost" :key="r.id">
                  <strong>{{ r.email }}</strong>: asked to be deleted, but the request was lost. It's put back, with at
                  least a day to cancel.
                </li>
                <li v-if="!pause.cameBack.length && !pause.lost.length"
                  >Nothing: all deletion requests are still right.</li
                >
              </ul>
              <p class="muted">
                Also check what else the restore undid: API keys revoked since then work again, people who are no longer
                an admin are one again, and deleted badge pictures are back.
              </p>
              <button class="btn-ghost" type="button" :disabled="resuming" @click="resumeDeletions">
                {{ resuming ? 'Resuming…' : 'Resume deletions' }}
              </button>
            </template>
            <p v-else class="muted">
              Couldn't check whether they are.
              <button class="btn-ghost" type="button" @click="loadPause">Try again</button>
            </p>
          </div>

          <!-- Accounts whose sign-in is gone. Usually none, so nothing to show. -->
          <div v-if="goneAccounts === null || goneAccounts?.length" class="card">
            <h2 class="card-title">Accounts without a sign-in</h2>
            <p class="muted">
              These people can't sign in any more, but their data is still here. That happens after the database was
              restored, or when somebody was deleted at Clerk. The server deletes up to 3 by itself every 6 hours. If
              there are more, check first that nothing is wrong with Clerk.
            </p>
            <div v-for="a in goneAccounts" :key="a.id" class="deletion-row">
              <div class="deletion-head">
                <span class="user-email">{{ a.email }}</span>
                <span class="deletion-date">
                  Since {{ new Date(a.createdAt).toLocaleDateString() }}, {{ a.scores }}
                  {{ a.scores === 1 ? 'score' : 'scores' }}
                </span>
                <span v-if="a.isAdmin" class="muted">Admin: isn't deleted</span>
                <template v-else-if="confirming === a.id">
                  <button class="btn-ghost" type="button" :disabled="deletingGone" @click="deleteGone(a)">
                    Delete for good
                  </button>
                  <button class="btn-ghost" type="button" :disabled="deletingGone" @click="confirming = ''"
                    >Cancel</button
                  >
                </template>
                <button v-else class="btn-ghost" type="button" :disabled="deletingGone" @click="confirming = a.id">
                  Delete data…
                </button>
              </div>
            </div>
            <p v-if="goneAccounts === null" class="muted">
              Couldn't load.
              <button class="btn-ghost" type="button" @click="loadGoneAccounts">Try again</button>
            </p>
          </div>

          <!-- Deletion requests -->
          <div class="card">
            <h2 class="card-title">Deletion requests</h2>
            <div v-for="r in deletionRequests" :key="r.id" class="deletion-row">
              <div class="deletion-head">
                <span class="user-email">{{ r.email }}</span>
                <span class="deletion-date">{{ new Date(r.createdAt).toLocaleDateString() }}</span>
                <template v-if="!r.deleteAfter || isLate(r)">
                  <button
                    v-if="r.clerkUserId"
                    class="btn-ghost delete-account-open"
                    type="button"
                    @click="deleting = r"
                  >
                    Delete account…
                  </button>
                  <button class="btn-ghost" type="button" @click="dismissRequest(r)">
                    {{ r.deleteAfter ? 'Keep account' : 'Mark handled' }}
                  </button>
                </template>
              </div>
              <p v-if="isLate(r)" class="admin-error">
                Should have been deleted after {{ new Date(r.deleteAfter!).toLocaleString() }}, but that keeps failing.
                An admin's account isn't deleted.
              </p>
              <p v-else-if="r.deleteAfter" class="muted">
                Is deleted by itself after {{ new Date(r.deleteAfter).toLocaleString() }}, unless they cancel it.
              </p>
              <p v-if="r.clerkUserId" class="muted">
                Account: <span class="mono">{{ r.clerkUserId }}</span>
              </p>
              <p v-else class="muted">
                From before requests said which account they're about, so it can't be deleted here. Ask them to send it
                again.
              </p>
              <p v-if="r.reason" class="deletion-reason">{{ r.reason }}</p>
            </div>
            <p v-if="!deletionRequests?.length" class="muted">
              {{ emptyText(deletionRequests, 'No pending requests.') }}
              <button v-if="deletionRequests === null" class="btn-ghost" type="button" @click="loadDeletionRequests">
                Try again
              </button>
            </p>
          </div>
        </div>
      </div>
    </div>

    <DeleteAccountModal
      v-if="deleting"
      :key="deleting.id"
      :request="deleting"
      @close="deleting = null"
      @deleted="forgetRequests(deleting.clerkUserId)"
    />
  </section>
</template>

<script lang="ts">
export default { name: 'AdminView' }
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AdminBadgeLab from '@/components/AdminBadgeLab.vue'
import AdminStats from '@/components/AdminStats.vue'
import AdminUsage from '@/components/AdminUsage.vue'
import DeleteAccountModal from '@/components/modals/DeleteAccountModal.vue'
import { useFlags } from '@/composables/useFlags'
import {
  getAuthorizationHeader,
  adminListFlags,
  adminCreateFlag,
  adminToggleFlag,
  adminSearchUsers,
  adminSetUserOverride,
  adminClearUserOverride,
  adminSetUserAdmin,
  adminListDeletionRequests,
  adminDismissDeletionRequest,
  adminGetDeletionsPause,
  adminResumeDeletions,
  adminListGoneAccounts,
  adminDeleteGoneAccount,
} from '@/services/api'
import type { DeletionRequestInfo, DeletionsPause, Flag, FoundUser, GoneAccount } from '@season-sprint/shared'

const TABS = [
  { id: 'stats', label: 'Stats' },
  { id: 'flags', label: 'Feature flags' },
  { id: 'users', label: 'Users' },
  { id: 'badges', label: 'Badge Lab' },
  { id: 'deletions', label: 'Deletions' },
] as const
// In the address, so reloading stays there and the emails can link to it.
const route = useRoute()
const tab = computed(() => TABS.find((t) => t.id === route.query.tab)?.id ?? 'stats')

const badgesWaiting = ref(0)
const withAdmins = ref(false) // in the stats

// undefined while loading, null if that failed.
const flags = ref<Flag[] | null>()
const users = ref<FoundUser[]>([])
const newKey = ref('')
const newDescription = ref('')
const searchEmail = ref('')
const searched = ref(false)
const error = ref('')
const deletionRequests = ref<DeletionRequestInfo[] | null>()
// The request whose account is about to be deleted.
const deleting = ref<DeletionRequestInfo | null>(null)
const pause = ref<DeletionsPause | null>()
const resuming = ref(false)
const goneAccounts = ref<GoneAccount[] | null>()
// The one whose button was pressed once.
const confirming = ref('')
const deletingGone = ref(false)
const emptyText = (list: unknown[] | null | undefined, none: string) =>
  list ? none : list === null ? "Couldn't load." : 'Loading…'

// Defense-in-depth: the router guard already blocks non-admins, but if this
// view is ever reached without admin rights, render nothing and bounce out.
// (The server still enforces admin on every /admin endpoint regardless.)
const router = useRouter()
const { isAdmin, loaded } = useFlags()
watch(
  [isAdmin, loaded],
  ([admin, isLoaded]) => {
    if (isLoaded && !admin) router.replace('/world-tour')
  },
  { immediate: true },
)

async function auth() {
  const header = await getAuthorizationHeader()
  if (!header) throw new Error('Not authenticated')
  return header
}

/** Returns whether it worked; says so on the page if not. */
async function run(fn: () => Promise<void>) {
  error.value = ''
  try {
    await fn()
    return true
  } catch (e) {
    error.value = (e as Error | null)?.message || 'Request failed'
    return false
  }
}

async function loadFlags() {
  const ok = await run(async () => {
    flags.value = await adminListFlags(await auth())
  })
  if (!ok) flags.value ??= null
}

async function createFlag() {
  if (!newKey.value) return
  await run(async () => {
    await adminCreateFlag(newKey.value, newDescription.value, await auth())
    newKey.value = ''
    newDescription.value = ''
    await loadFlags()
  })
}

// The browser has already changed the control when these run. If the change isn't
// saved, nothing on the page tells Vue to put it back, so they do that themselves.

async function toggleGlobal(flag: Flag, box: HTMLInputElement) {
  const ok = await run(async () => {
    const updated = await adminToggleFlag(flag.key, box.checked, await auth())
    flag.enabledGlobally = updated.enabledGlobally
  })
  if (!ok) box.checked = flag.enabledGlobally
}

async function searchUsers() {
  await run(async () => {
    users.value = await adminSearchUsers(searchEmail.value, await auth())
    searched.value = true
  })
}

function overrideState(user: FoundUser, flagKey: string) {
  const o = (user.flagOverrides || []).find((x) => x.flagKey === flagKey)
  if (!o) return 'inherit'
  return o.enabled ? 'on' : 'off'
}

async function changeOverride(user: FoundUser, flagKey: string, select: HTMLSelectElement) {
  const state = select.value
  const ok = await run(async () => {
    const header = await auth()
    if (state === 'inherit') {
      await adminClearUserOverride(user.id, flagKey, header)
      user.flagOverrides = (user.flagOverrides || []).filter((x) => x.flagKey !== flagKey)
    } else {
      const enabled = state === 'on'
      await adminSetUserOverride(user.id, flagKey, enabled, header)
      const existing = (user.flagOverrides || []).find((x) => x.flagKey === flagKey)
      if (existing) existing.enabled = enabled
      else (user.flagOverrides = user.flagOverrides || []).push({ flagKey, enabled })
    }
  })
  if (!ok) select.value = overrideState(user, flagKey)
}

async function setAdmin(user: FoundUser, box: HTMLInputElement) {
  // Allowlisted admins are fixed in worker config; the toggle is disabled in
  // the UI, but guard here too so it can never clear their admin status.
  if (user.allowlisted) return
  const ok = await run(async () => {
    const updated = await adminSetUserAdmin(user.id, box.checked, await auth())
    user.isAdmin = updated.isAdmin
  })
  if (!ok) box.checked = user.isAdmin
}

/** The server tries every 6 hours, so by now it has failed a few times. */
const DAY_MS = 24 * 60 * 60 * 1000
const isLate = (r: DeletionRequestInfo) => !!r.deleteAfter && Date.now() - Date.parse(r.deleteAfter) > DAY_MS

/** Something there waits for an admin, or couldn't be checked. */
const deletionsNeedYou = computed(
  () =>
    pause.value === null ||
    !!pause.value?.pausedAt ||
    goneAccounts.value === null ||
    !!goneAccounts.value?.length ||
    deletionRequests.value === null ||
    !!deletionRequests.value?.some((r) => !r.deleteAfter || isLate(r)),
)

async function loadDeletionRequests() {
  const ok = await run(async () => {
    deletionRequests.value = await adminListDeletionRequests(await auth())
  })
  if (!ok) deletionRequests.value = null // a request may be waiting, so don't say there's none
}

async function dismissRequest(request: DeletionRequestInfo) {
  await run(async () => {
    await adminDismissDeletionRequest(request.id, await auth())
    deletionRequests.value = deletionRequests.value!.filter((r) => r.id !== request.id)
  })
}

/** Their account is gone, and the server has removed all their requests. */
function forgetRequests(clerkUserId: string | null) {
  deletionRequests.value = deletionRequests.value!.filter((r) => r.clerkUserId !== clerkUserId)
}

async function loadPause() {
  try {
    pause.value = await adminGetDeletionsPause(await auth())
  } catch {
    pause.value = null // the card says so
  }
}

async function resumeDeletions() {
  resuming.value = true
  await run(async () => {
    pause.value = await adminResumeDeletions(await auth())
  })
  resuming.value = false
  if (!pause.value?.pausedAt) await loadDeletionRequests()
}

async function loadGoneAccounts() {
  try {
    goneAccounts.value = await adminListGoneAccounts(await auth())
  } catch {
    goneAccounts.value = null // the card says so
  }
}

async function deleteGone(account: GoneAccount) {
  deletingGone.value = true
  await run(async () => {
    const { deleted } = await adminDeleteGoneAccount(account.id, await auth())
    goneAccounts.value = goneAccounts.value!.filter((a) => a.id !== account.id)
    if (!deleted) throw new Error(`Nothing was deleted for ${account.email}: they can sign in, or it was already gone.`)
  })
  deletingGone.value = false
  confirming.value = ''
}

// The flags, and with them who is an admin, may come in after the page has opened.
watch(
  isAdmin,
  (yes) => {
    if (!yes) return
    loadFlags()
    loadDeletionRequests()
    loadPause()
    loadGoneAccounts()
  },
  { immediate: true },
)
</script>

<style scoped>
.stats-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 16px;
}
.stats-head label {
  font-size: 14px;
  color: var(--muted);
  cursor: pointer;
}
.card-title.used-title {
  margin-top: 28px;
}
.admin {
  max-width: 1080px;
  margin: 0 auto;
  text-align: left;
  width: 100%;
}
.admin-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.admin-body {
  display: grid;
  grid-template-columns: 170px minmax(0, 1fr);
  gap: 20px;
  margin-top: 16px;
}
.tabs {
  display: flex;
  flex-direction: column;
  align-self: start;
  gap: 4px;
}
.tab {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-left: 3px solid transparent;
  border-radius: 0 8px 8px 0;
  color: var(--muted);
  font-weight: 700;
  text-decoration: none;
  white-space: nowrap;
}
.tab:hover {
  color: var(--text-strong);
}
.tab.active {
  color: var(--text-strong);
  border-color: var(--primary);
  background: color-mix(in oklab, var(--primary) 12%, var(--surface));
}
.tab-count {
  min-width: 10px;
  padding: 0 6px;
  border-radius: 9px;
  background: var(--primary);
  color: #000;
  font-size: 12px;
  line-height: 18px;
  text-align: center;
}
.tab-alert {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--danger);
  color: #000;
  font-size: 12px;
  line-height: 18px;
  text-align: center;
}
/* No room beside the cards: a row above them. */
@media (max-width: 820px) {
  .admin-body {
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  .tabs {
    flex-direction: row;
    align-self: auto;
    flex-wrap: wrap;
  }
  .tab {
    border-left: 0;
    border-bottom: 3px solid transparent;
    border-radius: 8px 8px 0 0;
  }
}
.admin-title {
  font-size: 22px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-strong);
  margin: 0;
}
.back-link {
  text-decoration: none;
  flex-shrink: 0;
}
.admin-error {
  color: var(--danger);
  font-weight: 700;
}
.card {
  border: 1px solid color-mix(in oklab, var(--primary) 16%, var(--surface));
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 20px;
  background: color-mix(in oklab, var(--surface) 90%, #000);
}
.card-title {
  margin: 0 0 12px;
  font-size: 14px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--muted);
}
.flag-table {
  width: 100%;
  border-collapse: collapse;
}
.flag-table th,
.flag-table td {
  text-align: left;
  padding: 8px;
  border-bottom: 1px solid color-mix(in oklab, var(--primary) 12%, var(--surface));
}
.mono {
  font-family: var(--font-mono, monospace);
  color: var(--text-strong);
}
.switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}
.switch-locked {
  cursor: not-allowed;
  opacity: 0.7;
}
.switch-locked input {
  cursor: not-allowed;
}
.create-flag,
.user-search {
  display: flex;
  gap: 8px;
  margin-top: 12px;
  flex-wrap: wrap;
}
.create-flag input,
.user-search input {
  flex: 1 1 160px;
  min-width: 0;
}
.user-row {
  padding: 10px 0;
  border-bottom: 1px solid color-mix(in oklab, var(--primary) 12%, var(--surface));
}
.user-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.user-email {
  font-weight: 700;
  color: var(--text-strong);
}
.user-flags {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
  margin-top: 8px;
}
.user-flag {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.deletion-row {
  padding: 10px 0;
  border-bottom: 1px solid color-mix(in oklab, var(--primary) 12%, var(--surface));
}
.deletion-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.deletion-head .user-email {
  flex: 1 1 180px;
  overflow-wrap: anywhere;
}
.delete-account-open {
  color: var(--danger);
}
.deletion-date {
  font-size: 12px;
  color: var(--muted);
}
.deletion-reason {
  margin: 6px 0 0;
  color: var(--text);
  font-size: 13px;
}
</style>
