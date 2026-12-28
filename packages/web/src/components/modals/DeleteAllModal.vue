<template>
  <dialog
    ref="dialog"
    class="modal delete-all"
    role="alertdialog"
    aria-labelledby="delete-all-title"
    aria-describedby="delete-all-text"
    @cancel.prevent="$emit('close')"
  >
    <header class="modal-header">
      <h3 id="delete-all-title">Are you sure?</h3>
    </header>
    <section id="delete-all-text" class="modal-body">
      <p v-if="count === 1">
        This deletes your only <strong>{{ modeName }}</strong> record. It can't be undone.
      </p>
      <p v-else>
        This deletes all {{ count.toLocaleString() }} <strong>{{ modeName }}</strong> records, from every season. It
        can't be undone.
      </p>
      <p>To keep a copy, cancel and use Export CSV first.</p>
    </section>
    <footer class="modal-footer">
      <button type="button" autofocus @click="$emit('close')">Cancel</button>
      <button type="button" class="delete-all-yes" @click="$emit('confirm')">Delete {{ records }}</button>
    </footer>
  </dialog>
</template>

<script setup>
// Asks before every score of a game mode is deleted. A <dialog>, so the browser keeps
// the focus inside and closes it on Escape.
import { computed, onMounted, ref } from 'vue'

// eslint-disable-next-line no-undef
const props = defineProps({
  count: { type: Number, required: true },
  mode: { type: String, required: true },
})
// eslint-disable-next-line no-undef
defineEmits(['close', 'confirm'])

const modeName = computed(() => (props.mode === 'ranked' ? 'Ranked' : 'World Tour'))
const records = computed(() => (props.count === 1 ? 'record' : 'records'))
const dialog = ref(null)
onMounted(() => dialog.value?.showModal())
</script>

<style scoped>
.delete-all {
  width: min(440px, 95vw);
  margin: auto;
  padding: 0;
  color: var(--text);
}
.delete-all::backdrop {
  background: rgba(0, 0, 0, 0.6);
}
.delete-all p {
  line-height: 1.5;
}
.delete-all .modal-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10px;
}
.delete-all-yes {
  background: var(--danger);
  border-color: var(--danger);
  color: #fff;
}
/* The phone's sheets sit at the bottom. */
:global(html.app-mode .delete-all) {
  margin: auto auto 0;
}
</style>
