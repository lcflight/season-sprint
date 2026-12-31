<script lang="ts">
export default { name: 'DeleteAccountView' }
</script>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useAuth, useClerk } from '@clerk/vue'
import { DELETION_WAIT_DAYS } from '@season-sprint/shared'
import DeletionNotice from '@/components/DeletionNotice.vue'
import { useAccountDeletion } from '@/composables/useAccountDeletion'
import { getAuthorizationHeader } from '@/services/api'
import { getClerkUser } from '@/services/clerk'

const checking = ref(true)
const signedIn = ref(false)
const accountEmail = ref('')
const typed = ref('')
const reason = ref('')
const submitting = ref(false)
const error = ref('')
const { deleteAfter, schedule } = useAccountDeletion()

async function check() {
  signedIn.value = !!(await getAuthorizationHeader())
  // Best effort: there is none without Clerk, on a developer's computer. The server
  // looks it up itself.
  accountEmail.value = (signedIn.value && (await getClerkUser({ waitForLoad: false }))?.email) || ''
  checking.value = false
}
onMounted(check)

// Follow signing in and out while the page is open, also when Clerk is slow to load.
let clerk: ReturnType<typeof useClerk> | null = null
try {
  clerk = useClerk()
  watch(useAuth().userId, () => {
    typed.value = ''
    check()
  })
} catch {
  // Clerk not available (e.g. dev mode)
}

const router = useRouter()
function signIn() {
  // Over this page, so signing in leads back to the form.
  const here = window.location.origin + '/delete-account'
  if (clerk?.value?.loaded) {
    clerk.value.openSignIn({ withSignUp: true, fallbackRedirectUrl: here, signUpFallbackRedirectUrl: here })
  } else router.push('/') // says what's wrong when sign-in can't load
}

const matches = computed(() => {
  const address = typed.value.trim().toLowerCase()
  return !!address && (!accountEmail.value || address === accountEmail.value.trim().toLowerCase())
})

function explain(e: unknown) {
  const status = (e as { status?: number } | null)?.status
  if (status === 401) return "You're signed out. Sign in again to delete your account."
  if (status === 409) return "This is an admin's account, so it can't be deleted."
  if (status === 400) return "That isn't your account's email address, or the reason is over 1,000 characters."
  return "Couldn't reach the server, so we can't tell whether that worked. Try again: that's safe."
}

async function submit() {
  if (submitting.value || !matches.value) return
  error.value = ''
  submitting.value = true
  try {
    await schedule(typed.value.trim(), reason.value.trim())
    typed.value = ''
    reason.value = ''
  } catch (e) {
    error.value = explain(e)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="delete-page">
    <header class="delete-page-head">
      <h1>Delete Account</h1>
      <router-link class="btn-ghost back-link" to="/">Back</router-link>
    </header>

    <!-- When it's going to be deleted, and the button to cancel that. -->
    <DeletionNotice />

    <section v-if="!deleteAfter" class="delete-card">
      <template v-if="checking">
        <p>Checking sign-in status…</p>
      </template>

      <template v-else-if="!signedIn">
        <p>
          Sign in to delete your own account — this confirms it's really you asking, not someone typing in your email
          address.
        </p>
        <button type="button" class="btn-primary sign-in-link" @click="signIn">Sign in</button>
      </template>

      <template v-else>
        <p>This deletes your Season Sprint account and everything in it:</p>
        <ul class="what">
          <li>your sign-in and email address</li>
          <li>all your scores, from every season</li>
          <li>your goals</li>
          <li>your API keys</li>
          <li>badge pictures you shared from the screen tracker</li>
        </ul>
        <p>
          It happens by itself after <strong>{{ DELETION_WAIT_DAYS }} days</strong>. Until then you can keep using your
          account, and change your mind. After that it can't be undone.
        </p>

        <form class="delete-form" @submit.prevent="submit">
          <div v-if="accountEmail" class="field">
            <span>Account</span>
            <div class="account-email">{{ accountEmail }}</div>
          </div>

          <label class="field">
            <span>Type your account's email address to confirm</span>
            <input
              v-model="typed"
              type="text"
              inputmode="email"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              :disabled="submitting"
            />
          </label>

          <label class="field">
            <span>Reason (optional)</span>
            <textarea v-model="reason" rows="3" maxlength="1000" placeholder="Optional — helps us improve"></textarea>
          </label>

          <p v-if="error" class="error" role="alert">{{ error }}</p>

          <button class="btn-danger" type="submit" :disabled="submitting || !matches">
            {{ submitting ? 'One moment…' : 'Delete my account' }}
          </button>
        </form>
      </template>
    </section>

    <p class="fallback">
      Can't sign in anymore? Email
      <a href="mailto:larthur.creations@gmail.com">larthur.creations@gmail.com</a>
      directly and we'll verify it's your account before deleting anything. See the
      <router-link to="/privacy#data-deletion">privacy policy</router-link>
      for details on what's deleted and what's retained.
    </p>
  </div>
</template>

<style scoped>
.delete-page {
  width: min(560px, 100%);
  margin: 0 auto;
  display: grid;
  gap: 20px;
  text-align: left;
}

.delete-page-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.delete-page-head h1 {
  margin: 0;
  font-size: clamp(20px, 5vw, 28px);
  font-weight: 900;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-strong);
}

.back-link {
  text-decoration: none;
}

.delete-card {
  background: var(--surface);
  border: 1px solid color-mix(in oklab, var(--primary) 20%, var(--surface));
  border-radius: 12px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
  padding: 20px 24px;
}

.delete-card p {
  margin: 0 0 8px;
  color: var(--text);
  line-height: 1.5;
}

.what {
  margin: 0 0 12px;
  padding-left: 22px;
  color: var(--text);
  line-height: 1.6;
}

.sign-in-link {
  margin-top: 4px;
}

.delete-form {
  display: grid;
  gap: 14px;
  margin-top: 16px;
}

.field {
  display: grid;
  gap: 6px;
  font-size: 13px;
  color: var(--muted);
}

.field input,
.field textarea {
  font: inherit;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid color-mix(in oklab, var(--primary) 24%, var(--surface));
  background: color-mix(in oklab, var(--surface) 92%, #000);
  color: var(--text-strong);
  resize: vertical;
}

.field input:focus,
.field textarea:focus {
  outline: none;
  box-shadow: 0 0 0 3px var(--ring);
}

.account-email {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid color-mix(in oklab, var(--primary) 14%, var(--surface));
  background: color-mix(in oklab, var(--surface) 96%, #000);
  color: var(--text-strong);
  font-weight: 700;
}

.error {
  color: var(--danger);
  font-weight: 700;
}

.fallback {
  font-size: 12px;
  color: var(--muted);
  line-height: 1.5;
}

.fallback a {
  color: var(--primary);
}
</style>
