// Finding a template in a picture, by normalised cross-correlation (NCC): 1 is
// a perfect match, 0 none.

import { int, maskSum, type Mask } from './readerImage'
import type { MaskTemplate } from './readerTemplates'

interface Grid {
  w: number
  h: number
  data: Float64Array
}

type Match = [x: number, y: number, score: number]

/** Nearest-neighbour resize of a 0/1 mask by factor s. */
export function scaleMask(mask: Mask, s: number): MaskTemplate {
  const { w, h } = mask
  const nh = Math.max(1, int(h * s + 0.5))
  const nw = Math.max(1, int(w * s + 0.5))
  const xs = new Int32Array(nw)
  for (let x = 0; x < nw; x++) xs[x] = Math.min(int((x + 0.5) / s), w - 1)
  const data = new Uint8Array(nw * nh)
  let sum = 0
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(int((y + 0.5) / s), h - 1)
    for (let x = 0; x < nw; x++) {
      const v = mask.data[sy * w + xs[x]]
      data[y * nw + x] = v
      sum += v
    }
  }
  return { w: nw, h: nh, data, sum }
}

function blockMean(m: Mask, d: number): Grid {
  const h = Math.floor(m.h / d)
  const w = Math.floor(m.w / d)
  const data = new Float64Array(w * h)
  const inv = 1 / (d * d)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0
      for (let dy = 0; dy < d; dy++) {
        const row = (y * d + dy) * m.w + x * d
        for (let dx = 0; dx < d; dx++) s += m.data[row + dx]
      }
      data[y * w + x] = s * inv
    }
  }
  return { w, h, data }
}

/** Offset (x, y) of the highest NCC of tmpl over img (both float). */
function nccArgmax(img: Grid, tmpl: Grid): [x: number, y: number] {
  const { w: W, h: H } = img
  const { w, h } = tmpl
  const ow = W - w + 1
  const oh = H - h + 1
  const n = w * h
  let tm = 0
  for (let i = 0; i < n; i++) tm += tmpl.data[i]
  tm /= n
  const t = new Float64Array(n)
  let tNorm = 0
  for (let i = 0; i < n; i++) {
    t[i] = tmpl.data[i] - tm
    tNorm += t[i] * t[i]
  }
  tNorm = Math.sqrt(tNorm)
  // Integral images for the window sums.
  const iw = W + 1
  const ii = new Float64Array(iw * (H + 1))
  const ii2 = new Float64Array(iw * (H + 1))
  for (let y = 0; y < H; y++) {
    let rs = 0
    let rs2 = 0
    for (let x = 0; x < W; x++) {
      const v = img.data[y * W + x]
      rs += v
      rs2 += v * v
      ii[(y + 1) * iw + x + 1] = ii[y * iw + x + 1] + rs
      ii2[(y + 1) * iw + x + 1] = ii2[y * iw + x + 1] + rs2
    }
  }
  let best = -Infinity
  let bx = 0
  let by = 0
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      let num = 0
      for (let dy = 0; dy < h; dy++) {
        const ir = (y + dy) * W + x
        const tr = dy * w
        for (let dx = 0; dx < w; dx++) num += t[tr + dx] * img.data[ir + dx]
      }
      const a = (y + h) * iw + x + w
      const b = y * iw + x + w
      const c = (y + h) * iw + x
      const e = y * iw + x
      const s1 = ii[a] - ii[b] - ii[c] + ii[e]
      const s2 = ii2[a] - ii2[b] - ii2[c] + ii2[e]
      const den = Math.sqrt(Math.max(s2 - (s1 * s1) / n, 0)) * tNorm
      const v = den > 1e-9 ? num / den : 0
      if (v > best) {
        best = v
        bx = x
        by = y
      }
    }
  }
  return [bx, by]
}

/** NCC of a 0/1 template at (x, y) in a 0/1 mask. */
function nccAt(mask: Mask, tmpl: Mask, tStats: { sum: number; var: number }, x: number, y: number): number {
  const { w, h } = tmpl
  const n = w * h
  let sa = 0
  let sab = 0
  for (let dy = 0; dy < h; dy++) {
    const mr = (y + dy) * mask.w + x
    const tr = dy * w
    for (let dx = 0; dx < w; dx++) {
      const a = mask.data[mr + dx]
      sa += a
      sab += a * tmpl.data[tr + dx]
    }
  }
  // 0/1 values: sum of squares == sum.
  const va = sa - (sa * sa) / n
  const num = sab - (sa * tStats.sum) / n
  const den = Math.sqrt(va * tStats.var)
  return den > 1e-9 ? num / den : 0
}

/**
 * Best match of a 0/1 template in a 0/1 mask: coarse search on
 * d-times downsampled copies, then an exact refine within ±reach pixels.
 */
export function matchTemplate(mask: Mask, tmpl: Mask & { sum?: number }, d: number, reach = d): Match {
  const { w: W, h: H } = mask
  const { w, h } = tmpl
  if (h > H || w > W) return [0, 0, 0]
  const cm = blockMean(mask, d)
  const ct = blockMean(tmpl, d)
  let cx = 0
  let cy = 0
  if (!(ct.h < 1 || ct.w < 1 || ct.h > cm.h || ct.w > cm.w)) [cx, cy] = nccArgmax(cm, ct)
  const sum = tmpl.sum ?? maskSum(tmpl)
  const tStats = { sum, var: sum - (sum * sum) / (w * h) }
  let best: Match = [0, 0, -1]
  const y1 = Math.min(H - h, cy * d + reach)
  const x1 = Math.min(W - w, cx * d + reach)
  for (let y = Math.max(0, cy * d - reach); y <= y1; y++) {
    for (let x = Math.max(0, cx * d - reach); x <= x1; x++) {
      const sc = nccAt(mask, tmpl, tStats, x, y)
      if (sc > best[2]) best = [x, y, sc]
    }
  }
  return best
}

export function ncc(a: Float32Array, b: Float32Array): number {
  const n = a.length
  let ma = 0
  let mb = 0
  for (let i = 0; i < n; i++) {
    ma += a[i]
    mb += b[i]
  }
  ma /= n
  mb /= n
  let ab = 0
  let aa = 0
  let bb = 0
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma
    const y = b[i] - mb
    ab += x * y
    aa += x * x
    bb += y * y
  }
  const den = Math.sqrt(aa * bb)
  return den > 1e-9 ? ab / den : 0
}
