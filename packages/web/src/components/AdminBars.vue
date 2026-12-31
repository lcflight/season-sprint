<template>
  <figure>
    <figcaption>
      <strong>{{ title }}</strong>
      <span v-for="(name, i) in names" :key="name" class="key"><i :class="`c${i}`"></i>{{ name }}</span>
    </figcaption>
    <div class="plot">
      <span class="top">{{ top }}</span>
      <component
        :is="opens?.[at] ? 'button' : 'div'"
        v-for="(bar, at) in bars"
        :key="bar.label"
        class="slot"
        :class="{ picked: at === picked }"
        :title="tip(bar)"
        v-bind="opens?.[at] ? { type: 'button', 'aria-label': tip(bar), 'aria-pressed': at === picked } : {}"
        @click="opens?.[at] && emit('pick', at)"
      >
        <!-- The first name is at the bottom. -->
        <div
          v-for="i in [1, 0].filter((k) => bar.counts[k])"
          :key="i"
          class="part"
          :class="`c${i}`"
          :style="{ height: `${(100 * bar.counts[i]) / top}%` }"
        ></div>
      </component>
      <div v-if="line !== undefined" class="line" :style="{ left: `${(100 * line) / bars.length}%` }"></div>
    </div>
    <div class="ends">
      <span>{{ bars[0]?.label }}</span>
      <span>{{ bars[bars.length - 1]?.label }}</span>
    </div>
  </figure>
</template>

<script setup lang="ts">
// Stacked bars of two counts each, for the Admin page.
import { computed } from 'vue'

interface Bar {
  label: string
  counts: [number, number]
}
const props = defineProps<{
  title: string
  /** What the two counts are. */
  names: [string, string]
  bars: Bar[]
  /** A dashed line before this bar. */
  line?: number
  /** Which bars can be clicked. */
  opens?: boolean[]
  /** The bar that was clicked last. */
  picked?: number
}>()
const emit = defineEmits<{ pick: [bar: number] }>()

const top = computed(() => Math.max(1, ...props.bars.map((b) => b.counts[0] + b.counts[1])))
const tip = (bar: Bar) => `${bar.label}: ${props.names.map((name, i) => `${name} ${bar.counts[i]}`).join(', ')}`
</script>

<style scoped>
figure {
  margin: 0;
}
figcaption {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  font-size: 13px;
}
.key {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.key i {
  width: 10px;
  height: 10px;
  border-radius: 2px;
}
.c0 {
  background: #2f8fc4;
}
.c1 {
  background: var(--primary);
}
.plot {
  position: relative;
  display: flex;
  height: 110px;
  margin-top: 6px;
  padding-top: 18px;
  border-bottom: 1px solid color-mix(in oklab, var(--muted) 40%, var(--surface));
}
.top {
  position: absolute;
  top: 0;
  left: 0;
}
.top,
.ends {
  font-size: 12px;
  color: var(--muted);
}
.slot {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
}
button.slot {
  padding: 0;
  border: 0;
  border-radius: 0;
  background: none;
  cursor: pointer;
}
.slot:hover,
.slot.picked {
  background: color-mix(in oklab, var(--text) 8%, transparent);
}
.part {
  width: 80%;
  max-width: 24px;
}
.part:first-child {
  border-radius: 4px 4px 0 0;
}
.part + .part {
  border-top: 2px solid var(--surface);
  box-sizing: border-box;
}
.line {
  position: absolute;
  top: 18px;
  bottom: 0;
  border-left: 1px dashed var(--text);
  pointer-events: none;
}
.ends {
  display: flex;
  justify-content: space-between;
  margin-top: 4px;
}
</style>
