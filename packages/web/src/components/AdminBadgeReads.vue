<template>
  <div class="reads" role="region" :aria-label="title">
    <div class="head">
      <strong>{{ title }}</strong>
      <button class="btn-ghost" type="button" @click="emit('close')">Close</button>
    </div>
    <div v-for="r in shown" :key="r.id" class="read">
      <img v-if="pictures[r.id]" class="picture" :src="pictures[r.id]!" :alt="`The badge picture: ${r.truth}`" />
      <div v-else class="picture">{{ pictures[r.id] === null ? "Couldn't load the picture." : '' }}</div>
      <dl>
        <template v-for="[name, value] in factsOf(r)" :key="name">
          <dt>{{ name }}</dt>
          <dd>{{ value }}</dd>
        </template>
      </dl>
    </div>
    <button v-if="reads.length > shown.length" class="btn-ghost" type="button" @click="most += STEP">
      Show more ({{ reads.length - shown.length }})
    </button>
  </div>
</template>

<script setup lang="ts">
// The badge reads behind a bar or a number in Badge Lab.
import { computed, onUnmounted, ref, watch } from 'vue'
import type { BadgeDoubt } from '@season-sprint/shared'
import { adminGetBadgePicture, getAuthorizationHeader } from '@/services/api'
import { badgeFacts } from '@/utils/badgeFacts'

const props = defineProps<{ title: string; reads: BadgeDoubt[] }>()
const emit = defineEmits<{ close: [] }>()

const STEP = 12
const most = ref(STEP)
const shown = computed(() => props.reads.slice(0, most.value))

function outcome(r: BadgeDoubt) {
  if (r.kind === 'known') return 'The score alone gave the badge'
  const how = r.kind === 'auto' ? 'Named by the tracker' : 'Had to ask'
  return r.decidedLabel ? `${how}, saved as ${r.decidedLabel}` : `${how}, not saved`
}
const factsOf = (r: BadgeDoubt): [string, string][] => [
  ['Really', r.truth],
  ['What happened', outcome(r)],
  ...badgeFacts(r),
]

// By read. Null if it couldn't be loaded.
const pictures = ref<Record<string, string | null>>({})
const asked = new Set<string>()
let gone = false
async function load(id: string) {
  asked.add(id)
  let url: string | null
  try {
    url = URL.createObjectURL(await adminGetBadgePicture(id, await getAuthorizationHeader()))
  } catch {
    url = null
  }
  if (gone && url) URL.revokeObjectURL(url)
  else pictures.value[id] = url
}
watch(
  shown,
  (list) => {
    for (const { id } of list) if (!asked.has(id)) load(id)
  },
  { immediate: true },
)
onUnmounted(() => {
  gone = true
  for (const url of Object.values(pictures.value)) if (url) URL.revokeObjectURL(url)
})
</script>

<style scoped>
.reads {
  display: grid;
  gap: 16px;
  margin-top: 16px;
  padding: 12px;
  border: 1px solid color-mix(in oklab, var(--primary) 30%, var(--surface));
  border-radius: 8px;
  font-size: 13px;
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.read {
  display: flex;
  align-items: flex-start;
  gap: 16px;
}
.picture {
  flex: none;
  width: 96px;
  height: 137px;
  border-radius: 6px;
  background: #000;
  color: var(--muted);
}
dl {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: 100px minmax(0, 1fr);
  gap: 4px 12px;
  margin: 0;
}
dt {
  color: var(--muted);
}
dd {
  margin: 0;
}
dd:first-of-type {
  color: var(--text-strong);
  font-weight: 800;
}
</style>
