<template>
  <div v-if="seasons.length" class="lg-season-controls">
    <p v-if="disabled" class="season-locked">{{ disabledMessage }}</p>
    <template v-else>
      <label class="season-select">
        <span>Season</span>
        <select :value="selected" @change="$emit('update:selected', ($event.target as HTMLSelectElement).value)">
          <option v-for="s in seasonOptions" :key="s.key" :value="s.key">
            {{ s.name }}{{ s.key === currentSeasonKey ? ' (current)' : '' }}
          </option>
        </select>
      </label>
      <label class="season-select">
        <span>Compare</span>
        <select :value="overlay" @change="$emit('update:overlay', ($event.target as HTMLSelectElement).value)">
          <option value="">None</option>
          <option v-for="s in overlayOptions" :key="s.key" :value="s.key">
            {{ s.name }}
          </option>
        </select>
      </label>
      <span v-if="overlaySeason" class="overlay-legend">
        <span class="overlay-swatch"></span>{{ overlaySeason.name }} (overlay, aligned by day{{
          byRank ? ' and rank' : ''
        }})
      </span>
    </template>
  </div>
</template>

<script setup lang="ts">
// Presentational season picker + previous-season overlay selector. All state
// lives in LineGraph; this is bound via :selected/:overlay and update events so
// it can be teleported into the aside without owning any logic.
//
// `seasonOptions` / `overlayOptions` are pre-filtered by the parent to seasons
// the user actually has data for. When there's no prior-season data at all the
// module is `disabled` and only the explanatory message shows.
import { type PropType } from 'vue'
import type { SeasonWindow } from '@/composables/useSeasons'

// eslint-disable-next-line no-undef
defineProps({
  seasons: { type: Array as PropType<SeasonWindow[]>, default: () => [] },
  seasonOptions: { type: Array as PropType<SeasonWindow[]>, default: () => [] },
  overlayOptions: { type: Array as PropType<SeasonWindow[]>, default: () => [] },
  currentSeasonKey: { type: String, default: '' },
  selected: { type: String, default: '' },
  overlay: { type: String, default: '' },
  overlaySeason: { type: Object as PropType<SeasonWindow | null>, default: null },
  byRank: { type: Boolean, default: false }, // the seasons have different ranks
  disabled: { type: Boolean, default: false },
  disabledMessage: { type: String, default: '' },
})

// eslint-disable-next-line no-undef
defineEmits<{ 'update:selected': [key: string]; 'update:overlay': [key: string] }>()
</script>

<style scoped>
.lg-season-controls {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
}

.season-locked {
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--muted);
}

.season-select {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
  color: var(--muted);
}

.season-select select {
  font: inherit;
  width: 100%;
  color: var(--text-strong);
  background: color-mix(in oklab, var(--primary) 10%, transparent);
  border: 1px solid color-mix(in oklab, var(--primary) 30%, transparent);
  border-radius: 6px;
  padding: 4px 8px;
}

.overlay-legend {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted);
}

.overlay-swatch {
  display: inline-block;
  width: 18px;
  height: 0;
  border-top: 2px dashed var(--primary);
  opacity: 0.7;
}
</style>
