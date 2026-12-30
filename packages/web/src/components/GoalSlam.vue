<template>
  <div ref="root" class="goal-slam" :style="{ '--tier': tierColor }">
    <div class="gs-card">
      <svg ref="badgeEl" class="gs-badge" viewBox="-110 -125 220 250" aria-hidden="true">
        <defs>
          <linearGradient id="gs-metal" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" class="gs-light" />
            <stop offset="0.5" class="gs-mid" />
            <stop offset="1" class="gs-dark" />
          </linearGradient>
        </defs>
        <path class="gs-edge" d="M-104 4-72-20-72 28ZM104 4 72-20 72 28ZM0-122 92 0 0 108-92 0Z" />
        <path class="gs-metal" d="M0-116 86-2 0 98-86-2Z" />
        <path class="gs-hole" d="M0-88 64-2 0 72-64-2Z" />
        <path class="gs-edge" d="M0-88 64-2 56-2 0-76-56-2-64-2Z" />
        <path class="gs-metal" d="M0-52 40-28V18L0 42-40 18V-28Z" />
        <text class="gs-season" y="7" text-anchor="middle">{{ seasonLabel }}</text>
        <path class="gs-metal" d="M0 62 26 90 0 120-26 90Z" />
        <path class="gs-hole" d="M0 70 19 90 0 112-19 90Z" />
        <text class="gs-tier" y="98" text-anchor="middle">{{ tierNumber }}</text>
      </svg>
      <div ref="textEl" class="gs-text">
        <p class="gs-title" role="status"><span class="gs-sr">Goal reached: </span>{{ badge }}</p>
        <p class="gs-total">{{ total.toLocaleString() }} {{ unit }}</p>
        <p>{{ nextBadge ? 'Goal reached' : 'Top rank reached' }}</p>
        <div class="gs-actions">
          <button v-if="nextBadge" type="button" class="btn-primary" @click="$emit('next-goal')">
            Next goal: {{ nextBadge }}
          </button>
          <button type="button" class="btn-ghost" @click="close">Return to Graph</button>
        </div>
      </div>
    </div>
    <i v-for="n in 2" :key="n" ref="ringEls" class="gs-ring"></i>
    <i ref="flashEl" class="gs-flash"></i>
    <canvas ref="canvasEl" class="gs-sparks" aria-hidden="true"></canvas>
  </div>
</template>

<script setup lang="ts">
// "Badge slam": plays over the graph (it fills its positioned parent, nothing
// more) when the goal rank is reached, and stays until the user returns to it. Under reduced motion
// the finished card is simply shown. See useGoalCelebration for when it plays.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { getRankSolidColor } from '@/utils/rankColors'

// eslint-disable-next-line no-undef
const props = defineProps({
  badge: { type: String, required: true }, // "Emerald 1"
  total: { type: Number, default: 0 },
  unit: { type: String, default: '' },
  seasonLabel: { type: String, default: '' }, // "S12"
  nextBadge: { type: String, default: '' }, // "" at the top rank
})
// eslint-disable-next-line no-undef
const emit = defineEmits<{ return: []; 'next-goal': [] }>()

const DROP_MS = 420

const root = ref<HTMLElement | null>(null)
const badgeEl = ref<SVGSVGElement | null>(null)
const textEl = ref<HTMLElement | null>(null)
const ringEls = ref<HTMLElement[]>([])
const flashEl = ref<HTMLElement | null>(null)
const canvasEl = ref<HTMLCanvasElement | null>(null)

const tierColor = computed(() => getRankSolidColor(props.badge))
const tierNumber = computed(() => props.badge.match(/\d+$/)?.[0] ?? '')

let impactTimer: ReturnType<typeof setTimeout> | undefined
let raf = 0
let closing = false

function close() {
  if (closing) return
  closing = true
  const fade = root.value?.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: 'forwards' })
  if (fade) fade.onfinish = () => emit('return')
  else emit('return')
}

const ease = 'cubic-bezier(.2,.8,.2,1)'
// eslint-disable-next-line no-undef
const animate = (el: Element | null | undefined, frames: Keyframe[], opts: KeyframeAnimationOptions) =>
  el?.animate(frames, { fill: 'backwards', easing: ease, ...opts })

function impact() {
  if (!root.value) return
  animate(flashEl.value, [{ opacity: 0.8 }, { opacity: 0 }], { duration: 260 })
  // The whole frame jolts, border included.
  const jolt = [
    [0, 0],
    [9, 11],
    [-7, -8],
    [5, 6],
    [-3, -4],
    [0, 0],
  ]
  animate(
    root.value.parentElement,
    jolt.map(([x, y]) => ({ transform: `translate(${x}px, ${y}px)` })),
    {
      duration: 400,
      easing: 'linear',
    },
  )
  animate(
    badgeEl.value,
    [{ transform: 'scale(1.16, .86)' }, { transform: 'scale(.95, 1.06)' }, { transform: 'none' }],
    { duration: 380 },
  )
  sparks()
}

/** Where the badge's middle is, as a fraction of the frame. */
function badgeCentre() {
  const b = badgeEl.value!.getBoundingClientRect()
  const r = root.value!.getBoundingClientRect()
  return { x: b.left + b.width / 2 - r.left, y: b.top + b.height * 0.46 - r.top, w: r.width, h: r.height }
}

function sparks() {
  const canvas = canvasEl.value!
  const ctx = canvas.getContext('2d')!
  const { x, y, w, h } = badgeCentre()
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  canvas.width = Math.round(w * dpr)
  canvas.height = Math.round(h * dpr)
  const speed = Math.min(w, h) * 1.5
  let bits = Array.from({ length: 90 }, (_, i) => {
    const a = Math.random() * Math.PI * 2
    const v = speed * (0.3 + Math.random())
    const life = 0.5 + Math.random() * 0.8
    return {
      x,
      y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      life,
      max: life,
      size: 1.5 + Math.random() * 1.5,
      color: i % 2 ? '#fff' : tierColor.value,
    }
  })
  let last = performance.now()
  const step = (now: number) => {
    const dt = Math.min(0.04, (now - last) / 1000)
    last = now
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    for (const p of bits) {
      p.life -= dt
      p.vx *= 1 - 1.8 * dt
      p.vy = p.vy * (1 - 1.8 * dt) + speed * 0.7 * dt
      p.x += p.vx * dt
      p.y += p.vy * dt
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life / (p.max * 0.4)))
      ctx.strokeStyle = p.color
      ctx.lineWidth = p.size
      ctx.beginPath()
      ctx.moveTo(p.x, p.y)
      ctx.lineTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045)
      ctx.stroke()
    }
    bits = bits.filter((p) => p.life > 0)
    if (bits.length) raf = requestAnimationFrame(step)
    else ctx.clearRect(0, 0, w, h)
  }
  raf = requestAnimationFrame(step)
}

onMounted(() => {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !root.value!.animate) return
  animate(root.value, [{ opacity: 0 }, { opacity: 1 }], { duration: 240 })
  animate(
    badgeEl.value,
    [
      { transform: 'translateY(-60%) scale(5) rotate(-24deg)', opacity: 0 },
      { opacity: 1, offset: 0.3 },
      { transform: 'none', opacity: 1 },
    ],
    { duration: DROP_MS, easing: 'cubic-bezier(.7,0,1,.6)' },
  )
  const { x, y } = badgeCentre()
  ringEls.value.forEach((el, i) => {
    el.style.left = `${x}px`
    el.style.top = `${y}px`
    animate(
      el,
      [
        { transform: 'scale(.5)', opacity: 1 },
        { transform: 'scale(3.4)', opacity: 0 },
      ],
      {
        duration: 800 + i * 250,
        delay: DROP_MS + i * 110,
        fill: 'none',
      },
    )
  })
  ;[...textEl.value!.children].forEach((el, i) =>
    animate(
      el,
      [
        { opacity: 0, transform: 'translateY(24px)' },
        { opacity: 1, transform: 'none' },
      ],
      {
        duration: 450,
        delay: DROP_MS + 120 + i * 90,
      },
    ),
  )
  impactTimer = setTimeout(impact, DROP_MS)
})

onBeforeUnmount(() => {
  clearTimeout(impactTimer)
  cancelAnimationFrame(raf)
})
</script>

<style scoped>
.goal-slam {
  position: absolute;
  inset: 0;
  z-index: 20;
  overflow: hidden;
  border-radius: inherit;
  container-type: size;
  background: radial-gradient(circle at 50% 38%, color-mix(in srgb, var(--tier) 34%, var(--bg)), var(--bg) 70%);
}
.gs-card {
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3cqh;
  padding: 12px;
  text-align: center;
}
.gs-badge {
  flex: none;
  width: min(52cqw, 42cqh);
  height: auto;
  overflow: visible;
}
.gs-light {
  stop-color: color-mix(in srgb, var(--tier) 40%, #fff);
}
.gs-mid {
  stop-color: var(--tier);
}
.gs-dark {
  stop-color: color-mix(in srgb, var(--tier) 40%, #000);
}
.gs-metal {
  fill: url(#gs-metal);
}
.gs-edge {
  fill: color-mix(in srgb, var(--tier) 40%, #000);
}
.gs-hole {
  fill: #11141b;
}
.gs-badge text {
  font-family: var(--font-sans);
  font-weight: 900;
  font-style: italic;
}
.gs-season {
  font-size: 32px;
  fill: #11141b;
}
.gs-tier {
  font-size: 23px;
  fill: #fff;
}
.gs-text p {
  margin: 0 0 6px;
  font-size: clamp(14px, 2.6cqw, 18px);
  font-weight: 600;
  color: var(--text);
}
.gs-text .gs-title {
  font-size: min(13cqw, 13cqh);
  line-height: 1;
  font-weight: 900;
  font-style: italic;
  letter-spacing: -0.03em;
  white-space: nowrap;
  color: var(--text-strong);
}
.gs-text .gs-total {
  font-size: clamp(16px, 4.4cqw, 28px);
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  color: var(--tier);
}
.gs-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 10px;
}
.gs-actions button {
  min-height: 44px;
}
.gs-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.gs-ring {
  position: absolute;
  width: 44cqmin;
  height: 44cqmin;
  margin: -22cqmin;
  border: 2cqmin solid var(--tier);
  border-radius: 50%;
  opacity: 0;
  pointer-events: none;
}
.gs-flash,
.gs-sparks {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.gs-flash {
  background: #fff;
  opacity: 0;
}
/* A short graph (phone browser, landscape): badge beside the text. */
@container (max-height: 380px) {
  .gs-card {
    flex-direction: row;
    gap: 4cqw;
  }
  .gs-badge {
    width: min(28cqw, 60cqh);
  }
  .gs-text .gs-title {
    font-size: min(9cqw, 16cqh);
  }
}
</style>
