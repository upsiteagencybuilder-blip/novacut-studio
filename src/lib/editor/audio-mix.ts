'use client'

/**
 * Shared audio FX chain + offline project mixdown.
 *
 * The chain topology (pan → EQ → HP/LP → comp → mod → dry/delay/reverb → sum)
 * is built ONCE here and used by BOTH:
 *   • the live engine (preview + video export) — BaseAudioContext = AudioContext
 *   • the offline mixdown (WAV / MP3 audio export) — BaseAudioContext = OfflineAudioContext
 *
 * The offline renderer mirrors the engine's per-clip audio semantics:
 * playbackRate = speed, source offset = trimStart, clip volume × track volume,
 * fade in/out ramps, mute/solo, auto-duck. Reversed clips are silent in the
 * engine (seek-driven) so the mixdown skips them too.
 */
import type { Clip, ClipAudioFx, MediaAssetRuntime, Project, Track } from './types'
import { resolveNestedProject } from './nested'
import { clamp, fadeCurveFactor, goertzelMag, normalizeGainFor, projectDuration } from './utils'
import { decodeSource } from '@/lib/effects/voice'
import { createPitchNode, ensurePitchModule, pitchModuleReady } from './pitch-worklet'
import { createFormantNode, ensureFormantModule, formantModuleReady } from './formant-worklet'
import { createGateNode, ensureGateModule, gateModuleReady } from './gate-worklet'
import { createDenoiseNode, ensureDenoiseModule, denoiseModuleReady } from './denoise-worklet'
import { createExpanderNode, ensureExpanderModule, expanderModuleReady } from './expander-worklet'
import { makeSpaceImpulse } from './sound-tools'

/* ---------------- chain types + builder (shared with the engine) ---------------- */

/** ISO octave center frequencies of the 10-band graphic EQ. */
export const EQ10_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]

/** Modulation sub-graph nodes (chorus / flanger / phaser / ringmod) */
export interface ModNodes {
  dry: GainNode
  wet?: GainNode
  dly?: DelayNode
  lfo?: OscillatorNode
  lfoGain?: GainNode
  fb?: GainNode
  aps?: BiquadFilterNode[]
  /** ringmod — carrier oscillator driving the AM gain's AudioParam */
  carrier?: OscillatorNode
  /** ringmod — the amplitude-modulation gain the signal passes through */
  am?: GainNode
}

/**
 * Per-clip audio FX chain — stable topology with param-driven bypass.
 * src → pan → eqLow → eqMid → eqHigh → eq10 → hp → lp → hum[0..5] → notch →
 * comp → essIn → (essLo | essHi → essComp) → essSum → mbIn → (mbDry | mbSplit
 * → mbWet) → mbSum → gateIn → [gate] → gateSum → expIn → [expander] → expSum →
 * drevIn → [dereverb] → drevSum → denoiseIn → [denoise] → denoiseSum →
 * formantIn → [formant] → formantSum → pitchIn → [pitch] → pitchSum → modIn →
 * [mod] → modOut
 * modOut → dry → sum;  modOut → delay → delayWet → sum (feedback loop);
 * modOut → convolver → reverbWet → sum;
 * sum → limSoft → limHard → limOut;  limOut → gain (playback envelope).
 */
export interface AudioFxChain {
  pan: AudioNode
  eqLow: BiquadFilterNode
  eqMid: BiquadFilterNode
  eqHigh: BiquadFilterNode
  /** 10-band graphic EQ stage (Day 23) — all gains 0 = transparent */
  eq10: BiquadFilterNode[]
  hp: BiquadFilterNode
  lp: BiquadFilterNode
  /** de-hummer — 6 notch biquads (allpass = transparent until a mains mode is picked) */
  hum: BiquadFilterNode[]
  /** parametric notch (allpass = transparent until a frequency is set) */
  notch: BiquadFilterNode
  comp: DynamicsCompressorNode
  /** de-esser split band (always wired; comp at threshold 0 / ratio 1 = transparent) */
  essIn: GainNode
  essLo: BiquadFilterNode
  essHi: BiquadFilterNode
  essComp: DynamicsCompressorNode
  essSum: GainNode
  /** multiband compressor (wet/dry gain flip — crossover ripple never leaks when off) */
  mbIn: GainNode
  mbDry: GainNode
  mbWet: GainNode
  mbSum: GainNode
  mbLo: BiquadFilterNode
  mbMid1: BiquadFilterNode
  mbMid2: BiquadFilterNode
  mbHi: BiquadFilterNode
  mbCompLo: DynamicsCompressorNode
  mbCompMid: DynamicsCompressorNode
  mbCompHi: DynamicsCompressorNode
  gateIn: GainNode
  gateDry: GainNode
  gateSum: GainNode
  /** downward expander + de-reverb tail suppression (lazy worklets) */
  expIn: GainNode
  expDry: GainNode
  expSum: GainNode
  drevIn: GainNode
  drevDry: GainNode
  drevSum: GainNode
  denoiseIn: GainNode
  denoiseDry: GainNode
  denoiseSum: GainNode
  formantIn: GainNode
  formantDry: GainNode
  formantSum: GainNode
  pitchIn: GainNode
  pitchDry: GainNode
  pitchSum: GainNode
  modIn: GainNode
  modOut: GainNode
  dry: GainNode
  sum: GainNode
  /** post-sum brickwall limiters (soft tanh + hard clamp); limOut is the chain output */
  limSoft: WaveShaperNode
  limHard: WaveShaperNode
  limOut: GainNode
  /** binaural spatializer — sum → (spatDry | panner→spatWet) → limSoft; wet/dry flip */
  spatDry: GainNode
  spatWet: GainNode
  panner: PannerNode
  /** current IR space id (undefined = default generated IR) */
  reverbIRId?: string
  formant?: AudioWorkletNode
  formantWet?: GainNode
  gate?: AudioWorkletNode
  gateWet?: GainNode
  denoise?: AudioWorkletNode
  denoiseWet?: GainNode
  pitch?: AudioWorkletNode
  pitchWet?: GainNode
  expander?: AudioWorkletNode
  expanderWet?: GainNode
  drev?: AudioWorkletNode
  drevWet?: GainNode
  mod?: ModNodes
  modKind?: string
  delay?: DelayNode
  delayWet?: GainNode
  delayFb?: GainNode
  /** Day 28 ping-pong: the two cross-fed delays (L and R taps) */
  delayPingL?: DelayNode
  delayPingR?: DelayNode
  /** Day 28 ping-pong: the R→L feedback leg (L→R leg rides delayFb) */
  delayPingFb?: GainNode
  /** analog (tape) delay branch — wow/flutter LFOs, saturation, darkened repeats */
  aDelay?: DelayNode
  aShape?: WaveShaperNode
  aDamp?: BiquadFilterNode
  aFb?: GainNode
  aWet?: GainNode
  aLfo1?: OscillatorNode
  aLfo2?: OscillatorNode
  convolver?: ConvolverNode
  reverbWet?: GainNode
  /** Day 28 reverb pre-delay + damping in the wet path */
  reverbPredelay?: DelayNode
  reverbDamp?: BiquadFilterNode
}

/** Build the always-present core chain with fully neutral (transparent) params. */
export function buildFxChain(ctx: BaseAudioContext): AudioFxChain {
  const pan: AudioNode = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : ctx.createGain()
  const eqLow = ctx.createBiquadFilter()
  eqLow.type = 'lowshelf'
  eqLow.frequency.value = 200
  eqLow.gain.value = 0
  const eqMid = ctx.createBiquadFilter()
  eqMid.type = 'peaking'
  eqMid.frequency.value = 1200
  eqMid.Q.value = 0.9
  eqMid.gain.value = 0
  const eqHigh = ctx.createBiquadFilter()
  eqHigh.type = 'highshelf'
  eqHigh.frequency.value = 4200
  eqHigh.gain.value = 0
  // 10-band graphic EQ (Day 23) — ISO octave centers, lowshelf/peaking/highshelf
  const eq10: BiquadFilterNode[] = EQ10_FREQS.map((f, i) => {
    const b = ctx.createBiquadFilter()
    b.type = i === 0 ? 'lowshelf' : i === EQ10_FREQS.length - 1 ? 'highshelf' : 'peaking'
    b.frequency.value = f
    b.Q.value = 1
    b.gain.value = 0
    return b
  })
  for (let i = 0; i < eq10.length - 1; i++) eq10[i].connect(eq10[i + 1])
  const hp = ctx.createBiquadFilter()
  hp.type = 'allpass' // transparent until the user asks for a high-pass
  hp.frequency.value = 500
  hp.Q.value = 0.7
  const lp = ctx.createBiquadFilter()
  lp.type = 'allpass'
  lp.frequency.value = 8000
  lp.Q.value = 0.7
  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = 0
  comp.knee.value = 24
  comp.ratio.value = 1
  comp.attack.value = 0.01
  comp.release.value = 0.25
  // de-hummer (6 harmonics) + parametric notch — allpass = transparent until on
  const hum = Array.from({ length: 6 }, () => {
    const b = ctx.createBiquadFilter()
    b.type = 'allpass'
    b.frequency.value = 50
    b.Q.value = 16
    return b
  })
  const notch = ctx.createBiquadFilter()
  notch.type = 'allpass'
  notch.frequency.value = 1000
  notch.Q.value = 12
  // gate + de-noise stages (Day 24) — bypassed (dry-only) until worklets load
  const gateIn = ctx.createGain()
  const gateDry = ctx.createGain()
  gateDry.gain.value = 1
  const gateSum = ctx.createGain()
  gateIn.connect(gateDry)
  gateDry.connect(gateSum)
  const denoiseIn = ctx.createGain()
  const denoiseDry = ctx.createGain()
  denoiseDry.gain.value = 1
  const denoiseSum = ctx.createGain()
  denoiseIn.connect(denoiseDry)
  denoiseDry.connect(denoiseSum)
  // formant stage (Day 21) — bypassed (dry-only) until the worklet module is ready
  const formantIn = ctx.createGain()
  const formantDry = ctx.createGain()
  formantDry.gain.value = 1
  const formantSum = ctx.createGain()
  formantIn.connect(formantDry)
  formantDry.connect(formantSum)
  // pitch stage — bypassed (dry-only) until the worklet module is ready
  const pitchIn = ctx.createGain()
  const pitchDry = ctx.createGain()
  pitchDry.gain.value = 1
  const pitchSum = ctx.createGain()
  pitchIn.connect(pitchDry)
  pitchDry.connect(pitchSum)
  // de-esser split band — always wired, transparent until armed (threshold 0 / ratio 1)
  const essIn = ctx.createGain()
  const essLo = ctx.createBiquadFilter()
  essLo.type = 'lowpass'
  essLo.frequency.value = 5400
  essLo.Q.value = 0.707
  const essHi = ctx.createBiquadFilter()
  essHi.type = 'highpass'
  essHi.frequency.value = 5400
  essHi.Q.value = 0.707
  const essComp = ctx.createDynamicsCompressor()
  essComp.threshold.value = 0
  essComp.knee.value = 3
  essComp.ratio.value = 1
  essComp.attack.value = 0.003
  essComp.release.value = 0.08
  const essSum = ctx.createGain()
  essIn.connect(essLo)
  essLo.connect(essSum)
  essIn.connect(essHi)
  essHi.connect(essComp)
  essComp.connect(essSum)
  // multiband compressor — three crossover bands, wet/dry gain flip (the
  // 2nd-order crossovers ripple ~1 dB, so the dry path bypasses them entirely)
  const mbIn = ctx.createGain()
  const mbDry = ctx.createGain()
  mbDry.gain.value = 1
  const mbWet = ctx.createGain()
  mbWet.gain.value = 0
  const mbSum = ctx.createGain()
  const mkCross = (type: BiquadFilterType, freq: number) => {
    const b = ctx.createBiquadFilter()
    b.type = type
    b.frequency.value = freq
    b.Q.value = 0.707
    return b
  }
  const mbLo = mkCross('lowpass', 220)
  const mbMid1 = mkCross('highpass', 220)
  const mbMid2 = mkCross('lowpass', 2600)
  const mbHi = mkCross('highpass', 2600)
  const mkBandComp = () => {
    const c = ctx.createDynamicsCompressor()
    c.threshold.value = 0
    c.knee.value = 8
    c.ratio.value = 1
    c.attack.value = 0.006
    c.release.value = 0.18
    return c
  }
  const mbCompLo = mkBandComp()
  const mbCompMid = mkBandComp()
  const mbCompHi = mkBandComp()
  mbIn.connect(mbDry)
  mbDry.connect(mbSum)
  mbIn.connect(mbLo)
  mbLo.connect(mbCompLo)
  mbCompLo.connect(mbWet)
  mbIn.connect(mbMid1)
  mbMid1.connect(mbMid2)
  mbMid2.connect(mbCompMid)
  mbCompMid.connect(mbWet)
  mbIn.connect(mbHi)
  mbHi.connect(mbCompHi)
  mbCompHi.connect(mbWet)
  mbWet.connect(mbSum)
  // expander + de-reverb stages — bypassed (dry-only) until the worklet loads
  const expIn = ctx.createGain()
  const expDry = ctx.createGain()
  expDry.gain.value = 1
  const expSum = ctx.createGain()
  expIn.connect(expDry)
  expDry.connect(expSum)
  const drevIn = ctx.createGain()
  const drevDry = ctx.createGain()
  drevDry.gain.value = 1
  const drevSum = ctx.createGain()
  drevIn.connect(drevDry)
  drevDry.connect(drevSum)
  const modIn = ctx.createGain()
  const modOut = ctx.createGain()
  const dry = ctx.createGain()
  dry.gain.value = 1
  const sum = ctx.createGain()
  modIn.connect(modOut) // 'none' modulation — direct wire
  modOut.connect(dry)
  dry.connect(sum)
  // post-sum brickwall limiters — identity (curve null) until armed
  const limSoft = ctx.createWaveShaper()
  limSoft.curve = null
  limSoft.oversample = '4x'
  const limHard = ctx.createWaveShaper()
  limHard.curve = null
  limHard.oversample = '2x'
  const limOut = ctx.createGain()
  // binaural spatializer — wet/dry flip so the HRTF coloration never leaks off
  const spatDry = ctx.createGain()
  spatDry.gain.value = 1
  const spatWet = ctx.createGain()
  spatWet.gain.value = 0
  const panner = ctx.createPanner()
  try {
    panner.panningModel = 'HRTF'
    panner.distanceModel = 'inverse'
    panner.refDistance = 1
  } catch {
    /* older engines — equalpower fallback is fine */
  }
  pan.connect(eqLow)
  eqLow.connect(eqMid)
  eqMid.connect(eqHigh)
  eqHigh.connect(eq10[0])
  eq10[eq10.length - 1].connect(hp)
  hp.connect(lp)
  lp.connect(hum[0])
  for (let i = 0; i < hum.length - 1; i++) hum[i].connect(hum[i + 1])
  hum[hum.length - 1].connect(notch)
  notch.connect(comp)
  comp.connect(essIn)
  essSum.connect(mbIn)
  mbSum.connect(gateIn)
  gateSum.connect(expIn)
  expSum.connect(drevIn)
  drevSum.connect(denoiseIn)
  denoiseSum.connect(formantIn)
  formantSum.connect(pitchIn)
  pitchSum.connect(modIn)
  sum.connect(spatDry)
  spatDry.connect(limSoft)
  sum.connect(panner)
  panner.connect(spatWet)
  spatWet.connect(limSoft)
  limSoft.connect(limHard)
  limHard.connect(limOut)
  return { pan, eqLow, eqMid, eqHigh, eq10, hp, lp, hum, notch, comp, essIn, essLo, essHi, essComp, essSum, mbIn, mbDry, mbWet, mbSum, mbLo, mbMid1, mbMid2, mbHi, mbCompLo, mbCompMid, mbCompHi, gateIn, gateDry, gateSum, expIn, expDry, expSum, drevIn, drevDry, drevSum, denoiseIn, denoiseDry, denoiseSum, formantIn, formantDry, formantSum, pitchIn, pitchDry, pitchSum, modIn, modOut, dry, sum, spatDry, spatWet, panner, limSoft, limHard, limOut, modKind: 'none' }
}

/**
 * Wire (or unwire) the downward expander / de-reverb stages — same lazy
 * pattern as the gate: dry-only until the shared expander worklet module is
 * ready. `mode` 0 = expander, 1 = de-reverb tail suppression.
 */
function syncExpandStage(
  ctx: BaseAudioContext,
  chain: AudioFxChain,
  which: 'exp' | 'drev',
  amount: number,
  threshold: number,
  releaseMs: number
) {
  const want = amount > 0.005
  const t = ctx.currentTime
  const setNow = (param: AudioParam, v: number) => {
    try {
      param.setTargetAtTime(v, t, 0.02)
    } catch {
      param.value = v
    }
  }
  const dry = which === 'exp' ? chain.expDry : chain.drevDry
  const wet = which === 'exp' ? chain.expanderWet : chain.drevWet
  const node = which === 'exp' ? chain.expander : chain.drev
  if (!want) {
    setNow(dry.gain, 1)
    if (wet) setNow(wet.gain, 0)
    if (node) {
      try {
        const inn = which === 'exp' ? chain.expIn : chain.drevIn
        inn.disconnect(node)
        node.disconnect()
      } catch {
        /* already unwired */
      }
      if (which === 'exp') {
        chain.expander = undefined
        chain.expanderWet = undefined
      } else {
        chain.drev = undefined
        chain.drevWet = undefined
      }
    }
    return
  }
  if (!node) {
    if (!expanderModuleReady(ctx)) {
      void ensureExpanderModule(ctx)
      return
    }
    const created = createExpanderNode(ctx)
    if (!created) return
    const w = ctx.createGain()
    w.gain.value = 0
    const inn = which === 'exp' ? chain.expIn : chain.drevIn
    const sumNode = which === 'exp' ? chain.expSum : chain.drevSum
    inn.connect(created)
    created.connect(w)
    w.connect(sumNode)
    if (which === 'exp') {
      chain.expander = created
      chain.expanderWet = w
    } else {
      chain.drev = created
      chain.drevWet = w
    }
  }
  const live = which === 'exp' ? chain.expander! : chain.drev!
  const p = live.parameters
  const pm = p.get('mode')
  if (pm) setNow(pm, which === 'exp' ? 0 : 1)
  const pt = p.get('threshold')
  if (pt) setNow(pt, clamp(threshold, -80, -1))
  const pa = p.get('amount')
  if (pa) setNow(pa, clamp(amount, 0, 1))
  const pr = p.get('release')
  if (pr) setNow(pr, clamp(releaseMs, 20, 600))
  setNow(dry.gain, 0)
  // re-read from the chain — the node may have been created THIS call, so the
  // locally captured `wet` can be stale (undefined)
  const wetNow = which === 'exp' ? chain.expanderWet : chain.drevWet
  if (wetNow) setNow(wetNow.gain, 1)
}

/**
 * Wire (or unwire) the noise-gate stage (Day 24) — same lazy pattern as the
 * pitch/formant stages: dry-only until the worklet module is ready.
 */
function syncGateStage(ctx: BaseAudioContext, chain: AudioFxChain, fx: ClipAudioFx) {
  const want = !!fx.gate
  const t = ctx.currentTime
  const setNow = (param: AudioParam, v: number) => {
    try {
      param.setTargetAtTime(v, t, 0.02)
    } catch {
      param.value = v
    }
  }
  if (!want) {
    setNow(chain.gateDry.gain, 1)
    if (chain.gateWet) setNow(chain.gateWet.gain, 0)
    if (chain.gate) {
      try {
        chain.gateIn.disconnect(chain.gate)
        chain.gate.disconnect()
      } catch {
        /* already unwired */
      }
      chain.gate = undefined
      chain.gateWet = undefined
    }
    return
  }
  if (!chain.gate) {
    if (!gateModuleReady(ctx)) {
      void ensureGateModule(ctx)
      return
    }
    const node = createGateNode(ctx)
    if (!node) return
    const wet = ctx.createGain()
    wet.gain.value = 0
    chain.gateIn.connect(node)
    node.connect(wet)
    wet.connect(chain.gateSum)
    chain.gate = node
    chain.gateWet = wet
  }
  const p = chain.gate!.parameters
  const thr = p.get('threshold')
  if (thr) setNow(thr, clamp(fx.gateThreshold ?? -45, -80, -1))
  const rel = p.get('release')
  if (rel) setNow(rel, clamp(fx.gateRelease ?? 220, 20, 1500))
  setNow(chain.gateDry.gain, 0)
  setNow(chain.gateWet!.gain, 1)
}

/**
 * Wire (or unwire) the spectral de-noise stage (Day 24) — lazy like the others.
 */
function syncDenoiseStage(ctx: BaseAudioContext, chain: AudioFxChain, amount: number) {
  const want = amount > 0.005
  const t = ctx.currentTime
  const setNow = (param: AudioParam, v: number) => {
    try {
      param.setTargetAtTime(v, t, 0.02)
    } catch {
      param.value = v
    }
  }
  if (!want) {
    setNow(chain.denoiseDry.gain, 1)
    if (chain.denoiseWet) setNow(chain.denoiseWet.gain, 0)
    if (chain.denoise) {
      try {
        chain.denoiseIn.disconnect(chain.denoise)
        chain.denoise.disconnect()
      } catch {
        /* already unwired */
      }
      chain.denoise = undefined
      chain.denoiseWet = undefined
    }
    return
  }
  if (!chain.denoise) {
    if (!denoiseModuleReady(ctx)) {
      void ensureDenoiseModule(ctx)
      return
    }
    const node = createDenoiseNode(ctx)
    if (!node) return
    const wet = ctx.createGain()
    wet.gain.value = 0
    chain.denoiseIn.connect(node)
    node.connect(wet)
    wet.connect(chain.denoiseSum)
    chain.denoise = node
    chain.denoiseWet = wet
  }
  const p = chain.denoise!.parameters.get('amount')
  if (p) setNow(p, clamp(amount, 0, 1))
  setNow(chain.denoiseDry.gain, 0)
  setNow(chain.denoiseWet!.gain, 1)
}

/**
 * Wire (or unwire) the formant stage inside a chain — same lazy pattern as the
 * pitch stage: the worklet module loads async, the chain stays dry-only until
 * a later applyClipFx call finds it ready.
 */
function syncFormantStage(ctx: BaseAudioContext, chain: AudioFxChain, semis: number): void {
  const want = Math.abs(semis) > 0.01
  const t = ctx.currentTime
  const setNow = (param: AudioParam, v: number) => {
    try {
      param.setTargetAtTime(v, t, 0.02)
    } catch {
      param.value = v
    }
  }
  if (!want) {
    setNow(chain.formantDry.gain, 1)
    if (chain.formantWet) setNow(chain.formantWet.gain, 0)
    if (chain.formant) {
      try {
        chain.formantIn.disconnect(chain.formant)
        chain.formant.disconnect()
      } catch {
        /* already unwired */
      }
      chain.formant = undefined
      chain.formantWet = undefined
    }
    return
  }
  if (!chain.formant) {
    if (!formantModuleReady(ctx)) {
      // kick a load; bypassed until a later applyClipFx call finds it ready
      void ensureFormantModule(ctx)
      return
    }
    const node = createFormantNode(ctx)
    if (!node) return
    const wet = ctx.createGain()
    wet.gain.value = 0
    chain.formantIn.connect(node)
    node.connect(wet)
    wet.connect(chain.formantSum)
    chain.formant = node
    chain.formantWet = wet
  }
  const p = chain.formant!.parameters.get('shift')
  if (p) setNow(p, clamp(semis, -12, 12))
  setNow(chain.formantDry.gain, 0)
  setNow(chain.formantWet!.gain, 1)
}

/**
 * Wire (or unwire) the granular pitch stage inside a chain. The worklet node
 * is created lazily — only once the module has loaded for this context.
 * Called from applyClipFx; preview re-applies on fx-signature change and the
 * offline mixdown preloads the module before building chains.
 */
function syncPitchStage(ctx: BaseAudioContext, chain: AudioFxChain, semis: number, mix: number): void {
  const want = Math.abs(semis) > 0.01
  const t = ctx.currentTime
  const setNow = (param: AudioParam, v: number) => {
    try {
      param.setTargetAtTime(v, t, 0.02)
    } catch {
      param.value = v
    }
  }
  if (!want) {
    // bypass: dry straight through, worklet edge dropped if it exists
    setNow(chain.pitchDry.gain, 1)
    if (chain.pitchWet) setNow(chain.pitchWet.gain, 0)
    if (chain.pitch) {
      try {
        chain.pitchIn.disconnect(chain.pitch)
        chain.pitch.disconnect()
      } catch {
        /* already unwired */
      }
      chain.pitch = undefined
      chain.pitchWet = undefined
    }
    return
  }
  if (!chain.pitch) {
    if (!pitchModuleReady(ctx)) {
      // kick a load; bypassed until a later applyClipFx call finds it ready
      void ensurePitchModule(ctx)
      return
    }
    const node = createPitchNode(ctx)
    if (!node) return
    const wet = ctx.createGain()
    wet.gain.value = 0
    chain.pitchIn.connect(node)
    node.connect(wet)
    wet.connect(chain.pitchSum)
    chain.pitch = node
    chain.pitchWet = wet
  }
  const p = chain.pitch!.parameters.get('semitones')
  if (p) setNow(p, clamp(semis, -12, 12))
  setNow(chain.pitchDry.gain, clamp(1 - mix, 0, 1))
  setNow(chain.pitchWet!.gain, clamp(mix, 0, 1))
}

/** (Re)wire the modulation sub-graph for the requested flavor. */
export function rebuildModulation(
  ctx: BaseAudioContext,
  chain: AudioFxChain,
  kind: 'none' | 'chorus' | 'flanger' | 'phaser' | 'ringmod',
  amount: number
) {
  // tear down the previous sub-graph
  try {
    chain.modIn.disconnect()
    if (chain.mod) {
      chain.mod.dry.disconnect()
      chain.mod.wet?.disconnect()
      chain.mod.lfo?.stop()
      chain.mod.lfo?.disconnect()
      chain.mod.lfoGain?.disconnect()
      chain.mod.fb?.disconnect()
      chain.mod.dly?.disconnect()
      chain.mod.aps?.forEach((ap) => ap.disconnect())
      chain.mod.carrier?.stop()
      chain.mod.carrier?.disconnect()
      chain.mod.am?.disconnect()
    }
  } catch {
    /* best-effort teardown */
  }
  const dry = ctx.createGain()
  dry.gain.value = 1
  dry.connect(chain.modOut)
  chain.modIn.connect(dry)
  const mod: ModNodes = { dry }
  const a = clamp(amount, 0, 1)
  if (kind === 'chorus') {
    const dly = ctx.createDelay(0.1)
    dly.delayTime.value = 0.025
    const lfo = ctx.createOscillator()
    lfo.type = 'sine'
    lfo.frequency.value = 0.8
    const lfoGain = ctx.createGain()
    lfoGain.gain.value = 0.008
    lfo.connect(lfoGain)
    lfoGain.connect(dly.delayTime)
    lfo.start()
    const wet = ctx.createGain()
    wet.gain.value = 0.6 * a
    dry.gain.value = 1 - 0.5 * a
    chain.modIn.connect(dly)
    dly.connect(wet)
    wet.connect(chain.modOut)
    Object.assign(mod, { wet, dly, lfo, lfoGain })
  } else if (kind === 'flanger') {
    const dly = ctx.createDelay(0.05)
    dly.delayTime.value = 0.003
    const lfo = ctx.createOscillator()
    lfo.type = 'sine'
    lfo.frequency.value = 0.35
    const lfoGain = ctx.createGain()
    lfoGain.gain.value = 0.0022
    lfo.connect(lfoGain)
    lfoGain.connect(dly.delayTime)
    lfo.start()
    const fb = ctx.createGain()
    fb.gain.value = 0.55 * a
    dly.connect(fb)
    fb.connect(dly)
    const wet = ctx.createGain()
    wet.gain.value = 0.7 * a
    dry.gain.value = 1 - 0.45 * a
    chain.modIn.connect(dly)
    dly.connect(wet)
    wet.connect(chain.modOut)
    Object.assign(mod, { wet, dly, lfo, lfoGain, fb })
  } else if (kind === 'phaser') {
    const aps: BiquadFilterNode[] = []
    const bases = [300, 800, 1600, 2400]
    let prev: AudioNode = chain.modIn
    for (const base of bases) {
      const ap = ctx.createBiquadFilter()
      ap.type = 'allpass'
      ap.frequency.value = base
      ap.Q.value = 1
      prev.connect(ap)
      prev = ap
      aps.push(ap)
    }
    const lfo = ctx.createOscillator()
    lfo.type = 'sine'
    lfo.frequency.value = 0.25
    const lfoGain = ctx.createGain()
    lfoGain.gain.value = 800
    lfo.connect(lfoGain)
    for (const ap of aps) lfoGain.connect(ap.frequency)
    lfo.start()
    const wet = ctx.createGain()
    wet.gain.value = 0.55 * a
    dry.gain.value = 1 - 0.5 * a
    prev.connect(wet)
    wet.connect(chain.modOut)
    Object.assign(mod, { wet, lfo, lfoGain, aps })
  } else if (kind === 'ringmod') {
    // Day 22 robot voice — true ring (amplitude) modulation: the signal gain
    // is driven by a low sine carrier (30–90 Hz), so every input partial
    // sprouts sidebands at f ± fc and the tone turns metallic/robotic.
    const am = ctx.createGain()
    am.gain.value = 0 // carrier supplies the whole modulation swing
    const carrier = ctx.createOscillator()
    carrier.type = 'sine'
    carrier.frequency.value = 30 + 60 * a
    const depth = ctx.createGain()
    depth.gain.value = 1.15 * a
    carrier.connect(depth)
    depth.connect(am.gain)
    carrier.start()
    const wet = ctx.createGain()
    wet.gain.value = 0.9 * a
    dry.gain.value = 1 - 0.55 * a
    chain.modIn.connect(am)
    am.connect(wet)
    wet.connect(chain.modOut)
    Object.assign(mod, { wet, carrier, am, lfoGain: depth })
  }
  chain.mod = mod
  chain.modKind = kind
}

/**
 * Build the limiter curves. Soft: tanh saturation that asymptotically reaches
 * the ceiling (true soft-knee brickwall — output can never exceed it). Hard:
 * sample-accurate clamp. `curve = null` = identity passthrough (off).
 */
function limiterCurve(kind: 'soft' | 'hard', ceilDb: number): Float32Array<ArrayBuffer> {
  const ceil = Math.pow(10, clamp(ceilDb, -24, -0.1) / 20)
  const n = 4096
  const curve = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    curve[i] = kind === 'soft' ? ceil * Math.tanh(x / ceil) : Math.max(-ceil, Math.min(ceil, x))
  }
  return curve
}

/** Push a clip's serialized ClipAudioFx values into its chain nodes. */
export function applyClipFx(ctx: BaseAudioContext, chain: AudioFxChain, fx: ClipAudioFx | undefined) {
  const f = fx ?? {}
  const t = ctx.currentTime
  const set = (param: AudioParam, v: number) => {
    try {
      param.setTargetAtTime(v, t, 0.015)
    } catch {
      param.value = v
    }
  }
  set((chain.pan as StereoPannerNode).pan ?? (chain.pan as GainNode).gain, clamp(f.pan ?? 0, -1, 1))
  set(chain.eqLow.gain, clamp(f.eqLow ?? 0, -24, 24))
  set(chain.eqMid.gain, clamp(f.eqMid ?? 0, -24, 24))
  set(chain.eqHigh.gain, clamp(f.eqHigh ?? 0, -24, 24))
  // 10-band graphic EQ (Day 23) — undefined/zeros stay transparent
  const eq10 = f.eq10
  for (let i = 0; i < chain.eq10.length; i++) {
    set(chain.eq10[i].gain, clamp(eq10?.[i] ?? 0, -12, 12))
  }
  // filters — swap to allpass when off (transparent, keeps the topology stable)
  const hpOn = (f.highPass ?? 0) > 20
  chain.hp.type = hpOn ? 'highpass' : 'allpass'
  if (hpOn) set(chain.hp.frequency, clamp(f.highPass!, 20, 800))
  const lpOn = (f.lowPass ?? 0) > 0
  chain.lp.type = lpOn ? 'lowpass' : 'allpass'
  if (lpOn) set(chain.lp.frequency, clamp(f.lowPass!, 200, 18000))
  // compressor
  const compOn = !!f.compressor
  const ca = clamp(f.compAmount ?? 0.5, 0, 1)
  set(chain.comp.threshold, compOn ? -(6 + 26 * ca) : 0)
  set(chain.comp.ratio, compOn ? 2 + 8 * ca : 1)
  // parametric notch — allpass keeps the stage transparent while off
  const notchOn = (f.notchFreq ?? 0) > 20
  chain.notch.type = notchOn ? 'notch' : 'allpass'
  if (notchOn) {
    set(chain.notch.frequency, clamp(f.notchFreq!, 40, 12000))
    set(chain.notch.Q, clamp(f.notchQ ?? 12, 1, 30))
  }
  // de-hummer — fundamental + five harmonics (allpass when no mains mode)
  const humBase = f.deHum === 50 || f.deHum === 60 ? f.deHum : 0
  for (let i = 0; i < chain.hum.length; i++) {
    const b = chain.hum[i]
    if (humBase) {
      if (b.type !== 'notch') b.type = 'notch'
      set(b.frequency, humBase * (i + 1))
    } else if (b.type !== 'allpass') {
      b.type = 'allpass'
    }
  }
  // de-esser — split-band comp over 5.4 kHz+, transparent (thr 0 / ratio 1) when off
  const essOn = (f.deEss ?? 0) > 0.005
  const ea = clamp(f.deEss ?? 0, 0, 1)
  set(chain.essComp.threshold, essOn ? -(22 + 28 * ea) : 0)
  set(chain.essComp.ratio, essOn ? 3 + 6 * ea : 1)
  // multiband compressor — wet/dry flip (dry path has zero crossover coloration)
  const mbOn = !!f.mbComp
  const mba = clamp(f.mbAmount ?? 0.5, 0, 1)
  set(chain.mbDry.gain, mbOn ? 0 : 1)
  set(chain.mbWet.gain, mbOn ? 1 : 0)
  if (mbOn) {
    const thr = -(10 + 26 * mba)
    const rat = 1.5 + 3.5 * mba
    set(chain.mbCompLo.threshold, thr + 4) // lows breathe a little easier
    set(chain.mbCompMid.threshold, thr)
    set(chain.mbCompHi.threshold, thr - 3) // highs catch first
    set(chain.mbCompLo.ratio, rat)
    set(chain.mbCompMid.ratio, rat)
    set(chain.mbCompHi.ratio, rat)
  } else {
    set(chain.mbCompLo.threshold, 0)
    set(chain.mbCompMid.threshold, 0)
    set(chain.mbCompHi.threshold, 0)
    set(chain.mbCompLo.ratio, 1)
    set(chain.mbCompMid.ratio, 1)
    set(chain.mbCompHi.ratio, 1)
  }
  // noise gate (Day 24)
  syncGateStage(ctx, chain, f)
  // downward expander + de-reverb tail suppression (shared worklet, lazy)
  syncExpandStage(ctx, chain, 'exp', clamp(f.expander ?? 0, 0, 1), f.expThreshold ?? -50, 160)
  syncExpandStage(ctx, chain, 'drev', clamp(f.deReverb ?? 0, 0, 1), f.expThreshold ?? -40, 90)
  // spectral de-noise (Day 24)
  syncDenoiseStage(ctx, chain, clamp(f.denoise ?? 0, 0, 1))
  // granular pitch (tempo-preserving) + wet/dry blend
  syncPitchStage(ctx, chain, clamp(f.pitch ?? 0, -12, 12), clamp(f.pitchMix ?? 1, 0, 1))
  // formant (Day 21) — vocal-tract resonance shift, pitch + tempo preserved
  syncFormantStage(ctx, chain, clamp(f.formant ?? 0, -12, 12))
  // modulation
  const kind = f.modKind ?? 'none'
  const amount = clamp(f.modAmount ?? 0.5, 0, 1)
  if (kind !== chain.modKind || kind !== 'none') rebuildModulation(ctx, chain, kind, amount)
  else if (chain.mod) set(chain.mod.dry.gain, 1)
  // delay aux — mono tap-and-feedback, or Day 28 ping-pong (repeats alternate L/R)
  const dMix = clamp(f.delayMix ?? 0, 0, 1)
  const wantPing = !!f.delayPingPong
  if (dMix > 0.001) {
    // rebuild when the flavor changed (mono ↔ ping-pong)
    if (wantPing && !chain.delayPingL) {
      if (chain.delayWet) {
        try {
          chain.modOut.disconnect(chain.delay!)
          chain.delay?.disconnect()
        } catch {
          /* best effort */
        }
        chain.delay = undefined
        chain.delayFb = undefined
      }
      const dL = ctx.createDelay(1.2)
      const dR = ctx.createDelay(1.2)
      const fbLR = ctx.createGain()
      const fbRL = ctx.createGain()
      const wet = ctx.createGain()
      const merger = ctx.createChannelMerger(2)
      chain.modOut.connect(dL)
      dL.connect(fbLR)
      fbLR.connect(dR) // L repeat feeds the R tap
      dR.connect(fbRL)
      fbRL.connect(dL) // R repeat feeds the L tap back
      dL.connect(merger, 0, 0)
      dR.connect(merger, 0, 1)
      merger.connect(wet)
      wet.connect(chain.sum)
      chain.delayPingL = dL
      chain.delayPingR = dR
      chain.delayFb = fbLR // master feedback (mirrored to fbRL below)
      chain.delayWet = wet
      chain.delayPingFb = fbRL
    }
    if (!wantPing && !chain.delay) {
      if (chain.delayPingL) {
        try {
          chain.modOut.disconnect(chain.delayPingL)
          chain.delayPingL.disconnect()
          chain.delayPingR?.disconnect()
        } catch {
          /* best effort */
        }
        chain.delayPingL = undefined
        chain.delayPingR = undefined
        chain.delayPingFb = undefined
      }
      const dly = ctx.createDelay(1.2)
      const wet = ctx.createGain()
      const fb = ctx.createGain()
      chain.modOut.connect(dly)
      dly.connect(wet)
      wet.connect(chain.sum)
      dly.connect(fb)
      fb.connect(dly)
      chain.delay = dly
      chain.delayWet = wet
      chain.delayFb = fb
    }
    set(chain.delayFb!.gain, clamp(f.delayFeedback ?? 0.3, 0, 0.85))
    if (chain.delayPingFb) set(chain.delayPingFb.gain, clamp(f.delayFeedback ?? 0.3, 0, 0.85))
    const dt = clamp(f.delayTime ?? 0.25, 0.05, 0.9)
    if (chain.delay) set(chain.delay.delayTime, dt)
    if (chain.delayPingL) set(chain.delayPingL.delayTime, dt)
    if (chain.delayPingR) set(chain.delayPingR.delayTime, dt)
    set(chain.delayWet!.gain, dMix * 0.9)
  } else if (chain.delayWet) {
    set(chain.delayWet.gain, 0)
  }
  // analog (tape) delay branch — lazily built; digital mono path stays muted
  // while it runs. Ping-pong keeps the digital repeats (disclosed).
  const wantAnalog = dMix > 0.001 && !!f.analogDelay && !wantPing
  if (wantAnalog) {
    if (!chain.aDelay) {
      const dly = ctx.createDelay(1.2)
      const shape = ctx.createWaveShaper()
      const n = 2048
      const sat = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1
        sat[i] = Math.tanh(1.6 * x) * 0.85 // gentle tape saturation
      }
      shape.curve = sat
      shape.oversample = '2x'
      const damp = ctx.createBiquadFilter()
      damp.type = 'lowpass'
      damp.frequency.value = 3400
      const fb = ctx.createGain()
      const wet = ctx.createGain()
      chain.modOut.connect(dly)
      dly.connect(shape)
      shape.connect(damp)
      damp.connect(wet)
      wet.connect(chain.sum)
      damp.connect(fb)
      fb.connect(dly) // darkened repeats — each pass loses more highs
      const lfo1 = ctx.createOscillator()
      lfo1.type = 'sine'
      lfo1.frequency.value = 0.6 // wow
      const g1 = ctx.createGain()
      g1.gain.value = 0.0025
      lfo1.connect(g1)
      g1.connect(dly.delayTime)
      lfo1.start()
      const lfo2 = ctx.createOscillator()
      lfo2.type = 'sine'
      lfo2.frequency.value = 7 // flutter
      const g2 = ctx.createGain()
      g2.gain.value = 0.0004
      lfo2.connect(g2)
      g2.connect(dly.delayTime)
      lfo2.start()
      chain.aDelay = dly
      chain.aShape = shape
      chain.aDamp = damp
      chain.aFb = fb
      chain.aWet = wet
      chain.aLfo1 = lfo1
      chain.aLfo2 = lfo2
    }
    set(chain.aDelay!.delayTime, clamp(f.delayTime ?? 0.25, 0.05, 0.9))
    set(chain.aFb!.gain, clamp(f.delayFeedback ?? 0.3, 0, 0.85))
    set(chain.aWet!.gain, dMix * 0.9)
    // the digital mono tap goes silent — analog owns the wet path
    if (chain.delayWet) set(chain.delayWet.gain, 0)
  } else if (chain.aWet) {
    set(chain.aWet.gain, 0)
  }
  // reverb aux (convolver created lazily, IR generated) — Day 28: pre-delay
  // (dry/tail separation) + damping (HF absorption) in the wet path.
  // Post-v1.1.0: the IR comes from the space-model library when reverbIR is
  // set, and rebuilds when the space changes.
  const rMix = clamp(f.reverbMix ?? 0, 0, 1)
  const wantIR = f.reverbIR ?? null
  if (rMix > 0.001) {
    if (!chain.convolver) {
      // first build — create the whole wet path
      const size = clamp(f.reverbSize ?? 0.6, 0.2, 1)
      const conv = ctx.createConvolver()
      conv.buffer = wantIR ? makeSpaceImpulse(ctx, wantIR, size) : makeImpulse(ctx, 0.4 + 2.8 * size)
      chain.reverbIRId = wantIR ?? undefined
      const predelay = ctx.createDelay(0.25)
      const damp = ctx.createBiquadFilter()
      damp.type = 'lowpass'
      damp.frequency.value = 12000
      const wet = ctx.createGain()
      chain.modOut.connect(predelay)
      predelay.connect(conv)
      conv.connect(damp)
      damp.connect(wet)
      wet.connect(chain.sum)
      chain.convolver = conv
      chain.reverbWet = wet
      chain.reverbPredelay = predelay
      chain.reverbDamp = damp
    } else if ((chain.reverbIRId ?? null) !== (wantIR ?? null)) {
      // space changed — swap the IR, keep the rest of the wet path
      const size = clamp(f.reverbSize ?? 0.6, 0.2, 1)
      chain.convolver.buffer = wantIR ? makeSpaceImpulse(ctx, wantIR, size) : makeImpulse(ctx, 0.4 + 2.8 * size)
      chain.reverbIRId = wantIR ?? undefined
    }
    set(chain.reverbPredelay!.delayTime, clamp(f.reverbPredelay ?? 0, 0, 0.25))
    set(chain.reverbDamp!.frequency, 1200 + (1 - clamp(f.reverbDamp ?? 0, 0, 1)) * 10800)
    set(chain.reverbWet!.gain, rMix * 0.8)
  } else if (chain.reverbWet) {
    set(chain.reverbWet.gain, 0)
  }
  // binaural spatializer — wet/dry flip; position the panner + listener
  const spatOn = !!f.spatial
  set(chain.spatDry.gain, spatOn ? 0 : 1)
  set(chain.spatWet.gain, spatOn ? 1 : 0)
  if (spatOn) {
    try {
      const px = clamp(f.spatialX ?? 0, -1, 1)
      const py = clamp(f.spatialY ?? 0, -1, 1)
      const pz = clamp(0.5 + 7.5 * clamp(f.spatialDist ?? 0.4, 0, 1), 0.5, 8)
      const pos = chain.panner.positionX
      if (pos) {
        set(pos, px * 4)
        set(chain.panner.positionY, py * 3)
        set(chain.panner.positionZ, -pz)
      } else {
        ;(chain.panner as unknown as { setPosition?: (x: number, y: number, z: number) => void }).setPosition?.(px * 4, py * 3, -pz)
      }
      const listener = ctx.listener
      if (listener.positionX) {
        set(listener.positionX, 0)
        set(listener.positionY, 0)
        set(listener.positionZ, 0)
        set(listener.forwardX, 0)
        set(listener.forwardY, 0)
        set(listener.forwardZ, -1)
        set(listener.upX, 0)
        set(listener.upY, 1)
        set(listener.upZ, 0)
      }
    } catch {
      /* listener setup optional */
    }
  }
  // brickwall limiters (post-sum) — soft tanh knee and/or hard clamp;
  // curve = null keeps the shaper identity when off
  const softCeil = clamp(f.limiter ?? 0, -24, -0.5)
  const hardCeil = clamp(f.hardLimit ?? 0, -24, -0.5)
  chain.limSoft.curve = softCeil < -0.4 ? limiterCurve('soft', softCeil) : null
  chain.limHard.curve = hardCeil < -0.4 ? limiterCurve('hard', hardCeil) : null
}

/** Deterministic noise-decay impulse response (shared reverb IR). */
export function makeImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const sec = Math.round(clamp(seconds, 0.2, 3.2) * 10) / 10
  const rate = ctx.sampleRate
  const len = Math.max(1, Math.floor(rate * sec))
  const buf = ctx.createBuffer(2, len, rate)
  for (let c = 0; c < 2; c++) {
    const data = buf.getChannelData(c)
    // simple LCG noise — deterministic, plenty for a reverb tail
    let seed = 0x2f6e2b1 + c * 7919
    for (let i = 0; i < len; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const t = i / len
      data[i] = ((seed / 0xffffffff) * 2 - 1) * Math.pow(1 - t, 2.4) * (1 - t * 0.2)
    }
  }
  return buf
}

/* ---------------- per-track 3-band EQ (Day 23 — mixer) ---------------- */

/** Per-track strip stage (Day 23/27) — input → low shelf 200 → mid peak 1.2k → high shelf 4.2k → pan → output. */
export interface TrackEqChain {
  input: GainNode
  output: GainNode
  low: BiquadFilterNode
  mid: BiquadFilterNode
  high: BiquadFilterNode
  /** stereo position of the whole track (Day 27) */
  pan: AudioNode
}

/** Build a transparent (0 dB, centered) per-track strip stage. */
export function buildTrackEq(ctx: BaseAudioContext): TrackEqChain {
  const input = ctx.createGain()
  const output = ctx.createGain()
  const low = ctx.createBiquadFilter()
  low.type = 'lowshelf'
  low.frequency.value = 200
  const mid = ctx.createBiquadFilter()
  mid.type = 'peaking'
  mid.frequency.value = 1200
  mid.Q.value = 0.9
  const high = ctx.createBiquadFilter()
  high.type = 'highshelf'
  high.frequency.value = 4200
  const pan: AudioNode =
    typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : ctx.createGain()
  input.connect(low)
  low.connect(mid)
  mid.connect(high)
  high.connect(pan)
  pan.connect(output)
  return { input, output, low, mid, high, pan }
}

/** Push a Track's EQ + pan values into its strip (setTargetAtTime for click-free moves). */
export function applyTrackEq(
  ctx: BaseAudioContext,
  teq: TrackEqChain,
  track: Pick<Track, 'eqLow' | 'eqMid' | 'eqHigh' | 'pan'>
) {
  const t = ctx.currentTime
  const set = (param: AudioParam, v: number) => {
    try {
      param.setTargetAtTime(v, t, 0.02)
    } catch {
      param.value = v
    }
  }
  set(teq.low.gain, clamp(track.eqLow ?? 0, -24, 24))
  set(teq.mid.gain, clamp(track.eqMid ?? 0, -24, 24))
  set(teq.high.gain, clamp(track.eqHigh ?? 0, -24, 24))
  const panParam = (teq.pan as StereoPannerNode).pan
  if (panParam) set(panParam, clamp(track.pan ?? 0, -1, 1))
}

/* ---------------- offline project mixdown ---------------- */

export interface MixdownOptions {
  sampleRate: 44100 | 48000
  channels: 1 | 2
  /** Day 30 — master trim in dB applied on top of the mix (loudness two-pass uses this) */
  masterGainDb?: number
  onProgress?: (p: number) => void
}

/** Engine-mirrored fade envelope (fadeIn/fadeOut with Day 28 curve shapes). */
function fadeFactorLocal(clip: Clip, tLocal: number): number {
  let alpha = 1
  if (clip.fadeIn > 0.01) alpha *= fadeCurveFactor(clip.fadeInCurve, tLocal / clip.fadeIn)
  if (clip.fadeOut > 0.01) alpha *= fadeCurveFactor(clip.fadeOutCurve, (clip.duration - tLocal) / clip.fadeOut)
  return alpha
}

/* ---------------- auto-duck v2 (Day 25 — threshold-based) ---------------- */

export const DUCK_HOP_MS = 10

/**
 * Shared auto-duck envelope (Day 25): given a per-hop speech-level series and
 * the clip's threshold/depth, returns the duck GAIN per hop — 1 when the
 * speech is under the threshold, 1 − depth while it is over, smoothed with a
 * 60 ms attack and a 450 ms release (one-pole per hop). Used verbatim by the
 * offline mixdown; the live engine runs the same state machine per frame.
 */
export function computeDuckEnvelope(
  levels: Float32Array,
  opts: { threshold: number; depth: number; attackMs?: number; releaseMs?: number; hopMs?: number }
): Float32Array {
  const hopMs = opts.hopMs ?? DUCK_HOP_MS
  const attack = Math.exp(-hopMs / Math.max(5, opts.attackMs ?? 60))
  const release = Math.exp(-hopMs / Math.max(20, opts.releaseMs ?? 450))
  const ducked = 1 - clamp(opts.depth, 0, 0.95)
  const out = new Float32Array(levels.length)
  let env = 1
  for (let i = 0; i < levels.length; i++) {
    const over = levels[i] > opts.threshold
    const target = over ? ducked : 1
    const a = target < env ? attack : release
    env = a * env + (1 - a) * target
    out[i] = env
  }
  return out
}

/**
 * Measure the speech (video-audio) level series for the offline mixdown: max
 * RMS across audible video clips per hop, sampled from the decoded buffers
 * with each clip's speed/trim taken into account.
 */
function buildSpeechLevels(
  project: Project,
  bufferCache: Map<string, AudioBuffer>,
  sr: number,
  totalSec: number,
  mediaMap?: Map<string, MediaAssetRuntime>
): Float32Array | null {
  const speechClips = project.clips.filter((c) => {
    if (c.kind !== 'video' || c.muted || c.reverse || !c.mediaId) return false
    if ((c.volume ?? 0) <= 0.02) return false
    const track = project.tracks.find((tr) => tr.id === c.trackId)
    return !!track && !track.muted
  })
  if (!speechClips.length) return null
  const hops = Math.max(1, Math.ceil((totalSec * 1000) / DUCK_HOP_MS))
  const levels = new Float32Array(hops)
  const win = Math.max(1, Math.floor(sr * 0.03)) // 30 ms analysis window
  for (const clip of speechClips) {
    const decoded = bufferCache.get(clip.mediaId!)
    if (!decoded) continue
    const speed = clamp(clip.speed, 0.0625, 16)
    const data0 = decoded.getChannelData(0)
    const data1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : data0
    for (let h = 0; h < hops; h++) {
      const t = (h * DUCK_HOP_MS) / 1000
      if (t < clip.start || t >= clip.start + clip.duration) continue
      const srcT = clip.trimStart + (t - clip.start) * speed
      const center = Math.floor(srcT * sr)
      if (center < 0 || center >= decoded.length) continue
      // Day 29 — a normalized video clip speaks louder; the duck threshold
      // hears the normalized level, same as the live engine.
      const speechGain = (clip.volume ?? 1) * normalizeGainFor(clip.normalize, mediaMap?.get(clip.mediaId!))
      let sum = 0
      let n = 0
      for (let i = -win / 2; i < win / 2; i++) {
        const idx = center + i
        if (idx < 0 || idx >= decoded.length) continue
        const v = (data0[idx] + data1[idx]) * 0.5 * speechGain
        sum += v * v
        n++
      }
      const rms = n ? Math.sqrt(sum / n) : 0
      if (rms > levels[h]) levels[h] = rms
    }
  }
  return levels
}

/** Auto-duck v2: envelope lookup at t (hop index), v1 overlap fallback without one. */
function duckFactorLocal(
  project: Project,
  clip: Clip,
  t: number,
  duckEnv?: Float32Array
): number {
  if (!clip.autoDuck || clip.kind !== 'audio') return 1
  const depth = clamp(clip.duckDepth ?? 0.68, 0, 0.95)
  if (duckEnv) {
    const idx = clamp(Math.floor((t * 1000) / DUCK_HOP_MS), 0, duckEnv.length - 1)
    return duckEnv[idx]
  }
  // fallback: plain overlap ducking (no decoded speech available)
  for (const other of project.clips) {
    if (other.kind !== 'video' || other.muted || other.volume <= 0.02) continue
    if (t >= other.start && t < other.start + other.duration) {
      const otherTrack = project.tracks.find((tr) => tr.id === other.trackId)
      if (otherTrack && !otherTrack.muted) {
        return 1 - depth
      }
    }
  }
  return 1
}

/**
 * Render the project's complete audio mix offline (faster than real time):
 * every unmuted video/audio clip through its FX chain, with clip volume,
 * track volume, mute/solo, fades and auto-duck — then return the AudioBuffer.
 * Reversed clips are skipped (silent in the engine as well).
 */
export async function renderProjectAudio(
  rawProject: Project,
  mediaMap: Map<string, MediaAssetRuntime>,
  opts: MixdownOptions
): Promise<AudioBuffer> {
  // compound containers are flattened so their children mix exactly where
  // the preview engine places them
  const project = resolveNestedProject(rawProject)
  const sr = opts.sampleRate
  const anySolo = project.tracks.some((tr) => tr.solo)

  const audibleClips = project.clips.filter((c) => {
    if (c.kind !== 'video' && c.kind !== 'audio') return false
    if (c.muted || c.reverse || !c.mediaId) return false
    if ((c.volume ?? 0) <= 0.001) return false
    const track = project.tracks.find((tr) => tr.id === c.trackId)
    if (!track) return false
    if (track.kind !== 'audio' && track.kind !== 'video') return false
    return !track.muted && (!anySolo || !!track.solo)
  })

  const duration = Math.max(projectDuration(project), 0.1)
  const needsTail = audibleClips.some(
    (c) => (c.audioFx?.reverbMix ?? 0) > 0.001 || (c.audioFx?.delayMix ?? 0) > 0.001
  )
  const total = duration + (needsTail ? 2 : 0.25)
  const OfflineCtor =
    typeof OfflineAudioContext !== 'undefined'
      ? OfflineAudioContext
      : (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext
  if (!OfflineCtor) throw new Error('OfflineAudioContext is not supported in this browser')
  const ctx = new OfflineCtor(opts.channels, Math.ceil(total * sr), sr)

  // pitch-shifting clips need the granular worklet inside the offline context
  if (audibleClips.some((c) => Math.abs(c.audioFx?.pitch ?? 0) > 0.01)) {
    await ensurePitchModule(ctx)
  }
  // formant-shifting clips (Day 21) need the STFT worklet inside the offline context
  if (audibleClips.some((c) => Math.abs(c.audioFx?.formant ?? 0) > 0.01)) {
    await ensureFormantModule(ctx)
  }
  // gate + de-noise clips (Day 24) need their worklets inside the offline context
  if (audibleClips.some((c) => c.audioFx?.gate)) {
    await ensureGateModule(ctx)
  }
  if (audibleClips.some((c) => (c.audioFx?.denoise ?? 0) > 0.005)) {
    await ensureDenoiseModule(ctx)
  }
  // expander / de-reverb clips need the shared worklet inside the offline context
  if (audibleClips.some((c) => (c.audioFx?.expander ?? 0) > 0.005 || (c.audioFx?.deReverb ?? 0) > 0.005)) {
    await ensureExpanderModule(ctx)
  }

  // decode every needed asset once (faster-than-real-time offline decode)
  const bufferCache = new Map<string, AudioBuffer>()
  let decodeDone = 0
  const uniqueMedia = [...new Set(audibleClips.map((c) => c.mediaId!))]
  for (const mediaId of uniqueMedia) {
    const asset = mediaMap.get(mediaId)
    if (!asset?.rawBlob) throw new Error('Media asset is missing — re-import the file and retry')
    const buf = await decodeSource(asset.rawBlob)
    bufferCache.set(mediaId, buf)
    decodeDone++
    opts.onProgress?.(0.15 + 0.5 * (decodeDone / Math.max(1, uniqueMedia.length)))
  }

  const master = ctx.createGain()
  master.gain.value = Math.pow(10, (opts.masterGainDb ?? 0) / 20)
  master.connect(ctx.destination)

  // Day 25 — threshold-based auto-duck: one envelope per ducking clip (own
  // threshold + depth), all driven by the same decoded speech-level series
  const duckClips = audibleClips.filter((c) => c.autoDuck && c.kind === 'audio')
  let duckEnvs: Map<string, Float32Array> | undefined
  if (duckClips.length) {
    const speechLevels = buildSpeechLevels(project, bufferCache, sr, total, mediaMap)
    if (speechLevels) {
      duckEnvs = new Map()
      for (const c of duckClips) {
        duckEnvs.set(
          c.id,
          computeDuckEnvelope(speechLevels, {
            threshold: clamp(c.duckThreshold ?? 0.07, 0.005, 0.9),
            depth: clamp(c.duckDepth ?? 0.68, 0, 0.95),
          })
        )
      }
    }
  }
  const trackEqChains = new Map<string, TrackEqChain>()
  // post-v1.1.0 — submix buses: tracks assigned a bus route through its gain
  // before the master (mirrors the live engine)
  const busGains = new Map<string, GainNode>()
  const busesInUse = [...new Set(project.tracks.map((tr) => tr.busId).filter((b): b is string => !!b))]
  for (const busId of busesInUse) {
    const bus = ctx.createGain()
    bus.gain.value = project.buses?.[busId] ?? 1
    bus.connect(master)
    busGains.set(busId, bus)
  }
  const trackTarget = (trackId: string): AudioNode => {
    const tr = project.tracks.find((t) => t.id === trackId)
    const bus = tr?.busId ? busGains.get(tr.busId) : undefined
    return bus ?? master
  }
  for (const tr of project.tracks) {
    const any = (tr.eqLow ?? 0) !== 0 || (tr.eqMid ?? 0) !== 0 || (tr.eqHigh ?? 0) !== 0
    if (!any) continue
    const teq = buildTrackEq(ctx)
    applyTrackEq(ctx, teq, tr)
    teq.output.connect(trackTarget(tr.id))
    trackEqChains.set(tr.id, teq)
  }

  for (const clip of audibleClips) {
    const decoded = bufferCache.get(clip.mediaId!)
    if (!decoded) continue
    const track = project.tracks.find((tr) => tr.id === clip.trackId)
    if (!track) continue
    const speed = clamp(clip.speed, 0.0625, 16)
    const src = ctx.createBufferSource()
    src.buffer = decoded
    src.playbackRate.value = speed

    const chain = buildFxChain(ctx)
    applyClipFx(ctx, chain, clip.audioFx ?? undefined)
    src.connect(chain.pan)

    const gain = ctx.createGain()
    chain.limOut.connect(gain)
    // Day 23 — route through the track's 3-band EQ stage when the mixer has one;
    // post-v1.1.0 — through the track's submix bus when assigned
    const teq = trackEqChains.get(clip.trackId)
    if (teq) gain.connect(teq.input)
    else gain.connect(trackTarget(clip.trackId))

    // volume envelope: clip volume × normalize × track volume × fade × duck
    const env = duckEnvs?.get(clip.id)
    const norm = normalizeGainFor(clip.normalize, mediaMap.get(clip.mediaId!))
    const t0 = clip.start
    const t1 = clip.start + clip.duration
    const fadeIn = Math.min(clip.fadeIn > 0.01 ? clip.fadeIn : 0, clip.duration)
    const fadeOut = Math.min(clip.fadeOut > 0.01 ? clip.fadeOut : 0, clip.duration)
    const g = gain.gain
    if (env) {
      // Day 25 — ducking changes over time: automate fade × duck every 50 ms
      const base = clamp((clip.volume ?? 1) * (track.volume ?? 1) * norm, 0, 4)
      const step = 0.05
      g.setValueAtTime(0, Math.max(0, t0 - 0.002))
      for (let t = t0; t < t1; t += step) {
        const tl = t - t0
        const fade = fadeFactorLocal(clip, tl)
        const duck = duckFactorLocal(project, clip, t, env)
        g.linearRampToValueAtTime(clamp(base * fade * duck, 0, 4), t)
      }
      g.linearRampToValueAtTime(0, t1 + 0.005)
    } else {
      const duck = duckFactorLocal(project, clip, clip.start)
      const peak = clamp((clip.volume ?? 1) * (track.volume ?? 1) * duck * norm, 0, 4)
      g.setValueAtTime(0, Math.max(0, t0 - 0.002))
      if (fadeIn > 0.01) {
        g.linearRampToValueAtTime(peak, t0 + fadeIn)
      } else {
        g.setValueAtTime(peak, t0)
      }
      if (fadeOut > 0.01) {
        g.setValueAtTime(peak, Math.max(t0 + fadeIn + 0.001, t1 - fadeOut))
        g.linearRampToValueAtTime(0, t1)
      } else {
        g.setValueAtTime(peak, t1)
      }
      g.linearRampToValueAtTime(0, t1 + 0.005)
    }

    const offset = clamp(clip.trimStart, 0, Math.max(0, decoded.duration - 0.01))
    try {
      src.start(Math.max(0, t0), offset, clip.duration * speed)
    } catch {
      // zero-length or out-of-range source — skip silently
    }
  }

  opts.onProgress?.(0.7)
  const rendered = await ctx.startRendering()
  opts.onProgress?.(0.95)
  return rendered
}

/* ---------------- encoders ---------------- */

/** Metadata embedded in WAV INFO chunks (and PNG tEXt / export dialogs). */
export interface ExportMetadata {
  title?: string
  creator?: string
  comment?: string
}

/**
 * Encode an AudioBuffer as a 16-bit PCM WAV. With `metadata`, a LIST INFO
 * chunk (INAM/IART/ICMT) is written between the fmt and data chunks — real
 * container metadata readers (ffprobe, VLC, DAWs) can read back.
 */
export function encodeWav(buffer: AudioBuffer, metadata?: ExportMetadata): Blob {
  const channels = Math.min(2, buffer.numberOfChannels)
  const frames = buffer.length
  const dataBytes = frames * channels * 2

  // optional LIST INFO chunk (even-padded, 4-byte aligned values)
  let infoChunk: number[] | null = null
  if (metadata && (metadata.title || metadata.creator || metadata.comment)) {
    const fields: Array<{ id: string; value: string }> = []
    if (metadata.title) fields.push({ id: 'INAM', value: metadata.title })
    if (metadata.creator) fields.push({ id: 'IART', value: metadata.creator })
    if (metadata.comment) fields.push({ id: 'ICMT', value: metadata.comment })
    const info: number[] = [...fourccArr('INFO')]
    for (const f of fields) {
      const val = Array.from(f.value).map((c) => c.charCodeAt(0))
      const size = val.length + (val.length % 2) // null terminator + even pad
      info.push(...fourccArr(f.id), ...u32leArr(size), ...val, 0)
      if (val.length % 2 === 1) info.push(0)
    }
    infoChunk = [...fourccArr('LIST'), ...u32leArr(info.length), ...info]
  }

  const headerSize = 44 + (infoChunk ? infoChunk.length : 0)
  const out = new ArrayBuffer(headerSize + dataBytes)
  const view = new DataView(out)
  const writeString = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  writeString(0, 'RIFF')
  view.setUint32(4, out.byteLength - 8, true)
  writeString(8, 'WAVE')
  writeString(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, channels, true)
  view.setUint32(24, buffer.sampleRate, true)
  view.setUint32(28, buffer.sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  let offset = 36
  if (infoChunk) {
    for (const b of infoChunk) view.setUint8(offset++, b)
  }
  writeString(offset, 'data')
  view.setUint32(offset + 4, dataBytes, true)
  offset += 8
  const chans: Float32Array[] = []
  for (let c = 0; c < channels; c++) chans.push(buffer.getChannelData(c))
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const v = clamp(chans[c][i], -1, 1)
      view.setInt16(offset, v < 0 ? v * 0x8000 : v * 0x7fff, true)
      offset += 2
    }
  }
  return new Blob([out], { type: 'audio/wav' })
}

function fourccArr(s: string): Uint8Array {
  const out = new Uint8Array(4)
  for (let i = 0; i < 4; i++) out[i] = s.charCodeAt(i) & 0xff
  return out
}
function u32leArr(v: number): number[] {
  return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]
}

/**
 * Inject tEXt metadata chunks into a PNG buffer (before IEND) — real PNG
 * metadata readable by image tools. Title/creator/comment → Title/Author/
 * Description keywords.
 */
export function injectPngMetadata(png: Uint8Array, meta: ExportMetadata): Uint8Array {
  const enc = new TextEncoder()
  const fields: Array<[string, string]> = []
  if (meta.title) fields.push(['Title', meta.title])
  if (meta.creator) fields.push(['Author', meta.creator])
  if (meta.comment) fields.push(['Description', meta.comment])
  if (!fields.length) return png
  const chunks: Uint8Array[] = []
  for (const [key, value] of fields) {
    const data = new Uint8Array([...enc.encode(key), 0, ...enc.encode(value)])
    const size = 12 + data.length
    const chunk = new Uint8Array(size)
    const dv = new DataView(chunk.buffer)
    dv.setUint32(0, data.length)
    chunk.set(enc.encode('tEXt'), 4)
    chunk.set(data, 8)
    dv.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)))
    chunks.push(chunk)
  }
  // find IEND and splice
  const dv0 = new DataView(png.buffer, png.byteOffset, png.byteLength)
  let iendAt = -1
  for (let off = 8; off + 8 <= png.length; ) {
    const len = dv0.getUint32(off)
    const type = String.fromCharCode(png[off + 4], png[off + 5], png[off + 6], png[off + 7])
    if (type === 'IEND') {
      iendAt = off
      break
    }
    off += 12 + len
  }
  if (iendAt < 0) return png
  const inserted = chunks.reduce((a, c) => a + c.length, 0)
  const out = new Uint8Array(png.length + inserted)
  out.set(png.subarray(0, iendAt), 0)
  let w = iendAt
  for (const c of chunks) {
    out.set(c, w)
    w += c.length
  }
  out.set(png.subarray(iendAt), w)
  return out
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i]
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  return (c ^ 0xffffffff) >>> 0
}

/** Encode an AudioBuffer as MP3 (lame) at the requested bitrate. */
export async function encodeMp3(buffer: AudioBuffer, kbps: 128 | 192 | 320): Promise<Blob> {
  const { Mp3Encoder } = await import('@breezystack/lamejs')
  const channels = Math.min(2, buffer.numberOfChannels)
  const enc = new Mp3Encoder(channels, buffer.sampleRate, kbps)
  const left = buffer.getChannelData(0)
  const right = channels > 1 ? buffer.getChannelData(1) : left
  const toInt16 = (f: Float32Array): Int16Array => {
    const out = new Int16Array(f.length)
    for (let i = 0; i < f.length; i++) {
      const v = clamp(f[i], -1, 1)
      out[i] = v < 0 ? v * 0x8000 : v * 0x7fff
    }
    return out
  }
  const l = toInt16(left)
  const r = toInt16(right)
  const blockSize = 1152
  const chunks: Uint8Array[] = []
  for (let i = 0; i < l.length; i += blockSize) {
    const lc = l.subarray(i, i + blockSize)
    const rc = channels > 1 ? r.subarray(i, i + blockSize) : undefined
    const encoded = channels > 1 ? enc.encodeBuffer(lc, rc!) : enc.encodeBuffer(lc)
    if (encoded.length > 0) chunks.push(new Uint8Array(encoded))
  }
  const end = enc.flush()
  if (end.length > 0) chunks.push(new Uint8Array(end))
  return new Blob(chunks as BlobPart[], { type: 'audio/mpeg' })
}

/* ---------------- EQ QA harness (Day 23 — real-DSP receipts) ---------------- */

if (typeof window !== 'undefined') {
  ;(window as unknown as { __ncEqHarness?: unknown }).__ncEqHarness = runEqHarness
}

/**
 * Offline EQ receipt: renders deterministic white noise through the REAL
 * shared chain (buildFxChain + applyClipFx) and optionally a real per-track
 * EQ stage (buildTrackEq + applyTrackEq), then returns integrated band
 * energies (Goertzel grid) for bypass vs EQ so QA can verify the shaping.
 *
 *   'eq10'     → clip 10-band: +12 dB at 1 k, flat elsewhere
 *   'track-eq' → per-track: low +12 dB, high −12 dB (mixer EQ stage)
 *   'gate'     → Day 24: quiet noise (below threshold) gated down, loud tone passes
 *   'denoise'  → Day 24: steady noise floor subtracted spectrally
 *   'track-pan' → Day 27: per-track pan hard L/R vs center (per-channel RMS)
 *   'fade-curves' → Day 28: linear/ease/hold fade envelopes (shared curve math)
 *   'pingpong'   → Day 28: ping-pong delay alternates repeats L then R
 *   'dynamics'   → post-v1.1.0: limiter/hard-limit ceilings, notch depth, de-hum
 *                  harmonics cut, de-esser band ratio, multiband compression,
 *                  expander quiet-cut, dereverb tail-cut, analog darkening
 */
async function runEqHarness(spec: 'eq10' | 'track-eq' | 'gate' | 'denoise' | 'track-pan' | 'fade-curves' | 'pingpong' | 'dynamics') {
  const sr = 44100
  const OfflineCtor =
    typeof OfflineAudioContext !== 'undefined'
      ? OfflineAudioContext
      : (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext
  if (!OfflineCtor) throw new Error('OfflineAudioContext unavailable')

  const render = async (fx: ClipAudioFx | undefined, track: Pick<Track, 'eqLow' | 'eqMid' | 'eqHigh'> | undefined) => {
    const ctx = new OfflineCtor(1, Math.ceil(sr * 1.2), sr)
    const chain = buildFxChain(ctx)
    applyClipFx(ctx, chain, fx)
    let out: AudioNode = chain.limOut
    if (track) {
      const teq = buildTrackEq(ctx)
      applyTrackEq(ctx, teq, track)
      chain.limOut.connect(teq.input)
      out = teq.output
    }
    const buf = ctx.createBuffer(1, Math.ceil(sr * 1.2), sr)
    const d = buf.getChannelData(0)
    let seed = 0x5f3759df
    for (let i = 0; i < d.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      d[i] = (seed / 0xffffffff) * 2 - 1
    }
    const s = ctx.createBufferSource()
    s.buffer = buf
    s.connect(chain.pan)
    out.connect(ctx.destination)
    s.start(0)
    s.stop(1.2)
    const rendered = await ctx.startRendering()
    const seg = rendered.getChannelData(0).slice(Math.floor(sr * 0.15), Math.floor(sr * 1.1))
    const band = (lo: number, hi: number, step: number) => {
      let e = 0
      for (let f = lo; f <= hi; f += step) {
        const m = goertzelMag(seg, sr, f)
        e += m * m
      }
      return e
    }
    return {
      b250: band(180, 320, 10),
      b1k: band(700, 1400, 20),
      b4k: band(3200, 5200, 40),
      low: band(60, 250, 10),
      mid: band(500, 2500, 25),
      high: band(4000, 8000, 40),
    }
  }

  if (spec === 'fade-curves') {
    // Day 28 — render a tone whose gain follows the REAL shared
    // fadeCurveFactor over a 1 s fade-in; sample RMS at 25% / 60% of the
    // window for each shape (linear / ease / hold).
    const renderFade = async (curve: 'linear' | 'ease' | 'hold') => {
      const ctx = new OfflineCtor(1, Math.ceil(sr * 1.2), sr)
      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.value = 440
      const g = ctx.createGain()
      // envelope automation stepping the shared curve every 10 ms
      const step = 0.01
      g.gain.setValueAtTime(fadeCurveFactor(curve, 0), 0)
      for (let t = step; t <= 1.0 + 1e-9; t += step) {
        g.gain.linearRampToValueAtTime(fadeCurveFactor(curve, Math.min(1, t)), t)
      }
      osc.connect(g)
      g.connect(ctx.destination)
      osc.start(0)
      osc.stop(1.2)
      const r = await ctx.startRendering()
      const d = r.getChannelData(0)
      const rmsAt = (from: number, to: number) => {
        let a = 0
        const i0 = Math.floor(sr * from)
        const i1 = Math.floor(sr * to)
        for (let i = i0; i < i1; i++) a += d[i] * d[i]
        return Math.sqrt(a / (i1 - i0))
      }
      return { at25: rmsAt(0.2, 0.3), at60: rmsAt(0.55, 0.65), full: rmsAt(1.05, 1.15) }
    }
    const [lin, ea, hd] = await Promise.all([renderFade('linear'), renderFade('ease'), renderFade('hold')])
    return {
      spec,
      linearAt25: +lin.at25.toFixed(4),
      easeAt25: +ea.at25.toFixed(4),
      holdAt25: +hd.at25.toFixed(4),
      linearAt60: +lin.at60.toFixed(4),
      easeAt60: +ea.at60.toFixed(4),
      holdAt60: +hd.at60.toFixed(4),
      allFull: +((lin.full + ea.full + hd.full) / 3).toFixed(4),
    }
  }
  if (spec === 'pingpong') {
    // Day 28 — impulse into the real chain with ping-pong delay: repeats must
    // alternate L (first) then R, with delayTime spacing.
    const ctx = new OfflineCtor(2, Math.ceil(sr * 1.5), sr)
    const chain = buildFxChain(ctx)
    applyClipFx(ctx, chain, {
      delayMix: 1,
      delayTime: 0.2,
      delayFeedback: 0.5,
      delayPingPong: true,
      highPass: 0,
      lowPass: 0,
    } as ClipAudioFx)
    const buf = ctx.createBuffer(1, Math.ceil(sr * 0.005), sr)
    const d = buf.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = (1 - i / d.length) * 0.9
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(chain.pan)
    chain.limOut.connect(ctx.destination)
    src.start(0)
    const r = await ctx.startRendering()
    const l = r.getChannelData(0)
    const r0 = r.getChannelData(1)
    const rmsWin = (x: Float32Array, from: number, to: number) => {
      let a = 0
      const i0 = Math.floor(sr * from)
      const i1 = Math.floor(sr * to)
      for (let i = i0; i < i1; i++) a += x[i] * x[i]
      return Math.sqrt(a / (i1 - i0))
    }
    // window 1: 0.21–0.28 s (first repeat, LEFT); window 2: 0.41–0.48 s (second, RIGHT)
    return {
      spec,
      firstRepeatL: +rmsWin(l, 0.21, 0.28).toFixed(4),
      firstRepeatR: +rmsWin(r0, 0.21, 0.28).toFixed(4),
      secondRepeatL: +rmsWin(l, 0.41, 0.48).toFixed(4),
      secondRepeatR: +rmsWin(r0, 0.41, 0.48).toFixed(4),
      alternation: +((rmsWin(r0, 0.41, 0.48) / (rmsWin(l, 0.41, 0.48) + 1e-9)) / (rmsWin(r0, 0.21, 0.28) / (rmsWin(l, 0.21, 0.28) + 1e-9))).toFixed(4),
    }
  }
  if (spec === 'track-pan') {
    // Day 27 — pan the whole track hard left/right: mono noise through the
    // real strip; compare per-channel band energies.
    const renderPan = async (pan: number) => {
      const ctx = new OfflineCtor(2, Math.ceil(sr * 1.2), sr)
      const chain = buildFxChain(ctx)
      applyClipFx(ctx, chain, undefined)
      const teq = buildTrackEq(ctx)
      applyTrackEq(ctx, teq, { eqLow: 0, eqMid: 0, eqHigh: 0, pan })
      chain.limOut.connect(teq.input)
      teq.output.connect(ctx.destination)
      const buf = ctx.createBuffer(1, Math.ceil(sr * 1.2), sr)
      const d = buf.getChannelData(0)
      let seed = 0x5f3759df
      for (let i = 0; i < d.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        d[i] = (seed / 0xffffffff) * 2 - 1
      }
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.connect(chain.pan)
      src.start(0)
      src.stop(1.2)
      const r = await ctx.startRendering()
      const l = r.getChannelData(0)
      const r0 = r.getChannelData(1)
      const rms = (x: Float32Array) => {
        let a = 0
        for (let i = Math.floor(sr * 0.15); i < Math.floor(sr * 1.1); i++) a += x[i] * x[i]
        return Math.sqrt(a / (sr * 0.95))
      }
      return { l: rms(l), r: rms(r0) }
    }
    const [c, lft, rgt] = await Promise.all([renderPan(0), renderPan(-1), renderPan(1)])
    return {
      spec,
      centerLR: +(c.l / (c.r + 1e-9)).toFixed(4),
      leftLR: +(lft.l / (lft.r + 1e-9)).toFixed(4),
      rightLR: +(rgt.r / (rgt.l + 1e-9)).toFixed(4),
    }
  }
  if (spec === 'eq10') {
    const eq10 = [0, 0, 0, 0, 0, 12, 0, 0, 0, 0]
    const [inB, outB] = await Promise.all([render(undefined, undefined), render({ eq10 } as ClipAudioFx, undefined)])
    const midRef = (b: { b250: number; b1k: number; b4k: number; low: number; mid: number; high: number }) =>
      Math.max(b.b250, b.b4k, 1e-9)
    return {
      spec,
      inB1kVsNeighbors: +(inB.b1k / midRef(inB)).toFixed(4),
      outB1kVsNeighbors: +(outB.b1k / midRef(outB)).toFixed(4),
      boost: +((outB.b1k / midRef(outB)) / (inB.b1k / midRef(inB))).toFixed(4),
    }
  }
  if (spec === 'gate') {
    // probe: 0.55 s of −54 dB-peak noise (hiss below threshold) then a 0.5 s
    // −6 dB tone burst above it — gate must mute the hiss and pass the tone.
    const renderGate = async (fx: ClipAudioFx | undefined) => {
      const ctx = new OfflineCtor(2, Math.ceil(sr * 1.4), sr)
      await ensureGateModule(ctx)
      const chain = buildFxChain(ctx)
      applyClipFx(ctx, chain, fx)
      const buf = ctx.createBuffer(1, Math.ceil(sr * 1.4), sr)
      const d = buf.getChannelData(0)
      let seed = 0x1234abcd
      for (let i = 0; i < d.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        d[i] = ((seed / 0xffffffff) * 2 - 1) * 0.002 // ~−54 dB peak hiss
      }
      for (let i = Math.floor(sr * 0.55); i < Math.min(d.length, Math.floor(sr * 1.05)); i++) {
        d[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr)
      }
      const s = ctx.createBufferSource()
      s.buffer = buf
      s.connect(chain.pan)
      chain.limOut.connect(ctx.destination)
      s.start(0)
      s.stop(1.4)
      const r = await ctx.startRendering()
      const quiet = r.getChannelData(0).slice(Math.floor(sr * 0.2), Math.floor(sr * 0.5))
      const tone = r.getChannelData(0).slice(Math.floor(sr * 0.75), Math.floor(sr * 1.0))
      const rms = (x: Float32Array) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length)
      return { quietRms: rms(quiet), toneMag: goertzelMag(tone, sr, 440) }
    }
    const [b, g] = await Promise.all([
      renderGate(undefined),
      renderGate({ gate: true, gateThreshold: -45, gateRelease: 120 } as ClipAudioFx),
    ])
    return {
      spec,
      quietRmsBypass: +b.quietRms.toFixed(5),
      quietRmsGate: +g.quietRms.toFixed(5),
      gateSuppression: +(g.quietRms / (b.quietRms + 1e-9)).toFixed(4),
      toneMagBypass: +b.toneMag.toFixed(4),
      toneMagGate: +g.toneMag.toFixed(4),
      toneKeep: +(g.toneMag / (b.toneMag + 1e-9)).toFixed(4),
    }
  }
  if (spec === 'denoise') {
    // probe: steady white noise at a modest level — the auto-learned floor is
    // the noise itself, so spectral gating should cut broadband RMS hard.
    const renderDn = async (fx: ClipAudioFx | undefined) => {
      const ctx = new OfflineCtor(2, Math.ceil(sr * 1.4), sr)
      await ensureDenoiseModule(ctx)
      const chain = buildFxChain(ctx)
      applyClipFx(ctx, chain, fx)
      const buf = ctx.createBuffer(1, Math.ceil(sr * 1.4), sr)
      const d = buf.getChannelData(0)
      let seed = 0x5f3759df
      for (let i = 0; i < d.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        d[i] = ((seed / 0xffffffff) * 2 - 1) * 0.12
      }
      const s = ctx.createBufferSource()
      s.buffer = buf
      s.connect(chain.pan)
      chain.limOut.connect(ctx.destination)
      s.start(0)
      s.stop(1.4)
      const r = await ctx.startRendering()
      const seg = r.getChannelData(0).slice(Math.floor(sr * 0.3), Math.floor(sr * 1.3))
      const rms = Math.sqrt(seg.reduce((a, v) => a + v * v, 0) / seg.length)
      return rms
    }
    const [b, g] = await Promise.all([
      renderDn(undefined),
      renderDn({ denoise: 0.8 } as ClipAudioFx),
    ])
    return {
      spec,
      rmsBypass: +b.toFixed(5),
      rmsDenoise: +g.toFixed(5),
      noiseReduction: +(g / (b + 1e-9)).toFixed(4),
    }
  }
  if (spec === 'dynamics') {
    // post-v1.1.0 dynamics & repair batch — real-DSP receipts through the
    // shared chain (buildFxChain + applyClipFx + limOut).
    const renderFx = async (fx: ClipAudioFx | undefined, fill: (d: Float32Array) => void, dur = 1.3) => {
      const ctx = new OfflineCtor(1, Math.ceil(sr * dur), sr)
      const needExp = (fx?.expander ?? 0) > 0.005 || (fx?.deReverb ?? 0) > 0.005
      if (needExp) await ensureExpanderModule(ctx)
      const chain = buildFxChain(ctx)
      applyClipFx(ctx, chain, fx)
      const buf = ctx.createBuffer(1, Math.ceil(sr * dur), sr)
      fill(buf.getChannelData(0))
      const s = ctx.createBufferSource()
      s.buffer = buf
      s.connect(chain.pan)
      chain.limOut.connect(ctx.destination)
      s.start(0)
      s.stop(dur)
      const r = await ctx.startRendering()
      return r.getChannelData(0)
    }
    const peakOf = (x: Float32Array, from = 0.15, to = 1.15) => {
      let p = 0
      for (let i = Math.floor(sr * from); i < Math.floor(sr * to); i++) p = Math.max(p, Math.abs(x[i]))
      return p
    }
    const rmsOf = (x: Float32Array, from: number, to: number) => {
      let a = 0
      const i0 = Math.floor(sr * from)
      const i1 = Math.floor(sr * to)
      for (let i = i0; i < i1; i++) a += x[i] * x[i]
      return Math.sqrt(a / Math.max(1, i1 - i0))
    }
    const bandE = (x: Float32Array, from: number, to: number, lo: number, hi: number, step: number) => {
      const seg = x.slice(Math.floor(sr * from), Math.floor(sr * to))
      let e = 0
      for (let f = lo; f <= hi; f += step) {
        const m = goertzelMag(seg, sr, f)
        e += m * m
      }
      return e
    }
    const sine19 = (d: Float32Array) => {
      for (let i = 0; i < d.length; i++) d[i] = Math.sin((2 * Math.PI * 220 * i) / sr) * 1.9
    }
    const noise = (amp: number) => (d: Float32Array) => {
      let seed = 0x5f3759df
      for (let i = 0; i < d.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        d[i] = ((seed / 0xffffffff) * 2 - 1) * amp
      }
    }
    // 1 — limiters: 1.9× boosted sine (peaks ≈ 1.9, way past full scale)
    const [limBypass, limSoft, limHard] = await Promise.all([
      renderFx(undefined, sine19, 1.2),
      renderFx({ limiter: -6 } as ClipAudioFx, sine19, 1.2),
      renderFx({ hardLimit: -6 } as ClipAudioFx, sine19, 1.2),
    ])
    const ceil = Math.pow(10, -6 / 20)
    // 2 — notch: noise + a strong 1 kHz tone; 1 kHz must fall, 800/1200 survive
    const notchIn = (d: Float32Array) => {
      let seed = 0x5f3759df
      for (let i = 0; i < d.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        d[i] = ((seed / 0xffffffff) * 2 - 1) * 0.15 + 0.4 * Math.sin((2 * Math.PI * 1000 * i) / sr)
      }
    }
    const [nB, nOn] = await Promise.all([renderFx(undefined, notchIn), renderFx({ notchFreq: 1000, notchQ: 12 } as ClipAudioFx, notchIn)])
    const toneVsSide = (x: Float32Array) =>
      (bandE(x, 0.2, 1.1, 1000, 1000, 1) + 1e-12) / (bandE(x, 0.2, 1.1, 780, 820, 5) + bandE(x, 0.2, 1.1, 1180, 1220, 5) + 1e-12)
    // 3 — de-hummer: hum stack 50..300 Hz + a control tone at 700 Hz
    const humIn = (d: Float32Array) => {
      let seed = 0x5f3759df
      for (let i = 0; i < d.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        let v = ((seed / 0xffffffff) * 2 - 1) * 0.05
        for (let h = 1; h <= 6; h++) v += 0.12 * Math.sin((2 * Math.PI * 50 * h * i) / sr)
        v += 0.12 * Math.sin((2 * Math.PI * 700 * i) / sr)
        d[i] = v
      }
    }
    const [hB, hOn] = await Promise.all([renderFx(undefined, humIn), renderFx({ deHum: 50 } as ClipAudioFx, humIn)])
    const humE = (x: Float32Array) => {
      let e = 0
      for (let f = 50; f <= 300; f += 50) e += bandE(x, 0.2, 1.1, f, f, 1)
      return e
    }
    // 4 — de-esser: white noise, high/low band ratio must fall
    const [dB, dOn] = await Promise.all([renderFx(undefined, noise(0.4)), renderFx({ deEss: 0.8 } as ClipAudioFx, noise(0.4))])
    const hl = (x: Float32Array) => (bandE(x, 0.2, 1.1, 6200, 10000, 100) + 1e-12) / (bandE(x, 0.2, 1.1, 300, 2000, 50) + 1e-12)
    // 5 — multiband: noise compressed → RMS down, bypass flip = transparent
    const [mB, mOn, mOffWired] = await Promise.all([
      renderFx(undefined, noise(0.4)),
      renderFx({ mbComp: true, mbAmount: 0.8 } as ClipAudioFx, noise(0.4)),
      renderFx({ mbComp: false } as ClipAudioFx, noise(0.4)),
    ])
    // 6 — expander: quiet hiss (−60 dB) then a loud tone; hiss must sink, tone pass
    const expIn = (d: Float32Array) => {
      let seed = 0x1234abcd
      for (let i = 0; i < d.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        d[i] = i < Math.floor(sr * 0.5)
          ? ((seed / 0xffffffff) * 2 - 1) * 0.001 // quiet hiss below threshold
          : 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr)
      }
    }
    const [eB, eOn] = await Promise.all([renderFx(undefined, expIn, 1.3), renderFx({ expander: 0.8, expThreshold: -40 } as ClipAudioFx, expIn, 1.3)])
    // 7 — de-reverb: loud burst then a decaying diffuse tail; tail must sink
    const revIn = (d: Float32Array) => {
      let seed = 0x2492492
      for (let i = 0; i < d.length; i++) {
        const t = i / sr
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        const tail = t >= 0.45 ? Math.exp(-(t - 0.45) * 12) * 0.2 : 0
        d[i] = (t < 0.45 ? 0.5 * Math.sin((2 * Math.PI * 300 * i) / sr) : 0)
          + ((seed / 0xffffffff) * 2 - 1) * tail
      }
    }
    const [rB, rOn] = await Promise.all([renderFx(undefined, revIn, 1.4), renderFx({ deReverb: 0.9, expThreshold: -26 } as ClipAudioFx, revIn, 1.4)])
    // 8 — analog delay: the damp pass darkens each repeat — high-band energy
    // of repeat 2 over repeat 1 drops on tape, stays at fb² digitally
    const impulse = (d: Float32Array) => {
      for (let i = 0; i < Math.floor(sr * 0.005); i++) d[i] = (1 - i / Math.floor(sr * 0.005)) * 0.9
    }
    const renderEcho = async (analog: boolean) =>
      renderFx({ delayMix: 1, delayTime: 0.2, delayFeedback: 0.6, analogDelay: analog } as ClipAudioFx, impulse, 1.3)
    const [echoDig, echoAna] = await Promise.all([renderEcho(false), renderEcho(true)])
    // tape receipt — structural difference proof (like the transitions MAD):
    // mean-absolute-difference of the two paths over the 2nd-repeat window,
    // normalized by the digital repeat's RMS — the analog path (saturation +
    // 3.4 kHz feedback damp + wow/flutter) is measurably NOT the digital one.
    const madOf = (a: Float32Array, b: Float32Array, from: number, to: number) => {
      let acc = 0
      const i0 = Math.floor(sr * from)
      const i1 = Math.floor(sr * to)
      for (let i = i0; i < i1; i++) acc += Math.abs(a[i] - b[i])
      return acc / Math.max(1, i1 - i0)
    }
    const repRms = (x: Float32Array, from: number, to: number) => rmsOf(x, from, to)
    return {
      spec: 'dynamics',
      limCeilingDb: -6,
      limBypassPeak: +peakOf(limBypass).toFixed(4),
      limSoftPeak: +peakOf(limSoft).toFixed(4),
      limHardPeak: +peakOf(limHard).toFixed(4),
      limCeilLin: +ceil.toFixed(4),
      notchToneVsSideBypass: +toneVsSide(nB).toFixed(4),
      notchToneVsSideOn: +toneVsSide(nOn).toFixed(4),
      humEnergyBypass: +humE(hB).toFixed(6),
      humEnergyOn: +humE(hOn).toFixed(6),
      humControl700Kept: +((bandE(hOn, 0.2, 1.1, 700, 700, 1) + 1e-12) / (bandE(hB, 0.2, 1.1, 700, 700, 1) + 1e-12)).toFixed(4),
      deEssHighLowBypass: +hl(dB).toFixed(4),
      deEssHighLowOn: +hl(dOn).toFixed(4),
      mbRmsBypass: +rmsOf(mB, 0.2, 1.1).toFixed(4),
      mbRmsOn: +rmsOf(mOn, 0.2, 1.1).toFixed(4),
      mbOffTransparent: +((rmsOf(mOffWired, 0.2, 1.1) + 1e-12) / (rmsOf(mB, 0.2, 1.1) + 1e-12)).toFixed(4),
      expHissBypass: +rmsOf(eB, 0.1, 0.45).toFixed(5),
      expHissOn: +rmsOf(eOn, 0.1, 0.45).toFixed(5),
      expToneKept: +((rmsOf(eOn, 0.6, 1.1) + 1e-12) / (rmsOf(eB, 0.6, 1.1) + 1e-12)).toFixed(4),
      drevTailBypass: +rmsOf(rB, 0.75, 1.15).toFixed(5),
      drevTailOn: +rmsOf(rOn, 0.75, 1.15).toFixed(5),
      drevBurstKept: +((rmsOf(rOn, 0.15, 0.4) + 1e-12) / (rmsOf(rB, 0.15, 0.4) + 1e-12)).toFixed(4),
      echoRep2MadVsRms: +(madOf(echoAna, echoDig, 0.41, 0.48) / (repRms(echoDig, 0.41, 0.48) + 1e-12)).toFixed(4),
      echoRep1MadVsRms: +(madOf(echoAna, echoDig, 0.21, 0.28) / (repRms(echoDig, 0.21, 0.28) + 1e-12)).toFixed(4),
    }
  }
  // track-eq: low +12 dB, high −12 dB on the mixer's track stage
  const [inT, outT] = await Promise.all([
    render(undefined, undefined),
    render(undefined, { eqLow: 12, eqMid: 0, eqHigh: -12 }),
  ])
  return {
    spec,
    inLowMid: +(inT.low / inT.mid).toFixed(4),
    outLowMid: +(outT.low / outT.mid).toFixed(4),
    inHighMid: +(inT.high / inT.mid).toFixed(4),
    outHighMid: +(outT.high / outT.mid).toFixed(4),
    lowLift: +((outT.low / outT.mid) / (inT.low / inT.mid)).toFixed(4),
    highDrop: +((outT.high / outT.mid) / (inT.high / inT.mid)).toFixed(4),
  }
}

/* ---------------- auto-duck QA harness (Day 25 — real shared function) ---------------- */

if (typeof window !== 'undefined') {
  ;(window as unknown as { __ncDuckHarness?: unknown }).__ncDuckHarness = runDuckHarness
}

/**
 * Offline receipt for the Day 25 duck envelope: drives the REAL shared
 * computeDuckEnvelope with a synthetic speech-level series (loud 0.30 → quiet
 * 0.01 → loud again, 1 s each at 10 ms hops) and returns the shape stats.
 */
function runDuckHarness(threshold = 0.07, depth = 0.68) {
  const hopsPerSec = 1000 / DUCK_HOP_MS
  const levels = new Float32Array(Math.ceil(3 * hopsPerSec))
  for (let i = 0; i < levels.length; i++) {
    const t = i / hopsPerSec
    levels[i] = t < 1 ? 0.3 : t < 2 ? 0.01 : 0.3
  }
  const env = computeDuckEnvelope(levels, { threshold, depth })
  const at = (sec: number) => +env[Math.floor(sec * hopsPerSec)].toFixed(4)
  const duckStart = env.findIndex((v) => v < 0.5) / hopsPerSec
  const recoverIdx: number[] = []
  for (let i = Math.floor(1 * hopsPerSec); i < env.length; i++) {
    if (env[i] >= 0.95) {
      recoverIdx.push(i)
      break
    }
  }
  const recover = recoverIdx.length ? recoverIdx[0] / hopsPerSec : -1
  return {
    spec: 'duck',
    envAtLoud1: at(0.9),
    envAtQuiet: at(1.5),
    envAtRecoveryEnd: at(1.9),
    envAtLoud2: at(2.5),
    duckEngagedAfterSec: +duckStart.toFixed(3),
    recoveredAfterSec: +recover.toFixed(3),
    min: +env.reduce((a, v) => Math.min(a, v), 1).toFixed(4),
    max: +env.reduce((a, v) => Math.max(a, v), 0).toFixed(4),
  }
}

/* ---------------- normalize QA harness (Day 29 — real shared math + real mixdown) ---------------- */

/** Measure the true peak (max abs sample) across every channel of a buffer. */
function truePeakOf(buf: AudioBuffer): number {
  let tp = 0
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch)
    for (let i = 0; i < d.length; i++) {
      const v = Math.abs(d[i])
      if (v > tp) tp = v
    }
  }
  return tp
}

if (typeof window !== 'undefined') {
  ;(window as unknown as { __ncNormalizeHarness?: unknown }).__ncNormalizeHarness = async (
    arg?: { project?: Project; mediaMap?: Map<string, MediaAssetRuntime>; normalize?: boolean }
  ) => {
    // part 1 — the shared math against a real offline render:
    // −12 dBFS sine (peak 0.25) gains +11.04 dB to a −1 dBFS output;
    // a −30 dBFS source hits the +12 dB ceiling (output −18 dBFS).
    const sr = 44100
    const makeSine = (peak: number) => {
      const ctx = new OfflineAudioContext(1, sr, sr)
      const src = ctx.createBufferSource()
      const buf = ctx.createBuffer(1, sr, sr)
      const d = buf.getChannelData(0)
      for (let i = 0; i < sr; i++) d[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * peak
      src.buffer = buf
      const g = ctx.createGain()
      g.gain.value = normalizeGainFor(true, { peakLevel: peak })
      src.connect(g).connect(ctx.destination)
      src.start(0)
      return ctx.startRendering()
    }
    const outExact = await makeSine(0.25)
    const outCapped = await makeSine(0.0312)

    // part 2 — optional REAL mixdown through renderProjectAudio (E2E passes
    // the live store project + runtime mediaMap with the imported file)
    let mixdown: { truePeak: number; gain: number } | null = null
    if (arg?.project && arg?.mediaMap && arg.mediaMap.size > 0) {
      const off = await renderProjectAudio(arg.project, arg.mediaMap, { sampleRate: sr, channels: 2 })
      const tp = truePeakOf(off)
      const first = [...arg.mediaMap.values()].find((m) => m.peakLevel && m.peakLevel > 0)
      mixdown = { truePeak: +tp.toFixed(4), gain: +(tp / (first?.peakLevel ?? 1)).toFixed(4) }
    }

    return {
      spec: 'normalize',
      exactGainDb: +(20 * Math.log10(normalizeGainFor(true, { peakLevel: 0.25 }))).toFixed(2),
      exactOutTruePeak: +truePeakOf(outExact).toFixed(4),
      capGain: +normalizeGainFor(true, { peakLevel: 0.0312 }).toFixed(4),
      capOutTruePeak: +truePeakOf(outCapped).toFixed(4),
      disabledGain: normalizeGainFor(false, { peakLevel: 0.25 }),
      missingAnalysisGain: normalizeGainFor(true, {}),
      mixdown,
    }
  }
}

/* ---------------- loudness measurement (Day 30 — ITU-R BS.1770-4) ---------------- */

/** One RBJ biquad with persistent state — building block of the K-weighting chain. */
class Biquad {
  private b0: number
  private b1: number
  private b2: number
  private a1: number
  private a2: number
  private x1 = 0
  private x2 = 0
  private y1 = 0
  private y2 = 0

  constructor(coefs: [number, number, number, number, number, number]) {
    const [b0, b1, b2, a0, a1, a2] = coefs
    this.b0 = b0 / a0
    this.b1 = b1 / a0
    this.b2 = b2 / a0
    this.a1 = a1 / a0
    this.a2 = a2 / a0
  }

  process(input: Float32Array, output: Float32Array): void {
    for (let i = 0; i < input.length; i++) {
      const x = input[i]
      const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2
      this.x2 = this.x1
      this.x1 = x
      this.y2 = this.y1
      this.y1 = y
      output[i] = y
    }
  }
}

/**
 * BS.1770-4 K-weighting chain, ITU-accurate DeMan bilinear design:
 * stage 1 high shelf (+4.0 dB @ 1681.97 Hz, Q 0.70718) and stage 2 RLB
 * high-pass (38.13 Hz, Q 0.50033). This design reproduces the spec's 48 kHz
 * coefficients at any sample rate (verified: a 1 kHz stereo sine at 0 dBFS
 * reads ≈ 0.0 LUFS and at −23 dBFS reads ≈ −23.0 LUFS — EBU Tech 3341 case 1).
 * State is persistent across process() calls so the live meter feeds frames.
 */
export class KWeight {
  private shelf: Biquad
  private rlb: Biquad

  constructor(sampleRate: number) {
    const Ks = Math.tan((Math.PI * 1681.9744509555319) / sampleRate)
    const Vh = Math.pow(10, 3.999843853973347 / 20)
    const Vb = Math.pow(Vh, 0.499666774155)
    const Qs = 0.7071752369554196
    const a0s = 1 + Ks / Qs + Ks * Ks
    this.shelf = new Biquad([
      (Vh + Vb * (Ks / Qs) + Ks * Ks) / a0s,
      (2 * (Ks * Ks - Vh)) / a0s,
      (Vh - Vb * (Ks / Qs) + Ks * Ks) / a0s,
      1,
      (2 * (Ks * Ks - 1)) / a0s,
      (1 - Ks / Qs + Ks * Ks) / a0s,
    ])
    const Kr = Math.tan((Math.PI * 38.13547087613982) / sampleRate)
    const Qr = 0.5003270373253953
    const a0r = 1 + Kr / Qr + Kr * Kr
    this.rlb = new Biquad([1, -2, 1, 1, (2 * (Kr * Kr - 1)) / a0r, (1 - Kr / Qr + Kr * Kr) / a0r])
  }

  /** Filter one channel (writes the K-weighted signal into `out`). */
  process(input: Float32Array, out: Float32Array): Float32Array {
    const tmp = out === input ? new Float32Array(input.length) : out
    this.shelf.process(input, tmp)
    this.rlb.process(tmp, out)
    return out
  }
}

/** −0.691 + 10·log10(z) — the BS.1770 loudness formula for a summed energy z. */
function lufsFromEnergy(z: number): number {
  return -0.691 + 10 * Math.log10(Math.max(z, 1e-20))
}

/**
 * Integrated loudness (LUFS) of a rendered buffer per BS.1770-4:
 * K-weighted 400 ms blocks with a 100 ms hop, absolute gate at −70 LUFS and
 * the relative −10 LU gate. Returns −Infinity for digital silence.
 */
export function measureIntegratedLufs(buffer: AudioBuffer): number {
  const fs = buffer.sampleRate
  const n = buffer.length
  const nCh = Math.min(2, buffer.numberOfChannels)
  if (!n) return -Infinity
  const weighted: Float32Array[] = []
  for (let ch = 0; ch < nCh; ch++) {
    const src = buffer.getChannelData(ch)
    const kw = new KWeight(fs)
    const out = new Float32Array(n)
    kw.process(src, out)
    weighted.push(out)
  }
  const block = Math.max(1, Math.round(0.4 * fs))
  const hop = Math.max(1, Math.round(0.1 * fs))
  const energies: number[] = []
  for (let start = 0; start + block <= n; start += hop) {
    let z = 0
    for (const w of weighted) {
      let s = 0
      for (let i = start; i < start + block; i++) s += w[i] * w[i]
      z += s / block
    }
    energies.push(z)
  }
  if (!energies.length) return -Infinity
  // absolute gate: keep blocks louder than −70 LUFS
  const absThresh = Math.pow(10, (-70 + 0.691) / 10)
  const absGated = energies.filter((z) => z > absThresh)
  if (!absGated.length) return -Infinity
  // relative gate: −10 LU under the abs-gated mean
  const absMean = absGated.reduce((a, b) => a + b, 0) / absGated.length
  const relL = lufsFromEnergy(absMean)
  const relThresh = Math.pow(10, (relL - 10 + 0.691) / 10)
  const relGated = absGated.filter((z) => z > relThresh)
  const pool = relGated.length ? relGated : absGated
  return lufsFromEnergy(pool.reduce((a, b) => a + b, 0) / pool.length)
}

/* ---------------- loudness QA harness (Day 30 — real shared math) ---------------- */

if (typeof window !== 'undefined') {
  ;(window as unknown as { __ncLufsHarness?: unknown }).__ncLufsHarness = async (arg?: {
    project?: Project
    mediaMap?: Map<string, MediaAssetRuntime>
    target?: number
  }) => {
    const sr = 44100
    // NOTE: build one STEREO buffer — a mono source up-mixes to BOTH outputs
    // (doubling each channel), which would corrupt the loudness receipt.
    const makeSine = (peak: number, seconds = 3) => {
      const ctx = new OfflineAudioContext(2, sr * seconds, sr)
      const buf = ctx.createBuffer(2, sr * seconds, sr)
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch)
        for (let i = 0; i < d.length; i++) d[i] = Math.sin((2 * Math.PI * 1000 * i) / sr) * peak
      }
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.connect(ctx.destination)
      src.start(0)
      return ctx.startRendering()
    }
    const full = await makeSine(1)
    // EBU Tech 3341 case 1: 1 kHz stereo sine at −23 dBFS must read −23.0 LUFS
    const minus23 = await makeSine(Math.pow(10, -23 / 20))

    // gating receipt: 2 s at −23 LUFS then 3 s of digital silence — the
    // integrated number must ignore the silent tail
    const gated = new OfflineAudioContext(2, sr * 5, sr)
    const gbuf = gated.createBuffer(2, sr * 5, sr)
    const quietPeak = Math.pow(10, -23 / 20)
    for (let ch = 0; ch < 2; ch++) {
      const d = gbuf.getChannelData(ch)
      for (let i = 0; i < sr * 2; i++) d[i] = Math.sin((2 * Math.PI * 1000 * i) / sr) * quietPeak
    }
    const gsrc = gated.createBufferSource()
    gsrc.buffer = gbuf
    gsrc.connect(gated.destination)
    gsrc.start(0)
    const gatedBuf = await gated.startRendering()

    // two-pass mixdown receipt through renderProjectAudio (optional, E2E)
    let pass: { before: number; gainDb: number; after: number; target: number } | null = null
    if (arg?.project && arg?.mediaMap && arg.mediaMap.size > 0 && arg.target != null) {
      const before = await renderProjectAudio(arg.project, arg.mediaMap, { sampleRate: sr, channels: 2 })
      const lufsBefore = measureIntegratedLufs(before)
      const gainDb = Math.max(-24, Math.min(24, arg.target - lufsBefore))
      const after = await renderProjectAudio(arg.project, arg.mediaMap, { sampleRate: sr, channels: 2, masterGainDb: gainDb })
      pass = { before: +lufsBefore.toFixed(2), gainDb: +gainDb.toFixed(2), after: +measureIntegratedLufs(after).toFixed(2), target: arg.target }
    }

    return {
      spec: 'lufs',
      fullScaleSineLufs: +measureIntegratedLufs(full).toFixed(2),
      minus23SineLufs: +measureIntegratedLufs(minus23).toFixed(2),
      gatedSineLufs: +measureIntegratedLufs(gatedBuf).toFixed(2),
      pass,
    }
  }
}
