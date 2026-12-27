// PNG decoding and frame sources for tracker tests (same as screenReader.spec.js).
import zlib from 'zlib'

/** Minimal decoder for 8-bit RGB / RGBA PNGs (what PIL writes). Returns RGBA. */
export function decodePng(buf) {
  let pos = 8
  let w = 0,
    h = 0,
    colorType = 0
  const idat = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('ascii', pos + 4, pos + 8)
    const body = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      w = body.readUInt32BE(0)
      h = body.readUInt32BE(4)
      if (body[8] !== 8 || ![2, 6].includes(body[9]) || body[12]) throw new Error('unsupported PNG')
      colorType = body[9]
    } else if (type === 'IDAT') idat.push(body)
    pos += 12 + len
  }
  const bpp = colorType === 6 ? 4 : 3
  const raw = zlib.inflateSync(Buffer.concat(idat))
  const stride = w * bpp
  const px = new Uint8Array(stride * h)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]
    const src = y * (stride + 1) + 1
    const dst = y * stride
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[dst + x - bpp] : 0
      const b = y ? px[dst - stride + x] : 0
      const c = x >= bpp && y ? px[dst - stride + x - bpp] : 0
      let v = raw[src + x]
      if (f === 1) v += a
      else if (f === 2) v += b
      else if (f === 3) v += (a + b) >> 1
      else if (f === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a),
          pb = Math.abs(p - b),
          pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      px[dst + x] = v & 255
    }
  }
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = px[i * bpp]
    data[i * 4 + 1] = px[i * bpp + 1]
    data[i * 4 + 2] = px[i * bpp + 2]
    data[i * 4 + 3] = 255
  }
  return { w, h, data }
}

/** A frame source over a full RGBA image, like the worker's canvas source. */
export function sourceOf(img) {
  return {
    width: img.w,
    height: img.h,
    region(x, y, w, h) {
      const data = new Uint8ClampedArray(w * h * 4)
      for (let r = 0; r < h; r++) {
        const from = ((y + r) * img.w + x) * 4
        data.set(img.data.subarray(from, from + w * 4), r * w * 4)
      }
      return { w, h, data }
    },
  }
}
