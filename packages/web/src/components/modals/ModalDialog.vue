<template>
  <dialog ref="dialog" class="modal" :tabindex="focusSelf ? -1 : undefined" @close="$emit('close')" @click="onClick">
    <slot />
  </dialog>
</template>

<script setup lang="ts">
// A window over the page; on the phone, a sheet from the bottom. Being a <dialog>, the
// browser announces it, keeps the focus inside and closes it on Escape. Show it with
// v-if, and take it away on `close`.
import { onBeforeUnmount, onMounted, ref } from 'vue'

// eslint-disable-next-line no-undef
const props = defineProps({
  // Whether a click next to it closes it.
  closeOnBackdrop: { type: Boolean, default: true },
  // Focus the window itself instead of the first thing in it.
  focusSelf: { type: Boolean, default: false },
})
// eslint-disable-next-line no-undef
const emit = defineEmits<{ close: [] }>()

const dialog = ref<HTMLDialogElement | null>(null)
onMounted(() => {
  dialog.value?.showModal()
  if (props.focusSelf) dialog.value?.focus()
})
// The browser only gives the focus back to the page when it's closed, not when it's removed.
onBeforeUnmount(() => dialog.value?.close())

/** The part next to the window counts as the <dialog> too, and so does its padding. */
function onClick(e: MouseEvent) {
  if (!props.closeOnBackdrop || e.target !== e.currentTarget) return
  const { left, right, top, bottom } = (e.currentTarget as Element).getBoundingClientRect()
  if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) emit('close')
}
</script>
