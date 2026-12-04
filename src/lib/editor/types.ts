/**
 * NovaCut Studio — Core data model
 * This file is THE contract for the whole editor. Do not break existing shapes.
 */

/**
 * 'adjustment' — an invisible FX layer: everything it carries (filters, color
 * grade, LUT) is applied to every visible clip BELOW its track while its time
 * range is active. Drawn as a distinct amber block on the timeline.
 */
export type ClipKind = 'video' | 'image' | 'audio' | 'text' | 'sticker' | 'nested' | 'adjustment'
export type TrackKind = 'video' | 'overlay' | 'audio'
export type MediaKind = 'video' | 'image' | 'audio' | 'lut'

/** Raw media asset metadata (persisted in IndexedDB) */
export interface MediaAsset {
  id: string
  name: string
  kind: MediaKind
  mimeType: string
  size: number
  /** seconds — 0 for images */
  duration: number
  width: number
  height: number
  /** small poster dataURL */
  thumbnail: string
  /** extra sampled thumbnails (video/image), dataURLs */
  thumbs?: string[]
  /** normalized 0..1 audio peaks for waveform (audio + video-with-audio) */
  peaks?: number[]
  /** normalized 0..1 per-bucket RMS envelope (Day 29) — drawn under the peak bars */
  rms?: number[]
  /** true max absolute sample across ALL source samples (0..1) — feeds per-clip normalize gain */
  peakLevel?: number
  /** parsed .cube LUT data (lut assets only) */
  lutData?: LutData
  createdAt: number
}

/** Parsed 3D color lookup table */
export interface LutData {
  /** grid size N (table has N³ entries × 3 floats 0..1) */
  size: number
  /** flattened [r,g,b, r,g,b, ...] length = size³ * 3 */
  table: number[]
  /** human title from the .cube file if present */
  title?: string
}

/** Runtime asset = persisted asset + blob URL in memory (never persisted) */
export interface MediaAssetRuntime extends MediaAsset {
  objectUrl: string
  /**
   * Original blob reference so the store can persist it (never persisted in
   * JSON). Day 62 — OPTIONAL: the memory budget may EVICT it (see
   * `evicted`) to free RAM; `memory-manager.rehydrateMediaAsset` reloads it
   * from IndexedDB on demand.
   */
  rawBlob?: Blob
  /** Day 62 — true once the blob/objectURL were released to stay under budget */
  evicted?: boolean
}

export interface Transform {
  /** -1..1 fraction of canvas width, offset from center */
  x: number
  /** -1..1 fraction of canvas height, offset from center */
  y: number
  /** 0.1..5, 1 = fit (cover) */
  scale: number
  /** degrees */
  rotation: number
  /** 0..1 */
  opacity: number
  /** mirror horizontally (optional — older persisted projects omit it) */
  flipX?: boolean
  /** mirror vertically (optional — older persisted projects omit it) */
  flipY?: boolean
}

/** How a media source fills the canvas (default "cover" = fill & crop) */
export type ClipFit = 'cover' | 'contain' | 'stretch'

/** Normalized source-rect crop (0..1 fractions of the natural media size) */
export interface CropRect {
  x: number
  y: number
  width: number
  height: number
}

export interface Filters {
  brightness: number // 1 = normal (0..2)
  contrast: number // 1 = normal (0..2)
  saturation: number // 1 = normal (0..2)
  hue: number // degrees (-180..180)
  blur: number // px (0..20)
  sepia: number // 0..1
  grayscale: number // 0..1
  invert: number // 0..1
}

export type MotionType =
  | 'none'
  | 'zoomIn'
  | 'zoomOut'
  | 'panLeft'
  | 'panRight'
  | 'panUp'
  | 'panDown'
  | 'rotate'
  | 'pulse'
  | 'zoomRotate'
  | 'kenBurns'

/**
 * Extended text animation set (v3 mega-effects).
 * Original six are legacy and always render; the rest are engine-rendered
 * families used by the 150 text-effect presets.
 */
export type TextAnimation =
  | 'none'
  | 'fadeIn'
  | 'slideUp'
  | 'pop'
  | 'typewriter'
  | 'wipe'
  // --- v3 mega text families ---
  | 'slideLeft'
  | 'slideRight'
  | 'slideDown'
  | 'bounceIn'
  | 'elastic'
  | 'zoomBlur'
  | 'flipX'
  | 'rotateIn'
  | 'trackingIn'
  | 'blurIn'
  | 'swing'
  // loops (animate while clip plays)
  | 'waveLoop'
  | 'shakeLoop'
  | 'neonFlicker'
  | 'glitchLoop'
  // title behaviors — scroll across the WHOLE clip duration (end credits / ticker)
  | 'roll'
  | 'crawl'
export type StickerAnimation = 'none' | 'pop' | 'float' | 'spin' | 'pulse'

/** Properties that can be keyframed */
export type KeyframeProperty = 'x' | 'y' | 'scale' | 'scaleX' | 'rotation' | 'opacity' | 'volume' | 'iris' | 'maskX' | 'maskY' | 'maskScale'

/**
 * Special bridge render path selected by a transition family (v4). Stored on
 * the INCOMING clip; the engine's transition bridge reads it to replace the
 * plain fade/wipe composite with the family's real render path:
 *  - 'additive'     — incoming composites with the 'lighter' blend (brightening dissolve)
 *  - 'lumaDissolve' — per-pixel luminance-mapped dissolve (non-additive)
 *  - 'ripple'       — outgoing pixels displaced by an expanding radial wave
 *  - 'swirl'        — outgoing pixels rotated around center (angular smear)
 *  - 'flip'         — card flip: outgoing collapses via 'scaleX' keys, incoming
 *                     grows back (arms the bridge via `window`, no fades needed)
 */
export interface BridgeFxSpec {
  kind: 'additive' | 'lumaDissolve' | 'ripple' | 'swirl' | 'flip'
  /** bridge window in seconds (required for 'flip' — it has no fades to derive it from) */
  window?: number
  /** displacement amplitude multiplier (ripple/swirl variants) */
  amp?: number
  /** easing of the flip bridge's OUTGOING collapse (1 → 0 across the window) */
  outEasing?: EasingType
}
export type EasingType =
  | 'linear'
  | 'easeIn'
  | 'easeOut'
  | 'easeInOut'
  | 'bounce'
  | 'backIn'
  | 'backOut'
  | 'elastic'
  | 'hold'

/**
 * Shape-wipe masks for transitions (drawn on the INCOMING clip, animated via
 * the keyframable 'iris' property: 0 = hidden, 1 = fully revealed). The four
 * 'pageTurn*' shapes sweep a diagonal fold line from the named corner across
 * the frame (Page Turn family) with a gradient shadow drawn along the fold.
 */
export type WipeShape = 'circle' | 'box' | 'diamond' | 'cross' | 'clock' | 'barnDoors' | 'splitH' | 'splitV' | 'pageTurnTL' | 'pageTurnTR' | 'pageTurnBL' | 'pageTurnBR'

export interface Keyframe {
  id: string
  property: KeyframeProperty
  /** seconds relative to clip start */
  time: number
  value: number
  easing: EasingType
}

/** Green-screen removal settings */
export interface ChromaKey {
  enabled: boolean
  /** key color hex, default green */
  color: string
  /**
   * Batch 3 — keyer engine. undefined/'classic' = the original euclidean
   * color-distance key; 'ultra' adds auto-spill + light wrap; 'delta' keys
   * the closest of up to three extra samples; 'linear' uses an axis-aligned
   * (per-channel) distance plus an optional match color; 'difference' keys
   * pixels that changed against a captured clean plate.
   */
  keyer?: 'classic' | 'ultra' | 'delta' | 'linear' | 'difference'
  /** ultra — 0..1 amount of screen-colored light wrapped onto subject edges */
  lightWrap?: number
  /** ultra — automatic spill suppression on the surviving pixels */
  autoSpill?: boolean
  /** delta — up to two extra key colors; the closest match wins per pixel */
  samples?: string[]
  /** linear — second target color ("match" tolerance in keyers that offer it) */
  matchColor?: string | null
  /** linear — 0..1 tolerance of the match color (shares the metric with similarity) */
  matchTolerance?: number
  /** difference — captured clean-plate frame as a JPEG data URL (session-scoped) */
  plateDataUrl?: string | null
  /** difference — 0..1 distance threshold against the plate */
  plateTolerance?: number
  /** matte cleaner — 0..1 alpha despeckle (3×3 median strength) */
  despeckle?: number
  /** matte cleaner — -1..1 alpha gamma (positive hardens, negative softens) */
  solidify?: number
  /** matte choker — -1..1: negative erodes the matte, positive grows it */
  choke?: number
  /**
   * Day 79 — Luma Keyer: when present (0..1 range), pixels whose luma falls
   * INSIDE [low, high] are keyed out, independently of the color key. This
   * is how skies and smoke get dropped.
   */
  luma?: { low: number; high: number }
  /** 0..1 distance threshold */
  similarity: number
  /** 0..1 edge softness */
  smoothness: number
  /**
   * Day 17 — 0..1 spill suppression: pulls the key-color cast out of the
   * remaining (non-keyed) pixels by clamping the key channel toward the
   * other two. undefined/0 = off (legacy projects).
   */
  spill?: number
  /**
   * Day 17 — 0..1 edge shaping: alpha gamma on the partial-key ramp.
   * 0.5 = neutral (default/undefined); < 0.5 softens the matte, > 0.5 hardens it.
   */
  edge?: number
}

/** One control point of an RGB-curve channel (normalized 0..1 space, sorted by x) */
export interface CurvePoint {
  x: number
  y: number
}

/** Per-channel curve sets — any channel with fewer than 2 points is identity */
export interface GradeCurves {
  rgb?: CurvePoint[]
  r?: CurvePoint[]
  g?: CurvePoint[]
  b?: CurvePoint[]
}

/** Per-channel color offset for the lift/gamma/gain wheels (each -1..1, wheel pads keep r+g+b ≈ 0) */
export interface WheelColor {
  r: number
  g: number
  b: number
}

/** POST-4 — one control point of the color warper (hue×sat space + displacement) */
export interface WarperPoint {
  /** source hue 0..1 */
  hue: number
  /** source saturation 0..1 */
  sat: number
  /** hue displacement −0.5..0.5 */
  dh: number
  /** saturation displacement −1..1 */
  ds: number
}

/** POST-4 — HSL cross-curves (Resolve-style). Each bank is sampled to a
 * 256-entry table at apply time; a bank with fewer than 2 points is identity. */
export interface HslCurves {
  /** x = source hue 0..1, y = hue shift −0.5..0.5 (out hue = x + y, wrapped) */
  hueHue?: CurvePoint[]
  /** x = source hue 0..1, y = saturation multiplier −1..1 (out = 1 + y) */
  hueSat?: CurvePoint[]
  /** x = source hue 0..1, y = luma multiplier −1..1 (out = 1 + y) */
  hueLuma?: CurvePoint[]
  /** x = source luma 0..1, y = saturation multiplier −1..1 */
  lumaSat?: CurvePoint[]
  /** x = source saturation 0..1, y = saturation multiplier −1..1 */
  satSat?: CurvePoint[]
  /** x = source saturation 0..1, y = luma multiplier −1..1 */
  satLuma?: CurvePoint[]
}

/** Pro color grade (applied per-pixel after CSS filters) */
export interface ColorGrade {
  /** -1 (cool) .. 1 (warm) */
  temperature: number
  /** -1 (green) .. 1 (magenta) */
  tint: number
  /** -1 .. 1 shadow lift/crush */
  shadows: number
  /** -1 .. 1 highlight rolloff/boost */
  highlights: number
  /** 0..2 vibrance (smart saturation), 1 = neutral */
  vibrance: number
  /** Day 12 — per-channel RGB curves (0..1 control points); optional for legacy projects */
  curves?: GradeCurves
  /** Day 13 — lift wheel: push shadows toward a color */
  lift?: WheelColor
  /** Day 13 — gamma wheel: tint midtones */
  gamma?: WheelColor
  /** Day 13 — gain wheel: tint highlights */
  gain?: WheelColor
  /** POST-4 — offset wheel: whole-image additive push (−1..1 per channel) */
  offset?: WheelColor
  /** POST-4 — log-space low/mid/high controls (camera originals), each −1..1 */
  log?: { low: number; mid: number; high: number }
  /** POST-4 — pixel-level contrast (0.5..1.5, 1 neutral) around its pivot (0.25..0.75, 0.5 neutral) */
  tone?: { contrast: number; pivot: number }
  /** POST-4 — HDR tone palette: exposure stops (−4..4) + highlight rolloff (0..1) */
  hdr?: { exposure: number; rolloff: number }
  /** POST-4 — RGB mixer output rows [rIn, gIn, bIn, offset]; channels −2..2, offset −1..1 */
  mixer?: {
    r: [number, number, number, number]
    g: [number, number, number, number]
    b: [number, number, number, number]
  }
  /** POST-4 — HSL cross-curves (hue-vs-hue, hue-vs-sat, …) */
  hsl?: HslCurves
  /** POST-4 — color warper: hue×sat control-point mesh with displacements */
  warper?: { points: WarperPoint[]; amount: number }
}

/* ---------- POST-4 — secondary color correction ---------- */

/** Qualifier matte builder — samples color ranges to isolate a secondary */
export interface ColorQualifier {
  mode: 'hsl' | 'rgb' | 'luma' | '3d'
  /** eyedropper sample (0..255 rgb) — drives hsl + 3d modes */
  sample?: { r: number; g: number; b: number } | null
  /** HSL mode: circular hue half-width around the sample hue, 0..0.5 */
  hueWidth: number
  /** HSL mode saturation band 0..1 */
  satLow: number
  satHigh: number
  /** HSL/luma mode brightness band 0..1 */
  lumLow: number
  lumHigh: number
  /** 0..1 range-edge softness */
  soft: number
  invert: boolean
  /** RGB mode per-channel thresholds 0..255 */
  rLo: number
  rHi: number
  gLo: number
  gHi: number
  bLo: number
  bHi: number
  /** 3D mode: euclidean rgb radius around the sample 0..441 */
  radius: number
}

/** POST-4 — power window (geometric mask confining the secondary grade) */
export interface ColorWindow {
  shape: 'circle' | 'linear' | 'gradient' | 'polygon' | 'curve'
  /** window center, normalized 0..1 */
  x: number
  y: number
  /** window half-size, normalized 0..1 */
  w: number
  h: number
  /** rotation degrees */
  rot: number
  /** 0..1 edge feather */
  feather: number
  /** polygon/curve control points, window-local normalized −1..1 */
  points?: Array<{ x: number; y: number }>
  /** gradient window ramp positions 0..1 along the window axis */
  gLow: number
  gHigh: number
}

/** The correction applied INSIDE the secondary matte */
export interface ColorSecondaryGrade {
  offset: WheelColor
  /** 0..2, 1 neutral */
  sat: number
  /** −1..1 exposure */
  exposure: number
  /** 0.5..1.5, 1 neutral */
  contrast: number
}

/** POST-4 — the secondary stack: matte (qualifier / magic mask ∩ window) → grade */
export interface ColorSecondary {
  enabled: boolean
  /** master mix 0..1 */
  strength: number
  /** which matte drives the correction */
  matteSource: 'qualifier' | 'magic' | 'both'
  qualifier?: ColorQualifier | null
  /** magic-mask flood seed, normalized 0..1; null = frame center */
  magicSeed?: { x: number; y: number } | null
  /** magic-mask color affinity 0..1 */
  magicTolerance?: number
  window?: ColorWindow | null
  windowOn?: boolean
  /** window center follows the tracked point */
  followTrack?: boolean
  /** motion tracker — windows follow this point across frames */
  tracker?: { enabled: boolean; seedX: number; seedY: number } | null
  grade: ColorSecondaryGrade
  /** key palette — matte refinement: alpha gamma (0.4..2.5, 1 neutral) */
  matteSoft?: number
  /** key palette — 3×3 alpha median despeckle 0..1 */
  matteDenoise?: number
  /** key palette — box blur on the matte 0..1 */
  matteBlur?: number
  /** preview the matte as grayscale (debug aid) */
  showMatte?: boolean
}

/** POST-4 — color match: stats captured from a reference frame at match time */
export interface ColorMatchData {
  refMean: [number, number, number]
  refStd: [number, number, number]
  srcMean: [number, number, number]
  srcStd: [number, number, number]
  /** 0..1 mix */
  strength: number
}

/** POST-4 — input sizing (pan/tilt/zoom + edge softness) applied before all grading */
export interface InputSizing {
  /** 1..3 */
  zoom: number
  /** −1..1 fraction of the frame */
  panX: number
  panY: number
  /** 0..1 frame-edge feather */
  edgeSoft: number
}

export type BlendMode =
  | 'source-over'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity'
  | 'lighter'
  // batch 3 — pixel-kernel blends (not in the canvas/CSS composite spec;
  // composited by blend-kernels.ts over a backdrop snapshot)
  | 'dissolve'
  | 'linear-burn'
  | 'darker-color'
  | 'lighter-color'
  | 'vivid-light'
  | 'linear-light'
  | 'pin-light'
  | 'hard-mix'
  | 'subtract'
  | 'divide'

export interface TextStyle {
  content: string
  fontFamily: string
  /** px in canvas coordinate space */
  fontSize: number
  color: string
  bold: boolean
  italic: boolean
  align: 'left' | 'center' | 'right'
  /** null = transparent */
  background: string | null
  backgroundPadding: number
  strokeWidth: number
  strokeColor: string
  shadow: boolean
  shadowColor: string
  shadowBlur: number
  /** drop-shadow distance px — default 2 (older persisted projects omit it) */
  shadowDistance?: number
  /** drop-shadow angle degrees, 90 = straight down — default 90 */
  shadowAngle?: number
  letterSpacing: number
  lineHeight: number
  animation: TextAnimation
  /** seconds */
  animationDuration: number
  /** uppercase display without editing the source content */
  textTransform?: 'none' | 'uppercase'
  /** draw an underline beneath the text */
  underline?: boolean
  /** draw a line through the middle of the text */
  strike?: boolean
  /** two-stop linear gradient fill across the text block — null/undefined = solid color */
  gradient?: { from: string; to: string; /** degrees, 0 = left→right, 90 = top→bottom */ angle: number } | null
  /** arc bend −100..100 (0/undefined = flat) — + crowns the line up, − sags it down */
  curve?: number
  /**
   * POST-5 — vertical layout: characters stack top→bottom (one glyph per row,
   * centered) instead of flowing left→right. For CJK titles and side captions.
   * false/undefined = normal horizontal flow.
   */
  vertical?: boolean
}

export type StickerFamily = 'emoji' | 'shape' | 'social' | 'vlog'

export interface StickerStyle {
  /** emoji glyph for family='emoji'; display glyph for shape/element tiles */
  emoji: string
  /** px height in canvas space */
  size: number
  animation: StickerAnimation
  /** sticker family — default 'emoji' (legacy clips omit it) */
  family?: StickerFamily
  /** procedural renderer id for shape/social/vlog families (see sticker-render.ts) */
  shape?: string
  /** fill color for shapes / elements (hex) */
  fill?: string
  /** stroke color for shapes / elements (hex) */
  stroke?: string
  /** stroke width in px — 0 disables outline */
  strokeWidth?: number
  /**
   * POST-5 — freehand path (the Free Draw tool): points normalized to the
   * sticker's size×size box (−1..1 from center, y down). When present the
   * renderer strokes the polyline instead of the procedural shape.
   */
  points?: { x: number; y: number }[]
}

/** Easing applied from a speed-ramp point to the NEXT point's segment. */
export type RampEase = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut'

/** One control point of a clip's speed-ramp curve (normalized clip space). */
export interface SpeedRampPoint {
  /** normalized position along the clip timeline, 0..1 (sorted, endpoints pinned) */
  pos: number
  /** raw speed multiplier at this point (relative; mean-normalized at evaluation) */
  mult: number
  /** easing shape of the segment that starts at this point */
  ease: RampEase
}

/** Timeline marker — a colored, labeled pin on the ruler (Day 08). */
export interface TimelineMarker {
  id: string
  /** seconds from timeline start */
  t: number
  label: string
  /** pin color (hex) */
  color: string
}

/**
 * Per-clip audio FX recipe — interpreted by the engine's WebAudio chain.
 * All fields optional; every omitted/neutral field is bypassed so the chain
 * only contains nodes the user actually asked for. Applied identically to
 * preview playback and export (the export graph shares the same nodes).
 */
export interface ClipAudioFx {
  /** stereo balance -1 (left) .. 1 (right) */
  pan?: number
  /** low-shelf gain dB -24..24 (200 Hz) */
  eqLow?: number
  /** mid peaking gain dB -24..24 (1200 Hz) */
  eqMid?: number
  /** high-shelf gain dB -24..24 (4200 Hz) */
  eqHigh?: number
  /** high-pass cutoff Hz 20..800 — 0 = off (cuts rumble/wind) */
  highPass?: number
  /** low-pass cutoff Hz 200..18000 — 0 = off (muffled/distant sound) */
  lowPass?: number
  /** dynamics compressor on/off */
  compressor?: boolean
  /** compressor intensity 0..1 — maps to threshold/ratio */
  compAmount?: number
  /** reverb wet mix 0..1 — 0 = off (convolver, generated impulse) */
  reverbMix?: number
  /** reverb room size 0.2..1 — maps to impulse length 0.4..3.2 s */
  reverbSize?: number
  /** delay (echo) wet mix 0..1 — 0 = off */
  delayMix?: number
  /** delay time seconds 0.05..0.9 */
  delayTime?: number
  /** delay feedback 0..0.85 */
  delayFeedback?: number
  /** modulation flavor — none bypasses; ringmod is the robot-voice carrier */
  modKind?: 'none' | 'chorus' | 'flanger' | 'phaser' | 'ringmod'
  /** modulation amount 0..1 (depth/wet) */
  modAmount?: number
  /**
   * 10-band graphic EQ gains in dB (−12..+12) at the ISO octave centers
   * 31/62/125/250/500/1k/2k/4k/8k/16k Hz (see EQ10_FREQS). Undefined or all
   * zeros = transparent. Runs in the shared chain (preview + mixdown).
   */
  eq10?: number[]
  /** reverb pre-delay seconds 0..0.25 (Day 28) — separates the dry from the tail */
  reverbPredelay?: number
  /** reverb damping 0..1 (Day 28) — high-frequency absorption in the tail */
  reverbDamp?: number
  /** ping-pong echo (Day 28) — repeats alternate left/right */
  delayPingPong?: boolean
  /** noise gate on/off (Day 24) — envelope follower below the threshold */
  gate?: boolean
  /** gate threshold dB −80..−1 (only meaningful when gate is on) */
  gateThreshold?: number
  /** gate release ms 20..1500 */
  gateRelease?: number
  /**
   * Spectral de-noise amount 0..1 (Day 24) — STFT spectral gating with a
   * running minimum noise-floor estimate; 0/undefined = off. Heard in preview
   * AND baked into the offline mixdown.
   */
  denoise?: number
  /**
   * Pitch shift in semitones -12..12 — granular, tempo preserved (preview AND
   * offline mixdown ride the same AudioWorklet). 0/undefined = off.
   */
  pitch?: number
  /** pitch wet/dry blend 0..1 — 1 = fully shifted, 0.5 = parallel harmony (default 1) */
  pitchMix?: number
  /**
   * Formant (vocal-tract resonance) shift in semitones -12..12 — STFT
   * cepstral-envelope shifter; timbre changes while pitch AND tempo stay
   * put. Heard in preview AND baked into the offline mixdown. 0/undefined = off.
   */
  formant?: number
  /**
   * Parametric notch frequency Hz 40..12000 — surgically removes one narrow
   * band (whine, hum spot, beep). 0/undefined = off; the stage stays an
   * allpass (transparent) until then. Preview AND mixdown.
   */
  notchFreq?: number
  /** notch resonance Q 1..30 — higher = narrower cut (default 12) */
  notchQ?: number
  /**
   * Mains hum removal — 0/undefined = off, 50 or 60 = the fundamental; the
   * stage notches the fundamental AND its next five harmonics (fixed Q).
   */
  deHum?: 0 | 50 | 60
  /**
   * De-esser amount 0..1 — split-band compressor over the 5.4 kHz+ band
   * tames sibilance while the low band passes untouched. 0 = transparent.
   */
  deEss?: number
  /**
   * Downward expander amount 0..1 (ratio 1..3) — pushes material below the
   * threshold further down for gentler gating than the hard gate.
   */
  expander?: number
  /** expander/de-reverb threshold dB −80..−1 (default −50) */
  expThreshold?: number
  /**
   * De-reverb tail-suppression amount 0..1 (ratio 1..6) — fast-attack
   * expansion ducks the diffuse tail after each direct sound. Honest scope:
   * suppresses the late tail; a blind dereverberation model stays roadmap.
   */
  deReverb?: number
  /** multiband compressor on/off — three crossover bands compressed independently */
  mbComp?: boolean
  /** multiband intensity 0..1 — maps the per-band threshold/ratio */
  mbAmount?: number
  /**
   * Soft limiter ceiling dB −24..−0.5 — tanh-knee brickwall that never lets
   * the clip exceed the ceiling. 0/undefined = off.
   */
  limiter?: number
  /**
   * Hard limiter ceiling dB −24..−0.5 — sample-accurate hard clamp, zero
   * overshoot. True lookahead stays roadmap. 0/undefined = off.
   */
  hardLimit?: number
  /**
   * Tape-style analog delay — the mono delay path gains wow/flutter
   * (0.6 Hz + 7 Hz drift on the delay time), tape saturation in the wet
   * path and darkened repeats (low-pass in the feedback loop). Ping-pong
   * stays digital (disclosed in the catalog).
   */
  analogDelay?: boolean
  /**
   * Convolution reverb space id — one of REVERB_SPACES (sound-tools.ts):
   * the IR is synthesized from that space's acoustic model (early-reflection
   * pattern + frequency-dependent decay). Undefined = the default
   * generated IR.
   */
  reverbIR?: string
  /**
   * Binaural spatializer (Web Audio PannerNode, HRTF) — places the clip in
   * 3D space; heard over any stereo output, best with headphones.
   * False/undefined = plain stereo chain.
   */
  spatial?: boolean
  /** spatializer x −1 (hard left) .. 1 (hard right) */
  spatialX?: number
  /** spatializer y −1 (below) .. 1 (above) */
  spatialY?: number
  /** spatializer distance 0..1 → z 0.5..8 m from the listener */
  spatialDist?: number
}

/**
 * Compound (nested) clip payload — embedded child clips.
 * Children keep their own absolute `trackId` but their `start` values are
 * RELATIVE to the compound clip's start (0 = at the compound's left edge).
 * Playback/export/audio resolve compounds through lib/editor/nested.ts.
 *
 * `open` marks an ACTIVE editing session: the children are materialized as
 * top-level clips (ids listed in memberIds) and the compound itself is
 * skipped by the resolver. Because this lives INSIDE the project, undo/redo
 * history carries session state for free. Exit sets open=false and repacks.
 */
export interface NestedClipData {
  children: Clip[]
  /** editing session active — children live as top-level clips while true */
  open?: boolean
  /** materialized child clip ids while open (membership for the session) */
  memberIds?: string[]
}

/**
 * Day 16 — shape mask: clips the clip's own draw to a rect or ellipse in
 * canvas space. Position (x/y) is a −1..1 offset from the canvas center (same
 * UX as transform); w/h are fractions of the canvas dimensions; keyframes on
 * maskX/maskY/maskScale animate the mask (scale multiplies w/h).
 */
export interface ClipMask {
  shape: 'rect' | 'ellipse'
  x: number
  y: number
  w: number
  h: number
  /** show everything OUTSIDE the shape instead */
  invert?: boolean
}

export interface Clip {
  id: string
  trackId: string
  kind: ClipKind
  name: string
  /** media asset id when kind is video/image/audio */
  mediaId?: string
  /** timeline position (seconds) */
  start: number
  /** timeline duration (seconds) — already includes speed factor */
  duration: number
  /** source in-point (seconds) */
  trimStart: number
  /** full source length in seconds (limits trimming) — Infinity-ish for images/text */
  sourceDuration: number
  speed: number
  /**
   * Speed ramp — piecewise speed-multiplier curve over the clip's timeline span.
   * Points are { pos: 0..1, mult: relative multiplier, ease into next segment }.
   * The curve is mean-normalized at evaluation time so the total consumed source
   * span stays exactly `duration × speed` (timeline layout never reflows).
   * null/undefined = uniform speed (no ramp). Video clips only.
   */
  speedRamp?: SpeedRampPoint[] | null
  /** play this video clip backwards (frame-stepped, audio muted) */
  reverse?: boolean
  /** how the source fills the canvas — default cover */
  fit?: ClipFit
  /** normalized crop rect, null/undefined = no crop */
  crop?: CropRect | null
  /** Day 16 — shape mask (rect/ellipse) cutting this clip's draw; null = off */
  mask?: ClipMask | null
  /** 0..1 */
  volume: number
  muted: boolean
  /** seconds */
  fadeIn: number
  fadeOut: number
  transform: Transform
  filters: Filters
  motion: MotionType
  /** Ken Burns intensity 0..1 */
  motionIntensity: number
  textStyle?: TextStyle
  sticker?: StickerStyle
  /** keyframe tracks (transform/volume), time relative to clip start */
  keyframes?: Keyframe[]
  /** canvas composite operation */
  blendMode?: BlendMode
  chromaKey?: ChromaKey
  /**
   * Batch 3 — standalone spill suppressor: clamps the key channel toward the
   * other two on ALL pixels of the clip, no key required (green-cast removal
   * on any footage). Runs before the chroma key so the keyer sees clean skin.
   */
  spillSuppress?: { enabled: boolean; color: string; amount: number }
  colorGrade?: ColorGrade
  /** POST-4 — secondary color correction (qualifier ∩ power window → grade stack) */
  colorSecondary?: ColorSecondary | null
  /** POST-4 — color match stats captured from a reference frame (frame-wide transfer) */
  colorMatch?: ColorMatchData | null
  /** POST-4 — input sizing (pan/tilt/zoom + edge softness) applied before all grading */
  sizing?: InputSizing | null
  /** POST-4 — broadcast-safe limiter (0 = off, 0.1..1 strictness) */
  broadcastSafe?: number
  /** POST-4 — output-stage LUT (applied AFTER the input LUT chain) */
  outputLutId?: string | null
  /** POST-4 — 0..1 mix for the output LUT */
  outputLutIntensity?: number
  /** POST-4 — input-side color space transform (gamut + gamma conversion) */
  cst?: { inG: string; inGa: string; outG: string; outGa: string } | null
  /** media asset id of an applied LUT */
  lutId?: string | null
  /** 0..1 LUT mix */
  lutIntensity?: number
  /** audio clips: lower volume automatically when video audio plays */
  autoDuck?: boolean
  /** how far the audio drops while ducking (0..0.95) — ducked gain = 1 − depth; default 0.68 */
  duckDepth?: number
  /**
   * Auto-duck v2 (Day 25) — speech threshold as a linear level 0.01..0.6:
 * music ducks only while the video audio's level is ABOVE this (default 0.07).
   * Without a live graph the engine falls back to plain overlap ducking.
   */
  duckThreshold?: number
  /**
   * Per-clip audio FX chain (pan / EQ / filters / compressor / reverb / delay /
   * modulation) — built as WebAudio nodes by the engine for playback AND export.
   * null/undefined = untouched original sound.
   */
  /** Day 29 — normalize this clip's audio true peak to −1 dBFS (gain capped at +12 dB) */
  normalize?: boolean
  /** fade-in curve shape (Day 28) — linear (default) / ease / hold */
  fadeInCurve?: 'linear' | 'ease' | 'hold'
  /** fade-out curve shape (Day 28) — linear (default) / ease / hold */
  fadeOutCurve?: 'linear' | 'ease' | 'hold'
  /**
   * Essential Sound role tag (post-v1.1.0) — dialogue / music / sfx /
   * ambience; drives the one-tap auto-treat presets in Audio FX.
   */
  soundRole?: 'dialogue' | 'music' | 'sfx' | 'ambience'
  audioFx?: ClipAudioFx | null
  /** mega-effects overlay (particles/grain/vignette/leaks...) drawn over this clip */
  overlay?: { effectId: string; intensity: number } | null
  /** mega-effects vision post-FX (pixelate/mirror/glow/chroma...) applied to this clip's pixels */
  vision?: { effectId: string; intensity: number } | null
  /**
   * Shape-wipe mask used by wipe transitions ('circle' | 'box' | 'clock'...).
   * The mask progress is driven by 'iris' keyframes (0 hidden → 1 revealed).
   * null/undefined = no mask (plain draw).
   */
  wipe?: WipeShape | null
  /**
   * Special transition-bridge render path (v4 families: additive / non-additive
   * dissolve, ripple, swirl, flip). Set on the INCOMING clip by the applied
   * transition; cleared to null by any transition without one. Read by the
   * engine bridge — not user-editable in the properties panel.
   */
  bridgeFx?: BridgeFxSpec | null
  /** created by AI auto-captions — included in .srt sidecar export */
  isCaption?: boolean
  /** compound (nested) container payload — set only when kind is 'nested' */
  nested?: NestedClipData | null
  /**
   * POST-5 — linked A/V: a video clip and its detached (or re-linked) audio
   * share one id here. Linked Selection ON selects/moves them together.
   * Absent = unlinked (independent edits).
   */
  linkId?: string
  /** label color chip on the timeline */
  color: string
}

export interface Track {
  id: string
  kind: TrackKind
  name: string
  muted: boolean
  hidden: boolean
  locked: boolean
  /** solo — during playback only solo tracks (and clips on them) are audible */
  solo?: boolean
  /** track fader 0..1.5 (1 = unity) */
  volume?: number
  /** per-track 3-band EQ (mixer) — low shelf 200 Hz, mid peak 1.2 kHz, high shelf 4.2 kHz, −24..+24 dB */
  eqLow?: number
  eqMid?: number
  eqHigh?: number
  /** per-track pan (mixer) — −1 hard left .. 1 hard right, 0 = center (Day 27) */
  pan?: number
  /**
   * Submix bus assignment (post-v1.1.0) — undefined/null = straight to
   * master; 'bus-a' | 'bus-b' route the track through that bus fader before
   * the master (engine + offline mixdown both honor it).
   */
  busId?: string | null
  /**
   * Record-enable arm (post-v1.1.0) — the next voiceover recording is placed
   * on this track at the playhead instead of just the media library.
   */
  armed?: boolean
}

export interface Project {
  id: string
  name: string
  canvasWidth: number
  canvasHeight: number
  fps: number
  backgroundColor: string
  tracks: Track[]
  clips: Clip[]
  /**
   * Submix bus volumes (post-v1.1.0) — 'bus-a' / 'bus-b' → fader 0..1.5
   * (1 = unity). Tracks assigned via Track.busId route through their bus
   * before the master, live and in the offline mixdown.
   */
  buses?: Record<string, number>
  /**
   * Source scaling policy (post-v1.1.0) — how every clip fills the canvas
   * when the sequence size changes: cover (default) / contain (letterbox) /
   * stretch. Applied to ALL clips at once by setSourceScaling.
   */
  sourceScaling?: 'cover' | 'contain' | 'stretch'
  /**
   * POST-4 — ACES-style color-managed output (project-wide): applies a fitted
   * ACES tone transform to the composited frame. Honest approximation — the
   * fitted per-channel tone curve (Stephen Hill's fit), not a full IDT/ODT.
   */
  acesMode?: boolean
  /**
   * POST-5 — global FX mute: bypasses every PIXEL effect (keys, grades, LUTs,
   * secondaries, vision FX, overlays, spill/primary corrections) across all
   * clips at once so you can compare clean output. Geometry (transform, crop,
   * masks) and compositing (blend, opacity, fades) stay untouched.
   */
  globalFxMute?: boolean
  /** colored labeled ruler pins — persists with the project (undoable) */
  markers?: TimelineMarker[]
  createdAt: number
  updatedAt: number
}

/* ---------- AI / captions / versions ---------- */

export interface CaptionSegment {
  /** timeline seconds */
  start: number
  end: number
  text: string
}

export interface VersionSnapshot {
  id: string
  projectId: string
  name: string
  createdAt: number
  project: Project
}

/* ---------- Export / UI state types ---------- */

export type ExportPhase = 'idle' | 'preparing' | 'recording' | 'finalizing' | 'done' | 'error' | 'cancelled'

export interface ExportState {
  phase: ExportPhase
  progress: number // 0..1
  error?: string
  url?: string
  sizeBytes?: number
  durationMs?: number
}

export type PanelTab = 'media' | 'text' | 'stickers' | 'effects' | 'audio' | 'ai' | 'pro'
export type AiSubTab = 'assistant' | 'video' | 'create'
export type DialogName = 'export' | 'projects' | 'shortcuts' | 'mixer' | 'versions' | 'theme' | 'feedback' | 'account' | 'storage' | 'history' | 'palette' | null
