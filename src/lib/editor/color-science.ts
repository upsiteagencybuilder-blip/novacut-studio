import type {
  ColorMatchData,
  ColorQualifier,
  ColorSecondary,
  ColorSecondaryGrade,
  ColorWindow,
  HslCurves,
  WarperPoint,
  WheelColor,
} from './types'

/**
 * POST-4 — color science module: the deterministic pixel math behind the
 * color-section batch (39 planned → live). Everything here is pure array
 * math over ImageData / Float32 matte buffers — no canvas compositing except
 * the power-window rasterizer and the SMPTE bars generator (both explicit).
 *
 * Pipeline order (see applyPixelEffects):
 *   sizing (draw stage) → color match → primary grade (+ offset/log/tone/hdr/
 *   mixer) → RGB curves → HSL curves + warper → SECONDARY (qualifier ∩ window
 *   → secondary grade) → input LUT → output LUT → ACES → broadcast safe.
 */

/* ================= hue/sat/luma helpers ================= */

/** Fast RGB→HSL (all 0..1, h in 0..1). Returns [h, s, l]. */
export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const l = (mx + mn) / 2
  if (mx === mn) return [0, 0, l]
  const d = mx - mn
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
  let h: number
  if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6
  else if (mx === g) h = ((b - r) / d + 2) / 6
  else h = ((r - g) / d + 4) / 6
  return [h, s, l]
}

/** Fast HSL→RGB (h wraps). Writes through out[] at o. */
export function hslToRgb(h: number, s: number, l: number, out: number[], o: number): void {
  h = h - Math.floor(h)
  if (s <= 0) {
    out[o] = l
    out[o + 1] = l
    out[o + 2] = l
    return
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hue2rgb = (t: number): number => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  out[o] = hue2rgb(h + 1 / 3)
  out[o + 1] = hue2rgb(h)
  out[o + 2] = hue2rgb(h - 1 / 3)
}

/** Shortest signed distance between two hues (0..1 space), result −0.5..0.5 */
function hueDelta(a: number, b: number): number {
  let d = a - b
  if (d > 0.5) d -= 1
  else if (d < -0.5) d += 1
  return d
}

/* ================= curve sampling ================= */

/** Evaluate a piecewise-linear curve of 0..1 points at x (clamped ends). */
export function evalCurve(pts: Array<{ x: number; y: number }>, x: number): number {
  const n = pts.length
  if (n === 0) return x
  if (x <= pts[0].x) return pts[0].y
  if (x >= pts[n - 1].x) return pts[n - 1].y
  for (let i = 1; i < n; i++) {
    if (x <= pts[i].x) {
      const a = pts[i - 1]
      const b = pts[i]
      const t = b.x === a.x ? 0 : (x - a.x) / (b.x - a.x)
      return a.y + (b.y - a.y) * t
    }
  }
  return pts[n - 1].y
}

export interface HslLutSet {
  /** per-bank 256-entry tables; null bank = identity */
  hueShift: Float32Array | null // y added to hue (−0.5..0.5)
  satMulByHue: Float32Array | null
  lumaMulByHue: Float32Array | null
  satMulByLuma: Float32Array | null
  satMulBySat: Float32Array | null
  lumaMulBySat: Float32Array | null
}

/** Sample the six HSL-curve banks to 256-entry tables (identity when < 2 points). */
export function buildHslLuts(hsl?: HslCurves): HslLutSet | null {
  if (!hsl) return null
  const bank = (pts: Array<{ x: number; y: number }> | undefined, yToVal: (y: number) => number): Float32Array | null => {
    if (!pts || pts.length < 2) return null
    const t = new Float32Array(256)
    for (let i = 0; i < 256; i++) t[i] = yToVal(evalCurve(pts, i / 255))
    return t
  }
  const set: HslLutSet = {
    hueShift: null,
    satMulByHue: null,
    lumaMulByHue: null,
    satMulByLuma: null,
    satMulBySat: null,
    lumaMulBySat: null,
  }
  if (hsl.hueHue && hsl.hueHue.length >= 2) {
    const t = new Float32Array(256)
    for (let i = 0; i < 256; i++) t[i] = evalCurve(hsl.hueHue, i / 255) - i / 255
    set.hueShift = t
  }
  set.satMulByHue = bank(hsl.hueSat, (y) => 1 + y)
  set.lumaMulByHue = bank(hsl.hueLuma, (y) => 1 + y)
  set.satMulByLuma = bank(hsl.lumaSat, (y) => 1 + y)
  set.satMulBySat = bank(hsl.satSat, (y) => 1 + y)
  set.lumaMulBySat = bank(hsl.satLuma, (y) => 1 + y)
  return set.hueShift || set.satMulByHue || set.lumaMulByHue || set.satMulByLuma || set.satMulBySat || set.lumaMulBySat
    ? set
    : null
}

/**
 * Apply the HSL cross-curves + color warper in ONE hsl round-trip per pixel.
 * Order: warper displacement first, then hue shift, then the multiplier banks
 * (sat banks multiply saturation, luma banks multiply lightness).
 */
export function applyHslGrade(
  d: Uint8ClampedArray,
  luts: HslLutSet,
  warper: { points: WarperPoint[]; amount: number } | null,
  tmp: number[]
): void {
  const wp = warper && warper.points.length > 0 && warper.amount > 0 ? warper : null
  const wpts = wp ? wp.points : null
  const wamt = wp ? wp.amount : 0
  const hueShift = luts.hueShift
  const satMulByHue = luts.satMulByHue
  const lumaMulByHue = luts.lumaMulByHue
  const satMulByLuma = luts.satMulByLuma
  const satMulBySat = luts.satMulBySat
  const lumaMulBySat = luts.lumaMulBySat
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue
    const r = d[i] / 255
    const g = d[i + 1] / 255
    const b = d[i + 2] / 255
    let h: number
    let s: number
    let l: number
    ;[h, s, l] = rgbToHsl(r, g, b)
    if (wpts) {
      // k-nearest control points (k=4), inverse-distance interpolation
      let w0 = 0
      let w1 = 0
      let w2 = 0
      let w3 = 0
      let dh0 = 0
      let dh1 = 0
      let dh2 = 0
      let dh3 = 0
      let ds0 = 0
      let ds1 = 0
      let ds2 = 0
      let ds3 = 0
      for (const p of wpts) {
        const dh = hueDelta(h, p.hue) * 2 // hue distance counts double (circular axis)
        const ds = s - p.sat
        const dist = Math.sqrt(dh * dh + ds * ds) + 1e-4
        const w = 1 / (dist * dist * dist)
        const ddh = p.dh * w
        const dds = p.ds * w
        if (w >= w0) {
          w3 = w2; dh3 = dh2; ds3 = ds2
          w2 = w1; dh2 = dh1; ds2 = ds1
          w1 = w0; dh1 = dh0; ds1 = ds0
          w0 = w; dh0 = ddh; ds0 = dds
        } else if (w >= w1) {
          w3 = w2; dh3 = dh2; ds3 = ds2
          w2 = w1; dh2 = dh1; ds2 = ds1
          w1 = w; dh1 = ddh; ds1 = dds
        } else if (w >= w2) {
          w3 = w2; dh3 = dh2; ds3 = ds2
          w2 = w; dh2 = ddh; ds2 = dds
        } else if (w >= w3) {
          w3 = w; dh3 = ddh; ds3 = dds
        }
      }
      const wsum = w0 + w1 + w2 + w3
      if (wsum > 0) {
        h += ((dh0 + dh1 + dh2 + dh3) / wsum) * wamt
        s += ((ds0 + ds1 + ds2 + ds3) / wsum) * wamt
      }
    }
    const idxH = hueShift || satMulByHue || lumaMulByHue ? Math.min(255, Math.max(0, Math.round((((h % 1) + 1) % 1) * 255))) : 0
    const idxL = satMulByLuma || lumaMulByHue ? Math.min(255, Math.max(0, Math.round(l * 255))) : 0
    const idxS0 = satMulBySat || lumaMulBySat ? Math.min(255, Math.max(0, Math.round(Math.max(0, s) * 255))) : 0
    if (hueShift) h += hueShift[idxH]
    if (satMulByHue) s *= satMulByHue[idxH]
    if (satMulByLuma) s *= satMulByLuma[idxL]
    if (satMulBySat) s *= satMulBySat[idxS0]
    if (lumaMulByHue) l *= lumaMulByHue[idxH]
    if (lumaMulBySat) l *= lumaMulBySat[idxS0]
    if (s < 0) s = 0
    else if (s > 1) s = 1
    if (l < 0) l = 0
    else if (l > 1) l = 1
    hslToRgb(h, s, l, tmp, 0)
    d[i] = Math.round(tmp[0] * 255)
    d[i + 1] = Math.round(tmp[1] * 255)
    d[i + 2] = Math.round(tmp[2] * 255)
  }
}

/* ================= qualifier matte ================= */

/** Per-pixel qualifier weight 0..1 for the HSL mode. */
function hslWeight(q: ColorQualifier, h: number, s: number, l: number): number {
  if (!q.sample) return 0
  const [sr, sg, sb] = [q.sample.r / 255, q.sample.g / 255, q.sample.b / 255]
  const [sh, ss, sl] = rgbToHsl(sr, sg, sb)
  const soft = Math.max(0.001, q.soft)
  // hue circular distance with soft shoulder
  const hd = Math.abs(hueDelta(h, sh))
  const hw = Math.max(0.004, q.hueWidth)
  let wH = hd <= hw ? 1 : hd < hw + hw * soft * 2 ? 1 - (hd - hw) / (hw * soft * 2) : 0
  // saturation band
  const satSpan = Math.max(0.01, (q.satHigh - q.satLow) * soft)
  const wS =
    s >= q.satLow && s <= q.satHigh ? 1 : s < q.satLow && s > q.satLow - satSpan ? (s - (q.satLow - satSpan)) / satSpan : s > q.satHigh && s < q.satHigh + satSpan ? 1 - (s - q.satHigh) / satSpan : 0
  // luma band
  const lumSpan = Math.max(0.01, (q.lumHigh - q.lumLow) * soft)
  const wL =
    l >= q.lumLow && l <= q.lumHigh ? 1 : l < q.lumLow && l > q.lumLow - lumSpan ? (l - (q.lumLow - lumSpan)) / lumSpan : l > q.lumHigh && l < q.lumHigh + lumSpan ? 1 - (l - q.lumHigh) / lumSpan : 0
  return wH * Math.min(wS, wL)
}

/** Per-pixel qualifier weight for ALL modes (rgb / luma bands are axis-aligned). */
export function qualifierWeight(q: ColorQualifier, r: number, g: number, b: number): number {
  if (q.mode === 'hsl') {
    const [h, s, l] = rgbToHsl(r / 255, g / 255, b / 255)
    return hslWeight(q, h, s, l)
  }
  const soft = Math.max(1, q.soft * 90)
  if (q.mode === 'rgb') {
    const band = (v: number, lo: number, hi: number): number =>
      v >= lo && v <= hi ? 1 : v < lo && v > lo - soft ? (v - (lo - soft)) / soft : v > hi && v < hi + soft ? 1 - (v - hi) / soft : 0
    return band(r, q.rLo, q.rHi) * band(g, q.gLo, q.gHi) * band(b, q.bLo, q.bHi)
  }
  if (q.mode === 'luma') {
    const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
    const lo = q.lumLow
    const hi = q.lumHigh
    const span = Math.max(0.01, (hi - lo) * Math.max(0.05, q.soft))
    return l >= lo && l <= hi ? 1 : l < lo && l > lo - span ? (l - (lo - span)) / span : l > hi && l < hi + span ? 1 - (l - hi) / span : 0
  }
  // 3d — euclidean distance around the sample
  if (!q.sample) return 0
  const sr = q.sample.r
  const sg = q.sample.g
  const sb = q.sample.b
  const dist = Math.sqrt((r - sr) * (r - sr) + (g - sg) * (g - sg) + (b - sb) * (b - sb))
  const rad = Math.max(2, q.radius)
  const softD = Math.max(1, rad * q.soft)
  return dist <= rad ? 1 : dist < rad + softD ? 1 - (dist - rad) / softD : 0
}

/* ================= power window matte ================= */

let winCanvas: HTMLCanvasElement | null = null
let winCtx: CanvasRenderingContext2D | null = null
let winCacheKey = ''
let winCacheData: Float32Array | null = null

/** Rasterize a power window to a per-pixel 0..1 Float32 matte at fw×fh. */
export function windowMatte(win: ColorWindow, fw: number, fh: number, centerX?: number, centerY?: number): Float32Array {
  const cx = centerX ?? win.x
  const cy = centerY ?? win.y
  const key = [win.shape, cx.toFixed(4), cy.toFixed(4), win.w.toFixed(4), win.h.toFixed(4), win.rot.toFixed(1), win.feather.toFixed(3), win.gLow.toFixed(3), win.gHigh.toFixed(3), win.points ? win.points.length + ':' + win.points.map((p) => p.x.toFixed(2) + ',' + p.y.toFixed(2)).join(';') : '', fw, fh].join('|')
  if (key === winCacheKey && winCacheData) return winCacheData
  if (!winCanvas) {
    winCanvas = document.createElement('canvas')
    winCtx = winCanvas.getContext('2d', { willReadFrequently: true })
  }
  const ctx = winCtx
  const c = winCanvas!
  if (!ctx) return new Float32Array(fw * fh)
  if (c.width !== fw || c.height !== fh) {
    c.width = fw
    c.height = fh
  }
  ctx.clearRect(0, 0, fw, fh)
  ctx.save()
  ctx.translate(cx * fw, cy * fh)
  ctx.rotate((win.rot * Math.PI) / 180)
  const halfW = Math.max(2, win.w * fw)
  const halfH = Math.max(2, win.h * fh)
  ctx.fillStyle = '#fff'
  if (win.shape === 'circle') {
    ctx.beginPath()
    ctx.ellipse(0, 0, halfW, halfH, 0, 0, Math.PI * 2)
    ctx.fill()
  } else if (win.shape === 'linear') {
    // half-plane below a horizontal edge (rotatable) — skies and horizons
    ctx.beginPath()
    ctx.rect(-fw, 0, fw * 2, fh)
    ctx.fill()
  } else if (win.shape === 'gradient') {
    const g = ctx.createLinearGradient(0, -fh / 2, 0, fh / 2)
    const lo = Math.min(win.gLow, win.gHigh)
    const hi = Math.max(win.gLow, win.gHigh)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(Math.max(0.001, lo), 'rgba(255,255,255,1)')
    g.addColorStop(Math.min(0.999, hi), 'rgba(255,255,255,0)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.rect(-fw, -fh, fw * 2, fh * 2)
    ctx.fill()
    ctx.fillStyle = '#fff'
  } else {
    // polygon / curve — window-local points (−1..1 around center)
    const pts = (win.points && win.points.length >= 3 ? win.points : [
      { x: -0.6, y: -0.6 },
      { x: 0.6, y: -0.6 },
      { x: 0.6, y: 0.6 },
      { x: -0.6, y: 0.6 },
    ]).map((p) => ({ x: p.x * halfW, y: p.y * halfH }))
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    if (win.shape === 'curve' && pts.length >= 4) {
      // Catmull-Rom → bezier through every point, closed
      const n = pts.length
      for (let i = 0; i < n; i++) {
        const p0 = pts[(i - 1 + n) % n]
        const p1 = pts[i]
        const p2 = pts[(i + 1) % n]
        const p3 = pts[(i + 2) % n]
        const c1x = p1.x + (p2.x - p0.x) / 6
        const c1y = p1.y + (p2.y - p0.y) / 6
        const c2x = p2.x - (p3.x - p1.x) / 6
        const c2y = p2.y - (p3.y - p1.y) / 6
        ctx.bezierCurveTo(c1x, c1y, c2x, c2y, p2.x, p2.y)
      }
      ctx.closePath()
    } else {
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
      ctx.closePath()
    }
    ctx.fill()
  }
  ctx.restore()
  // feather — canvas blur on the shape alpha
  const featherPx = Math.round(win.feather * Math.max(4, Math.min(fw, fh) * 0.18))
  let data: Uint8ClampedArray
  if (featherPx >= 1) {
    const blurC = document.createElement('canvas')
    blurC.width = fw
    blurC.height = fh
    const bctx = blurC.getContext('2d', { willReadFrequently: true })!
    bctx.filter = `blur(${featherPx}px)`
    // slight overdraw so the blurred edge keeps full-strength interior
    bctx.drawImage(c, -featherPx * 1.5, -featherPx * 1.5, fw + featherPx * 3, fh + featherPx * 3)
    data = bctx.getImageData(0, 0, fw, fh).data
  } else {
    data = ctx.getImageData(0, 0, fw, fh).data
  }
  const out = new Float32Array(fw * fh)
  for (let p = 0, i = 3; p < out.length; p++, i += 4) out[p] = data[i] / 255
  winCacheKey = key
  winCacheData = out
  return out
}

/* ================= matte refinement (key palette) ================= */

/**
 * Key palette — refine a Float32 matte in place:
 * 1) denoise — 3×3 median blended by strength (kills speckle),
 * 2) blur — separable box blur (radius ∝ strength),
 * 3) soft — alpha gamma (0.4..2.5; <1 softens, >1 hardens).
 */
export function refineMatte(m: Float32Array, fw: number, fh: number, denoise: number, blur: number, soft: number): void {
  if (denoise > 0) {
    const src = m.slice()
    for (let y = 0; y < fh; y++) {
      const y0 = Math.max(0, y - 1)
      const y2 = Math.min(fh - 1, y + 1)
      for (let x = 0; x < fw; x++) {
        const x0 = Math.max(0, x - 1)
        const x2 = Math.min(fw - 1, x + 1)
        const v = [src[y0 * fw + x0], src[y0 * fw + x], src[y0 * fw + x2], src[y * fw + x0], src[y * fw + x], src[y * fw + x2], src[y2 * fw + x0], src[y2 * fw + x], src[y2 * fw + x2]]
        v.sort((a, b) => a - b)
        m[y * fw + x] = src[y * fw + x] + (v[4] - src[y * fw + x]) * denoise
      }
    }
  }
  if (blur > 0) {
    const r = Math.max(1, Math.round(blur * 5))
    const tmp = new Float32Array(m.length)
    // horizontal
    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        let sum = 0
        let n = 0
        for (let k = -r; k <= r; k++) {
          const xx = x + k
          if (xx < 0 || xx >= fw) continue
          sum += m[y * fw + xx]
          n++
        }
        tmp[y * fw + x] = sum / n
      }
    }
    // vertical
    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        let sum = 0
        let n = 0
        for (let k = -r; k <= r; k++) {
          const yy = y + k
          if (yy < 0 || yy >= fh) continue
          sum += tmp[yy * fw + x]
          n++
        }
        m[y * fw + x] = sum / n
      }
    }
  }
  if (soft > 0 && soft !== 1) {
    for (let i = 0; i < m.length; i++) {
      if (m[i] <= 0 || m[i] >= 1) continue
      m[i] = Math.pow(m[i], soft)
    }
  }
}

/* ================= magic mask (deterministic) ================= */

/**
 * Magic mask — deterministic seed-flood isolation (NO ML model, honestly
 * disclosed): BFS from the seed over a ≤320px downsample; a neighbor joins
 * when its color stays within the affinity radius of the RUNNING region
 * average AND the local luma gradient is below the edge barrier. Bilinearly
 * upsampled to fw×fh.
 */
export function magicMask(
  d: Uint8ClampedArray,
  fw: number,
  fh: number,
  seedX: number,
  seedY: number,
  tolerance: number
): Float32Array {
  const scale = Math.min(1, 320 / Math.max(fw, fh))
  const sw = Math.max(8, Math.round(fw * scale))
  const sh = Math.max(8, Math.round(fh * scale))
  const small = new Uint8ClampedArray(sw * sh * 4)
  for (let y = 0; y < sh; y++) {
    const sy = Math.min(fh - 1, Math.round((y / sh) * fh))
    for (let x = 0; x < sw; x++) {
      const sx = Math.min(fw - 1, Math.round((x / sw) * fw))
      const si = (sy * fw + sx) * 4
      const di = (y * sw + x) * 4
      small[di] = d[si]
      small[di + 1] = d[si + 1]
      small[di + 2] = d[si + 2]
      small[di + 3] = 255
    }
  }
  const sx = Math.min(sw - 1, Math.max(0, Math.round(seedX * sw)))
  const sy = Math.min(sh - 1, Math.max(0, Math.round(seedY * sh)))
  const runFlood = (tolPx: number, lumaJumpPx: number): Uint8Array => {
    // seed color = 3x3 patch average (a single hard pixel kills the flood)
    let pr = 0
    let pg = 0
    let pb = 0
    let pl = 0
    let pn = 0
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const xx = Math.min(sw - 1, Math.max(0, sx + ox))
        const yy = Math.min(sh - 1, Math.max(0, sy + oy))
        const i = (yy * sw + xx) * 4
        pr += small[i]
        pg += small[i + 1]
        pb += small[i + 2]
        pl += 0.2126 * small[i] + 0.7152 * small[i + 1] + 0.0722 * small[i + 2]
        pn++
      }
    }
    const seedR = pr / pn
    const seedG = pg / pn
    const seedB = pb / pn
    let avgR = seedR
    let avgG = seedG
    let avgB = seedB
    let avgL = pl / pn
    let count = pn
    const mask = new Uint8Array(sw * sh)
    mask[sy * sw + sx] = 1
    const stack: number[] = [sx, sy]
    let guard = sw * sh * 3
    while (stack.length > 0 && guard-- > 0) {
      const y = stack.pop() as number
      const x = stack.pop() as number
      for (let k = 0; k < 4; k++) {
        const nx = x + (k === 0 ? 1 : k === 1 ? -1 : 0)
        const ny = y + (k === 2 ? 1 : k === 3 ? -1 : 0)
        if (nx < 0 || ny < 0 || nx >= sw || ny >= sh) continue
        const ni = ny * sw + nx
        if (mask[ni]) continue
        const pi = ni * 4
        const dist = Math.sqrt(
          (small[pi] - avgR) * (small[pi] - avgR) + (small[pi + 1] - avgG) * (small[pi + 1] - avgG) + (small[pi + 2] - avgB) * (small[pi + 2] - avgB)
        )
        const lm = 0.2126 * small[pi] + 0.7152 * small[pi + 1] + 0.0722 * small[pi + 2]
        const lumaJump = Math.abs(lm - avgL)
        if (dist <= tolPx && lumaJump <= lumaJumpPx) {
          mask[ni] = 1
          avgR = (avgR * count + small[pi]) / (count + 1)
          avgG = (avgG * count + small[pi + 1]) / (count + 1)
          avgB = (avgB * count + small[pi + 2]) / (count + 1)
          avgL = (avgL * count + lm) / (count + 1)
          count++
          stack.push(x, y) // re-offer: the drifting average may admit earlier rejects
          stack.push(nx, ny)
        }
      }
    }
    return mask
  }
  const tol = 40 + tolerance * 150
  const maxLumaJump = 26 + tolerance * 70
  let mask = runFlood(tol, maxLumaJump)
  // retry once with a relaxed barrier when the seed landed on an edge and the
  // flood died immediately (all-or-nothing seeds are bad UX)
  let grown = 0
  for (let p3 = 0; p3 < mask.length; p3++) grown += mask[p3]
  if (grown < sw * sh * 0.004) mask = runFlood(tol * 1.45, maxLumaJump * 2.2)
  // upsample bilinearly
  const out = new Float32Array(fw * fh)
  for (let y = 0; y < fh; y++) {
    const fy = (y / fh) * (sh - 1)
    const y0 = Math.floor(fy)
    const y1 = Math.min(sh - 1, y0 + 1)
    const ty = fy - y0
    for (let x = 0; x < fw; x++) {
      const fx = (x / fw) * (sw - 1)
      const x0 = Math.floor(fx)
      const x1 = Math.min(sw - 1, x0 + 1)
      const tx = fx - x0
      const a = mask[y0 * sw + x0]
      const b = mask[y0 * sw + x1]
      const c = mask[y1 * sw + x0]
      const e = mask[y1 * sw + x1]
      out[y * fw + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + e * tx) * ty
    }
  }
  return out
}

/* ================= secondary grade ================= */

export const DEFAULT_SECONDARY_GRADE: ColorSecondaryGrade = {
  offset: { r: 0, g: 0, b: 0 },
  sat: 1,
  exposure: 0,
  contrast: 1,
}

/** Neutral secondary spec (used when a clip gains the feature). */
export function newColorSecondary(): ColorSecondary {
  return {
    enabled: true,
    strength: 1,
    matteSource: 'qualifier',
    qualifier: {
      mode: 'hsl',
      sample: null,
      hueWidth: 0.08,
      satLow: 0,
      satHigh: 1,
      lumLow: 0,
      lumHigh: 1,
      soft: 0.35,
      invert: false,
      rLo: 0,
      rHi: 255,
      gLo: 0,
      gHi: 255,
      bLo: 0,
      bHi: 255,
      radius: 90,
    },
    magicTolerance: 0.5,
    window: {
      shape: 'circle',
      x: 0.5,
      y: 0.5,
      w: 0.3,
      h: 0.3,
      rot: 0,
      feather: 0.35,
      gLow: 0.2,
      gHigh: 0.8,
    },
    windowOn: false,
    followTrack: false,
    tracker: { enabled: false, seedX: 0.5, seedY: 0.5 },
    grade: { offset: { r: 0, g: 0, b: 0 }, sat: 1, exposure: 0, contrast: 1 },
    matteSoft: 1,
    matteDenoise: 0,
    matteBlur: 0,
    showMatte: false,
  }
}

/**
 * Apply the secondary correction inside the matte. matte = null → full frame
 * (qualifier-only weight already folded in by the caller when provided).
 * Weighted blend keeps unmasked pixels untouched.
 */
export function applySecondaryGrade(
  d: Uint8ClampedArray,
  matte: Float32Array,
  grade: ColorSecondaryGrade,
  strength: number
): void {
  const amt = Math.max(0, Math.min(1, strength))
  if (amt <= 0) return
  const off = grade.offset
  const hasOffset = off.r !== 0 || off.g !== 0 || off.b !== 0
  if (!hasOffset && grade.sat === 1 && grade.exposure === 0 && grade.contrast === 1) return
  const pivot = 0.5
  for (let i = 0; i < d.length; i += 4) {
    const w = matte[i >> 2] * amt
    if (w <= 0.002) continue
    let r = d[i] / 255
    let g = d[i + 1] / 255
    let b = d[i + 2] / 255
    if (grade.exposure !== 0) {
      const f = Math.pow(2, grade.exposure * w)
      r *= f
      g *= f
      b *= f
    }
    if (grade.contrast !== 1) {
      const c = 1 + (grade.contrast - 1) * w
      r = pivot + (r - pivot) * c
      g = pivot + (g - pivot) * c
      b = pivot + (b - pivot) * c
    }
    if (grade.sat !== 1) {
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
      const satF = 1 + (grade.sat - 1) * w
      r = l + (r - l) * satF
      g = l + (g - l) * satF
      b = l + (b - l) * satF
    }
    if (hasOffset) {
      r += off.r * 0.35 * w
      g += off.g * 0.35 * w
      b += off.b * 0.35 * w
    }
    d[i] = Math.round(Math.max(0, Math.min(255, r * 255)))
    d[i + 1] = Math.round(Math.max(0, Math.min(255, g * 255)))
    d[i + 2] = Math.round(Math.max(0, Math.min(255, b * 255)))
  }
}

/* ================= color match ================= */

/** Per-channel mean/std over non-transparent pixels. */
export function frameStats(px: Uint8ClampedArray): { mean: [number, number, number]; std: [number, number, number] } {
  let n = 0
  let sr = 0
  let sg = 0
  let sb = 0
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) continue
    sr += px[i]
    sg += px[i + 1]
    sb += px[i + 2]
    n++
  }
  if (n === 0) return { mean: [128, 128, 128], std: [48, 48, 48] }
  const mean: [number, number, number] = [sr / n, sg / n, sb / n]
  let vr = 0
  let vg = 0
  let vb = 0
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) continue
    const dr = px[i] - mean[0]
    const dg = px[i + 1] - mean[1]
    const db = px[i + 2] - mean[2]
    vr += dr * dr
    vg += dg * dg
    vb += db * db
  }
  return { mean, std: [Math.sqrt(vr / n), Math.sqrt(vg / n), Math.sqrt(vb / n)] }
}

/** Reinhard-style statistical transfer toward the reference, mixed by strength. */
export function applyColorMatch(d: Uint8ClampedArray, m: ColorMatchData): void {
  const t = Math.max(0, Math.min(1, m.strength))
  if (t <= 0) return
  for (let c = 0; c < 3; c++) m.srcStd[c] = Math.max(8, m.srcStd[c])
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue
    for (let c = 0; c < 3; c++) {
      const v = d[i + c]
      const outv = m.refMean[c] + ((v - m.srcMean[c]) * m.refStd[c]) / m.srcStd[c]
      d[i + c] = Math.round(Math.max(0, Math.min(255, v + (outv - v) * t)))
    }
  }
}

/* ================= output-stage ops ================= */

const srgbToLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
const linearToSrgb = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)

/** Fitted ACES tone transform (Stephen Hill's fit) applied per channel. */
export function applyAcesTonemap(d: Uint8ClampedArray): void {
  const aces = (x: number): number => {
    const a = 2.51
    const b = 0.03
    const c = 2.43
    const dd = 0.59
    const e = 0.14
    return Math.max(0, Math.min(1, (x * (a * x + b)) / (x * (c * x + dd) + e)))
  }
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue
    for (let c = 0; c < 3; c++) {
      const lin = srgbToLinear(d[i + c] / 255)
      // input gain mimics the ACES exposure stage around mid grey
      d[i + c] = Math.round(linearToSrgb(aces(lin * 1.15)) * 255)
    }
  }
}

/**
 * Broadcast-safe limiter: hard clamp toward the legal 16..235 window with
 * chroma pull — clipped channels are pulled back toward luma before the
 * final clamp, so saturated colors desaturate instead of tearing.
 * level 0..1 (1 = strict SMPTE legal range).
 */
export function applyBroadcastSafe(d: Uint8ClampedArray, level: number): void {
  const t = Math.max(0.05, Math.min(1, level))
  const lo = 16 * t
  const hi = 255 - (255 - 235) * t
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue
    const y = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
    for (let c = 0; c < 3; c++) {
      let v = d[i + c]
      if (v < lo || v > hi) {
        // pull toward luma (desaturate) so the channel lands inside legally
        const pulled = y + (v - y) * 0.82
        v = Math.max(lo, Math.min(hi, pulled))
        d[i + c] = Math.round(v)
      }
    }
  }
}

/* ================= color space transform (CST) ================= */

export type GamutId = 'rec709' | 'rec2020' | 'p3-dci'
export type GammaId = 'srgb' | 'gamma22' | 'gamma24' | 'linear'

/** Wide-gamut → Rec.709 linear matrices (row-major 3×3). */
const GAMUT_TO_709: Record<GamutId, number[]> = {
  rec709: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  rec2020: [1.6605, -0.5876, -0.0728, -0.1246, 1.1329, -0.0083, -0.0182, -0.1006, 1.1187],
  'p3-dci': [1.2249, -0.2247, -0.0002, -0.0420, 1.0419, 0.0001, -0.0197, -0.0786, 1.0983],
}

/** Rec.709 → target gamut linear matrices. */
const GAMUT_FROM_709: Record<GamutId, number[]> = {
  rec709: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  rec2020: [0.6274, 0.3293, 0.0433, 0.0690, 0.9195, 0.0115, 0.0164, 0.0880, 0.8956],
  'p3-dci': [0.8225, 0.1774, 0.0001, 0.0332, 0.9669, -0.0001, 0.0171, 0.0725, 0.9104],
}

const GAMMA_TO_LINEAR: Record<GammaId, (v: number) => number> = {
  srgb: srgbToLinear,
  gamma22: (v) => Math.pow(Math.max(0, v), 2.2),
  gamma24: (v) => Math.pow(Math.max(0, v), 2.4),
  linear: (v) => v,
}

const LINEAR_TO_GAMMA: Record<GammaId, (v: number) => number> = {
  srgb: linearToSrgb,
  gamma22: (v) => Math.pow(Math.max(0, v), 1 / 2.2),
  gamma24: (v) => Math.pow(Math.max(0, v), 1 / 2.4),
  linear: (v) => v,
}

/** Apply a gamut+gamma color space transform in place. */
export function applyCst(d: Uint8ClampedArray, inG: GamutId, inGa: GammaId, outG: GamutId, outGa: GammaId): void {
  const to709 = GAMUT_TO_709[inG]
  const from709 = GAMUT_FROM_709[outG]
  const dec = GAMMA_TO_LINEAR[inGa]
  const enc = LINEAR_TO_GAMMA[outGa]
  const sameGamut = inG === outG
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue
    let lin0 = dec(d[i] / 255)
    let lin1 = dec(d[i + 1] / 255)
    let lin2 = dec(d[i + 2] / 255)
    if (!sameGamut) {
      // in gamut → 709 linear
      const r709 = to709[0] * lin0 + to709[1] * lin1 + to709[2] * lin2
      const g709 = to709[3] * lin0 + to709[4] * lin1 + to709[5] * lin2
      const b709 = to709[6] * lin0 + to709[7] * lin1 + to709[8] * lin2
      // 709 linear → out gamut
      lin0 = from709[0] * r709 + from709[1] * g709 + from709[2] * b709
      lin1 = from709[3] * r709 + from709[4] * g709 + from709[5] * b709
      lin2 = from709[6] * r709 + from709[7] * g709 + from709[8] * b709
    }
    d[i] = Math.round(Math.max(0, Math.min(1, enc(lin0))) * 255)
    d[i + 1] = Math.round(Math.max(0, Math.min(1, enc(lin1))) * 255)
    d[i + 2] = Math.round(Math.max(0, Math.min(1, enc(lin2))) * 255)
  }
}

/* ================= 3D LUT creator ================= */

/* bakeGradeToCube lives in utils.ts (beside applyPixelEffects) to avoid a
 * circular import — the engine calls it with the clip's own ColorGrade. */

/* ================= SMPTE color bars ================= */

/** Classic SMPTE EG 1-1990 bars (75% amplitude) as a data URL. */
export function smpteBarsDataUrl(w = 640, h = 360): string {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  const top = [
    ['#c0c0c0', 5],
    ['#c0c000', 1],
    ['#00c0c0', 1],
    ['#00c000', 1],
    ['#c000c0', 1],
    ['#c00000', 1],
    ['#0000c0', 1],
  ] as Array<[string, number]>
  const total = top.reduce((a, b) => a + b[1], 0)
  let x = 0
  for (const [color, weight] of top) {
    const bw = (weight / total) * w
    ctx.fillStyle = color
    ctx.fillRect(x, 0, bw + 1, h * 0.62)
    x += bw
  }
  // reversal strip
  const rev = ['#0000c0', '#131313', '#c000c0', '#131313', '#00c0c0', '#131313', '#c0c0c0']
  for (let i = 0; i < rev.length; i++) {
    ctx.fillStyle = rev[i]
    ctx.fillRect((i / rev.length) * w, h * 0.62, w / rev.length + 1, h * 0.09)
  }
  // bottom pluge + cast chips
  ctx.fillStyle = '#080808'
  ctx.fillRect(0, h * 0.71, w, h * 0.29)
  const pluge = ['#0a0a0a', '#0d0d0d', '#111111']
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = pluge[i]
    ctx.fillRect(w * 0.05 + i * w * 0.045, h * 0.74, w * 0.042, h * 0.22)
  }
  ctx.fillStyle = '#131313'
  ctx.fillRect(w * 0.72, h * 0.74, w * 0.28, h * 0.22)
  ctx.fillStyle = '#000000'
  ctx.fillRect(w * 0.77, h * 0.74, w * 0.04, h * 0.22)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(w * 0.83, h * 0.74, w * 0.04, h * 0.22)
  ctx.fillStyle = '#2a0a0a'
  ctx.fillRect(w * 0.89, h * 0.74, w * 0.04, h * 0.22)
  return c.toDataURL('image/png')
}

/* ================= motion tracker (color) ================= */

export interface TrackerRuntime {
  x: number
  y: number
  /** re-seed origin (normalized) — used when the playhead jumps back */
  px0: number
  py0: number
  patch: Uint8ClampedArray | null
  t: number
  patchSize: number
}

/**
 * One tracker step: SAD search of the stored patch around the last position
 * (± 26 px at fx resolution). Re-seeds the patch when the playhead jumped
 * backward (non-sequential navigation) or the patch went stale.
 */
export function trackStep(rt: TrackerRuntime, d: Uint8ClampedArray, fw: number, fh: number, t: number): { x: number; y: number } {
  const ps = rt.patchSize
  // sequential check — jump back (scrub) re-seeds from the clip's seed point
  if (rt.patch === null || t < rt.t - 0.06) {
    rt.x = rt.px0
    rt.y = rt.py0
    rt.patch = grabPatch(d, fw, fh, rt.x, rt.y, ps)
    rt.t = t
    return { x: rt.x, y: rt.y }
  }
  const search = 26
  let bestX = rt.x
  let bestY = rt.y
  let bestSad = Number.MAX_VALUE
  const cx = Math.round(rt.x * fw)
  const cy = Math.round(rt.y * fh)
  const step = 2
  for (let oy = -search; oy <= search; oy += step) {
    const ny = cy + oy
    if (ny < ps || ny >= fh - ps) continue
    for (let ox = -search; ox <= search; ox += step) {
      const nx = cx + ox
      if (nx < ps || nx >= fw - ps) continue
      let sad = 0
      for (let py = -ps; py <= ps; py += 2) {
        const rowR = (ny + py) * fw
        const rowP = (cy + py) * fw
        for (let px = -ps; px <= ps; px += 2) {
          const i = (rowR + nx + px) * 4
          const j = (rowP + cx + px) * 4
          sad += Math.abs(d[i] - rt.patch![j]) + Math.abs(d[i + 1] - rt.patch![j + 1])
        }
        if (sad >= bestSad) break
      }
      if (sad < bestSad) {
        bestSad = sad
        bestX = nx
        bestY = ny
      }
    }
  }
  rt.x = bestX / fw
  rt.y = bestY / fh
  rt.t = t
  // slow patch refresh keeps up with slow appearance changes
  if (bestSad > ps * ps * 3) rt.patch = grabPatch(d, fw, fh, rt.x, rt.y, ps)
  return { x: rt.x, y: rt.y }
}

function grabPatch(d: Uint8ClampedArray, fw: number, fh: number, nx: number, ny: number, ps: number): Uint8ClampedArray {
  const cx = Math.round(nx * fw)
  const cy = Math.round(ny * fh)
  const size = 2 * ps + 1
  const patch = new Uint8ClampedArray(size * size * 4)
  for (let py = -ps; py <= ps; py++) {
    for (let px = -ps; px <= ps; px++) {
      const sx = cx + px
      const sy = cy + py
      const di = ((py + ps) * size + (px + ps)) * 4
      if (sx < 0 || sy < 0 || sx >= fw || sy >= fh) continue
      const si = (sy * fw + sx) * 4
      patch[di] = d[si]
      patch[di + 1] = d[si + 1]
      patch[di + 2] = d[si + 2]
      patch[di + 3] = 255
    }
  }
  return patch
}

// re-seed origin is part of the interface (px0/py0) — set by the engine
