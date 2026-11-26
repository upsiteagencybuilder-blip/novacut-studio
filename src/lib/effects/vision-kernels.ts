/**
 * NovaCut Studio — vision kernels, post-v1.1.0 filters batch.
 *
 * 22 new deterministic canvas kernels for the Filters section (blur & sharpen,
 * generate, distort & warp, stylize, color effects). Same contract as
 * vision-render.ts: every animated decision derives from (seed, time) via
 * integer hashing / value noise — Math.random is NEVER used — and every
 * kernel falls back to a plain content draw instead of throwing.
 *
 * Pixel kernels run on the shared `work` scratch at the source bitmap size
 * (capped ~3.5 MP by acquire()); draw-based kernels composite over a clean
 * content base.
 */

import type { VisionDraw } from './types'
import { hash01, valueNoise } from './overlay-render'
import { slots, type VisionJob } from './vision-render'

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function safeNum(v: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

/** Shared: snapshot the source into the work scratch, return null on failure. */
function snapshot(j: VisionJob) {
  const work = slots.work
  const w = Math.max(2, Math.ceil(j.bw))
  const h = Math.max(2, Math.ceil(j.bh))
  if (!work.canvas) {
    work.canvas = typeof document === 'undefined' ? null : document.createElement('canvas')
    work.ctx = work.canvas?.getContext('2d') ?? null
  }
  const canvas = work.canvas
  const ctx = work.ctx
  if (!canvas || !ctx) return null
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.filter = 'none'
  ctx.clearRect(0, 0, w, h)
  ctx.drawImage(j.S, 0, 0, w, h)
  return { canvas, ctx, w, h }
}

/** Shared: erase + draw the processed work canvas back into the target. */
function commitWork(j: VisionJob, canvas: HTMLCanvasElement): void {
  const T = j.T
  const g = canvas.getContext('2d')
  if (g) {
    // keep the clip's own alpha shape
    g.globalAlpha = 1
    g.globalCompositeOperation = 'destination-in'
    g.drawImage(j.S, 0, 0, canvas.width, canvas.height)
    g.globalCompositeOperation = 'source-over'
  }
  const clipRect = { x: 0, y: 0, w: j.w, h: j.h }
  T.save()
  T.beginPath()
  T.rect(clipRect.x, clipRect.y, clipRect.w, clipRect.h)
  T.clip()
  T.globalAlpha = 1
  T.globalCompositeOperation = 'destination-out'
  T.drawImage(j.S, 0, 0, j.w, j.h)
  T.restore()
  T.globalAlpha = j.baseAlpha
  T.globalCompositeOperation = j.baseComposite
  T.drawImage(canvas, 0, 0, j.w, j.h)
}

/** Clean base for draw-over kernels (erase + redraw pristine content). */
function base(j: VisionJob): void {
  const T = j.T
  T.save()
  T.globalAlpha = 1
  T.globalCompositeOperation = 'destination-out'
  T.drawImage(j.S, 0, 0, j.w, j.h)
  T.restore()
  T.globalAlpha = j.baseAlpha
  T.globalCompositeOperation = j.baseComposite
  T.drawImage(j.S, 0, 0, j.w, j.h)
}

/* ------------------------------------------------------------------ */
/* Blur & sharpen                                                      */
/* ------------------------------------------------------------------ */

/** One separable box-blur pass (running sum, O(n)) on an RGBA buffer. */
function boxPass(src: Uint8ClampedArray, w: number, h: number, r: number, horizontal: boolean): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(src.length)
  const span = 2 * r + 1
  if (horizontal) {
    for (let y = 0; y < h; y++) {
      const row = y * w
      let sr = 0
      let sg = 0
      let sb = 0
      for (let i = -r; i <= r; i++) {
        const xi = Math.min(w - 1, Math.max(0, i))
        const p = (row + xi) * 4
        sr += src[p]
        sg += src[p + 1]
        sb += src[p + 2]
      }
      for (let x = 0; x < w; x++) {
        const p = (row + x) * 4
        out[p] = sr / span
        out[p + 1] = sg / span
        out[p + 2] = sb / span
        out[p + 3] = src[p + 3]
        const xAdd = Math.min(w - 1, x + r + 1)
        const xRem = Math.max(0, x - r)
        const pa = (row + xAdd) * 4
        const pr = (row + xRem) * 4
        sr += src[pa] - src[pr]
        sg += src[pa + 1] - src[pr + 1]
        sb += src[pa + 2] - src[pr + 2]
      }
    }
  } else {
    for (let x = 0; x < w; x++) {
      let sr = 0
      let sg = 0
      let sb = 0
      for (let i = -r; i <= r; i++) {
        const yi = Math.min(h - 1, Math.max(0, i))
        const p = (yi * w + x) * 4
        sr += src[p]
        sg += src[p + 1]
        sb += src[p + 2]
      }
      for (let y = 0; y < h; y++) {
        const p = (y * w + x) * 4
        out[p] = sr / span
        out[p + 1] = sg / span
        out[p + 2] = sb / span
        out[p + 3] = src[p + 3]
        const yAdd = Math.min(h - 1, y + r + 1)
        const yRem = Math.max(0, y - r)
        const pa = (yAdd * w + x) * 4
        const pr = (yRem * w + x) * 4
        sr += src[pa] - src[pr]
        sg += src[pa + 1] - src[pr + 1]
        sb += src[pa + 2] - src[pr + 2]
      }
    }
  }
  return out
}

/** Run an RGBA kernel over the pristine snapshot and commit the result. */
function runPixelKernel(j: VisionJob, kernel: (img: ImageData, ctx: CanvasRenderingContext2D, w: number, h: number) => void): void {
  const snap = snapshot(j)
  if (!snap) {
    base(j)
    return
  }
  try {
    const img = snap.ctx.getImageData(0, 0, snap.w, snap.h)
    kernel(img, snap.ctx, snap.w, snap.h)
    snap.ctx.putImageData(img, 0, 0)
    commitWork(j, snap.canvas)
  } catch {
    base(j)
  }
}

export function visBoxBlur(j: VisionJob, draw: Extract<VisionDraw, { kind: 'boxBlur' }>): void {
  const r = Math.max(1, Math.round(safeNum(draw.px, 6) * (0.4 + 0.6 * j.amt)))
  const iterations = Math.max(1, Math.min(3, Math.round(safeNum(draw.iterations, 2))))
  runPixelKernel(j, (img, ctx, w, h) => {
    let data = img.data
    for (let it = 0; it < iterations; it++) {
      data = boxPass(data, w, h, r, true)
      data = boxPass(data, w, h, r, false)
    }
    img.data.set(data)
  })
}

export function visDirectionalBlur(j: VisionJob, draw: Extract<VisionDraw, { kind: 'directionalBlur' }>): void {
  const len = Math.max(2, safeNum(draw.len, 10) * (0.4 + 0.6 * j.amt))
  const ang = safeNum(draw.angle, 0)
  const dx = Math.cos(ang)
  const dy = Math.sin(ang)
  runPixelKernel(j, (img, _ctx, w, h) => {
    const src = img.data
    const out = new Uint8ClampedArray(src.length)
    const steps = Math.max(3, Math.round(len))
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let ar = 0
        let ag = 0
        let ab = 0
        for (let s = 0; s < steps; s++) {
          const t = (s / (steps - 1) - 0.5) * len
          const sx = Math.min(w - 1, Math.max(0, Math.round(x + dx * t)))
          const sy = Math.min(h - 1, Math.max(0, Math.round(y + dy * t)))
          const p = (sy * w + sx) * 4
          ar += src[p]
          ag += src[p + 1]
          ab += src[p + 2]
        }
        const p = (y * w + x) * 4
        out[p] = ar / steps
        out[p + 1] = ag / steps
        out[p + 2] = ab / steps
        out[p + 3] = src[p + 3]
      }
    }
    img.data.set(out)
  })
}

export function visRadialBlur(j: VisionJob, draw: Extract<VisionDraw, { kind: 'radialBlur' }>): void {
  const amount = clamp01(safeNum(draw.amount, 0.5) * (0.4 + 0.6 * j.amt))
  const mode = draw.mode === 'zoom' ? 'zoom' : 'spin'
  runPixelKernel(j, (img, _ctx, w, h) => {
    const src = img.data
    const out = new Uint8ClampedArray(src.length)
    const cx = w / 2
    const cy = h / 2
    const R = Math.hypot(cx, cy)
    const samples = 12
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const ddx = x - cx
        const ddy = y - cy
        const r = Math.hypot(ddx, ddy)
        let ar = 0
        let ag = 0
        let ab = 0
        for (let s = 0; s < samples; s++) {
          let sx = x
          let sy = y
          if (mode === 'spin') {
            const a = ((s / (samples - 1)) - 0.5) * amount * 0.6 * (r / R)
            const ca = Math.cos(a)
            const sa = Math.sin(a)
            sx = cx + ddx * ca - ddy * sa
            sy = cy + ddx * sa + ddy * ca
          } else {
            const f = 1 + ((s / (samples - 1)) - 0.5) * amount * 0.35
            sx = cx + ddx * f
            sy = cy + ddy * f
          }
          sx = Math.min(w - 1, Math.max(0, Math.round(sx)))
          sy = Math.min(h - 1, Math.max(0, Math.round(sy)))
          const p = (sy * w + sx) * 4
          ar += src[p]
          ag += src[p + 1]
          ab += src[p + 2]
        }
        const p = (y * w + x) * 4
        out[p] = ar / samples
        out[p + 1] = ag / samples
        out[p + 2] = ab / samples
        out[p + 3] = src[p + 3]
      }
    }
    img.data.set(out)
  })
}

export function visCameraBlur(j: VisionJob, draw: Extract<VisionDraw, { kind: 'cameraBlur' }>): void {
  const r = Math.max(1, Math.round(safeNum(draw.px, 5) * (0.4 + 0.6 * j.amt)))
  runPixelKernel(j, (img, _ctx, w, h) => {
    // defocus: 2 box iterations, then a subtle chromatic fringe (R leads, B lags)
    let data = img.data
    for (let it = 0; it < 2; it++) {
      data = boxPass(data, w, h, r, true)
      data = boxPass(data, w, h, r, false)
    }
    const fringe = Math.max(1, Math.round(r * 0.45))
    const out = new Uint8ClampedArray(data.length)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4
        const xr = Math.min(w - 1, x + fringe)
        const xb = Math.max(0, x - fringe)
        out[p] = data[(y * w + xr) * 4]
        out[p + 1] = data[p + 1]
        out[p + 2] = data[(y * w + xb) * 4 + 2]
        out[p + 3] = data[p + 3]
      }
    }
    img.data.set(out)
  })
}

export function visBilateral(j: VisionJob, draw: Extract<VisionDraw, { kind: 'bilateral' }>): void {
  const r = Math.max(1, Math.round(safeNum(draw.px, 2) * (0.5 + 0.5 * j.amt)))
  runPixelKernel(j, (img, _ctx, w, h) => {
    const src = img.data
    const out = new Uint8ClampedArray(src.length)
    const lum = new Float32Array(w * h)
    for (let i = 0, p = 0; i < src.length; i += 4, p++) {
      lum[p] = 0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2]
    }
    const sigmaRange = 26 // luminance edge stop
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x
        const lc = lum[p]
        let ar = 0
        let ag = 0
        let ab = 0
        let wsum = 0
        for (let ky = -r; ky <= r; ky++) {
          const yy = Math.min(h - 1, Math.max(0, y + ky))
          for (let kx = -r; kx <= r; kx++) {
            const xx = Math.min(w - 1, Math.max(0, x + kx))
            const q = yy * w + xx
            const dl = Math.abs(lum[q] - lc)
            const rangeW = Math.exp(-(dl * dl) / (2 * sigmaRange * sigmaRange))
            const i4 = q * 4
            ar += src[i4] * rangeW
            ag += src[i4 + 1] * rangeW
            ab += src[i4 + 2] * rangeW
            wsum += rangeW
          }
        }
        const i4 = p * 4
        out[i4] = ar / wsum
        out[i4 + 1] = ag / wsum
        out[i4 + 2] = ab / wsum
        out[i4 + 3] = src[i4 + 3]
      }
    }
    img.data.set(out)
  })
}

/** Shared unsharp math (sharpness = fixed-radius unsharp; unsharp = full params). */
function unsharpInto(img: ImageData, w: number, h: number, radius: number, amount: number, threshold: number): void {
  const src = new Uint8ClampedArray(img.data)
  let blur = src
  for (let it = 0; it < 2; it++) {
    blur = boxPass(blur, w, h, Math.max(1, radius), true)
    blur = boxPass(blur, w, h, Math.max(1, radius), false)
  }
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const diff = src[i + c] - blur[i + c]
      if (Math.abs(diff) > threshold) {
        d[i + c] = src[i + c] + diff * amount
      } else {
        d[i + c] = src[i + c]
      }
    }
  }
}

export function visSharpness(j: VisionJob, draw: Extract<VisionDraw, { kind: 'sharpness' }>): void {
  const amount = clamp01(safeNum(draw.amount, 0.6)) * 1.6
  runPixelKernel(j, (img, _ctx, w, h) => unsharpInto(img, w, h, 2, amount, 0))
}

export function visUnsharp(j: VisionJob, draw: Extract<VisionDraw, { kind: 'unsharp' }>): void {
  const radius = Math.max(1, Math.round(safeNum(draw.radius, 3) * (0.5 + 0.5 * j.amt)))
  const amount = clamp01(safeNum(draw.amount, 0.8)) * 1.8
  const threshold = Math.round(safeNum(draw.threshold, 3))
  runPixelKernel(j, (img, _ctx, w, h) => unsharpInto(img, w, h, radius, amount, threshold))
}

/* ------------------------------------------------------------------ */
/* Generate                                                            */
/* ------------------------------------------------------------------ */

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return [255, 255, 255]
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function visLensFlare(j: VisionJob, draw: Extract<VisionDraw, { kind: 'lensFlare' }>): void {
  base(j)
  const T = j.T
  const fx = j.w * clamp01(safeNum(draw.x, 0.72))
  const fy = j.h * clamp01(safeNum(draw.y, 0.3))
  const hue = safeNum(draw.hue, 38)
  const strength = 0.35 + 0.65 * j.amt
  const flicker = 0.94 + 0.06 * hash01(Math.floor(j.time * 7) ^ j.seed)
  T.save()
  T.globalCompositeOperation = 'screen'
  // anamorphic horizontal streak
  const streak = T.createLinearGradient(fx - j.w * 0.55, fy, fx + j.w * 0.55, fy)
  streak.addColorStop(0, 'rgba(0,0,0,0)')
  streak.addColorStop(0.5, `hsla(${hue}, 95%, 70%, ${0.5 * strength * flicker})`)
  streak.addColorStop(1, 'rgba(0,0,0,0)')
  T.fillStyle = streak
  T.fillRect(0, fy - 2.5 * (0.5 + j.amt), j.w, 5 * (0.5 + j.amt))
  // core + halo
  const coreR = j.w * 0.05 * (0.7 + j.amt)
  const core = T.createRadialGradient(fx, fy, 0, fx, fy, coreR)
  core.addColorStop(0, `hsla(${hue}, 90%, 92%, ${0.95 * strength})`)
  core.addColorStop(0.35, `hsla(${hue}, 95%, 65%, ${0.5 * strength})`)
  core.addColorStop(1, 'rgba(0,0,0,0)')
  T.fillStyle = core
  T.beginPath()
  T.arc(fx, fy, coreR, 0, Math.PI * 2)
  T.fill()
  // ghost chain toward the frame center
  const cx = j.w / 2
  const cy = j.h / 2
  for (let g = 1; g <= 4; g++) {
    const t = g / 5
    const gx = fx + (cx - fx) * 2 * t
    const gy = fy + (cy - fy) * 2 * t
    const gr = coreR * (0.24 + 0.13 * g)
    const gh = T.createRadialGradient(gx, gy, 0, gx, gy, gr)
    gh.addColorStop(0, `hsla(${(hue + g * 26) % 360}, 85%, 72%, ${0.24 * strength})`)
    gh.addColorStop(1, 'rgba(0,0,0,0)')
    T.fillStyle = gh
    T.beginPath()
    T.arc(gx, gy, gr, 0, Math.PI * 2)
    T.fill()
  }
  T.restore()
}

export function visLightning(j: VisionJob, draw: Extract<VisionDraw, { kind: 'lightning' }>): void {
  base(j)
  const T = j.T
  const bolts = Math.max(1, Math.min(3, Math.round(safeNum(draw.bolts, 1))))
  const hue = safeNum(draw.hue, 210)
  const period = 2.2
  const phase = (j.time % period) / period
  // strike visibility envelope: quick flash with decay, deterministic
  const strikeEnv = phase < 0.18 ? Math.sin((phase / 0.18) * Math.PI) : 0
  if (strikeEnv <= 0.01) return
  const strength = 0.4 + 0.6 * j.amt
  T.save()
  T.globalCompositeOperation = 'screen'
  for (let b = 0; b < bolts; b++) {
    const bx = j.w * (0.2 + 0.6 * hash01(j.seed + b * 97))
    const pts: Array<[number, number]> = []
    let x = bx
    let y = 0
    while (y < j.h * (0.65 + 0.3 * hash01(j.seed + b * 13))) {
      pts.push([x, y])
      y += j.h * 0.06
      x += (hash01(j.seed + b * 31 + pts.length * 7) - 0.5) * j.w * 0.09
    }
    // ambient flash wash
    T.fillStyle = `hsla(${hue}, 60%, 80%, ${0.08 * strikeEnv * strength})`
    T.fillRect(0, 0, j.w, j.h)
    // glow stroke
    T.strokeStyle = `hsla(${hue}, 90%, 75%, ${0.75 * strikeEnv * strength})`
    T.lineWidth = Math.max(2, j.w * 0.006)
    T.shadowColor = `hsla(${hue}, 95%, 70%, ${0.9 * strikeEnv})`
    T.shadowBlur = 14 * (0.5 + j.amt)
    T.beginPath()
    pts.forEach(([px, py], i) => (i === 0 ? T.moveTo(px, py) : T.lineTo(px, py)))
    T.stroke()
    // branch forks
    for (let i = 2; i < pts.length - 1; i += 2) {
      if (hash01(j.seed + b * 71 + i * 17) < 0.4) {
        const [px, py] = pts[i]
        T.beginPath()
        T.moveTo(px, py)
        T.lineTo(px + (hash01(j.seed + i * 3) - 0.5) * j.w * 0.14, py + j.h * 0.07)
        T.lineWidth = Math.max(1, j.w * 0.003)
        T.stroke()
      }
    }
  }
  T.restore()
}

export function visGrid(j: VisionJob, draw: Extract<VisionDraw, { kind: 'grid' }>): void {
  base(j)
  const T = j.T
  const size = Math.max(8, safeNum(draw.size, 48) * (0.6 + 0.4 * j.amt))
  const [r, g, b] = hexToRgb(draw.color || '#ffffff')
  const lw = Math.max(1, safeNum(draw.thickness, 1))
  T.save()
  T.globalAlpha = 0.65 * (0.5 + 0.5 * j.amt)
  T.strokeStyle = `rgba(${r},${g},${b},1)`
  T.lineWidth = lw
  T.beginPath()
  for (let x = size; x < j.w; x += size) {
    T.moveTo(Math.round(x) + 0.5, 0)
    T.lineTo(Math.round(x) + 0.5, j.h)
  }
  for (let y = size; y < j.h; y += size) {
    T.moveTo(0, Math.round(y) + 0.5)
    T.lineTo(j.w, Math.round(y) + 0.5)
  }
  T.stroke()
  T.restore()
}

export function visRamp(j: VisionJob, draw: Extract<VisionDraw, { kind: 'ramp' }>): void {
  base(j)
  const T = j.T
  const angle = safeNum(draw.angle, 90) * (Math.PI / 180)
  const blend = clamp01(safeNum(draw.blend, 0.6))
  const diag = Math.hypot(j.w, j.h)
  const cx = j.w / 2
  const cy = j.h / 2
  const grad = T.createLinearGradient(
    cx - (Math.cos(angle) * diag) / 2,
    cy - (Math.sin(angle) * diag) / 2,
    cx + (Math.cos(angle) * diag) / 2,
    cy + (Math.sin(angle) * diag) / 2,
  )
  grad.addColorStop(0, draw.from || '#000000')
  grad.addColorStop(1, draw.to || '#ffffff')
  T.save()
  if (draw.blendMode === 'overlay') {
    T.globalCompositeOperation = 'soft-light'
    T.globalAlpha = blend
  } else {
    T.globalAlpha = blend
  }
  T.fillStyle = grad
  T.fillRect(0, 0, j.w, j.h)
  T.restore()
}

export function visNoiseGen(j: VisionJob, draw: Extract<VisionDraw, { kind: 'noiseGen' }>): void {
  base(j)
  const T = j.T
  const density = clamp01(safeNum(draw.density, 0.25))
  const mono = !!draw.mono
  // noise field on a quarter-res scratch (deterministic hash noise)
  const nw = Math.max(2, Math.round(j.w / 4))
  const nh = Math.max(2, Math.round(j.h / 4))
  const work = slots.work
  if (!work.canvas) work.canvas = typeof document === 'undefined' ? null : document.createElement('canvas')
  const canvas = work.canvas
  const ctx = work.ctx
  if (!canvas || !ctx) return
  if (canvas.width !== nw || canvas.height !== nh) {
    canvas.width = nw
    canvas.height = nh
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, nw, nh)
  const img = ctx.createImageData(nw, nh)
  const d = img.data
  const drift = Math.floor(j.time * 24)
  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      const n1 = hash01(((x + drift) * 73856093) ^ ((y + drift * 3) * 19349663) ^ j.seed)
      const n2 = hash01(((x + drift) * 83492791) ^ ((y + drift * 5) * 297121507) ^ (j.seed ^ 0x9e37))
      const i = (y * nw + x) * 4
      const v = n1 * 255
      d[i] = mono ? v : v
      d[i + 1] = mono ? v : n2 * 255
      d[i + 2] = mono ? v : hash01(x * 13 ^ y * 7 ^ j.seed ^ drift) * 255
      d[i + 3] = Math.round(255 * density * (0.5 + 0.5 * n1))
    }
  }
  ctx.putImageData(img, 0, 0)
  T.save()
  T.globalCompositeOperation = 'screen'
  T.globalAlpha = 1
  T.imageSmoothingEnabled = false
  T.drawImage(canvas, 0, 0, j.w, j.h)
  T.imageSmoothingEnabled = true
  T.restore()
}

/* ------------------------------------------------------------------ */
/* Distort & warp                                                      */
/* ------------------------------------------------------------------ */

export function visDustScratches(j: VisionJob, draw: Extract<VisionDraw, { kind: 'dustScratches' }>): void {
  const radius = Math.max(1, Math.round(safeNum(draw.radius, 1) * (0.6 + 0.4 * j.amt)))
  const threshold = Math.round(safeNum(draw.threshold, 40) * (0.6 + 0.4 * j.amt))
  runPixelKernel(j, (img, _ctx, w, h) => {
    const src = img.data
    const out = new Uint8ClampedArray(src)
    const win = 2 * radius + 1
    const win2 = win * win
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // luminance median of the window
        const vals: number[] = []
        for (let ky = -radius; ky <= radius; ky++) {
          const yy = Math.min(h - 1, Math.max(0, y + ky))
          for (let kx = -radius; kx <= radius; kx++) {
            const xx = Math.min(w - 1, Math.max(0, x + kx))
            const i = (yy * w + xx) * 4
            vals.push(0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2])
          }
        }
        vals.sort((a, b) => a - b)
        const med = vals[Math.floor(win2 / 2)]
        const i = (y * w + x) * 4
        const l = 0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2]
        // outlier (dust speck / scratch) → replace with the median
        if (Math.abs(l - med) > threshold) {
          out[i] = src[i] + (med - l)
          out[i + 1] = src[i + 1] + (med - l)
          out[i + 2] = src[i + 2] + (med - l)
        }
      }
    }
    img.data.set(out)
  })
}

export function visDeblock(j: VisionJob, draw: Extract<VisionDraw, { kind: 'deblock' }>): void {
  const amt = clamp01(safeNum(draw.amount, 0.6) * (0.4 + 0.6 * j.amt))
  runPixelKernel(j, (img, _ctx, w, h) => {
    const src = img.data
    const out = new Uint8ClampedArray(src)
    // smoothing budget shrinks with the amount (stronger = wider edge band)
    const band = amt > 0.66 ? 3 : amt > 0.33 ? 2 : 1
    const B = 8
    for (let y = 0; y < h; y++) {
      const nearY = y % B < band || y % B >= B - band
      for (let x = 0; x < w; x++) {
        const nearX = x % B < band || x % B >= B - band
        if (!nearX && !nearY) continue
        const i = (y * w + x) * 4
        // 3×3 average around the block edge
        let ar = 0
        let ag = 0
        let ab = 0
        let n = 0
        for (let ky = -1; ky <= 1; ky++) {
          const yy = Math.min(h - 1, Math.max(0, y + ky))
          for (let kx = -1; kx <= 1; kx++) {
            const xx = Math.min(w - 1, Math.max(0, x + kx))
            const q = (yy * w + xx) * 4
            ar += src[q]
            ag += src[q + 1]
            ab += src[q + 2]
            n++
          }
        }
        out[i] = src[i] + (ar / n - src[i]) * amt
        out[i + 1] = src[i + 1] + (ag / n - src[i + 1]) * amt
        out[i + 2] = src[i + 2] + (ab / n - src[i + 2]) * amt
      }
    }
    img.data.set(out)
  })
}

/** Corner-pin presets — true perspective via a subdivided homography warp. */
function warpHomography(
  ctx: CanvasRenderingContext2D,
  srcCanvas: HTMLCanvasElement,
  w: number,
  h: number,
  dst: Array<[number, number]>
): void {
  const out = ctx.createImageData(w, h)
  const o = out.data
  const sd = srcCanvas.getContext('2d')
  if (!sd) return
  const sdata = sd.getImageData(0, 0, srcCanvas.width, srcCanvas.height).data
  const sw = srcCanvas.width
  const sh = srcCanvas.height
  const [p0, p1, p2, p3] = dst // TL, TR, BR, BL in destination pixels
  // solve the projective map src-unit-rect → dst quad (DLT via 8 unknowns)
  const A: number[][] = []
  const bv: number[] = []
  const srcPts = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ]
  const dpts = [p0, p1, p2, p3]
  for (let i = 0; i < 4; i++) {
    const [x, y] = srcPts[i]
    const [u, v] = dpts[i]
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y])
    bv.push(u)
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y])
    bv.push(v)
  }
  // Gaussian elimination (8×8)
  const M = A.map((row, i) => [...row, bv[i]])
  for (let col = 0; col < 8; col++) {
    let piv = col
    for (let r = col + 1; r < 8; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r
    ;[M[col], M[piv]] = [M[piv], M[col]]
    const pv = M[col][col] || 1e-9
    for (let r = 0; r < 8; r++) {
      if (r === col) continue
      const f = M[r][col] / pv
      for (let c = col; c < 9; c++) M[r][c] -= f * M[col][c]
    }
  }
  // Gauss-Jordan leaves each row with its pivot + rhs → normalize
  const hv = new Array<number>(8)
  for (let i = 0; i < 8; i++) hv[i] = M[i][8] / (M[i][i] || 1e-9)
  for (let y = 0; y < h; y++) {
    const fy = y / h
    for (let x = 0; x < w; x++) {
      const fx = x / w
      const denom = hv[6] * fx + hv[7] * fy + 1
      const u = (hv[0] * fx + hv[1] * fy + hv[2]) / denom
      const v = (hv[3] * fx + hv[4] * fy + hv[5]) / denom
      const oI = (y * w + x) * 4
      if (u < 0 || u >= 1 || v < 0 || v >= 1) continue
      const sx = Math.min(sw - 1, Math.round(u * (sw - 1)))
      const sy = Math.min(sh - 1, Math.round(v * (sh - 1)))
      const sI = (sy * sw + sx) * 4
      o[oI] = sdata[sI]
      o[oI + 1] = sdata[sI + 1]
      o[oI + 2] = sdata[sI + 2]
      o[oI + 3] = sdata[sI + 3]
    }
  }
  ctx.putImageData(out, 0, 0)
}
const col8 = 8

export function visCornerPin(j: VisionJob, draw: Extract<VisionDraw, { kind: 'cornerPin' }>): void {
  const snap = snapshot(j)
  if (!snap) {
    base(j)
    return
  }
  const { canvas, w, h } = snap
  const W = canvas.width
  const Hh = canvas.height
  const presets: Record<string, Array<[number, number]>> = {
    // TL, TR, BR, BL — fraction of the bitmap (pushed OUTSIDE the frame = perspective pull)
    skewLeft: [
      [0.1, -0.04],
      [1.04, 0],
      [1.04, 1],
      [0.1, 1.04],
    ],
    skewRight: [
      [-0.04, 0],
      [0.9, -0.04],
      [0.9, 1.04],
      [-0.04, 1],
    ],
    keystoneUp: [
      [0.12, 0.1],
      [0.88, 0.1],
      [1.06, 1.06],
      [-0.06, 1.06],
    ],
    billboard: [
      [0.06, 0.14],
      [0.98, 0.04],
      [0.94, 0.9],
      [0.02, 1.0],
    ],
  }
  const quad = (presets[draw.preset] ?? presets.billboard).map(
    ([fx, fy]) => [fx * W, fy * Hh] as [number, number],
  )
  try {
    warpHomography(snap.ctx, canvas, W, Hh, quad)
  } catch {
    base(j)
    return
  }
  commitWork(j, canvas)
}

export function visMagnify(j: VisionJob, draw: Extract<VisionDraw, { kind: 'magnify' }>): void {
  const cx = j.w * clamp01(safeNum(draw.x, 0.5))
  const cy = j.h * clamp01(safeNum(draw.y, 0.42))
  const radius = Math.max(8, safeNum(draw.radius, 0.22) * Math.min(j.w, j.h) * 2 * (0.6 + 0.4 * j.amt))
  const zoom = 1 + clamp01(safeNum(draw.zoom, 2)) * 2
  runPixelKernel(j, (img, _ctx, w, h) => {
    const src = img.data
    const out = new Uint8ClampedArray(src.length)
    const scale = w / j.w
    const ccx = cx * scale
    const ccy = cy * scale
    const rr = radius * scale
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - ccx
        const dy = y - ccy
        const dist = Math.hypot(dx, dy)
        const p = (y * w + x) * 4
        if (dist < rr) {
          // loupe: sample toward the loupe center (zoomed), feathered edge
          const f = 1 / zoom
          const sx = Math.round(ccx + dx * f)
          const sy = Math.round(ccy + dy * f)
          const feather = Math.min(1, (rr - dist) / (rr * 0.12))
          const q = (Math.min(h - 1, Math.max(0, sy)) * w + Math.min(w - 1, Math.max(0, sx))) * 4
          out[p] = src[p] + (src[q] - src[p]) * feather
          out[p + 1] = src[p + 1] + (src[q + 1] - src[p + 1]) * feather
          out[p + 2] = src[p + 2] + (src[q + 2] - src[p + 2]) * feather
        }
      }
    }
    img.data.set(out)
  })
}

export function visSpherize(j: VisionJob, draw: Extract<VisionDraw, { kind: 'spherize' }>): void {
  const amount = clamp01(safeNum(draw.amount, 0.6)) * (0.5 + 0.5 * j.amt)
  runPixelKernel(j, (img, _ctx, w, h) => {
    const src = img.data
    const out = new Uint8ClampedArray(src.length)
    const cx = w / 2
    const cy = h / 2
    const R = Math.min(cx, cy)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = (x - cx) / R
        const dy = (y - cy) / R
        const r = Math.hypot(dx, dy)
        const p = (y * w + x) * 4
        if (r < 1 && r > 1e-4) {
          // sphere bulge: inverse-map through r' = r^(1+amount)
          const rp = Math.pow(r, 1 + 1.6 * amount)
          const sx = Math.round(cx + (dx / r) * rp * R)
          const sy = Math.round(cy + (dy / r) * rp * R)
          const q = (Math.min(h - 1, Math.max(0, sy)) * w + Math.min(w - 1, Math.max(0, sx))) * 4
          out[p] = src[q]
          out[p + 1] = src[q + 1]
          out[p + 2] = src[q + 2]
        }
        out[p + 3] = src[p + 3]
      }
    }
    img.data.set(out)
  })
}

export function visTwirl(j: VisionJob, draw: Extract<VisionDraw, { kind: 'twirl' }>): void {
  const angle = safeNum(draw.angle, 2.2) * (0.5 + 0.5 * j.amt)
  runPixelKernel(j, (img, _ctx, w, h) => {
    const src = img.data
    const out = new Uint8ClampedArray(src.length)
    const cx = w / 2
    const cy = h / 2
    const R = Math.min(cx, cy)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - cx
        const dy = y - cy
        const r = Math.hypot(dx, dy)
        const p = (y * w + x) * 4
        if (r < R) {
          const a = angle * Math.pow(1 - r / R, 2)
          const ca = Math.cos(a)
          const sa = Math.sin(a)
          const sx = Math.round(cx + dx * ca - dy * sa)
          const sy = Math.round(cy + dx * sa + dy * ca)
          const q = (Math.min(h - 1, Math.max(0, sy)) * w + Math.min(w - 1, Math.max(0, sx))) * 4
          out[p] = src[q]
          out[p + 1] = src[q + 1]
          out[p + 2] = src[q + 2]
        } else {
          out[p] = src[p]
          out[p + 1] = src[p + 1]
          out[p + 2] = src[p + 2]
        }
        out[p + 3] = src[p + 3]
      }
    }
    img.data.set(out)
  })
}

export function visWaveWarp(j: VisionJob, draw: Extract<VisionDraw, { kind: 'waveWarp' }>): void {
  const amp = Math.max(1, safeNum(draw.amp, 12) * (0.5 + 0.5 * j.amt))
  const wavelength = Math.max(12, safeNum(draw.wavelength, 90))
  const speed = safeNum(draw.speed, 1)
  runPixelKernel(j, (img, _ctx, w, h) => {
    const src = img.data
    const out = new Uint8ClampedArray(src.length)
    const phase = j.time * speed * 2 * Math.PI
    const scale = w / j.w
    for (let y = 0; y < h; y++) {
      const shift = Math.sin((y / (wavelength * scale)) * 2 * Math.PI + phase) * amp * scale
      for (let x = 0; x < w; x++) {
        const sx = Math.min(w - 1, Math.max(0, Math.round(x + shift)))
        const sy = y
        const p = (y * w + x) * 4
        const q = (sy * w + sx) * 4
        out[p] = src[q]
        out[p + 1] = src[q + 1]
        out[p + 2] = src[q + 2]
        out[p + 3] = src[q + 3]
      }
    }
    img.data.set(out)
  })
}

export function visTurbulent(j: VisionJob, draw: Extract<VisionDraw, { kind: 'turbulent' }>): void {
  const amount = Math.max(1, safeNum(draw.amount, 10) * (0.5 + 0.5 * j.amt))
  const scale = Math.max(0.01, safeNum(draw.scale, 0.02))
  runPixelKernel(j, (img, _ctx, w, h) => {
    const src = img.data
    const out = new Uint8ClampedArray(src.length)
    const scalePx = scale * w
    const t = j.time * 0.35
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // two octaves of 1-D value noise per axis, drifting with time
        const n1 = valueNoise((x + t * 40) / scalePx, j.seed)
        const n2 = valueNoise((y + t * 34) / scalePx, j.seed ^ 0x51ed)
        const ox = (n1 - 0.5 + (n2 - 0.5) * 0.5) * 2 * amount * (w / j.w)
        const oy = (valueNoise((y + 5.2 * scalePx + t * 26) / scalePx, j.seed ^ 0x2f) - 0.5) * 2 * amount * (w / j.w)
        const sx = Math.min(w - 1, Math.max(0, Math.round(x + ox)))
        const sy = Math.min(h - 1, Math.max(0, Math.round(y + oy)))
        const p = (y * w + x) * 4
        const q = (sy * w + sx) * 4
        out[p] = src[q]
        out[p + 1] = src[q + 1]
        out[p + 2] = src[q + 2]
        out[p + 3] = src[q + 3]
      }
    }
    img.data.set(out)
  })
}

/* ------------------------------------------------------------------ */
/* Stylize                                                             */
/* ------------------------------------------------------------------ */

export function visTiltShift(j: VisionJob, draw: Extract<VisionDraw, { kind: 'tiltShift' }>): void {
  const snap = snapshot(j)
  if (!snap) {
    base(j)
    return
  }
  const { canvas, ctx, w, h } = snap
  try {
    const band = clamp01(safeNum(draw.band, 0.3))
    const blurPx = Math.max(2, safeNum(draw.blurPx, 14) * (0.4 + 0.6 * j.amt)) * (w / j.w)
    const blurred = boxPass(boxPass(canvas.getContext('2d')!.getImageData(0, 0, w, h).data, w, h, Math.max(1, Math.round(blurPx / 3)), true), w, h, Math.max(1, Math.round(blurPx / 3)), false)
    const sharp = ctx.getImageData(0, 0, w, h)
    // gradient mask: sharp inside the focus band, blurred outside
    const bandTop = (0.5 - band / 2) * h
    const bandBottom = (0.5 + band / 2) * h
    const feather = Math.max(1, h * 0.14)
    const bd = blurred
    const sd = sharp.data
    for (let y = 0; y < h; y++) {
      // 1 = fully sharp in the band, →0 outside with feathered ramp
      let sharpness: number
      if (y >= bandTop && y <= bandBottom) sharpness = 1
      else if (y < bandTop) sharpness = clamp01((y - (bandTop - feather)) / feather)
      else sharpness = clamp01(((bandBottom + feather) - y) / feather)
      if (sharpness >= 1) continue
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        sd[i] = sd[i] * sharpness + bd[i] * (1 - sharpness)
        sd[i + 1] = sd[i + 1] * sharpness + bd[i + 1] * (1 - sharpness)
        sd[i + 2] = sd[i + 2] * sharpness + bd[i + 2] * (1 - sharpness)
      }
    }
    ctx.putImageData(sharp, 0, 0)
    commitWork(j, canvas)
  } catch {
    base(j)
  }
}

/* ------------------------------------------------------------------ */
/* Color effects                                                       */
/* ------------------------------------------------------------------ */

function rgbToHue(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max === min) return 0
  const d = max - min
  let hue: number
  if (max === r) hue = ((g - b) / d) % 6
  else if (max === g) hue = (b - r) / d + 2
  else hue = (r - g) / d + 4
  return ((hue * 60) + 360) % 360
}

function hueDist(a: number, b: number): number {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

export function visLeaveColor(j: VisionJob, draw: Extract<VisionDraw, { kind: 'leaveColor' }>): void {
  const hue = ((safeNum(draw.hue, 140) % 360) + 360) % 360
  const tolerance = Math.max(4, safeNum(draw.tolerance, 40))
  const amt = 0.4 + 0.6 * j.amt
  runPixelKernel(j, (img, _ctx, w, h) => {
    const d = img.data
    for (let i = 0; i < d.length; i += 4) {
      const hueP = rgbToHue(d[i], d[i + 1], d[i + 2])
      const dist = hueDist(hueP, hue)
      if (dist > tolerance) {
        const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
        // blend by amount so the slider feathers the desaturation
        d[i] = d[i] + (l - d[i]) * amt
        d[i + 1] = d[i + 1] + (l - d[i + 1]) * amt
        d[i + 2] = d[i + 2] + (l - d[i + 2]) * amt
      }
    }
  })
}

export function visChangeColor(j: VisionJob, draw: Extract<VisionDraw, { kind: 'changeColor' }>): void {
  const fromHue = ((safeNum(draw.fromHue, 0) % 360) + 360) % 360
  const toHue = ((safeNum(draw.toHue, 180) % 360) + 360) % 360
  const tolerance = Math.max(4, safeNum(draw.tolerance, 35))
  const amt = 0.4 + 0.6 * j.amt
  runPixelKernel(j, (img, _ctx, w, h) => {
    const d = img.data
    const shift = toHue - fromHue
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i] / 255
      const g = d[i + 1] / 255
      const b = d[i + 2] / 255
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      const l = (max + min) / 2
      const dd = max - min
      if (dd < 1e-4) continue
      const s = dd / (1 - Math.abs(2 * l - 1))
      const hueP = rgbToHue(d[i], d[i + 1], d[i + 2])
      if (hueDist(hueP, fromHue) > tolerance) continue
      // rotate the hue in HSL, keep L and S
      let h2 = (((hueP + shift) % 360) + 360) % 360
      const c = (1 - Math.abs(2 * l - 1)) * s
      const hp = h2 / 60
      const x = c * (1 - Math.abs((hp % 2) - 1))
      let r2 = 0
      let g2 = 0
      let b2 = 0
      if (hp < 1) [r2, g2, b2] = [c, x, 0]
      else if (hp < 2) [r2, g2, b2] = [x, c, 0]
      else if (hp < 3) [r2, g2, b2] = [0, c, x]
      else if (hp < 4) [r2, g2, b2] = [0, x, c]
      else if (hp < 5) [r2, g2, b2] = [x, 0, c]
      else [r2, g2, b2] = [c, 0, x]
      const m = l - c / 2
      d[i] = d[i] + ((r2 + m) * 255 - d[i]) * amt
      d[i + 1] = d[i + 1] + ((g2 + m) * 255 - d[i + 1]) * amt
      d[i + 2] = d[i + 2] + ((b2 + m) * 255 - d[i + 2]) * amt
    }
  })
}
