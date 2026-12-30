<template>
  <span class="app-picker">
    <slot />
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      stroke-width="3"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
    <!-- An invisible native select on top: tapping opens the phone's own picker. -->
    <select
      :value="modelValue"
      :aria-label="label"
      @change="$emit('update:modelValue', ($event.target as HTMLSelectElement).value)"
    >
      <option v-if="placeholder" value="" disabled>{{ placeholder }}</option>
      <option v-for="o in options" :key="o.value" :value="o.value" :disabled="o.disabled">{{ o.label }}</option>
    </select>
  </span>
</template>

<script setup lang="ts">
import { type PropType } from 'vue'
import type { PickerOption } from '@/utils/types'

// eslint-disable-next-line no-undef
defineProps({
  modelValue: { type: String, default: '' },
  options: { type: Array as PropType<PickerOption[]>, required: true },
  label: { type: String, required: true },
  placeholder: { type: String, default: '' },
})
// eslint-disable-next-line no-undef
defineEmits<{ 'update:modelValue': [value: string] }>()
</script>

<style scoped>
.app-picker {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border-radius: 8px;
}
.app-picker svg {
  color: var(--muted);
}
.app-picker select {
  position: absolute;
  inset: 50% -8px auto;
  height: 44px;
  transform: translateY(-50%);
  width: calc(100% + 16px);
  opacity: 0;
}
.app-picker:focus-within {
  box-shadow: 0 0 0 3px var(--ring);
}
</style>
