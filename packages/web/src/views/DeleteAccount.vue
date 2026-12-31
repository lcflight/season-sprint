<script lang="ts">
export default { name: 'DeleteAccountView' }
</script>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useAuth, useClerk } from '@clerk/vue'
import { DELETION_WAIT_DAYS } from '@season-sprint/shared'
import DeletionNotice from '@/components/DeletionNotice.vue'
import { useAccountDeletion } from '@/composables/useAccountDeletion'
import { getAuthorizationHeader } from '@/services/api'
import { getClerkUser, isClerkEnabled } from '@/services/clerk'
import {
  confirm,
  explainRefusal,
  sendCode,
  startConfirming,
  type Method,
  type Methods,
} from '@/services/confirmIdentity'

const checking = ref(true)
const signedIn = ref(false)
const accountEmail = ref('')
const reason = ref('')
const busy = ref(false)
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
    goBack()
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

// Confirming that it's them, once they've pressed the button.
const methods = ref<Methods | null>(null)
const method = ref<Method>('password')
const answer = ref('')
const confirmed = ref(false)

function goBack() {
  methods.value = null
  answer.value = ''
  confirmed.value = false
  error.value = ''
}

/** Runs one step at a time, and says what went wrong. */
async function run(step: () => Promise<void>, explain: (e: unknown) => string) {
  if (busy.value) return
  error.value = ''
  busy.value = true
  try {
    await step()
  } catch (e) {
    error.value = explain(e)
  } finally {
    busy.value = false
  }
}

const begin = () =>
  run(async () => {
    if (!isClerkEnabled()) return scheduleIt() // a developer's computer
    const found = await startConfirming()
    if (!found.password && !found.email) {
      error.value = "We can't check that it's you here. Email us instead, at the address below."
      return
    }
    if (!found.password) await sendCode()
    method.value = found.password ? 'password' : 'email_code'
    methods.value = found
  }, explainRefusal)

const useCode = () =>
  run(async () => {
    await sendCode()
    method.value = 'email_code'
    answer.value = ''
  }, explainRefusal)

function usePassword() {
  method.value = 'password'
  answer.value = ''
  error.value = ''
}

async function submit() {
  if (!confirmed.value) {
    if (!answer.value) return
    await run(async () => {
      // A password can begin or end with a space.
      await confirm(method.value, method.value === 'password' ? answer.value : answer.value.trim())
      confirmed.value = true
      answer.value = ''
    }, explainRefusal)
  }
  if (confirmed.value) await run(scheduleIt, explainSchedule)
}

async function scheduleIt() {
  try {
    await schedule(reason.value.trim())
  } catch (e) {
    // It took them too long: they have to confirm it again.
    if ((e as { status?: number } | null)?.status === 403) goBack()
    throw e
  }
  goBack()
  reason.value = ''
}

function explainSchedule(e: unknown) {
  const status = (e as { status?: number } | null)?.status
  if (status === 401) return "You're signed out. Sign in again to delete your account."
  if (status === 403) return "The server couldn't tell that it's you. Try again."
  if (status === 409) return "This is an admin's account, so it can't be deleted."
  if (status === 400) return 'Please keep the reason to 1,000 characters or fewer.'
  return "Couldn't reach the server, so we can't tell whether that worked. Try again: that's safe."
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

        <div v-if="accountEmail" class="field account">
          <span>Account</span>
          <div class="account-email">{{ accountEmail }}</div>
        </div>

        <form v-if="!methods" class="delete-form" @submit.prevent="begin">
          <label class="field">
            <span>Reason (optional)</span>
            <textarea v-model="reason" rows="3" maxlength="1000" placeholder="Optional — helps us improve"></textarea>
          </label>

          <p v-if="error" class="error" role="alert">{{ error }}</p>

          <button class="btn-danger" type="submit" :disabled="busy">
            {{ busy ? 'One moment…' : 'Delete my account…' }}
          </button>
        </form>

        <form v-else class="delete-form" @submit.prevent="submit">
          <h2>Confirm that it's you</h2>
          <p v-if="confirmed">Thanks, that's confirmed.</p>
          <label v-else-if="method === 'password'" key="password" class="field">
            <span>Your password</span>
            <input v-model="answer" type="password" autocomplete="current-password" autofocus :disabled="busy" />
          </label>
          <label v-else key="code" class="field">
            <span>The code we sent to {{ methods.email }}</span>
            <input
              v-model="answer"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              autofocus
              :disabled="busy"
            />
          </label>

          <p v-if="error" class="error" role="alert">{{ error }}</p>

          <button class="btn-danger" type="submit" :disabled="busy || (!confirmed && !answer)">
            {{ busy ? 'One moment…' : 'Delete my account' }}
          </button>
          <div class="other-ways">
            <template v-if="!confirmed">
              <button v-if="methods.email" class="btn-ghost" type="button" :disabled="busy" @click="useCode">
                {{ method === 'password' ? 'Email me a code instead' : 'Send a new code' }}
              </button>
              <button
                v-if="methods.password && method !== 'password'"
                class="btn-ghost"
                type="button"
                :disabled="busy"
                @click="usePassword"
              >
                Use my password
              </button>
            </template>
            <button class="btn-ghost" type="button" :disabled="busy" @click="goBack">Cancel</button>
          </div>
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

.delete-form h2 {
  margin: 0;
  font-size: 16px;
  color: var(--text-strong);
}

.account {
  margin-top: 16px;
}

.other-ways {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 10px;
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
