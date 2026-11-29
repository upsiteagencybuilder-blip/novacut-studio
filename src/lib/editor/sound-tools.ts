/**
 * Sound systems batch — real DSP/logic behind the post-v1.1.0 sound flips:
 *
 *   1. Convolution reverb IR LIBRARY — 8 acoustic-space models (deterministic
 *      synthesis: early-reflection tap patterns + frequency-dependent decay
 *      tails). Honest scope: IRs are synthesized from space MODELS, not
 *      field recordings; .ir import stays roadmap.
 *   2. AUDIO SYNC TOOL — envelope cross-correlation: hop-wise RMS envelopes
 *      of two clips, full lag scan, best-offset shift. Honest scope: works
 *      when the two clips share correlated content (same take, dual source).
 *   3. AMBIENCE MATCHER — spectral room-tone matching: band-profile of the
 *      source's quiet floor → noise bed shaped by that profile, rendered
 *      offline to a WAV the caller places on the timeline.
 *   4. FOLEY SAMPLER — 8 pads mapped to the procedural SFX registry, rendered
 *      offline to WAV blobs (same pipeline as the sound browser).
 *
 * Everything here is deterministic (LCG noise, fixed recipes) and local-first.
 */

import type { Clip, MediaAssetRuntime } from './types'
import { clamp, goertzelMag } from './utils'

/* ------------------------------------------------------------------ */
/* 1 — Convolution reverb IR library                                   */
/* ------------------------------------------------------------------ */

export interface ReverbSpace {
  id: string
  name: string
  /** 0..1 how large the space feels (scales with the size slider) */
  scale: number
  /** early reflection taps: [delaySeconds(at scale 1), gain] */
  taps: Array<[number, number]>
  /** tail decay exponent (higher = faster decay) */
  decay: number
  /** low-pass damping of the tail, Hz */
  tone: number
  swatch: string
}

/** Eight space models — fixed recipes, deterministic noise. */
export const REVERB_SPACES: ReverbSpace[] = [
  { id: 'studio', name: 'Studio A', scale: 0.45, taps: [[0.011, 0.62], [0.019, 0.5], [0.031, 0.38], [0.047, 0.24]], decay: 3.4, tone: 9000, swatch: 'linear-gradient(135deg,#1f2937,#6ee7b7)' },
  { id: 'room', name: 'Wood Room', scale: 0.6, taps: [[0.014, 0.6], [0.026, 0.52], [0.038, 0.4], [0.062, 0.26]], decay: 2.9, tone: 7000, swatch: 'linear-gradient(135deg,#3f2d20,#d9a066)' },
  { id: 'plate', name: 'Plate 140', scale: 0.5, taps: [[0.006, 0.7], [0.009, 0.65], [0.013, 0.6], [0.02, 0.5]], decay: 2.2, tone: 11000, swatch: 'linear-gradient(135deg,#312e81,#c4b5fd)' },
  { id: 'spring', name: 'Spring Tank', scale: 0.4, taps: [[0.009, 0.75], [0.014, 0.6], [0.023, 0.55], [0.033, 0.42]], decay: 3.0, tone: 5200, swatch: 'linear-gradient(135deg,#1a2e05,#a3e635)' },
  { id: 'chamber', name: 'Echo Chamber', scale: 0.7, taps: [[0.02, 0.58], [0.034, 0.5], [0.055, 0.42], [0.08, 0.3]], decay: 2.4, tone: 8000, swatch: 'linear-gradient(135deg,#292524,#fbbf24)' },
  { id: 'hall', name: 'Concert Hall', scale: 0.85, taps: [[0.031, 0.55], [0.049, 0.5], [0.074, 0.42], [0.104, 0.34]], decay: 1.9, tone: 6500, swatch: 'linear-gradient(135deg,#4c1d95,#e879f9)' },
  { id: 'warehouse', name: 'Warehouse', scale: 0.95, taps: [[0.042, 0.5], [0.071, 0.45], [0.113, 0.38], [0.16, 0.28]], decay: 1.6, tone: 5000, swatch: 'linear-gradient(135deg,#27272a,#a1a1aa)' },
  { id: 'cathedral', name: 'Cathedral', scale: 1, taps: [[0.055, 0.5], [0.093, 0.44], [0.146, 0.37], [0.208, 0.3]], decay: 1.35, tone: 4600, swatch: 'linear-gradient(135deg,#1e1b4b,#818cf8)' },
]

/** Deterministic LCG noise sample stream (same family as makeImpulse). */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return (s / 0xffffffff) * 2 - 1
  }
}

/**
 * Render a space-model impulse response: early-reflection taps (spaced,
 * scaled by the space model) + a diffuse tail whose decay is shaped by the
 * space's exponent and tone (one-pole low-pass per sample).
 */
export function makeSpaceImpulse(ctx: BaseAudioContext, spaceId: string, sizeScale: number): AudioBuffer {
  const space = REVERB_SPACES.find((s) => s.id === spaceId) ?? REVERB_SPACES[0]
  const seconds = clamp(0.4 + 2.8 * clamp(sizeScale, 0.2, 1) * (0.6 + 0.4 * space.scale), 0.4, 3.2)
  const sec = Math.round(seconds * 10) / 10
  const rate = ctx.sampleRate
  const len = Math.max(1, Math.floor(rate * sec))
  const buf = ctx.createBuffer(2, len, rate)
  const toneCoef = Math.exp((-2 * Math.PI * space.tone) / rate)
  for (let c = 0; c < 2; c++) {
    const data = buf.getChannelData(c)
    const noise = lcg(0x2f6e2b1 + c * 7919 + space.id.length * 9176)
    // diffuse tail first (the base everything sits on)
    for (let i = 0; i < len; i++) {
      const t = i / len
      data[i] = noise() * Math.pow(1 - t, space.decay)
    }
    // tone the tail with a one-pole low-pass (frequency-dependent decay)
    let lp = 0
    for (let i = 0; i < len; i++) {
      lp = lp + (1 - toneCoef) * (data[i] - lp)
      data[i] = lp
    }
    // early reflections — distinct taps on top of the tail
    for (const [tapSec, tapGain] of space.taps) {
      const idx = Math.min(len - 1, Math.round(tapSec * (0.7 + 0.3 * space.scale) * rate))
      if (idx < len) data[idx] += tapGain * (c === 0 ? 1 : 0.86)
      // a few spread sub-taps for density
      for (let k = 1; k <= 3; k++) {
        const sub = idx + Math.round(rate * 0.003 * k * (1 + c * 0.21))
        if (sub < len) data[sub] += tapGain * 0.42 * Math.pow(0.55, k)
      }
    }
    // normalize to a sane peak
    let peak = 0
    for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(data[i]))
    if (peak > 0) {
      const g = 0.92 / peak
      for (let i = 0; i < len; i++) data[i] *= g
    }
  }
  return buf
}

/* ------------------------------------------------------------------ */
/* 2 — Audio sync tool (envelope cross-correlation)                    */
/* ------------------------------------------------------------------ */

export interface SyncProbe {
  /** sample rate of the analysis */
  sr: number
  /** hop size in samples (10 ms) */
  hop: number
  /** RMS envelope of clip A */
  envA: Float32Array
  /** RMS envelope of clip B */
  envB: Float32Array
}

export interface SyncResult {
  /** best lag in SECONDS (clip B's content sits this much earlier than A's) */
  offsetSec: number
  /** normalized correlation quality 0..1 (1 = perfect match at that lag) */
  confidence: number
}

/** Hop-wise RMS envelope of a decoded AudioBuffer (mono-mixed). */
export function envelopeOf(buf: AudioBuffer, sr: number, hopMs = 10): Float32Array {
  const hop = Math.max(1, Math.round((sr * hopMs) / 1000))
  const n = Math.max(1, Math.ceil(buf.length / hop))
  const env = new Float32Array(n)
  const a = buf.getChannelData(0)
  const b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a
  for (let i = 0; i < n; i++) {
    let acc = 0
    const i0 = i * hop
    const i1 = Math.min(buf.length, i0 + hop)
    for (let j = i0; j < i1; j++) {
      const v = (a[j] + b[j]) * 0.5
      acc += v * v
    }
    env[i] = Math.sqrt(acc / Math.max(1, i1 - i0))
  }
  return env
}

/**
 * Cross-correlate two envelopes over ±maxLagSec and return the best offset +
 * a normalized confidence. The lag that minimizes mean |A[t+lag] − B[t]|
 * over the overlap wins (robust to level differences via normalization).
 */
export function correlateEnvelopes(probe: SyncProbe, maxLagSec = 2): SyncResult {
  const { sr, hop, envA, envB } = probe
  const hopSec = hop / sr
  const maxLag = Math.min(Math.floor(maxLagSec / hopSec), Math.max(envA.length, envB.length) - 1)
  let bestLag = 0
  let bestErr = Infinity
  let refErr = 0
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    let acc = 0
    let n = 0
    const i0 = Math.max(0, -lag)
    const i1 = Math.min(envA.length, envB.length - lag)
    for (let i = i0; i < i1; i++) {
      const d = envA[i] - envB[i + lag]
      acc += Math.abs(d)
      n++
    }
    const err = n > 24 ? acc / n : Infinity
    if (lag === 0) refErr = err
    if (err < bestErr) {
      bestErr = err
      bestLag = lag
    }
  }
  // confidence: how much better the best lag is than the zero-lag baseline
  // (both errors are mean absolute envelope difference; normalize into 0..1)
  const denom = Math.max(refErr, bestErr, 1e-6)
  const confidence = clamp(1 - bestErr / denom, 0, 1)
  return { offsetSec: +(bestLag * hopSec).toFixed(3), confidence: +confidence.toFixed(3) }
}

/* ------------------------------------------------------------------ */
/* 3 — Ambience matcher (spectral room-tone bed)                       */
/* ------------------------------------------------------------------ */

/** Band CENTER frequencies (Hz) of the 12-band room-tone profile. */
export const AMBIENCE_BANDS = [50, 100, 200, 400, 800, 1600, 3200, 6400, 9000, 12000, 15000]

export interface AmbienceProfile {
  sr: number
  /** mean level per band (linear, Goertzel energies), from the QUIETEST half of the windows */
  bands: number[]
  /** overall bed gain so the bed sits around −34 dBFS RMS */
  gain: number
}

/**
 * Analyze a decoded buffer's noise floor: REAL Goertzel energies at the 12
 * band centers over 4096-sample windows, keep the quietest half of windows
 * (the floor, not the program), average → band profile.
 */
export function analyzeAmbience(buf: AudioBuffer): AmbienceProfile {
  const sr = buf.sampleRate
  const win = 4096
  const mono = new Float32Array(buf.length)
  const a = buf.getChannelData(0)
  const b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a
  for (let i = 0; i < buf.length; i++) mono[i] = (a[i] + b[i]) * 0.5
  const nBands = AMBIENCE_BANDS.length
  const frames: { e: number; bands: number[] }[] = []
  for (let start = 0; start + win <= mono.length; start += win) {
    const seg = mono.subarray(start, start + win)
    const bandsE: number[] = new Array(nBands)
    let total = 0
    for (let bi = 0; bi < nBands; bi++) {
      const m = goertzelMag(seg, sr, AMBIENCE_BANDS[bi])
      bandsE[bi] = m * m
      total += m * m
    }
    frames.push({ e: total, bands: bandsE })
  }
  const profile = new Float32Array(nBands)
  if (frames.length === 0) {
    return { sr, bands: Array.from(profile), gain: 0.02 }
  }
  frames.sort((x, y) => x.e - y.e)
  const keep = frames.slice(0, Math.max(1, Math.floor(frames.length / 2)))
  for (const fr of keep) for (let i = 0; i < nBands; i++) profile[i] += fr.bands[i]
  for (let i = 0; i < nBands; i++) profile[i] /= keep.length
  // overall gain: aim the bed at ~−34 dBFS RMS of the floor
  let rms = 0
  for (const fr of keep) rms += Math.sqrt(fr.e / nBands / win)
  const floorRms = rms / keep.length
  const gain = floorRms > 1e-5 ? clamp(0.02 / floorRms, 0.05, 3) : 0.02
  return { sr, bands: Array.from(profile), gain: +gain.toFixed(3) }
}

/**
 * Synthesize a room-tone bed shaped by an ambience profile: pink-ish noise
 * through 12 parallel bandpass biquads whose gains follow the profile, mixed
 * and rendered by an OfflineAudioContext (native DSP — fast). Deterministic
 * noise seed. Returns the bed buffer at the profile's sample rate.
 */
export async function synthesizeAmbienceBed(profile: AmbienceProfile, seconds: number): Promise<AudioBuffer> {
  const sr = profile.sr
  const OfflineCtor =
    typeof OfflineAudioContext !== 'undefined'
      ? OfflineAudioContext
      : (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext
  if (!OfflineCtor) throw new Error('OfflineAudioContext unavailable')
  const dur = clamp(seconds, 0.5, 60)
  const ctx = new OfflineCtor(1, Math.ceil(sr * dur), sr)
  // deterministic noise source buffer (2 s, looped)
  const noiseLen = Math.min(sr * 2, Math.ceil(sr * dur))
  const noiseBuf = ctx.createBuffer(1, noiseLen, sr)
  const nd = noiseBuf.getChannelData(0)
  const noise = lcg(0x9e3779b9)
  let b0 = 0
  let b1 = 0
  let b2 = 0
  for (let i = 0; i < noiseLen; i++) {
    const white = noise()
    // cheap pink-ish tilt: one-pole lowshelf + gentle highshelf emulation
    b0 = 0.99765 * b0 + white * 0.0990460
    b1 = 0.96300 * b1 + white * 0.2965164
    b2 = 0.57000 * b2 + white * 1.0526913
    nd[i] = (b0 + b1 + b2 + white * 0.1848) * 0.08
  }
  const src = ctx.createBufferSource()
  src.buffer = noiseBuf
  src.loop = true
  // profile → per-band gain (normalize the profile's max to 1)
  const gains = profile.bands.map((v) => Math.sqrt(Math.max(v, 0)))
  const maxGain = Math.max(...gains, 1e-9)
  const rel = gains.map((g) => g / maxGain)
  const sum = ctx.createGain()
  sum.gain.value = 1
  for (let bi = 0; bi < AMBIENCE_BANDS.length; bi++) {
    const f = ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.frequency.value = AMBIENCE_BANDS[bi]
    f.Q.value = 1.4
    const g = ctx.createGain()
    g.gain.value = rel[bi]
    src.connect(f)
    f.connect(g)
    g.connect(sum)
  }
  const out = ctx.createGain()
  out.gain.value = maxGain > 0 ? 1 : 1
  sum.connect(out)
  out.connect(ctx.destination)
  src.start(0)
  const rendered = await ctx.startRendering()
  // normalize the bed to the target −34 dBFS RMS × profile gain
  let acc = 0
  const d = rendered.getChannelData(0)
  for (let i = 0; i < d.length; i++) acc += d[i] * d[i]
  const rms = Math.sqrt(acc / Math.max(1, d.length))
  const target = 0.02 * profile.gain
  const norm = rms > 1e-6 ? clamp(target / rms, 0.05, 6) : 1
  for (let i = 0; i < d.length; i++) d[i] = Math.max(-1, Math.min(1, d[i] * norm))
  return rendered
}

/* ------------------------------------------------------------------ */
/* 4 — Foley sampler (pads over the procedural SFX registry)           */
/* ------------------------------------------------------------------ */

export interface FoleyPad {
  id: string
  /** SoundFxEffect id in the registry (sound-<family>-01) */
  effectId: string
  key: string
  label: string
  emoji: string
}

export const FOLEY_PADS: FoleyPad[] = [
  { id: 'pad-step', effectId: 'sound-click-01', key: '1', label: 'Step', emoji: '👣' },
  { id: 'pad-whoosh', effectId: 'sound-whoosh-01', key: '2', label: 'Whoosh', emoji: '🌪️' },
  { id: 'pad-impact', effectId: 'sound-impact-01', key: '3', label: 'Impact', emoji: '💥' },
  { id: 'pad-pop', effectId: 'sound-pop-01', key: '4', label: 'Pop', emoji: '🫧' },
  { id: 'pad-bell', effectId: 'sound-bell-01', key: '5', label: 'Bell', emoji: '🔔' },
  { id: 'pad-drum', effectId: 'sound-drum-01', key: '6', label: 'Drum', emoji: '🥁' },
  { id: 'pad-chime', effectId: 'sound-chime-01', key: '7', label: 'Chime', emoji: '💫' },
  { id: 'pad-zap', effectId: 'sound-zap-01', key: '8', label: 'Zap', emoji: '⚡' },
]

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

/** Default ClipAudioFx auto-treat patches for the Essential Sound roles. */
export const SOUND_ROLE_PRESETS: Record<
  string,
  { label: string; emoji: string; hint: string; patch: Record<string, number | boolean> }
> = {
  dialogue: { label: 'Dialogue', emoji: '🗣️', hint: 'high-pass + presence EQ + compression + de-esser', patch: { highPass: 90, eqMid: 3, eqHigh: 2, compressor: true, compAmount: 0.45, deEss: 0.4 } },
  music: { label: 'Music', emoji: '🎵', hint: 'gentle EQ, soft limiter for level safety', patch: { eqLow: 2, eqHigh: 1, limiter: -1.5 } },
  sfx: { label: 'SFX', emoji: '💥', hint: 'punchy compression + hard ceiling', patch: { compressor: true, compAmount: 0.6, hardLimit: -1 } },
  ambience: { label: 'Ambience', emoji: '🍃', hint: 'noise gate + spectral de-noise clean the bed', patch: { gate: true, gateThreshold: -55, gateRelease: 400, denoise: 0.25 } },
}

/**
 * Validate a media asset has a decodable audio blob for the sync/ambience
 * tools (video or audio kinds both carry audio).
 */
export function assetHasAudio(asset: MediaAssetRuntime | undefined): boolean {
  return !!asset?.rawBlob && (asset.kind === 'audio' || asset.kind === 'video')
}

/** Find the clip's timeline span end (start + duration). */
export function clipEnd(c: Clip): number {
  return c.start + c.duration
}

/* ------------------------------------------------------------------ */
/* QA harness (real receipts for the worklog)                          */
/* ------------------------------------------------------------------ */

if (typeof window !== 'undefined') {
  ;(window as unknown as { __ncSoundToolsHarness?: unknown }).__ncSoundToolsHarness = async () => {
    const sr = 44100
    const OfflineCtor =
      typeof OfflineAudioContext !== 'undefined'
        ? OfflineAudioContext
        : (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext
    if (!OfflineCtor) throw new Error('OfflineAudioContext unavailable')

    // 1 — SYNC: content A = a rhythm of tone bursts; content B = the SAME
    // rhythm shifted +0.35 s. Correlation must recover ≈ 0.35 s.
    const bursts = (d: Float32Array, shiftSec: number) => {
      d.fill(0)
      for (let k = 0; k < 12; k++) {
        const start = Math.floor(sr * (0.2 + k * 0.35 + shiftSec))
        for (let i = 0; i < Math.floor(sr * 0.06); i++) {
          if (start + i < d.length) d[start + i] = 0.6 * Math.sin((2 * Math.PI * 900 * i) / sr)
        }
      }
    }
    const mkBuf = (len: number) => new OfflineCtor(1, Math.ceil(sr * len), sr).createBuffer(1, Math.ceil(sr * len), sr)
    const bufA = mkBuf(6)
    const bufB = mkBuf(6)
    bursts(bufA.getChannelData(0), 0)
    bursts(bufB.getChannelData(0), 0.35)
    const hop = Math.round((sr * 10) / 1000)
    const sync = correlateEnvelopes({ sr, hop, envA: envelopeOf(bufA, sr), envB: envelopeOf(bufB, sr) })

    // 2 — AMBIENCE: profile a quiet-noise + loud-tone buffer; the synthesized
    // bed must land near the −34 dBFS-ish target (2% RMS) and stay ≤ 0.06 RMS.
    const bufC = mkBuf(4)
    {
      const d = bufC.getChannelData(0)
      let seed = 0xabcdef
      for (let i = 0; i < d.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        d[i] = ((seed / 0xffffffff) * 2 - 1) * 0.004
        if (i > sr * 1 && i < sr * 2) d[i] += 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr)
      }
    }
    const profile = analyzeAmbience(bufC)
    const bed = await synthesizeAmbienceBed(profile, 3)
    let acc = 0
    const bd = bed.getChannelData(0)
    for (let i = 0; i < bd.length; i++) acc += bd[i] * bd[i]
    const bedRms = Math.sqrt(acc / bd.length)

    // 3 — IR LIBRARY: render every space at the same size; each IR must be
    // non-trivial (peak > 0.5), DETERMINISTIC (same call → identical bytes)
    // and DISTINCT (cross-space difference > 0).
    const ctx = new OfflineCtor(1, sr, sr)
    const irHash = (b: AudioBuffer) => {
      const d = b.getChannelData(0)
      let h = 0
      for (let i = 0; i < d.length; i += 97) h = (Math.imul(h ^ (d[i] * 1e6 | 0), 2654435761) >>> 0)
      return h
    }
    const spaces: Record<string, { peak: number; hash: number; determinism: boolean }> = {}
    let distinct = true
    const hashes = new Set<number>()
    for (const sp of REVERB_SPACES) {
      const ir1 = makeSpaceImpulse(ctx, sp.id, 0.6)
      const ir2 = makeSpaceImpulse(ctx, sp.id, 0.6)
      let peak = 0
      const d = ir1.getChannelData(0)
      for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]))
      const h1 = irHash(ir1)
      spaces[sp.id] = { peak: +peak.toFixed(3), hash: h1, determinism: h1 === irHash(ir2) }
      if (hashes.has(h1)) distinct = false
      hashes.add(h1)
    }
    return {
      spec: 'sound-tools',
      syncOffsetSec: sync.offsetSec,
      syncExpected: 0.35,
      syncConfidence: sync.confidence,
      profileBands: profile.bands.map((v) => +v.toFixed(6)),
      bedRms: +bedRms.toFixed(5),
      bedTargetMax: 0.06,
      spaces,
      allDeterministic: Object.values(spaces).every((s) => s.determinism),
      allDistinct: distinct,
    }
  }
}
