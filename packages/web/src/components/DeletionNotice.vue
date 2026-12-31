<template>
  <!-- Always there, so a screen reader notices when a message appears in it. -->
  <div class="deletion-notice" role="status">
    <div v-if="deleteAfter" class="dn-note">
      <p v-if="over">
        <strong>Your account is being deleted.</strong> That can take a few hours. It can't be cancelled any more.
      </p>
      <template v-else>
        <p>
          <strong>Your account will be deleted after {{ deletionTime(deleteAfter) }}.</strong>
          Until then you can change your mind.
          <span v-if="problem" class="dn-problem">{{ problem }}</span>
        </p>
        <button type="button" :disabled="cancelling" @click="keep">
          {{ cancelling ? 'Cancelling…' : 'Keep my account' }}
        </button>
      </template>
    </div>
    <div v-else-if="kept" class="dn-note">
      <p>Your account won't be deleted.</p>
      <button type="button" class="btn-ghost" @click="kept = false">OK</button>
    </div>
  </div>
</template>

<script setup lang="ts">
// Says that the account is going to be deleted, and lets its owner cancel that.
import { computed, ref, watch } from 'vue'
import { deletionTime, useAccountDeletion } from '@/composables/useAccountDeletion'

const { deleteAfter, paused, cancel, load } = useAccountDeletion()
const cancelling = ref(false)
const kept = ref(false)
const problem = ref('')

// Set again whenever something changes; the server decides in the end.
const now = ref(Date.now())
const over = computed(() => !paused.value && !!deleteAfter.value && Date.parse(deleteAfter.value) <= now.value)
watch(deleteAfter, () => {
  now.value = Date.now()
  problem.value = ''
})

async function keep() {
  if (cancelling.value) return
  cancelling.value = true
  problem.value = ''
  try {
    await cancel()
    kept.value = true
  } catch (e) {
    const status = (e as { status?: number } | null)?.status
    now.value = Date.now()
    if (status === 409) {
      problem.value = "It's too late to cancel."
      load()
    } else if (status === 401) problem.value = "You're signed out. Sign in again to cancel it."
    else problem.value = "Couldn't cancel it: your account will still be deleted. Try again."
  } finally {
    cancelling.value = false
  }
}
</script>

<style scoped>
.dn-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  width: min(1000px, calc(100% - 24px));
  box-sizing: border-box;
  margin: 12px auto 0;
  padding: 10px 14px;
  border: 1px solid color-mix(in oklab, var(--danger) 45%, var(--surface));
  border-radius: 8px;
  background: color-mix(in oklab, var(--danger) 12%, var(--surface));
  color: var(--text);
  font-size: 14px;
  line-height: 1.4;
  text-align: left;
}
.dn-note p {
  flex: 1 1 240px;
  margin: 0;
}
.dn-problem {
  display: block;
  font-weight: 700;
}
</style>
