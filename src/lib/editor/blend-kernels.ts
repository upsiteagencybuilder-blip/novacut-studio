/**
 * NovaCut Studio — pixel-kernel blend modes (post-v1.1.0 batch 3).
 *
 * Ten blend modes the canvas 2D globalCompositeOperation (and CSS
 * mix-blend-mode) do NOT implement, computed here per pixel with pure
 * deterministic math — same contract as vision-kernels.ts: no Math.random,
 * no time dependence; identical inputs always produce identical pixels.
 *
 * Engine contract: `backdrop` is the composited canvas as it stands BEFORE the
 * blended clip draws (snapshot), `layer` is the clip drawn ALONE into a
 * scratch canvas at the same transform. applyCustomBlend mixes the two with
 * the standard "over" weighting so the kernel behaves exactly like a native
 * composite op:
 *
 *   out = B * (1 - aL) + kernel(B, L) * aL
 *
 * Transparent layer pixels never touch the scene; partial alpha interpolates
 * toward the kernel. All channels are 0..1 normalized inside the kernels.
 */

import type { BlendMode } from './types'

/** Blend modes routed through this kernel module instead of canvas composite ops */
export const CUSTOM_BLEND_MODES: readonly BlendMode[] = [
  'dissolve',
  'linear-burn',
  'darker-color',
  'lighter-color',
  'vivid-light',
  'linear-light',
  'pin-light',
  'hard-mix',
  'subtract',
  'divide',
]

export function isCustomBlendMode(m?: BlendMode | null): boolean {
  return !!m && (CUSTOM_BLEND_MODES as readonly string[]).indexOf(m) >= 0
}

/* ---------------- per-channel kernels (0..1) ---------------- */

function linearBurn(b: number, l: number): number {
  return Math.max(0, b + l - 1)
}

function colorBurn(b: number, l: number): number {
  if (l <= 0) return 0
  if (l >= 1) return 1
  return Math.max(0, 1 - (1 - b) / l)
}

function colorDodge(b: number, l: number): number {
  if (l >= 1) return 1
  if (l <= 0) return b
  return Math.min(1, b / (1 - l))
}

function vividLight(b: number, l: number): number {
  return l < 0.5 ? colorBurn(b, Math.min(1, 2 * l)) : colorDodge(b, Math.min(1, 2 * (1 - l)))
}

function linearLight(b: number, l: number): number {
  return l < 0.5 ? linearBurn(b, Math.min(1, 2 * l)) : Math.min(1, b + 2 * (l - 0.5))
}

function pinLight(b: number, l: number): number {
  return l < 0.5 ? Math.min(b, Math.min(1, 2 * l)) : Math.max(b, Math.min(1, 2 * (l - 0.5)))
}

function hardMix(b: number, l: number): number {
  return vividLight(b, l) < 0.5 ? 0 : 1
}

/* ---------------- dissolve hash ---------------- */

/** Deterministic 0..1 hash of an integer (xorshift-mul finalizer) */
function hash01(x: number): number {
  let h = x | 0
  h = (h ^ 61) ^ (h >>> 16)
  h = (h + (h << 3)) | 0
  h = h ^ (h >>> 4)
  h = Math.imul(h, 0x27d4eb2d)
  h = h ^ (h >>> 15)
  return (h >>> 0) / 4294967296
}

/* ---------------- whole-frame kernel ---------------- */

/**
 * Composite `layer` over `backdrop` with the named pixel kernel, in place on
 * `backdrop` (mutates its data array and returns it) so the caller can
 * putImageData the result directly. Both ImageData must share dimensions.
 */
export function applyCustomBlend(backdrop: ImageData, layer: ImageData, mode: BlendMode): ImageData {
  const B = backdrop.data
  const L = layer.data
  const n = Math.min(B.length, L.length)

  // Dissolve: deterministic per-pixel dither — keep the layer pixel where the
  // hash falls under its alpha, keep the backdrop elsewhere (at full opacity
  // every pixel swaps; the dither only shows at partial alpha, like PS).
  if (mode === 'dissolve') {
    for (let i = 0; i < n; i += 4) {
      const aL = L[i + 3] / 255
      if (aL >= 1 || hash01(i) < aL) {
        B[i] = L[i]
        B[i + 1] = L[i + 1]
        B[i + 2] = L[i + 2]
        B[i + 3] = Math.min(255, B[i + 3] + L[i + 3])
      }
    }
    return backdrop
  }

  for (let i = 0; i < n; i += 4) {
    const aL = L[i + 3] / 255
    if (aL <= 0) continue
    const lr = L[i] / 255
    const lg = L[i + 1] / 255
    const lb = L[i + 2] / 255
    const br = B[i] / 255
    const bg = B[i + 1] / 255
    const bb = B[i + 2] / 255
    let kr: number
    let kg: number
    let kb: number
    switch (mode) {
      case 'linear-burn':
        kr = linearBurn(br, lr)
        kg = linearBurn(bg, lg)
        kb = linearBurn(bb, lb)
        break
      case 'darker-color': {
        // whole-pixel pick (not per-channel): keep the darker COLOR
        if (lr + lg + lb < br + bg + bb) {
          kr = lr
          kg = lg
          kb = lb
        } else {
          kr = br
          kg = bg
          kb = bb
        }
        break
      }
      case 'lighter-color': {
        if (lr + lg + lb > br + bg + bb) {
          kr = lr
          kg = lg
          kb = lb
        } else {
          kr = br
          kg = bg
          kb = bb
        }
        break
      }
      case 'vivid-light':
        kr = vividLight(br, lr)
        kg = vividLight(bg, lg)
        kb = vividLight(bb, lb)
        break
      case 'linear-light':
        kr = linearLight(br, lr)
        kg = linearLight(bg, lg)
        kb = linearLight(bb, lb)
        break
      case 'pin-light':
        kr = pinLight(br, lr)
        kg = pinLight(bg, lg)
        kb = pinLight(bb, lb)
        break
      case 'hard-mix':
        kr = hardMix(br, lr)
        kg = hardMix(bg, lg)
        kb = hardMix(bb, lb)
        break
      case 'subtract':
        kr = Math.max(0, br - lr)
        kg = Math.max(0, bg - lg)
        kb = Math.max(0, bb - lb)
        break
      case 'divide':
        kr = lr <= 0 ? 1 : Math.min(1, br / lr)
        kg = lg <= 0 ? 1 : Math.min(1, bg / lg)
        kb = lb <= 0 ? 1 : Math.min(1, bb / lb)
        break
      default:
        kr = br
        kg = bg
        kb = bb
    }
    // over-weighting: backdrop × (1 − aL) + kernel × aL (backdrop is opaque in
    // the engine's visual pass, so out alpha = 255; guard anyway)
    const keep = 1 - aL
    B[i] = Math.round(B[i] * keep + kr * 255 * aL)
    B[i + 1] = Math.round(B[i + 1] * keep + kg * 255 * aL)
    B[i + 2] = Math.round(B[i + 2] * keep + kb * 255 * aL)
    B[i + 3] = Math.min(255, Math.round(B[i + 3] + L[i + 3] * (1 - B[i + 3] / 255)))
  }
  return backdrop
}

/* ---------------- flat-color helper (swatches) ---------------- */

function hex01(hex: string): [number, number, number] {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex.trim())
  if (!m) return [0, 0, 0]
  return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255]
}

/**
 * Kernel result of two flat colors at full layer alpha → css `rgb()` string.
 * Used by the blend gallery swatches; the dissolve swatch renders its dither
 * on a tiny canvas instead (at full alpha dissolve equals Normal).
 */
export function blendFlatColor(baseHex: string, topHex: string, mode: BlendMode): string {
  const [br, bg, bb] = hex01(baseHex)
  const [lr, lg, lb] = hex01(topHex)
  let r: number
  let g: number
  let b: number
  switch (mode) {
    case 'linear-burn':
      r = linearBurn(br, lr)
      g = linearBurn(bg, lg)
      b = linearBurn(bb, lb)
      break
    case 'darker-color':
      if (lr + lg + lb < br + bg + bb) {
        r = lr
        g = lg
        b = lb
      } else {
        r = br
        g = bg
        b = bb
      }
      break
    case 'lighter-color':
      if (lr + lg + lb > br + bg + bb) {
        r = lr
        g = lg
        b = lb
      } else {
        r = br
        g = bg
        b = bb
      }
      break
    case 'vivid-light':
      r = vividLight(br, lr)
      g = vividLight(bg, lg)
      b = vividLight(bb, lb)
      break
    case 'linear-light':
      r = linearLight(br, lr)
      g = linearLight(bg, lg)
      b = linearLight(bb, lb)
      break
    case 'pin-light':
      r = pinLight(br, lr)
      g = pinLight(bg, lg)
      b = pinLight(bb, lb)
      break
    case 'hard-mix':
      r = hardMix(br, lr)
      g = hardMix(bg, lg)
      b = hardMix(bb, lb)
      break
    case 'subtract':
      r = Math.max(0, br - lr)
      g = Math.max(0, bg - lg)
      b = Math.max(0, bb - lb)
      break
    case 'divide':
      r = lr <= 0 ? 1 : Math.min(1, br / lr)
      g = lg <= 0 ? 1 : Math.min(1, bg / lg)
      b = lb <= 0 ? 1 : Math.min(1, bb / lb)
      break
    case 'dissolve':
    default:
      r = lr
      g = lg
      b = lb
  }
  const to255 = (v: number) => Math.round(v * 255)
  return `rgb(${to255(r)},${to255(g)},${to255(b)})`
}
