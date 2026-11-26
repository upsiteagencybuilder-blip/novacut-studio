/**
 * Downward expander + tail-suppression de-reverb (restoration suite).
 *
 * One AudioWorklet module with two flavors selected by the `mode` param:
 *   mode 0 — DOWNWARD EXPANDER: below the threshold the gain follows the
 *   input with ratio 1..4 (amount 0..1), pushing room tone/hiss further
 *   under the program. Above the threshold the signal passes untouched.
 *   mode 1 — DE-REVERB (tail suppression): the same expansion machine tuned
 *   for reverb — a very fast envelope attack catches each new syllable/hit
 *   while a short release drops the gain the instant the direct sound stops,
 *   so the diffuse tail that follows gets attenuated hard (classic gated
 *   de-reverb). Honest scope: it suppresses the LATE tail; a full blind
 *   dereverberation model stays roadmap.
 *
 * Time-domain DSP — cheap, sample-accurate, identical in the live engine and
 * the offline mixdown through the shared loader pattern. The processor source
 * ships as a string and is loaded via Blob URL (AudioWorklet modules are
 * fetched — it cannot live inside the bundle).
 */

export const EXPANDER_WORKLET_CODE = `
class NcExpander extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'mode', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'threshold', defaultValue: -50, minValue: -80, maxValue: -1, automationRate: 'k-rate' },
      { name: 'amount', defaultValue: 0.5, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'release', defaultValue: 120, minValue: 20, maxValue: 600, automationRate: 'k-rate' },
    ]
  }
  constructor() {
    super()
    this.env = 0
    this.gainDb = 0
    this.armed = true
  }
  process(inputs, outputs, params) {
    const out = outputs[0]
    if (!out || out.length === 0) return true
    const input = inputs[0]
    const chs = out.length
    const M = input && input.length ? input[0].length : 128

    const mode = params.mode[0]
    const thrDb = params.threshold[0]
    const amount = params.amount[0]
    const relSec = params.release[0] / 1000
    if (amount < 0.005 || !input || input.length === 0) {
      // bypass: straight copy, reset state so the next enable starts clean
      for (let c = 0; c < chs; c++) {
        const src = input && input.length ? input[Math.min(c, input.length - 1)] : null
        if (src) out[c].set(src)
        else out[c].fill(0)
      }
      this.gainDb = 0
      this.env = 0
      this.armed = true
      return true
    }

    if (this.armed) {
      this.env = 0
      this.gainDb = 0
      this.armed = false
    }

    // expansion ratio from amount: expander 1..3, dereverb 1..6 (harder tails)
    const ratio = mode > 0.5 ? 1 + 5 * amount : 1 + 2 * amount
    const downCoef = 1 - 1 / ratio // dB of reduction per dB below threshold

    // envelope: expander — 3 ms attack / user release; dereverb — 1.5 ms attack / user release (short)
    const envAttMs = mode > 0.5 ? 1.5 : 3
    const aAtt = Math.exp(-1 / (envAttMs * 0.001 * sampleRate))
    const aRel = Math.exp(-1 / (Math.max(0.005, relSec) * sampleRate))
    // gain smoothing: 2 ms up, 25 ms down (gain moves faster than the envelope)
    const gAtt = Math.exp(-1 / (0.002 * sampleRate))
    const gRel = Math.exp(-1 / (0.025 * sampleRate))
    const minDb = mode > 0.5 ? -28 : -24 // floor so silence stays click-free

    for (let i = 0; i < M; i++) {
      let m = 0
      for (let c = 0; c < input.length; c++) {
        const v = Math.abs(input[c][i])
        if (v > m) m = v
      }
      const a = m > this.env ? aAtt : aRel
      this.env = a * this.env + (1 - a) * m
      const envDb = 20 * Math.log10(Math.max(this.env, 1e-6))
      let wantDb = 0
      if (envDb < thrDb) wantDb = (envDb - thrDb) * downCoef
      if (wantDb < minDb) wantDb = minDb
      const g = wantDb > this.gainDb ? gAtt : gRel
      this.gainDb = g * this.gainDb + (1 - g) * wantDb
      const gain = Math.pow(10, this.gainDb / 20)
      for (let c = 0; c < chs; c++) {
        out[c][i] = input[Math.min(c, input.length - 1)][i] * gain
      }
    }
    return true
  }
}
registerProcessor('nc-expander', NcExpander)
`

if (typeof window !== 'undefined') {
  ;(window as unknown as { __ncExpanderWorkletCode?: string }).__ncExpanderWorkletCode = EXPANDER_WORKLET_CODE
}

/** Contexts whose worklet module is already loaded. */
const expReady = new WeakSet<BaseAudioContext>()
/** Contexts with a load in flight (promise shared). */
const expLoading = new WeakMap<BaseAudioContext, Promise<boolean>>()
/** Last load failure per context — surfaced by the engine for diagnostics. */
const expError = new WeakMap<BaseAudioContext, string>()

/** Last module-load failure for a context, if any. */
export function getExpanderError(ctx: BaseAudioContext): string | undefined {
  return expError.get(ctx)
}

/**
 * Load the expander worklet module into a context (idempotent).
 * Resolves false when AudioWorklet is unavailable — callers fall back to bypass.
 */
export function ensureExpanderModule(ctx: BaseAudioContext): Promise<boolean> {
  if (expReady.has(ctx)) return Promise.resolve(true)
  const inFlight = expLoading.get(ctx)
  if (inFlight) return inFlight
  if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) {
    return Promise.resolve(false)
  }
  const p = ctx.audioWorklet
    .addModule(URL.createObjectURL(new Blob([EXPANDER_WORKLET_CODE], { type: 'application/javascript' })))
    .then(() => {
      expReady.add(ctx)
      expLoading.delete(ctx)
      expError.delete(ctx)
      return true
    })
    .catch((err: unknown) => {
      expLoading.delete(ctx)
      expError.set(ctx, String(err))
      return false
    })
  expLoading.set(ctx, p)
  return p
}

/** Whether the module finished loading for this context (node creation is sync only after this). */
export function expanderModuleReady(ctx: BaseAudioContext): boolean {
  return expReady.has(ctx)
}

/**
 * Create an expander node (call only after ensureExpanderModule resolved true).
 * Stereo in/out, k-rate mode/threshold/amount/release params.
 * `mode` is pushed via parameters: 0 = downward expander, 1 = de-reverb tail
 * suppression.
 */
export function createExpanderNode(ctx: BaseAudioContext): AudioWorkletNode | null {
  try {
    return new AudioWorkletNode(ctx, 'nc-expander', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
    })
  } catch {
    return null
  }
}
