<template>
  <ModalDialog
    :key="opened"
    class="delete-account"
    role="alertdialog"
    aria-labelledby="delete-account-title"
    aria-describedby="delete-account-text"
    :close-on-backdrop="false"
    @close="close"
  >
    <header class="modal-header">
      <h3 id="delete-account-title">{{ done ? 'Account deleted' : 'Delete this account?' }}</h3>
    </header>

    <section v-if="done" id="delete-account-text" class="modal-body" role="status">
      <p>
        The sign-in {{ result?.signIn === 'missing' ? 'was already gone' : 'is deleted' }}, and
        {{ result?.data === 'missing' ? 'there was no saved data' : 'so is everything the account held' }}.
      </p>
      <p v-if="result?.emailed">They've been told by email, at the address in the request.</p>
      <p v-else>
        We couldn't tell whether they got an email about it. If you want to write to them, copy
        <strong class="address">{{ request.email }}</strong> before you close this: the address isn't kept.
      </p>
    </section>

    <section v-else id="delete-account-text" class="modal-body">
      <dl>
        <dt>Request from</dt>
        <dd class="address">{{ request.email }}</dd>
        <dt>Account</dt>
        <dd class="address">{{ request.clerkUserId }}</dd>
        <template v-if="account?.saved">
          <template v-if="account.saved.email !== request.email">
            <dt>Saved address</dt>
            <dd class="address">{{ account.saved.email }}</dd>
          </template>
          <dt>Since</dt>
          <dd>{{ new Date(account.saved.createdAt).toLocaleDateString() }}</dd>
          <dt>Holds</dt>
          <dd>{{ holds }}</dd>
        </template>
      </dl>

      <p v-if="loadFailed" class="problem" role="alert">
        {{ loadFailed }}
        <button type="button" class="btn-ghost" @click="load">Try again</button>
      </p>
      <p v-else-if="!account">Loading…</p>
      <p v-else-if="account.isAdmin" class="problem">This is an admin's account, so it can't be deleted.</p>
      <form v-else id="delete-account-form" @submit.prevent="submit">
        <p v-if="!account.saved">This account never saved anything. Only its sign-in is deleted.</p>
        <p v-else>This deletes the sign-in and everything the account holds.</p>
        <p><strong>It can't be undone.</strong></p>
        <label>
          <span>Type the request's email address to confirm</span>
          <input
            v-model="typed"
            type="text"
            inputmode="email"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            :disabled="deleting"
          />
        </label>
      </form>
      <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    </section>

    <footer class="modal-footer">
      <button type="button" autofocus :disabled="deleting" @click="close">{{ done ? 'Close' : 'Cancel' }}</button>
      <button
        v-if="!done && account && !account.isAdmin"
        type="submit"
        form="delete-account-form"
        class="delete-account-yes"
        :disabled="!matches || deleting"
      >
        {{ deleting ? 'Deleting…' : 'Delete account' }}
      </button>
    </footer>
  </ModalDialog>
</template>

<script setup lang="ts">
// Admin: shows whose account a deletion request is about, and deletes it once the
// address has been typed.
import { computed, onMounted, ref, type PropType } from 'vue'
import ModalDialog from '@/components/modals/ModalDialog.vue'
import { adminDeleteAccount, adminGetAccountToDelete, getAuthorizationHeader } from '@/services/api'
import type { AccountToDelete, DeleteAccountAnswer, DeletionRequestInfo } from '@season-sprint/shared'

const props = defineProps({
  request: { type: Object as PropType<DeletionRequestInfo>, required: true },
})
const emit = defineEmits<{
  close: []
  /** The account is gone, and so are its requests. */
  deleted: []
}>()

const account = ref<AccountToDelete | null>(null)
const loadFailed = ref('')
const typed = ref('')
const deleting = ref(false)
const problem = ref('')
const result = ref<DeleteAccountAnswer | null>(null)

const done = computed(
  () => !!result.value && result.value.signIn !== 'failed' && ['deleted', 'missing'].includes(result.value.data),
)
const matches = computed(() => typed.value.trim().toLowerCase() === props.request.email.trim().toLowerCase())

const count = (n: number, one: string, more = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : more}`
const holds = computed(() => {
  const s = account.value?.saved
  if (!s) return ''
  return [
    count(s.scores, 'score'),
    count(s.goals, 'goal'),
    count(s.apiKeys, 'API key'),
    count(s.badgePictures, 'badge picture'),
  ].join(', ')
})

/** Why the server refused, or undefined if it didn't answer or broke down. */
function refusal(e: unknown): string | undefined {
  const status = (e as { status?: number } | null)?.status ?? 0
  if (status === 404)
    return 'This request is gone: it was handled in the meantime. Reload the page to see what is left.'
  if (status === 409) return "This account can't be deleted: it's an admin's, or the request doesn't say whose it is."
  if (status === 401 || status === 403) return "You're not signed in as an admin any more. Sign in and try again."
  if (status >= 400 && status < 500) return `The server refused this (${status}).`
}

async function load() {
  loadFailed.value = ''
  try {
    account.value = await adminGetAccountToDelete(props.request.id, await getAuthorizationHeader())
  } catch (e) {
    loadFailed.value = refusal(e) ?? "Couldn't load what this account holds."
  }
}
onMounted(load)

async function submit() {
  if (deleting.value || !matches.value) return
  deleting.value = true
  problem.value = ''
  try {
    result.value = await adminDeleteAccount(props.request.id, typed.value, await getAuthorizationHeader())
    if (done.value) emit('deleted')
    else if (result.value.signIn === 'failed') {
      problem.value = "Clerk didn't confirm that the sign-in is deleted, so the data is still here. Try again."
    } else {
      problem.value =
        "The sign-in is deleted, but the data isn't: they can't sign in, and it's all still here. Try again."
    }
  } catch (e) {
    problem.value =
      refusal(e) ?? "No clear answer, so part of it may be deleted. Try again: that's safe, and finishes the rest."
  } finally {
    deleting.value = false
  }
}

// Escape closes the window whatever we say. While deleting, open it again: the admin
// has to see how that went.
const opened = ref(0)
function close() {
  if (deleting.value) opened.value++
  else emit('close')
}
</script>

<style scoped>
.delete-account {
  width: min(480px, 95vw);
}
.delete-account p {
  line-height: 1.5;
}
.delete-account dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 14px;
  margin: 0;
}
.delete-account dt {
  color: var(--muted);
}
.delete-account dd {
  margin: 0;
}
.address {
  overflow-wrap: anywhere;
  user-select: text;
}
.delete-account label {
  display: grid;
  gap: 6px;
}
.problem {
  color: var(--danger);
}
.delete-account .modal-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10px;
}
.delete-account-yes {
  background: var(--danger);
  border-color: var(--danger);
  color: #fff;
}
</style>
