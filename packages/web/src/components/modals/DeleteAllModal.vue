<template>
  <ModalDialog
    class="delete-all"
    role="alertdialog"
    aria-labelledby="delete-all-title"
    aria-describedby="delete-all-text"
    :close-on-backdrop="false"
    @close="$emit('close')"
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
  </ModalDialog>
</template>

<script setup lang="ts">
// Asks before every score of a game mode is deleted.
import { computed, type PropType } from 'vue'
import ModalDialog from '@/components/modals/ModalDialog.vue'
import type { GameMode } from '@season-sprint/shared'

// eslint-disable-next-line no-undef
const props = defineProps({
  count: { type: Number, required: true },
  mode: { type: String as PropType<GameMode>, required: true },
})
// eslint-disable-next-line no-undef
defineEmits<{ close: []; confirm: [] }>()

const modeName = computed(() => (props.mode === 'ranked' ? 'Ranked' : 'World Tour'))
const records = computed(() => (props.count === 1 ? 'record' : 'records'))
</script>

<style scoped>
.delete-all {
  width: min(440px, 95vw);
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
</style>
