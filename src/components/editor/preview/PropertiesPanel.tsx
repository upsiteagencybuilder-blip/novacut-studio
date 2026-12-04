'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useLabel } from '@/lib/i18n/labels'
import { averageCentroids, gridEnergyCentroid, subjectCropRect } from '@/lib/editor/reframe'
import {
  Activity,
  AlignCenter,
  AlignHorizontalJustifyCenter,
  AlignLeft,
  AlignRight,
  AudioLines,
  AudioWaveform,
  Blend,
  Loader2,
  Bold,
  Bot,
  CaseUpper,
  ChevronDown,
  Copy,
  Crop,
  Diamond,
  DiamondPlus,
  Film,
  FlipHorizontal2,
  FlipVertical2,
  Gauge,
  Image as ImageIcon,
  Italic,
  Layers,
  Mic2,
  Move,
  Palette,
  Pipette,
  Paintbrush,
  PaintbrushVertical,
  Rewind,
  RotateCcw,
  RotateCw,
  Settings2,
  ScanFace,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Spline,
  CircleDot,
  Square,
  SquareDashed,
  Circle,
  Sticker,
  Strikethrough,
  Sun,
  Tags,
  Timer,
  MoveVertical,
  Trash2,
  Type,
  Underline,
  VolumeX,
  Wand2,
  Waves,
  X,
  type LucideIcon,
} from 'lucide-react'
import { CollapsibleSection, SliderRow, usePropsSectionFocus } from './PropertiesPanel-shared'
import { SecondarySection } from './SecondarySection'
import type { PropsSectionId } from './PropertiesPanel-shared'
export type { PropsSectionId } from './PropertiesPanel-shared'
import { useEditor } from '@/lib/editor/store'
import { getEngine } from '@/lib/editor/engine'
import { transitionPairsForTrack } from '@/lib/editor/transitionBridge'
import { toast } from 'sonner'
import {
  BUILTIN_TRANSFORM_PRESETS,
  BLEND_MODES,
  CANVAS_PRESETS,
  DEFAULT_CHROMA_KEY,
  DEFAULT_COLOR_GRADE,
  DEFAULT_FILTERS,
  EASING_OPTIONS,
  TEXT_FONTS,
  TEXT_GRADIENT_PRESETS,
  TRANSFORM_PRESETS_KEY,
} from '@/lib/editor/constants'
import { recordFontFamily } from '@/lib/editor/smart-defaults'
import { looksLikeSolidBackdrop } from '@/lib/editor/bg-detect'
import { clamp, computeHistogram, computeLumaWaveform, defaultSpeedRamp, evalCurveAt, formatTimecode, KEYFRAME_PROPERTIES, levelToDbfs, normalizeGainFor, rampMultAt, round2, SPEED_RAMP_PRESETS, uid, bakeGradeToCube } from '@/lib/editor/utils'
import { frameStats, newColorSecondary, rgbToHsl } from '@/lib/editor/color-science'
import { applyCustomBlend, isCustomBlendMode } from '@/lib/editor/blend-kernels'
import { BUILTIN_LUTS } from '@/lib/editor/builtin-luts'
import { VOICE_FX_PRESETS, matchVoicePreset, type VoiceFxPreset } from '@/lib/editor/voice-presets'
import { EQ10_FREQS, encodeWav } from '@/lib/editor/audio-mix'
import {
  REVERB_SPACES,
  SOUND_ROLE_PRESETS,
  analyzeAmbience,
  correlateEnvelopes,
  envelopeOf,
  synthesizeAmbienceBed,
  type SyncResult,
} from '@/lib/editor/sound-tools'
import { createClipFromMedia } from '@/lib/editor/constants'
import { decodeSource } from '@/lib/effects/voice'
import { importFiles } from '@/lib/editor/importer'
import { detectBeats } from '@/lib/effects/beat-detect'
import { KeyframeCurveEditor } from '@/components/editor/preview/KeyframeCurve'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type {
  BlendMode,
  ChromaKey,
  Clip,
  ClipAudioFx,
  ClipKind,
  ClipFit,
  ClipMask,
  ColorGrade,
  CurvePoint,
  EasingType,
  Filters,
  Keyframe,
  KeyframeProperty,
  RampEase,
  SpeedRampPoint,
  StickerAnimation,
  StickerStyle,
  TextAnimation,
  TextStyle,
  Transform,
  WheelColor,
} from '@/lib/editor/types'

/* ================================================================ meta */

const KIND_META: Record<ClipKind, { label: string; icon: LucideIcon }> = {
  video: { label: 'Video', icon: Film },
  image: { label: 'Image', icon: ImageIcon },
  audio: { label: 'Audio', icon: AudioLines },
  text: { label: 'Text', icon: Type },
  sticker: { label: 'Sticker', icon: Sticker },
  nested: { label: 'Compound', icon: Layers },
  adjustment: { label: 'Adjustment', icon: SlidersHorizontal },
}

const TEXT_ANIMATION_GROUPS: { label: string; items: { value: TextAnimation; label: string }[] }[] = [
  {
    label: 'Basic',
    items: [
      { value: 'none', label: 'None' },
      { value: 'fadeIn', label: 'Fade In' },
      { value: 'slideUp', label: 'Slide Up' },
      { value: 'pop', label: 'Pop' },
      { value: 'typewriter', label: 'Typewriter' },
      { value: 'wipe', label: 'Wipe' },
    ],
  },
  {
    label: 'Slides',
    items: [
      { value: 'slideLeft', label: 'Slide Left' },
      { value: 'slideRight', label: 'Slide Right' },
      { value: 'slideDown', label: 'Slide Down' },
    ],
  },
  {
    label: 'Pop & Spin',
    items: [
      { value: 'bounceIn', label: 'Bounce In' },
      { value: 'elastic', label: 'Elastic' },
      { value: 'flipX', label: 'Flip X' },
      { value: 'rotateIn', label: 'Rotate In' },
      { value: 'swing', label: 'Swing' },
    ],
  },
  {
    label: 'Cinematic',
    items: [
      { value: 'zoomBlur', label: 'Zoom Blur' },
      { value: 'trackingIn', label: 'Tracking In' },
      { value: 'blurIn', label: 'Blur In' },
    ],
  },
  {
    label: 'Title scrolls',
    items: [
      { value: 'roll', label: 'Roll (end credits)' },
      { value: 'crawl', label: 'Crawl (news ticker)' },
    ],
  },
  {
    label: 'Loops',
    items: [
      { value: 'waveLoop', label: 'Wave Loop' },
      { value: 'shakeLoop', label: 'Shake Loop' },
      { value: 'neonFlicker', label: 'Neon Flicker' },
      { value: 'glitchLoop', label: 'Glitch Loop' },
    ],
  },
]

const STICKER_ANIMATIONS: { value: StickerAnimation; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'pop', label: 'Pop' },
  { value: 'float', label: 'Float' },
  { value: 'spin', label: 'Spin' },
  { value: 'pulse', label: 'Pulse' },
]

const fmtPct = (v: number) => `${Math.round(v * 100)}%`
const fmtDeg = (v: number) => `${Math.round(v)}°`
const fmtPx = (v: number) => `${Math.round(v)}px`
const fmtX = (v: number) => `${Math.round(v * 100) / 100}×`
const fmtSec = (v: number) => `${Math.round(v * 100) / 100}s`
const fmtNum = (v: number) => String(Math.round(v * 100) / 100)
const fmtDb = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v)}dB`
const fmtHz = (v: number) => (v >= 1000 ? `${Math.round(v / 100) / 10}kHz` : `${Math.round(v)}Hz`)

/* ================================================================ section deep-links */


/**
 * Focus a section on a properties deep-link: expands (via callback), scrolls
 * into view and flashes a highlight ring. Returns a ref to attach to the
 * section element.
 */
function toHexInput(v: string): string {
  const s = v.trim()
  if (/^#[0-9a-f]{6}$/i.test(s)) return s
  const short = /^#[0-9a-f]{3}$/i.exec(s)
  if (short) {
    const [r, g, b] = s.slice(1).split('')
    return `#${r}${r}${g}${g}${b}${b}`
  }
  return '#000000'
}

/**
 * UX60 Phase 4 (Days 29-30) — contextual advanced tools. When Simple mode
 * hides the Green Screen panel, this hook samples the composited frame ONCE
 * per clip (through the same engine sampler the one-tap auto key uses) and
 * answers: does this shot look like a solid backdrop? Only then does the
 * panel surface itself — beginners with real green screens get the tool
 * automatically, everyone else never sees a wall of keying sliders.
 */
function useGreenScreenLike(
  clip: Clip | undefined,
  enabled: boolean
): { checked: boolean; likely: boolean; confidence: number } {
  // derived reset — the verdict is keyed to the clip: a stale result for a
  // different clip simply doesn't apply (no effect-body setState needed)
  const key = enabled && clip?.id ? clip.id : ''
  const [result, setResult] = useState<{ key: string; checked: boolean; likely: boolean; confidence: number }>({
    key: '',
    checked: false,
    likely: false,
    confidence: 0,
  })
  const mediaId = clip?.mediaId
  const chromaOn = clip?.chromaKey?.enabled
  useEffect(() => {
    if (!key) return
    let cancelled = false
    // settle delay: let the engine render the selected clip at the playhead first
    const t = window.setTimeout(() => {
      const engine = (
        window as unknown as { __ncEngineInstance?: { sampleFrame: (n: number) => Uint8ClampedArray | null } | undefined }
      ).__ncEngineInstance
      const px = engine?.sampleFrame?.(128)
      if (cancelled) return
      if (!px || px.length < 64) {
        setResult({ key, checked: true, likely: false, confidence: 0 })
        return
      }
      const res = looksLikeSolidBackdrop(px, 128)
      setResult({ key, checked: true, likely: res.likely, confidence: res.confidence })
    }, 320)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [key, mediaId, chromaOn])
  return result.key === key && key !== ''
    ? result
    : { checked: false, likely: false, confidence: 0 }
}

/** parse hex/rgb/rgba css colors into channels (alpha defaults to 1) */
function parseColorChannels(v: string): { r: number; g: number; b: number; a: number } {
  const s = v.trim()
  const hex = /^#([0-9a-f]{3,8})$/i.exec(s)
  if (hex) {
    let h = hex[1]
    if (h.length === 3) h = h.split('').map((c) => c + c).join('')
    const r = parseInt(h.slice(0, 2), 16)
    const g = parseInt(h.slice(2, 4), 16)
    const b = parseInt(h.slice(4, 6), 16)
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
    return { r, g, b, a }
  }
  const m = /^rgba?\(([^)]+)\)$/i.exec(s)
  if (m) {
    const parts = m[1].split(',').map((p) => parseFloat(p.trim()))
    return { r: parts[0] || 0, g: parts[1] || 0, b: parts[2] || 0, a: parts[3] === undefined ? 1 : parts[3] }
  }
  return { r: 0, g: 0, b: 0, a: 0.55 }
}

/** rebuild an rgba() string keeping the original rgb channels at a new alpha */
function recolorWithAlpha(hex: string, alpha: number): string {
  const c = parseColorChannels(hex)
  return `rgba(${c.r},${c.g},${c.b},${Math.round(alpha * 100) / 100})`
}

/* ================================================================ shared row helpers */

function SelectRow({
  label,
  value,
  onChange,
  children,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  children: ReactNode
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 text-[11px] text-muted-foreground">{label}</span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger size="sm" className="h-8 flex-1 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>{children}</SelectContent>
      </Select>
    </div>
  )
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (v: string) => void
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] text-muted-foreground">{label}</span>
      <input
        type="color"
        value={toHexInput(value)}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 w-10 cursor-pointer rounded-md border border-(--nc-line) bg-transparent p-0.5"
      />
    </label>
  )
}

function ToggleButton({
  title,
  active,
  onClick,
  children,
}: {
  title: string
  active: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        'flex h-8 w-8 items-center justify-center rounded-lg border transition-colors',
        active
          ? 'nc-gradient border-transparent text-white'
          : 'border-(--nc-line) text-muted-foreground hover:bg-(--nc-panel) hover:text-foreground'
      )}
    >
      {children}
    </button>
  )
}

function Section({
  title,
  icon: Icon,
  onReset,
  sectionId,
  children,
}: {
  title: string
  icon: LucideIcon
  onReset?: () => void
  /** deep-link target for Pro Toolkit `open-properties-*` actions */
  sectionId?: PropsSectionId | PropsSectionId[]
  children: ReactNode
}) {
  const ref = usePropsSectionFocus(sectionId)
  const l = useLabel()
  return (
    <section ref={ref} data-nc-section="flat" className="space-y-3 rounded-xl border border-(--nc-line) bg-(--nc-panel-soft) p-3">
      <div className="flex items-center gap-1.5">
        <Icon className="h-[13px] w-[13px] text-muted-foreground" />
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{l(title)}</h3>
        {onReset && (
          <button
            type="button"
            title={`Reset ${title.toLowerCase()}`}
            onClick={onReset}
            className="ml-auto rounded-md p-1 text-muted-foreground transition-colors hover:bg-(--nc-panel) hover:text-foreground"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        )}
      </div>
      {children}
    </section>
  )
}

/* ================================================================ transform presets (Day 10) */

interface TransformPreset {
  id: string
  name: string
  transform: Transform
}

function loadUserTransformPresets(): TransformPreset[] {
  if (typeof window === 'undefined') return []
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(TRANSFORM_PRESETS_KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (p): p is TransformPreset =>
        !!p && typeof p === 'object' && typeof (p as TransformPreset).id === 'string' &&
        typeof (p as TransformPreset).name === 'string' && !!(p as TransformPreset).transform,
    )
  } catch {
    return []
  }
}

function saveUserTransformPresets(list: TransformPreset[]): void {
  try {
    window.localStorage.setItem(TRANSFORM_PRESETS_KEY, JSON.stringify(list.slice(0, 24)))
  } catch {
    /* storage blocked — session-only */
  }
}

function TransformPresetsRow({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const selectedIds = useEditor((s) => s.selectedClipIds)
  const [userPresets, setUserPresets] = useState<TransformPreset[]>(loadUserTransformPresets)
  const [naming, setNaming] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const favRef = useRef(userPresets)

  const applyPreset = (p: TransformPreset) => {
    // multi-select aware: every selected visual clip gets the look, ONE undo
    const targets = selectedIds.length > 1 ? selectedIds : [clip.id]
    useEditor.getState().pushHistory('xf-preset')
    for (const tid of targets) {
      updateClip(tid, { transform: { ...p.transform } }, false)
    }
    toast(`Transform “${p.name}” applied${targets.length > 1 ? ` to ${targets.length} clips` : ''}`)
  }

  const saveCurrent = () => {
    const name = nameDraft.trim() || `Preset ${favRef.current.length + 1}`
    const preset: TransformPreset = { id: uid('xfp_'), name, transform: { ...clip.transform } }
    const next = [preset, ...favRef.current].slice(0, 24)
    favRef.current = next
    setUserPresets(next)
    saveUserTransformPresets(next)
    setNaming(false)
    setNameDraft('')
    toast.success(`Saved “${name}” to your transform library`)
  }

  return (
    <div className="space-y-1.5" data-nc-xf-presets>
      <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto nc-scroll" role="group" aria-label="Transform presets">
        {BUILTIN_TRANSFORM_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            data-nc-xf-preset={p.id}
            onClick={() => applyPreset(p)}
            className="rounded-md border border-(--nc-line) bg-(--nc-panel) px-1.5 py-0.5 text-[9.5px] text-muted-foreground transition-colors hover:border-fuchsia-400/40 hover:text-fuchsia-300"
          >
            {p.name}
          </button>
        ))}
        {userPresets.map((p) => (
          <span key={p.id} className="relative">
            <button
              type="button"
              data-nc-xf-user-preset={p.id}
              onClick={() => applyPreset(p)}
              className="mr-1 rounded-md border border-fuchsia-500/30 bg-fuchsia-500/10 px-1.5 py-0.5 text-[9.5px] text-fuchsia-200 transition-colors hover:border-fuchsia-400/60"
            >
              {p.name}
            </button>
            <button
              type="button"
              data-nc-xf-user-del={p.id}
              title={`Delete preset ${p.name}`}
              aria-label={`Delete preset ${p.name}`}
              onClick={() => {
                const next = favRef.current.filter((q) => q.id !== p.id)
                favRef.current = next
                setUserPresets(next)
                saveUserTransformPresets(next)
              }}
              className="absolute -right-1 -top-1 flex size-3 items-center justify-center rounded-full bg-rose-500/80 text-[7px] font-bold text-white"
            >
              ×
            </button>
          </span>
        ))}
      </div>
      {naming ? (
        <div className="flex items-center gap-1.5">
          <Input
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') saveCurrent()
              if (e.key === 'Escape') setNaming(false)
            }}
            placeholder="Preset name…"
            aria-label="Preset name"
            className="h-6 flex-1 text-[11px]"
            autoFocus
          />
          <Button type="button" size="sm" className="h-6 px-2 text-[10px]" onClick={saveCurrent} data-nc-xf-save-confirm>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={() => setNaming(false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <button
          type="button"
          data-nc-xf-save
          onClick={() => setNaming(true)}
          className="text-[9.5px] text-muted-foreground/70 underline-offset-2 transition-colors hover:text-fuchsia-300 hover:underline"
        >
          ＋ Save current transform as preset
        </button>
      )}
    </div>
  )
}

function ClipActionsRow({ clipId, multi }: { clipId: string; multi?: boolean }) {
  const deleteSelected = useEditor((s) => s.deleteSelected)
  const duplicateClip = useEditor((s) => s.duplicateClip)
  const copyAttributes = useEditor((s) => s.copyAttributes)
  const pasteAttributes = useEditor((s) => s.pasteAttributes)
  const copied = useEditor((s) => s.copiedAttributes)
  const selectedCount = useEditor((s) => s.selectedClipIds.length)
  return (
    <div className="space-y-2 pt-1">
      {/* paste attributes — Day 09 (Ctrl+Alt+V) */}
      <div className="flex gap-2">
        <Button
          variant="ghost"
          size="sm"
          data-nc-copy-fx
          className="h-8 flex-1 border border-(--nc-line) text-[11px] text-muted-foreground hover:bg-(--nc-panel) hover:text-foreground"
          onClick={() => {
            if (copyAttributes(clipId)) toast.success(`Copied FX & motion from “${useEditor.getState().copiedAttributes?.from}” — select clips and Paste FX`)
          }}
        >
          <Paintbrush className="h-3.5 w-3.5" />
          Copy FX
        </Button>
        <Button
          variant="ghost"
          size="sm"
          data-nc-paste-fx
          disabled={!copied}
          title={copied ? `Paste look & motion from “${copied.from}”` : 'Copy FX from a clip first'}
          className="h-8 flex-1 border border-fuchsia-500/30 text-[11px] text-fuchsia-300 hover:bg-fuchsia-500/10 disabled:opacity-40"
          onClick={() => {
            const n = pasteAttributes()
            if (n > 0) toast.success(`Pasted attributes onto ${n} clip${n > 1 ? 's' : ''}`)
            else toast('Select a clip to paste onto')
          }}
        >
          <PaintbrushVertical className="h-3.5 w-3.5" />
          Paste FX{copied ? ` (${copied.from.slice(0, 12)})` : ''}
        </Button>
      </div>
      {multi && selectedCount > 1 && (
        <p className="text-[9.5px] text-muted-foreground/70">
          {selectedCount} clips selected — Paste FX hits every selected clip in one undo.
        </p>
      )}
      <div className="flex gap-2">
        <Button
          variant="ghost"
          size="sm"
          className="h-9 flex-1 border border-rose-500/30 text-xs text-rose-400 hover:bg-rose-500/10 hover:text-rose-300"
          onClick={() => deleteSelected()}
        >
          <Trash2 className="h-3.5 w-3.5" />
          Delete
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-9 flex-1 border border-(--nc-line) text-xs text-muted-foreground hover:bg-(--nc-panel) hover:text-foreground"
          onClick={() => duplicateClip(clipId)}
        >
          <Copy className="h-3.5 w-3.5" />
          Duplicate
        </Button>
      </div>
    </div>
  )
}

/* ================================================================ text / sticker sections */

function TextSection({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const pushHistory = useEditor((s) => s.pushHistory)
  const style = clip.textStyle as TextStyle

  const patch = (p: Partial<TextStyle>, history: boolean | string) =>
    updateClip(clip.id, { textStyle: p }, history)

  return (
    <Section title="Text" icon={Type} sectionId="text">
      <Textarea
        rows={2}
        value={style.content}
        onFocus={() => pushHistory()}
        onChange={(e) => patch({ content: e.target.value }, 'txt-content')}
        className="min-h-0 resize-none bg-(--nc-panel) text-xs"
      />

      <SelectRow label="Font" value={style.fontFamily} onChange={(v) => { recordFontFamily(v); patch({ fontFamily: v }, true) }}>
        {TEXT_FONTS.map((f) => (
          <SelectItem key={f.family} value={f.family} className="text-xs" style={{ fontFamily: f.family }}>
            {f.label}
          </SelectItem>
        ))}
      </SelectRow>

      {/* POST-5 — vertical layout: glyphs stack top→bottom (CJK titles, side
          captions); rendered by the engine for preview AND export */}
      <div className="flex items-center gap-2">
        <span className="flex flex-1 items-center gap-1.5 text-[11px] text-muted-foreground">
          <MoveVertical className="h-3 w-3" />
          Vertical text
        </span>
        <Switch
          checked={!!style.vertical}
          onCheckedChange={(on) => patch({ vertical: on }, true)}
          data-nc-vertical-text
          aria-label="Vertical text — stack glyphs top to bottom"
        />
      </div>

      <SliderRow
        label="Size"
        min={16}
        max={220}
        step={1}
        value={style.fontSize}
        onChange={(v) => patch({ fontSize: v }, 'txt-size')}
        format={fmtPx}
      />

      {/* bold / italic / caps / underline / strike / align */}
      <div className="flex flex-wrap items-center gap-1.5">
        <ToggleButton title="Bold" active={style.bold} onClick={() => patch({ bold: !style.bold }, true)}>
          <Bold className="h-3.5 w-3.5" />
        </ToggleButton>
        <ToggleButton title="Italic" active={style.italic} onClick={() => patch({ italic: !style.italic }, true)}>
          <Italic className="h-3.5 w-3.5" />
        </ToggleButton>
        <ToggleButton
          title="Uppercase"
          active={style.textTransform === 'uppercase'}
          onClick={() => patch({ textTransform: style.textTransform === 'uppercase' ? 'none' : 'uppercase' }, true)}
        >
          <CaseUpper className="h-3.5 w-3.5" />
        </ToggleButton>
        <ToggleButton title="Underline" active={!!style.underline} onClick={() => patch({ underline: !style.underline }, true)}>
          <Underline className="h-3.5 w-3.5" />
        </ToggleButton>
        <ToggleButton title="Strikethrough" active={!!style.strike} onClick={() => patch({ strike: !style.strike }, true)}>
          <Strikethrough className="h-3.5 w-3.5" />
        </ToggleButton>
        <div className="ml-auto flex items-center gap-0.5 rounded-lg border border-(--nc-line) p-0.5">
          {(['left', 'center', 'right'] as const).map((a) => (
            <button
              key={a}
              type="button"
              title={`Align ${a}`}
              onClick={() => patch({ align: a }, true)}
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-md transition-colors',
                style.align === a
                  ? 'nc-gradient text-white'
                  : 'text-muted-foreground hover:bg-(--nc-panel) hover:text-foreground'
              )}
            >
              {a === 'left' ? (
                <AlignLeft className="h-3.5 w-3.5" />
              ) : a === 'center' ? (
                <AlignCenter className="h-3.5 w-3.5" />
              ) : (
                <AlignRight className="h-3.5 w-3.5" />
              )}
            </button>
          ))}
        </div>
      </div>

      {/* colors */}
      <div className="flex gap-3">
        <ColorField label="Color" value={style.color} onChange={(v) => patch({ color: v }, 'txt-color')} />
        <ColorField
          label="Stroke"
          value={style.strokeColor}
          onChange={(v) => patch({ strokeColor: v }, 'txt-stroke-color')}
        />
      </div>
      <SliderRow
        label="Stroke"
        min={0}
        max={20}
        step={1}
        value={style.strokeWidth}
        onChange={(v) => patch({ strokeWidth: v }, 'txt-stroke')}
        format={fmtPx}
      />

      {/* shadow */}
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Shadow</span>
        <Switch
          checked={style.shadow}
          onCheckedChange={(on) => patch({ shadow: on }, true)}
          className="ml-auto"
        />
      </div>
      {style.shadow && (
        <>
          <SliderRow
            label="Blur"
            min={0}
            max={60}
            step={1}
            value={style.shadowBlur}
            onChange={(v) => patch({ shadowBlur: v }, 'txt-shadow')}
            format={fmtPx}
          />
          <div className="flex gap-3">
            <ColorField
              label="Shadow color"
              value={style.shadowColor}
              onChange={(hex) => {
                const cur = parseColorChannels(style.shadowColor)
                patch({ shadowColor: recolorWithAlpha(hex, cur.a) }, 'txt-shadow-color')
              }}
            />
            <div className="min-w-0 flex-1">
              <SliderRow
                label="Shadow opacity"
                min={0}
                max={1}
                step={0.05}
                value={parseColorChannels(style.shadowColor).a}
                onChange={(v) => {
                  const cur = parseColorChannels(style.shadowColor)
                  patch({ shadowColor: `rgba(${cur.r},${cur.g},${cur.b},${Math.round(v * 100) / 100})` }, 'txt-shadow-alpha')
                }}
                format={fmtPct}
              />
            </div>
          </div>
          <SliderRow
            label="Distance"
            min={0}
            max={40}
            step={1}
            value={style.shadowDistance ?? 2}
            onChange={(v) => patch({ shadowDistance: v }, 'txt-shadow-dist')}
            format={fmtPx}
          />
          <SliderRow
            label="Angle"
            min={0}
            max={360}
            step={5}
            value={style.shadowAngle ?? 90}
            onChange={(v) => patch({ shadowAngle: v }, 'txt-shadow-ang')}
            format={fmtDeg}
          />
        </>
      )}

      {/* background plate */}
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0 text-[11px] text-muted-foreground">BG plate</span>
        <Switch
          checked={style.background !== null}
          onCheckedChange={(on) => patch({ background: on ? '#000000' : null }, true)}
          className="ml-auto"
        />
      </div>
      {style.background !== null && (
        <>
          <ColorField
            label="BG color"
            value={style.background}
            onChange={(v) => patch({ background: v }, 'txt-bg')}
          />
          <SliderRow
            label="Padding"
            min={0}
            max={40}
            step={1}
            value={style.backgroundPadding}
            onChange={(v) => patch({ backgroundPadding: v }, 'txt-pad')}
            format={fmtPx}
          />
        </>
      )}

      <SliderRow
        label="Spacing"
        min={0}
        max={30}
        step={1}
        value={style.letterSpacing}
        onChange={(v) => patch({ letterSpacing: v }, 'txt-spacing')}
        format={fmtPx}
      />
      <SliderRow
        label="Leading"
        min={0.8}
        max={2}
        step={0.05}
        value={style.lineHeight}
        onChange={(v) => patch({ lineHeight: v }, 'txt-lh')}
        format={fmtNum}
      />

      {/* arc bend (curved flow) — post-v1.0.0 typography suite */}
      <SliderRow
        label="Curve"
        min={-100}
        max={100}
        step={1}
        value={style.curve ?? 0}
        onChange={(v) => patch({ curve: v }, 'txt-curve')}
        format={(v) => (v === 0 ? 'flat' : v > 0 ? `+${v} crown` : `${v} sag`)}
      />

      {/* two-stop gradient fill — post-v1.0.0 typography suite */}
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Gradient</span>
        <Switch
          checked={!!style.gradient}
          onCheckedChange={(on) =>
            patch({ gradient: on ? { from: '#f7971e', to: '#ffd200', angle: 90 } : null }, true)
          }
          className="ml-auto"
        />
      </div>
      {style.gradient && (
        <div data-nc-gradient-controls className="space-y-3">
          <div className="flex gap-3">
            <ColorField
              label="From"
              value={style.gradient.from}
              onChange={(v) => patch({ gradient: { ...style.gradient!, from: v } }, 'txt-grad-from')}
            />
            <ColorField
              label="To"
              value={style.gradient.to}
              onChange={(v) => patch({ gradient: { ...style.gradient!, to: v } }, 'txt-grad-to')}
            />
          </div>
          <SliderRow
            label="Angle"
            min={0}
            max={360}
            step={5}
            value={style.gradient.angle}
            onChange={(v) => patch({ gradient: { ...style.gradient!, angle: v } }, 'txt-grad-ang')}
            format={fmtDeg}
          />
          <div className="flex flex-wrap gap-1.5" data-nc-gradient-presets>
            {TEXT_GRADIENT_PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                title={`Gradient preset: ${p.name}`}
                data-nc-gradient-preset={p.name}
                onClick={() => patch({ gradient: { from: p.from, to: p.to, angle: p.angle } }, true)}
                className={cn(
                  'h-6 w-9 cursor-pointer rounded-md border transition-transform hover:scale-105',
                  style.gradient?.from === p.from && style.gradient?.to === p.to
                    ? 'border-fuchsia-400 ring-1 ring-fuchsia-400/60'
                    : 'border-(--nc-line)'
                )}
                style={{ background: `linear-gradient(${p.angle + 90}deg, ${p.from}, ${p.to})` }}
              />
            ))}
          </div>
        </div>
      )}

      <SelectRow
        label="Anim"
        value={style.animation}
        onChange={(v) => patch({ animation: v as TextAnimation }, true)}
      >
        {TEXT_ANIMATION_GROUPS.map((group) => (
          <SelectGroup key={group.label}>
            <SelectLabel className="text-[10px] uppercase tracking-wider text-muted-foreground">
              {group.label}
            </SelectLabel>
            {group.items.map((a) => (
              <SelectItem key={a.value} value={a.value} className="text-xs">
                {a.label}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectRow>
      <SliderRow
        label="Speed"
        min={0.1}
        max={2}
        step={0.05}
        value={style.animationDuration}
        onChange={(v) => patch({ animationDuration: v }, 'txt-adur')}
        format={fmtSec}
      />
    </Section>
  )
}

function StickerSection({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const style = clip.sticker as StickerStyle
  const family = style.family ?? 'emoji'

  const patch = (p: Partial<StickerStyle>, history: boolean | string) =>
    updateClip(clip.id, { sticker: p }, history)

  return (
    <Section title="Sticker" icon={Sticker}>
      <SliderRow
        label="Size"
        min={40}
        max={400}
        step={1}
        value={style.size}
        onChange={(v) => patch({ size: v }, 'stk-size')}
        format={fmtPx}
      />
      <SelectRow
        label="Anim"
        value={style.animation}
        onChange={(v) => patch({ animation: v as StickerAnimation }, true)}
      >
        {STICKER_ANIMATIONS.map((a) => (
          <SelectItem key={a.value} value={a.value} className="text-xs">
            {a.label}
          </SelectItem>
        ))}
      </SelectRow>

      {/* fill / outline — procedural families only */}
      {family !== 'emoji' && (
        <>
          <div className="flex items-end gap-3">
            <ColorField label="Fill" value={style.fill ?? '#f97316'} onChange={(v) => patch({ fill: v }, 'stk-fill')} />
            <ColorField label="Outline" value={style.stroke ?? '#ffffff'} onChange={(v) => patch({ stroke: v }, 'stk-stroke')} />
          </div>
          <SliderRow
            label="Outline W"
            min={0}
            max={24}
            step={1}
            value={style.strokeWidth ?? 0}
            onChange={(v) => patch({ strokeWidth: v }, 'stk-sw')}
            format={fmtPx}
          />
        </>
      )}
    </Section>
  )
}

/* ================================================================ pro sections (v2) */

type KeyframePropMeta = (typeof KEYFRAME_PROPERTIES)[number]

/** Collapsible section shell matching the static `Section` styling */
function KeyframeRow({
  clipId,
  kf,
  meta,
  fps,
}: {
  clipId: string
  kf: Keyframe
  meta: KeyframePropMeta
  fps: number
}) {
  const updateKeyframe = useEditor((s) => s.updateKeyframe)
  const removeKeyframe = useEditor((s) => s.removeKeyframe)
  return (
    <div className="flex items-center gap-1.5">
      <span className="w-16 shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
        {formatTimecode(kf.time, fps)}
      </span>
      <Input
        type="number"
        aria-label={`${meta.label} key value`}
        min={meta.min}
        max={meta.max}
        step={meta.step}
        value={kf.value}
        onChange={(e) => {
          const raw = e.target.value
          if (raw === '') return
          const v = Number(raw)
          if (!Number.isFinite(v)) return
          updateKeyframe(clipId, kf.id, { value: clamp(v, meta.min, meta.max) }, `kf-val-${kf.id}`)
        }}
        className="h-7 w-16 shrink-0 border-(--nc-line) bg-(--nc-panel) px-2 font-mono text-[11px] tabular-nums"
      />
      {meta.unit && <span className="-ml-1 shrink-0 text-[9px] text-muted-foreground">{meta.unit}</span>}
      <Select
        value={kf.easing}
        onValueChange={(v) => updateKeyframe(clipId, kf.id, { easing: v as EasingType }, true)}
      >
        <SelectTrigger size="sm" className="h-7 min-w-0 flex-1 text-[11px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {EASING_OPTIONS.map((o) => (
            <SelectItem key={o.id} value={o.id} className="text-[11px]">
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <button
        type="button"
        title="Delete keyframe"
        onClick={() => removeKeyframe(clipId, kf.id)}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-300"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  )
}

function KeyframePropertyCard({
  clip,
  meta,
  fps,
}: {
  clip: Clip
  meta: KeyframePropMeta
  fps: number
}) {
  const addKeyframeAtPlayhead = useEditor((s) => s.addKeyframeAtPlayhead)
  const keys = useMemo(
    () => (clip.keyframes ?? []).filter((k) => k.property === meta.id).sort((a, b) => a.time - b.time),
    [clip.keyframes, meta.id]
  )
  return (
    <div className="space-y-1.5 rounded-lg border border-(--nc-line) bg-(--nc-panel-soft) p-2">
      <div className="flex items-center gap-1.5">
        <span className="text-[11px] font-medium text-foreground/80">{meta.label}</span>
        {keys.length > 0 && (
          <Badge variant="outline" className="h-4 rounded px-1 text-[9px] tabular-nums text-muted-foreground">
            {keys.length}
          </Badge>
        )}
        <button
          type="button"
          title={`Add ${meta.label} key at playhead`}
          onClick={() => addKeyframeAtPlayhead(clip.id, meta.id)}
          className="ml-auto flex h-6 w-6 items-center justify-center rounded-md border border-(--nc-line) text-muted-foreground transition-colors hover:border-fuchsia-400/40 hover:text-fuchsia-300"
        >
          <DiamondPlus className="h-3.5 w-3.5" />
        </button>
      </div>
      {keys.length > 0 && (
        <p className="flex items-center gap-1 text-[9px] uppercase tracking-wide text-fuchsia-300/80">
          <Diamond className="h-2.5 w-2.5 fill-current" />
          Animated by keyframes
        </p>
      )}
      {keys.map((kf) => (
        <KeyframeRow key={kf.id} clipId={clip.id} kf={kf} meta={meta} fps={fps} />
      ))}
    </div>
  )
}

/* ================================================================ speed ramping (Day 05) */

const RAMP_MIN = 0.25
const RAMP_MAX = 4
const RAMP_EASES: { id: RampEase; label: string }[] = [
  { id: 'linear', label: 'Linear' },
  { id: 'easeIn', label: 'Ease In' },
  { id: 'easeOut', label: 'Ease Out' },
  { id: 'easeInOut', label: 'Smooth' },
]

const fmtRampX = (m: number) => `${m.toFixed(2).replace(/\.00$/, '')}×`

function SpeedRampSection({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const pushHistory = useEditor((s) => s.pushHistory)
  const ramp = clip.speedRamp && clip.speedRamp.length >= 2 ? clip.speedRamp : null
  const [sel, setSel] = useState(0)
  const dragIdx = useRef<number | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)

  const W = 264
  const H = 104
  const PAD = 11

  // sqrt scale so 1× sits at the middle and slow/fast extremes stay reachable
  const multToY = (m: number) => {
    const y01 = (Math.sqrt(clamp(m, RAMP_MIN, RAMP_MAX)) - 0.5) / 1.5
    return H - PAD - y01 * (H - 2 * PAD)
  }
  const yToMult = (y: number) => {
    const y01 = clamp((H - PAD - y) / (H - 2 * PAD), 0, 1)
    return (0.5 + 1.5 * y01) ** 2
  }
  const posToX = (p: number) => PAD + p * (W - 2 * PAD)
  const xToPos = (x: number) => clamp((x - PAD) / (W - 2 * PAD), 0, 1)

  const selIdx = Math.min(sel, (ramp?.length ?? 1) - 1)
  const selPoint = ramp ? ramp[selIdx] : undefined

  const writeRamp = (points: SpeedRampPoint[], history: boolean | string) =>
    updateClip(clip.id, { speedRamp: points }, history)

  const pointFromEvent = (e: React.PointerEvent | React.MouseEvent) => {
    const svg = svgRef.current
    if (!svg) return null
    const rect = svg.getBoundingClientRect()
    const sx = W / rect.width
    const sy = H / rect.height
    return {
      pos: xToPos((e.clientX - rect.left) * sx),
      mult: yToMult((e.clientY - rect.top) * sy),
    }
  }

  const curvePath = useMemo(() => {
    if (!ramp) return ''
    const N = 48
    const pts: string[] = []
    for (let i = 0; i <= N; i++) {
      const u = i / N
      pts.push(`${posToX(u).toFixed(1)},${multToY(rampMultAt(ramp, u)).toFixed(1)}`)
    }
    return pts.join(' ')
  }, [ramp])

  if (!ramp) return null

  const addPointAt = (pos: number) => {
    const mult = rampMultAt(ramp, pos)
    const next = [...ramp].sort((a, b) => a.pos - b.pos)
    let gapI = 0
    let gap = -1
    for (let i = 0; i < next.length - 1; i++) {
      const g = next[i + 1].pos - next[i].pos
      if (g > gap) {
        gap = g
        gapI = i
      }
    }
    const inserted = { pos: round2(pos), mult: round2(Math.max(RAMP_MIN, mult)), ease: next[gapI].ease }
    const merged = [...next, inserted].sort((a, b) => a.pos - b.pos)
    writeRamp(merged, 'ramp-add')
    setSel(merged.findIndex((p) => p === inserted))
  }

  return (
    <div className="space-y-2 rounded-lg border border-fuchsia-500/25 bg-fuchsia-500/5 p-2.5">
      <div className="flex items-center gap-1.5">
        <Activity className="h-3 w-3 text-fuchsia-300" />
        <span className="text-[11px] font-medium text-fuchsia-200/90">Speed ramping</span>
        <button
          type="button"
          data-nc-ramp-add
          title="Add point in the widest gap"
          onClick={() => {
            let gapI = 0
            let gap = -1
            for (let i = 0; i < ramp.length - 1; i++) {
              const g = ramp[i + 1].pos - ramp[i].pos
              if (g > gap) {
                gap = g
                gapI = i
              }
            }
            addPointAt((ramp[gapI].pos + ramp[gapI + 1].pos) / 2)
          }}
          className="ml-auto flex h-6 w-6 items-center justify-center rounded-md border border-(--nc-line) text-muted-foreground transition-colors hover:border-fuchsia-400/40 hover:text-fuchsia-300"
        >
          <DiamondPlus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          data-nc-ramp-clear
          title="Remove ramp — back to uniform speed"
          onClick={() => {
            pushHistory('ramp-clear')
            updateClip(clip.id, { speedRamp: null }, false)
          }}
          className="flex h-6 w-6 items-center justify-center rounded-md border border-(--nc-line) text-muted-foreground transition-colors hover:border-rose-400/40 hover:text-rose-300"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <svg
        ref={svgRef}
        data-nc-ramp-svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-none select-none rounded-md bg-(--nc-panel)"
        role="img"
        aria-label="Speed ramp curve editor"
        onDoubleClick={(e) => {
          const p = pointFromEvent(e)
          if (p) addPointAt(p.pos)
        }}
      >
        {/* 1× midline + 2× gridline */}
        <line x1={PAD} x2={W - PAD} y1={multToY(1)} y2={multToY(1)} stroke="rgba(255,255,255,0.14)" strokeDasharray="3 4" />
        <text x={W - PAD - 2} y={multToY(1) - 3} textAnchor="end" fontSize={7.5} fill="rgba(255,255,255,0.35)">1×</text>
        <line x1={PAD} x2={W - PAD} y1={multToY(2)} y2={multToY(2)} stroke="rgba(255,255,255,0.07)" strokeDasharray="2 5" />
        <text x={W - PAD - 2} y={multToY(2) - 3} textAnchor="end" fontSize={7.5} fill="rgba(255,255,255,0.3)">2×</text>
        <text x={W - PAD - 2} y={multToY(RAMP_MIN) - 3} textAnchor="end" fontSize={7.5} fill="rgba(255,255,255,0.3)">0.25×</text>
        <text x={W - PAD - 2} y={multToY(RAMP_MAX) + 8} textAnchor="end" fontSize={7.5} fill="rgba(255,255,255,0.3)">4×</text>

        <polyline
          points={curvePath}
          fill="none"
          stroke="rgb(232 121 249)"
          strokeWidth={2}
          strokeLinejoin="round"
        />

        {ramp.map((pt, i) => {
          const isSel = i === selIdx
          return (
            <circle
              key={`${pt.pos}-${i}`}
              cx={posToX(pt.pos)}
              cy={multToY(pt.mult)}
              r={isSel ? 5.5 : 4}
              data-nc-ramp-dot={i}
              fill={isSel ? 'rgb(240 171 252)' : 'rgb(232 121 249)'}
              stroke={isSel ? '#fff' : 'rgba(0,0,0,0.45)'}
              strokeWidth={isSel ? 1.6 : 1}
              className="cursor-grab active:cursor-grabbing"
              onPointerDown={(e) => {
                e.stopPropagation()
                e.preventDefault()
                ;(e.target as SVGElement).setPointerCapture?.(e.pointerId)
                setSel(i)
                pushHistory('ramp-drag')
                dragIdx.current = i
              }}
              onPointerMove={(e) => {
                if (dragIdx.current !== i) return
                const p = pointFromEvent(e)
                if (!p) return
                const minPos = i === 0 ? 0 : ramp[i - 1].pos + 0.02
                const maxPos = i === ramp.length - 1 ? 1 : ramp[i + 1].pos - 0.02
                const pos = clamp(p.pos, minPos, maxPos)
                const next = ramp.map((q, qi) =>
                  qi === i ? { ...q, pos: round2(pos), mult: round2(Math.max(RAMP_MIN, Math.min(RAMP_MAX, p.mult))) } : q
                )
                writeRamp(next, false)
              }}
              onPointerUp={() => {
                dragIdx.current = null
              }}
              onPointerCancel={() => {
                dragIdx.current = null
              }}
            >
              <title>{`${fmtRampX(pt.mult)} at ${(pt.pos * 100).toFixed(0)}% of clip · drag to retime`}</title>
            </circle>
          )
        })}
      </svg>

      {/* selected point readout + segment easing + delete */}
      {selPoint && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-md border border-(--nc-line) bg-(--nc-panel) px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-fuchsia-200">
            {fmtRampX(selPoint.mult)} @ {(selPoint.pos * 100).toFixed(0)}%
          </span>
          {ramp.length > 2 && selIdx > 0 && selIdx < ramp.length - 1 && (
            <button
              type="button"
              data-nc-ramp-del
              onClick={() => {
                pushHistory('ramp-del')
                writeRamp(ramp.filter((_, i) => i !== selIdx), false)
                setSel(Math.max(0, selIdx - 1))
              }}
              className="flex h-6 items-center gap-1 rounded-md border border-rose-500/30 px-1.5 text-[10px] text-rose-400 transition-colors hover:bg-rose-500/10"
            >
              <Trash2 className="h-3 w-3" /> Point
            </button>
          )}
          <span className="ml-auto text-[9px] uppercase tracking-wide text-muted-foreground/70">
            {selIdx === ramp.length - 1 ? 'segment into this point:' : 'segment after this point:'}
          </span>
        </div>
      )}
      <div className="flex flex-wrap gap-1" role="group" aria-label="Segment easing">
        {RAMP_EASES.map((o) => {
          const targetIdx = selIdx === ramp.length - 1 ? selIdx - 1 : selIdx
          const active = ramp[targetIdx]?.ease === o.id
          return (
            <button
              key={o.id}
              type="button"
              data-nc-ramp-ease={o.id}
              onClick={() => {
                pushHistory('ramp-ease')
                writeRamp(ramp.map((q, qi) => (qi === targetIdx ? { ...q, ease: o.id } : q)), false)
              }}
              className={cn(
                'rounded-md border px-1.5 py-0.5 text-[9.5px] transition-colors',
                active
                  ? 'border-fuchsia-400/50 bg-fuchsia-500/15 text-fuchsia-200'
                  : 'border-(--nc-line) text-muted-foreground hover:text-foreground'
              )}
            >
              {o.label}
            </button>
          )
        })}
      </div>

      {/* curated presets */}
      <div className="flex flex-wrap gap-1" role="group" aria-label="Speed ramp presets">
        {SPEED_RAMP_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            data-nc-ramp-preset={p.id}
            onClick={() => {
              pushHistory('ramp-preset')
              writeRamp(p.points.map((q) => ({ ...q })), false)
              setSel(0)
            }}
            className="rounded-md border border-(--nc-line) px-1.5 py-0.5 text-[9.5px] text-muted-foreground transition-colors hover:border-fuchsia-400/40 hover:text-fuchsia-300"
          >
            {p.label}
          </button>
        ))}
      </div>

      <p className="text-[9px] leading-snug text-muted-foreground/75">
        Drag points to shape velocity · double-click the graph to add a point · multipliers self-balance so the clip
        keeps its length and source span (fast parts borrow from slow parts)
      </p>
    </div>
  )
}

function AnimationSection({ clip, fps }: { clip: Clip; fps: number }) {
  const [openOverride, setOpenOverride] = useState<boolean | null>(null)
  const hasKeys = (clip.keyframes ?? []).length > 0
  const open = openOverride ?? hasKeys
  const props = KEYFRAME_PROPERTIES.filter(
    (p) => p.id !== 'volume' || clip.kind === 'video' || clip.kind === 'audio'
  )
  return (
    <CollapsibleSection
      title="Animation"
      icon={SlidersHorizontal}
      open={open}
      onOpenChange={setOpenOverride}
      sectionId="animation"
      hint="Move the playhead and add keys — values animate between keys with your chosen easing."
    >
      {hasKeys && <KeyframeCurveEditor clip={clip} fps={fps} />}
      {props.map((p) => (
        <KeyframePropertyCard key={p.id} clip={clip} meta={p} fps={fps} />
      ))}
    </CollapsibleSection>
  )
}

/**
 * Day 20 — blend preset gallery. Curated named looks + every canvas mode
 * grouped by family, each with a REAL CSS mix-blend-mode preview (base
 * gradient + top gradient composited live by the browser — the same
 * compositing the engine does, so the swatch shows the honest result).
 */
const BLEND_LOOKS: Array<{ id: string; name: string; blend: BlendMode; base: string; top: string; desc: string }> = [
  {
    id: 'look-double-exposure',
    name: 'Double Exposure',
    blend: 'screen',
    base: 'linear-gradient(135deg,#0b1220,#334155)',
    top: 'radial-gradient(circle at 62% 38%, rgba(251,191,36,0.95), rgba(251,146,60,0.35) 55%, transparent 78%)',
    desc: 'Bright layer blooms through — leaks, smoke, flares',
  },
  {
    id: 'look-ink-shadow',
    name: 'Ink Shadow',
    blend: 'multiply',
    base: 'linear-gradient(135deg,#fde68a,#f59e0b)',
    top: 'linear-gradient(135deg,#1e293b,#0f172a)',
    desc: 'Top layer inks the base darker — shadow comps',
  },
  {
    id: 'look-film-burn',
    name: 'Film Burn',
    blend: 'lighter',
    base: 'linear-gradient(135deg,#1c1917,#44403c)',
    top: 'radial-gradient(circle at 30% 70%, rgba(249,115,22,0.9), transparent 62%)',
    desc: 'True additive glow — burns without clipping hue',
  },
  {
    id: 'look-soft-contrast',
    name: 'Soft Contrast',
    blend: 'soft-light',
    base: 'linear-gradient(135deg,#64748b,#94a3b8)',
    top: 'radial-gradient(circle at 50% 45%, rgba(255,255,255,0.85), rgba(15,23,42,0.55) 78%)',
    desc: 'Gentle photographic lift — texture and atmosphere',
  },
  {
    id: 'look-invert-pop',
    name: 'Invert Pop',
    blend: 'difference',
    base: 'linear-gradient(135deg,#22d3ee,#0ea5e9)',
    top: 'linear-gradient(135deg,#f472b6,#a855f7)',
    desc: 'Channel-wise inversion — glitch looks, alignment',
  },
  {
    id: 'look-color-transfer',
    name: 'Color Transfer',
    blend: 'color',
    base: 'linear-gradient(135deg,#e2e8f0,#94a3b8)',
    top: 'linear-gradient(135deg,#f97316,#ec4899)',
    desc: 'Borrows hue + chroma, keeps base luminance detail',
  },
]

/** every canvas blend mode grouped the way grade tools present them */
const BLEND_FAMILIES: Array<{ label: string; modes: BlendMode[] }> = [
  { label: 'Normal', modes: ['source-over'] },
  { label: 'Darken', modes: ['multiply', 'darken', 'color-burn', 'linear-burn'] },
  { label: 'Lighten', modes: ['screen', 'lighten', 'color-dodge', 'lighter'] },
  { label: 'Contrast', modes: ['overlay', 'soft-light', 'hard-light', 'vivid-light', 'linear-light', 'pin-light', 'hard-mix'] },
  { label: 'Comparative', modes: ['difference', 'exclusion', 'subtract', 'divide'] },
  { label: 'Color', modes: ['hue', 'saturation', 'color', 'luminosity'] },
  { label: 'Picker + dither', modes: ['darker-color', 'lighter-color', 'dissolve'] },
]

/** shared demo gradients for the per-mode chips — one base + one top so families stay comparable */
const BLEND_CHIP_BASE = 'linear-gradient(135deg,#cbd5e1,#64748b)'
const BLEND_CHIP_TOP = 'linear-gradient(135deg,#f97316,#7c3aed)'

/** canvas → CSS blend naming ('lighter' is canvas-only; CSS calls it plus-lighter).
 *  Batch 3: pixel-kernel modes have NO CSS equivalent — BlendSwatch routes them
 *  to KernelSwatch (real canvas math) before ever calling this, so 'normal' is
 *  an unreachable-in-practice fallback that keeps the CSS union honest. */
function cssBlend(mode: BlendMode): CSSProperties['mixBlendMode'] {
  if (mode === 'lighter') return 'plus-lighter'
  if (mode === 'source-over') return 'normal'
  switch (mode) {
    case 'dissolve':
    case 'linear-burn':
    case 'darker-color':
    case 'lighter-color':
    case 'vivid-light':
    case 'linear-light':
    case 'pin-light':
    case 'hard-mix':
    case 'subtract':
    case 'divide':
      return 'normal'
    default:
      return mode
  }
}

/** two-stop endpoint colors behind BLEND_CHIP_BASE / BLEND_CHIP_TOP (135° ramp) */
const KERNEL_CHIP_BASE = ['#cbd5e1', '#64748b'] as const
const KERNEL_CHIP_TOP = ['#f97316', '#7c3aed'] as const

/**
 * Batch 3 — real-kernel swatch: the two chip gradients composited through
 * blend-kernels.ts on a tiny canvas. CSS mix-blend-mode cannot express these
 * modes, so the swatch runs the same deterministic math the engine runs.
 */
function KernelSwatch({ mode, className }: { mode: BlendMode; className?: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    const w = c.width
    const h = c.height
    const hex = (s: string): [number, number, number] => {
      const m = /^#?([a-f\d]{6})$/i.exec(s.trim())
      const v = parseInt(m ? m[1] : '000000', 16)
      return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
    }
    const [b0, b1] = KERNEL_CHIP_BASE.map(hex)
    const [t0, t1] = KERNEL_CHIP_TOP.map(hex)
    const bd = ctx.createImageData(w, h)
    const ly = ctx.createImageData(w, h)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const t = (x + y) / Math.max(1, w + h - 2) // 135° ramp, like the CSS chips
        const i = (y * w + x) * 4
        bd.data[i] = Math.round(b0[0] + (b1[0] - b0[0]) * t)
        bd.data[i + 1] = Math.round(b0[1] + (b1[1] - b0[1]) * t)
        bd.data[i + 2] = Math.round(b0[2] + (b1[2] - b0[2]) * t)
        bd.data[i + 3] = 255
        ly.data[i] = Math.round(t0[0] + (t1[0] - t0[0]) * t)
        ly.data[i + 1] = Math.round(t0[1] + (t1[1] - t0[1]) * t)
        ly.data[i + 2] = Math.round(t0[2] + (t1[2] - t0[2]) * t)
        ly.data[i + 3] = 255
      }
    }
    const out = applyCustomBlend(bd, ly, mode)
    ctx.putImageData(out, 0, 0)
  }, [mode])
  return <canvas ref={ref} width={40} height={40} className={cn('block h-full w-full rounded-[inherit]', className)} aria-hidden />
}

function BlendSwatch({ base, top, blend, className }: { base: string; top: string; blend: BlendMode; className?: string }) {
  if (isCustomBlendMode(blend)) {
    // batch 3 — pixel-kernel modes have no CSS equivalent: render the REAL
    // kernel on a tiny canvas instead of a mix-blend-mode layer
    return (
      <span
        className={cn('relative block overflow-hidden rounded-md border border-(--nc-line)', className)}
        aria-hidden
      >
        <KernelSwatch mode={blend} />
      </span>
    )
  }
  return (
    <span
      className={cn('relative block overflow-hidden rounded-md border border-(--nc-line)', className)}
      style={{ background: base }}
      aria-hidden
    >
      <span className="absolute inset-0" style={{ background: top, mixBlendMode: cssBlend(blend) }} />
    </span>
  )
}

function BlendSection({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const [open, setOpen] = useState(false)
  const current = clip.blendMode ?? 'source-over'
  const apply = (mode: BlendMode) => updateClip(clip.id, { blendMode: mode }, `blend-${clip.id}`)
  return (
    <CollapsibleSection title="Blend Mode" icon={Blend} open={open} onOpenChange={setOpen}>
      {/* curated looks */}
      <div className="grid grid-cols-2 gap-1.5">
        {BLEND_LOOKS.map((look) => {
          const active = current === look.blend
          return (
            <button
              key={look.id}
              type="button"
              data-nc-blend-look={look.id}
              title={look.desc}
              aria-pressed={active}
              onClick={() => apply(look.blend)}
              className={cn(
                'rounded-lg border p-1.5 text-left outline-none transition focus-visible:ring-2 focus-visible:ring-(--nc-accent)',
                active
                  ? 'border-(--nc-accent) bg-(--nc-panel-strong) ring-1 ring-(--nc-accent)'
                  : 'border-(--nc-line) bg-(--nc-panel) hover:border-fuchsia-400/60'
              )}
            >
              <BlendSwatch base={look.base} top={look.top} blend={look.blend} className="h-12 w-full" />
              <span className="mt-1 block truncate text-[10px] font-semibold text-foreground/95">{look.name}</span>
              <span className="block truncate text-[9px] leading-tight text-muted-foreground">{look.desc}</span>
            </button>
          )
        })}
      </div>

      {/* every mode, grouped by family */}
      <div className="space-y-1.5">
        {BLEND_FAMILIES.map((fam) => (
          <div key={fam.label}>
            <p className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground/70">{fam.label}</p>
            <div className="mt-0.5 flex flex-wrap gap-1">
              {fam.modes.map((mode) => {
                const label = BLEND_MODES.find((b) => b.id === mode)?.label ?? mode
                const active = current === mode
                return (
                  <button
                    key={mode}
                    type="button"
                    data-nc-blend-mode={mode}
                    title={label}
                    aria-pressed={active}
                    onClick={() => apply(mode)}
                    className={cn(
                      'flex h-7 items-center gap-1 rounded-full border pl-0.5 pr-2 text-[10px] outline-none transition focus-visible:ring-2 focus-visible:ring-(--nc-accent)',
                      active
                        ? 'border-(--nc-accent) bg-(--nc-panel-strong) font-semibold text-foreground ring-1 ring-(--nc-accent)'
                        : 'border-(--nc-line) bg-(--nc-panel) text-muted-foreground hover:border-fuchsia-400/50 hover:text-foreground'
                    )}
                  >
                    <BlendSwatch base={BLEND_CHIP_BASE} top={BLEND_CHIP_TOP} blend={mode} className="h-5 w-5 rounded-full" />
                    {label}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>
      <p className="text-[10px] leading-snug text-muted-foreground/75">
        How this clip composites over the layers beneath it — swatches are live previews (CSS mix-blend-mode, and the real pixel kernel on a canvas for the extended modes). Tap Normal to reset.
      </p>
    </CollapsibleSection>
  )
}

function ChromaSection({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const autoRemoveBackground = useEditor((s) => s.autoRemoveBackground)
  const [open, setOpen] = useState(false)
  const [autoBusy, setAutoBusy] = useState(false)
  const ck = clip.chromaKey ?? DEFAULT_CHROMA_KEY
  const patch = (p: Partial<ChromaKey>) => updateClip(clip.id, { chromaKey: p }, `chroma-${clip.id}`)
  const keyer = ck.keyer ?? 'classic'

  /* batch 3 — Pro wall keyer cards deep-link here: flip the engine in one tap */
  useEffect(() => {
    const onSelect = (e: Event) => {
      const k = (e as CustomEvent<string>).detail
      if (k === 'classic' || k === 'ultra' || k === 'delta' || k === 'linear' || k === 'difference') {
        updateClip(clip.id, { chromaKey: { keyer: k } }, `chroma-keyer-${k}`)
      }
    }
    window.addEventListener('nc-keyer-select', onSelect)
    return () => window.removeEventListener('nc-keyer-select', onSelect)
  }, [clip.id, updateClip])

  /* batch 3 — difference keyer: capture the composited frame as the clean plate */
  const capturePlate = () => {
    try {
      const engine = getEngine()
      const dims = engine?.getSampleDims?.(320)
      const px = engine?.sampleFrame?.(320)
      if (!engine || !dims || !px || px.length < dims.w * dims.h * 4) {
        toast.error('Could not sample the frame — move the playhead over the clip')
        return
      }
      const c = document.createElement('canvas')
      c.width = dims.w
      c.height = dims.h
      const ctx2d = c.getContext('2d')
      if (!ctx2d) return
      ctx2d.putImageData(new ImageData(new Uint8ClampedArray(px), dims.w, dims.h), 0, 0)
      patch({ plateDataUrl: c.toDataURL('image/jpeg', 0.72), plateTolerance: ck.plateTolerance ?? 0.12 })
      toast.success('Clean plate captured — pixels that changed against it will key out')
    } catch {
      toast.error('Plate capture failed on this device')
    }
  }

  const runAuto = () => {
    if (clip.kind !== 'video' && clip.kind !== 'image') {
      toast.error('Auto background removal works on video and image clips')
      return
    }
    setAutoBusy(true)
    // next frame so the engine has rendered the current playhead state
    requestAnimationFrame(() => {
      try {
        const res = autoRemoveBackground(clip.id)
        if (res.ok) {
          toast.success(`Background removed — keyed ${res.color} (${Math.round((res.confidence ?? 0) * 100)}% border match) ✨`)
          setOpen(true)
        } else {
          toast.error('Could not sample the frame — move the playhead over the clip')
        }
      } finally {
        setAutoBusy(false)
      }
    })
  }

  return (
    <CollapsibleSection
      title="Green Screen"
      icon={Pipette}
      open={open}
      onOpenChange={setOpen}
      sectionId="chroma"
      hint="Film your subject against a solid green/blue screen, enable this, pick the screen color."
    >
      {/* Day 18 — one-tap auto background removal (chroma-based detection) */}
      {(clip.kind === 'video' || clip.kind === 'image') && (
        <button
          type="button"
          data-nc-auto-bg
          disabled={autoBusy}
          onClick={runAuto}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-fuchsia-400/40 bg-fuchsia-500/10 py-2 text-[11px] font-semibold text-fuchsia-200 transition-colors hover:bg-fuchsia-500/20 disabled:opacity-50"
        >
          <Wand2 className="size-3.5" />
          {ck.enabled ? 'Re-detect background' : 'Remove background (auto)'}
        </button>
      )}
      <p className="text-[10px] leading-snug text-muted-foreground/75">
        Detects the dominant border color of the current frame and keys it —
        chroma-based, works best on solid backdrops. Every control below stays
        editable.
      </p>
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Enable</span>
        <span className="flex-1 text-[10px] text-muted-foreground/70">key out the backdrop</span>
        <Switch checked={ck.enabled} onCheckedChange={(on) => patch({ enabled: on })} />
      </div>
      {/* batch 3 — standalone spill suppressor: no key required */}
      <div className="rounded-lg border border-(--nc-line) bg-(--nc-panel-strong) p-2" data-nc-spill-suppress>
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-foreground/90">Spill suppressor</span>
          <span className="text-[9px] text-muted-foreground/75">no key needed</span>
          <Switch
            checked={!!clip.spillSuppress?.enabled}
            onCheckedChange={(on) =>
              updateClip(
                clip.id,
                { spillSuppress: { enabled: on, color: clip.spillSuppress?.color ?? '#00b140', amount: clip.spillSuppress?.amount ?? 0.8 } },
                `spill-${clip.id}`
              )
            }
          />
        </div>
        {clip.spillSuppress?.enabled && (
          <>
            <ColorField
              label="Cast color"
              value={clip.spillSuppress.color}
              onChange={(v) =>
                updateClip(clip.id, { spillSuppress: { enabled: true, color: v, amount: clip.spillSuppress!.amount } }, `spill-${clip.id}`)
              }
            />
            <SliderRow
              label="Amount"
              min={0}
              max={1}
              step={0.01}
              value={clip.spillSuppress.amount}
              onChange={(v) =>
                updateClip(clip.id, { spillSuppress: { enabled: true, color: clip.spillSuppress!.color, amount: v } }, `spill-${clip.id}`)
              }
              format={fmtPct}
            />
          </>
        )}
      </div>
      {ck.enabled && (
        <>
          {/* batch 3 — keyer engine selector */}
          <div role="group" aria-label="Keyer engine" data-nc-keyer-engine className="flex flex-wrap gap-1">
            {([
              { id: 'classic', label: 'Classic' },
              { id: 'ultra', label: 'Ultra' },
              { id: 'delta', label: 'Delta' },
              { id: 'linear', label: 'Linear' },
              { id: 'difference', label: 'Diff' },
            ] as const).map((k) => {
              const active = keyer === k.id
              return (
                <button
                  key={k.id}
                  type="button"
                  data-nc-keyer-engine={k.id}
                  aria-pressed={active}
                  onClick={() => patch({ keyer: k.id })}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[10px] font-semibold transition',
                    active
                      ? 'nc-gradient border-transparent text-white'
                      : 'border-(--nc-line) bg-(--nc-panel) text-muted-foreground hover:text-foreground'
                  )}
                >
                  {k.label}
                </button>
              )
            })}
          </div>
          <p className="text-[10px] leading-snug text-muted-foreground/75">
            {keyer === 'ultra'
              ? 'Ultra — the color-distance matte plus automatic spill suppression and screen-colored light wrap on the subject edges.'
              : keyer === 'delta'
                ? 'Delta — the closest of the key color and your extra screen samples decides the matte, for uneven or multi-colored screens.'
                : keyer === 'linear'
                  ? 'Linear — axis-aligned (per-channel) color distance, with an optional second match target and tolerance.'
                  : keyer === 'difference'
                    ? 'Difference — pixels that changed against the captured clean plate survive; the plate explains the backdrop.'
                    : 'Classic — the original euclidean color-distance key.'}
          </p>
          <div className="flex items-center gap-2">
            <ColorField label="Key color" value={ck.color} onChange={(v) => patch({ color: v })} />
            <div className="flex gap-1" role="group" aria-label="Common screen colors">
              {([
                ['#00b140', 'chroma green'],
                ['#0047bb', 'chroma blue'],
              ] as const).map(([hex, label]) => (
                <button
                  key={hex}
                  type="button"
                  title={label}
                  aria-label={`Use ${label}`}
                  data-nc-chroma-swatch={hex}
                  onClick={() => patch({ color: hex })}
                  className={cn(
                    'size-6 rounded-md border transition-transform hover:scale-110',
                    ck.color.toLowerCase() === hex ? 'border-white ring-1 ring-white/60' : 'border-white/20',
                  )}
                  style={{ background: hex }}
                />
              ))}
            </div>
          </div>
          <SliderRow
            label="Tolerance"
            min={0}
            max={1}
            step={0.01}
            value={ck.similarity}
            onChange={(v) => patch({ similarity: v })}
            format={fmtPct}
          />
          <SliderRow
            label="Softness"
            min={0}
            max={1}
            step={0.01}
            value={ck.smoothness}
            onChange={(v) => patch({ smoothness: v })}
            format={fmtPct}
          />
          <SliderRow
            label="Edge"
            min={0}
            max={1}
            step={0.01}
            value={ck.edge ?? 0.5}
            onChange={(v) => patch({ edge: v })}
            format={(v) => (Math.abs(v - 0.5) < 0.005 ? 'neutral' : v > 0.5 ? `hard ${Math.round(v * 100)}%` : `soft ${Math.round((1 - v) * 100)}%`)}
          />
          <SliderRow
            label="Spill"
            min={0}
            max={1}
            step={0.01}
            value={ck.spill ?? 0}
            onChange={(v) => patch({ spill: v })}
            format={fmtPct}
          />
          {/* batch 3 — Ultra: light wrap + auto spill */}
          {keyer === 'ultra' && (
            <div data-nc-ultra-extra>
              <SliderRow
                label="Light wrap"
                min={0}
                max={1}
                step={0.01}
                value={ck.lightWrap ?? 0}
                onChange={(v) => patch({ lightWrap: v })}
                format={fmtPct}
              />
              <div className="flex items-center gap-2">
                <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Auto spill</span>
                <span className="flex-1 text-[10px] text-muted-foreground/70">despill survivors automatically</span>
                <Switch checked={!!ck.autoSpill} onCheckedChange={(on) => patch({ autoSpill: on })} />
              </div>
            </div>
          )}
          {/* batch 3 — Delta: extra screen samples */}
          {keyer === 'delta' && (
            <div className="rounded-lg border border-(--nc-line) bg-(--nc-panel-strong) p-2" data-nc-delta-samples>
              <p className="mb-1 text-[10px] font-semibold text-foreground/85">Extra screen samples</p>
              <p className="mb-1.5 text-[9px] text-muted-foreground/75">
                The closest match of key color + these samples keys out — for uneven or multi-colored backdrops.
              </p>
              {[0, 1].map((idx) => {
                const s = (ck.samples ?? [])[idx] ?? ''
                return (
                  <div key={idx} className="flex items-center gap-2">
                    <ColorField
                      label={`Sample ${idx + 1}`}
                      value={s || '#1a1a2e'}
                      onChange={(v) => {
                        const arr = [...(ck.samples ?? [])]
                        arr[idx] = v
                        patch({ samples: arr })
                      }}
                    />
                    {s && (
                      <button
                        type="button"
                        className="text-[9px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                        onClick={() => {
                          const arr = (ck.samples ?? []).filter((_, i) => i !== idx)
                          patch({ samples: arr })
                        }}
                      >
                        clear sample {idx + 1}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {/* batch 3 — Linear: match color */}
          {keyer === 'linear' && (
            <div className="rounded-lg border border-(--nc-line) bg-(--nc-panel-strong) p-2" data-nc-linear-match>
              <p className="mb-1 text-[10px] font-semibold text-foreground/85">Match color</p>
              <p className="mb-1.5 text-[9px] text-muted-foreground/75">
                A second key target with its own tolerance — catches shading variation the main color misses.
              </p>
              <ColorField label="Match" value={ck.matchColor ?? '#0f172a'} onChange={(v) => patch({ matchColor: v })} />
              <SliderRow
                label="Match tol."
                min={0}
                max={1}
                step={0.01}
                value={ck.matchTolerance ?? 0.3}
                onChange={(v) => patch({ matchTolerance: v })}
                format={fmtPct}
              />
              {ck.matchColor && (
                <button
                  type="button"
                  className="text-[9px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  onClick={() => patch({ matchColor: null })}
                >
                  clear match color
                </button>
              )}
            </div>
          )}
          {/* batch 3 — Difference: clean plate capture */}
          {keyer === 'difference' && (
            <div className="rounded-lg border border-(--nc-line) bg-(--nc-panel-strong) p-2" data-nc-difference-plate>
              <p className="mb-1 text-[10px] font-semibold text-foreground/85">Clean plate</p>
              <p className="mb-1.5 text-[9px] text-muted-foreground/75">
                Park the playhead where the backdrop is EMPTY (no subject), capture it, then every pixel that
                changed against it keys out. The plate lives in this session only.
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-nc-capture-plate
                  onClick={capturePlate}
                  className="flex-1 rounded-lg border border-fuchsia-400/40 bg-fuchsia-500/10 py-1.5 text-[10px] font-semibold text-fuchsia-200 transition-colors hover:bg-fuchsia-500/20"
                >
                  Capture clean plate
                </button>
                {ck.plateDataUrl && (
                  <button
                    type="button"
                    data-nc-clear-plate
                    className="text-[9px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                    onClick={() => {
                      const next = { ...ck }
                      delete next.plateDataUrl
                      updateClip(clip.id, { chromaKey: next }, 'chroma-plate-clear')
                    }}
                  >
                    clear
                  </button>
                )}
              </div>
              {ck.plateDataUrl && (
                <img
                  src={ck.plateDataUrl}
                  alt="Captured clean plate"
                  className="mt-1.5 h-16 w-full rounded-md border border-(--nc-line) object-cover"
                />
              )}
              <SliderRow
                label="Plate tol."
                min={0.01}
                max={1}
                step={0.01}
                value={ck.plateTolerance ?? 0.12}
                onChange={(v) => patch({ plateTolerance: v })}
                format={fmtPct}
              />
            </div>
          )}
          {/* batch 3 — matte tools: cleaner + choker, every keyer */}
          <div className="rounded-lg border border-(--nc-line) bg-(--nc-panel-strong) p-2" data-nc-matte-tools>
            <p className="mb-1 text-[10px] font-semibold text-foreground/85">Matte tools</p>
            <SliderRow
              label="Despeckle"
              min={0}
              max={1}
              step={0.01}
              value={ck.despeckle ?? 0}
              onChange={(v) => patch({ despeckle: v })}
              format={fmtPct}
            />
            <SliderRow
              label="Solidify"
              min={-1}
              max={1}
              step={0.01}
              value={ck.solidify ?? 0}
              onChange={(v) => patch({ solidify: v })}
              format={(v) => (Math.abs(v) < 0.005 ? 'off' : v > 0 ? `harden ${Math.round(v * 100)}%` : `soften ${Math.round(-v * 100)}%`)}
            />
            <SliderRow
              label="Choke / grow"
              min={-1}
              max={1}
              step={0.05}
              value={ck.choke ?? 0}
              onChange={(v) => patch({ choke: v })}
              format={(v) => (Math.abs(v) < 0.005 ? 'off' : v > 0 ? `grow ${v.toFixed(2)}` : `choke ${Math.abs(v).toFixed(2)}`)}
            />
          </div>
          {/* Day 79 — Luma Keyer: key out a brightness band (skies, smoke) */}
          {(() => {
            const luma = ck.luma ?? { low: 0.62, high: 0.95 }
            return (
              <div className="rounded-lg border border-(--nc-line) bg-(--nc-panel-strong) p-2" data-nc-luma-keyer>
                <p className="mb-1 text-[10px] font-semibold text-foreground/85">Luma Keyer</p>
                <p className="mb-1.5 text-[9px] text-muted-foreground/75">
                  Keys out a brightness band — perfect for skies and smoke. Works alongside the color key.
                </p>
                <SliderRow
                  label="Low"
                  min={0}
                  max={1}
                  step={0.01}
                  value={luma.low}
                  onChange={(v) => patch({ luma: { ...luma, low: Math.min(v, luma.high - 0.02) } })}
                  format={fmtPct}
                />
                <SliderRow
                  label="High"
                  min={0}
                  max={1}
                  step={0.01}
                  value={luma.high}
                  onChange={(v) => patch({ luma: { ...luma, high: Math.max(v, luma.low + 0.02) } })}
                  format={fmtPct}
                />
                <button
                  type="button"
                  data-nc-luma-clear
                  className="mt-1 text-[9px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  onClick={() => {
                    const next = { ...ck }
                    delete next.luma
                    updateClip(clip.id, { chromaKey: next }, 'chroma-luma-off')
                  }}
                >
                  Turn off luma key
                </button>
              </div>
            )
          })()}
          <p className="text-[10px] leading-snug text-muted-foreground/75">
            Edge hardens or softens the matte boundary; Spill pulls the screen-color cast out of hair and edges.
          </p>
        </>
      )}
    </CollapsibleSection>
  )
}

function GradeSection({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const [open, setOpen] = useState(false)
  const g = clip.colorGrade ?? DEFAULT_COLOR_GRADE
  const patch = (p: Partial<ColorGrade>) => updateClip(clip.id, { colorGrade: p }, `grade-${clip.id}`)
  const isDefault =
    g.temperature === 0 && g.tint === 0 && g.shadows === 0 && g.highlights === 0 && g.vibrance === 1
  return (
    <CollapsibleSection
      title="Color Grade"
      icon={Palette}
      open={open}
      onOpenChange={setOpen}
      sectionId="grade"
      onReset={isDefault ? undefined : () => updateClip(clip.id, { colorGrade: { ...DEFAULT_COLOR_GRADE } }, true)}
    >
      <SliderRow
        label="Temp"
        min={-1}
        max={1}
        step={0.01}
        value={g.temperature}
        onChange={(v) => patch({ temperature: v })}
        format={fmtNum}
      />
      <SliderRow
        label="Tint"
        min={-1}
        max={1}
        step={0.01}
        value={g.tint}
        onChange={(v) => patch({ tint: v })}
        format={fmtNum}
      />
      <SliderRow
        label="Shadows"
        min={-1}
        max={1}
        step={0.01}
        value={g.shadows}
        onChange={(v) => patch({ shadows: v })}
        format={fmtNum}
      />
      <SliderRow
        label="Highlights"
        min={-1}
        max={1}
        step={0.01}
        value={g.highlights}
        onChange={(v) => patch({ highlights: v })}
        format={fmtNum}
      />
      <SliderRow
        label="Vibrance"
        min={0}
        max={2}
        step={0.01}
        value={g.vibrance}
        onChange={(v) => patch({ vibrance: v })}
        format={fmtNum}
      />
    </CollapsibleSection>
  )
}

/* ================================================================ POST-4 — HSL cross-curves + color warper */

type HslBankId = 'hueHue' | 'hueSat' | 'hueLuma' | 'lumaSat' | 'satSat' | 'satLuma'

const HSL_BANKS: { id: HslBankId; label: string; color: string; yMax: number }[] = [
  { id: 'hueHue', label: 'HvH', color: '#f472b6', yMax: 0.5 },
  { id: 'hueSat', label: 'HvS', color: '#c084fc', yMax: 1 },
  { id: 'hueLuma', label: 'HvL', color: '#facc15', yMax: 1 },
  { id: 'lumaSat', label: 'LvS', color: '#4ade80', yMax: 1 },
  { id: 'satSat', label: 'SvS', color: '#38bdf8', yMax: 1 },
  { id: 'satLuma', label: 'SvL', color: '#fb7185', yMax: 1 },
]

/**
 * POST-4 — the six HSL cross-curves (hue-vs-hue … sat-vs-luma). Same
 * interaction grammar as the RGB curves: click to add, drag to reshape,
 * double-click to remove. Y is displayed in the bank's ±range with the
 * midline neutral; banks are sampled to 256-entry tables in the engine.
 */
function HslCurveEditor({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const [open, setOpen] = useState(false)
  const [bank, setBank] = useState<HslBankId>('hueHue')
  const dragRef = useRef<number | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const g = clip.colorGrade ?? DEFAULT_COLOR_GRADE
  const def = HSL_BANKS.find((b) => b.id === bank)!
  const yMax = def.yMax
  const pts = g.hsl?.[bank] ?? []
  const anyHsl = !!g.hsl && Object.values(g.hsl).some((c) => (c?.length ?? 0) >= 2)

  const setPts = (next: CurvePoint[]) => {
    const hsl = { ...(g.hsl ?? {}) } as NonNullable<ColorGrade['hsl']>
    if (next.length === 0) delete hsl[bank]
    else hsl[bank] = next
    const hasAny = Object.values(hsl).some((c) => (c?.length ?? 0) >= 1)
    updateClip(clip.id, { colorGrade: { ...g, hsl: hasAny ? hsl : undefined } }, `hsl-${bank}`)
  }

  const svgPoint = (e: { clientX: number; clientY: number }): CurvePoint | null => {
    const svg = svgRef.current
    if (!svg) return null
    const r = svg.getBoundingClientRect()
    return {
      x: clamp((e.clientX - r.left) / r.width, 0, 1),
      y: clamp(1 - (e.clientY - r.top) / r.height, 0, 1),
    }
  }

  const onDown = (e: React.PointerEvent) => {
    const p = svgPoint(e)
    if (!p) return
    // stored points live in ±yMax space; display maps to 0..1 with 0.5 neutral
    const disp = pts.map((q) => ({ x: q.x, y: 0.5 + q.y / (2 * yMax) }))
    const near = disp.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.055)
    if (near !== -1) {
      dragRef.current = near
      ;(e.target as Element).setPointerCapture?.(e.pointerId)
      return
    }
    const stored = { x: p.x, y: clamp((p.y - 0.5) * 2 * yMax, -yMax, yMax) }
    const next = [...pts, stored].sort((a, b) => a.x - b.x)
    setPts(next)
    dragRef.current = next.findIndex((q) => q === stored)
  }

  const onMove = (e: React.PointerEvent) => {
    const i = dragRef.current
    if (i == null) return
    const p = svgPoint(e)
    if (!p) return
    const next = [...pts]
    const minX = i === 0 ? 0 : next[i - 1].x + 0.01
    const maxX = i === next.length - 1 ? 1 : next[i + 1].x - 0.01
    next[i] = { x: clamp(p.x, minX, Math.max(minX, maxX)), y: clamp((p.y - 0.5) * 2 * yMax, -yMax, yMax) }
    setPts(next)
  }

  const onUp = () => {
    dragRef.current = null
  }

  const onDbl = (e: React.MouseEvent) => {
    const p = svgPoint(e)
    if (!p) return
    const disp = pts.map((q) => ({ x: q.x, y: 0.5 + q.y / (2 * yMax) }))
    const near = disp.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.055)
    if (near !== -1) setPts(pts.filter((_, idx) => idx !== near))
  }

  const path = useMemo(() => {
    if (pts.length < 2) return 'M0,0.5 L1,0.5' // neutral midline
    return Array.from({ length: 25 }, (_, i) => {
      const x = i / 24
      const y = evalCurveAt(pts, x)
      const disp = 0.5 + clamp(y, -yMax, yMax) / (2 * yMax)
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(3)},${(1 - disp).toFixed(3)}`
    }).join(' ')
  }, [pts, yMax])

  return (
    <CollapsibleSection
      title="HSL Curves"
      icon={Blend}
      open={open}
      onOpenChange={setOpen}
      onReset={anyHsl ? () => updateClip(clip.id, { colorGrade: { ...g, hsl: undefined } }, true) : undefined}
      hint="Six cross-curves over hue/luma/saturation — the midline is neutral. Hue vs Hue shifts hues to other hues; the multiplier banks scale sat/luma per band."
    >
      <div className="flex gap-1" role="tablist" aria-label="HSL curve bank">
        {HSL_BANKS.map((b) => {
          const count = g.hsl?.[b.id]?.length ?? 0
          return (
            <button
              key={b.id}
              type="button"
              role="tab"
              aria-selected={bank === b.id}
              data-nc-hsl-ch={b.id}
              onClick={() => setBank(b.id)}
              className={cn(
                'flex-1 rounded-md border px-1 py-1 text-[10px] font-semibold transition-colors',
                bank === b.id ? 'border-white/30 bg-white/10 text-foreground' : 'border-transparent text-muted-foreground hover:bg-white/5',
              )}
              style={bank === b.id ? { color: b.color } : undefined}
            >
              {b.label}
              {count >= 2 ? ' ·' : ''}
            </button>
          )
        })}
      </div>
      <svg
        ref={svgRef}
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        data-nc-hsl-svg={bank}
        className="h-36 w-full cursor-crosshair touch-none rounded-lg border border-(--nc-line) bg-black/50"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={onDbl}
        role="application"
        aria-label={`${def.label} HSL curve editor`}
      >
        {[0.25, 0.75].map((v) => (
          <line key={`v${v}`} x1={v} y1={0} x2={v} y2={1} stroke="rgba(255,255,255,0.08)" strokeWidth={0.005} vectorEffect="non-scaling-stroke" />
        ))}
        {/* neutral midline */}
        <line x1={0} y1={0.5} x2={1} y2={0.5} stroke="rgba(255,255,255,0.25)" strokeDasharray="0.03 0.03" strokeWidth={0.005} vectorEffect="non-scaling-stroke" />
        <path d={path} fill="none" stroke={def.color} strokeWidth={0.012} vectorEffect="non-scaling-stroke" strokeLinecap="round" />
        {pts.map((p, i) => (
          <circle
            key={i}
            cx={p.x}
            cy={1 - (0.5 + p.y / (2 * yMax))}
            r={0.035}
            fill={def.color}
            stroke="rgba(0,0,0,0.7)"
            strokeWidth={0.008}
            vectorEffect="non-scaling-stroke"
            data-nc-hsl-dot={i}
            className="cursor-grab"
          />
        ))}
      </svg>
      <div className="flex items-center justify-between text-[10px] text-muted-foreground/75">
        <span>
          {pts.length < 2
            ? 'Tap the graph to place two points'
            : `${pts.length} points · ${def.label}`}
        </span>
        <button
          type="button"
          className="rounded px-1.5 py-0.5 hover:bg-white/10 hover:text-foreground disabled:opacity-40"
          disabled={pts.length === 0}
          onClick={() => setPts([])}
        >
          Reset bank
        </button>
      </div>
    </CollapsibleSection>
  )
}

/**
 * POST-4 — color warper: draggable control points in the hue×sat plane.
 * Drag a handle to push that part of the color cloud (hue + sat offsets);
 * the engine interpolates with k-nearest inverse-distance weights.
 */
function WarperEditor({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const [open, setOpen] = useState(false)
  const dragRef = useRef<number | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const g = clip.colorGrade ?? DEFAULT_COLOR_GRADE
  const warper = g.warper
  const pts = warper?.points ?? []
  const amount = warper?.amount ?? 1

  const setPts = (next: typeof pts) => {
    if (next.length === 0) {
      updateClip(clip.id, { colorGrade: { ...g, warper: undefined } }, true)
      return
    }
    updateClip(clip.id, { colorGrade: { ...g, warper: { points: next, amount } } }, 'warper-pts')
  }

  const svgPoint = (e: { clientX: number; clientY: number }) => {
    const svg = svgRef.current
    if (!svg) return null
    const r = svg.getBoundingClientRect()
    return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp(1 - (e.clientY - r.top) / r.height, 0, 1) }
  }

  const onDown = (e: React.PointerEvent) => {
    const p = svgPoint(e)
    if (!p) return
    const near = pts.findIndex((q) => Math.hypot(q.hue + q.dh * 0.5 - p.x, q.sat + q.ds * 0.5 - p.y) < 0.06)
    if (near !== -1) {
      dragRef.current = near
      ;(e.target as Element).setPointerCapture?.(e.pointerId)
      return
    }
    setPts([...pts, { hue: p.x, sat: p.y, dh: 0, ds: 0 }])
  }

  const onMove = (e: React.PointerEvent) => {
    const i = dragRef.current
    if (i == null) return
    const p = svgPoint(e)
    if (!p) return
    const next = [...pts]
    const q = next[i]
    next[i] = { ...q, dh: clamp((p.x - q.hue) * 2, -0.5, 0.5), ds: clamp((p.y - q.sat) * 2, -1, 1) }
    setPts(next)
  }

  const onDbl = (e: React.MouseEvent) => {
    const p = svgPoint(e)
    if (!p) return
    const near = pts.findIndex((q) => Math.hypot(q.hue + q.dh * 0.5 - p.x, q.sat + q.ds * 0.5 - p.y) < 0.06)
    if (near !== -1) setPts(pts.filter((_, idx) => idx !== near))
  }

  return (
    <CollapsibleSection
      title="Color Warper"
      icon={Blend}
      open={open}
      onOpenChange={setOpen}
      onReset={warper ? () => updateClip(clip.id, { colorGrade: { ...g, warper: undefined } }, true) : undefined}
      hint="Click to drop a control point in the hue×sat plane, drag it to warp that color region (x = hue, y = saturation). Double-click removes a point."
    >
      <svg
        ref={svgRef}
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        data-nc-warper-svg
        className="h-36 w-full cursor-crosshair touch-none rounded-lg border border-(--nc-line)"
        style={{
          background:
            'linear-gradient(to top, rgba(0,0,0,0.85), rgba(255,255,255,0.25)), conic-gradient(from 0deg, rgba(255,77,77,0.55), rgba(255,210,77,0.55), rgba(123,255,107,0.55), rgba(77,255,224,0.55), rgba(77,166,255,0.55), rgba(184,77,255,0.55), rgba(255,77,166,0.55), rgba(255,77,77,0.55))',
        }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={() => {
          dragRef.current = null
        }}
        onPointerCancel={() => {
          dragRef.current = null
        }}
        onDoubleClick={onDbl}
        role="application"
        aria-label="Color warper editor"
      >
        {pts.map((p, i) => (
          <g key={i} data-nc-warper-dot={i}>
            {/* anchor (source hue/sat) */}
            <circle cx={p.hue} cy={1 - p.sat} r={0.02} fill="rgba(255,255,255,0.9)" />
            <line x1={p.hue} y1={1 - p.sat} x2={p.hue + p.dh * 0.5} y2={1 - (p.sat + p.ds * 0.5)} stroke="rgba(255,255,255,0.5)" strokeWidth={0.006} vectorEffect="non-scaling-stroke" />
            {/* displaced handle */}
            <circle
              cx={p.hue + p.dh * 0.5}
              cy={1 - (p.sat + p.ds * 0.5)}
              r={0.035}
              fill="#f59e0b"
              stroke="rgba(0,0,0,0.7)"
              strokeWidth={0.008}
              vectorEffect="non-scaling-stroke"
              className="cursor-grab"
            />
          </g>
        ))}
        {pts.length === 0 && (
          <text x={0.5} y={0.52} textAnchor="middle" fontSize={0.07} fill="rgba(255,255,255,0.6)">
            tap to add a warp point
          </text>
        )}
      </svg>
      {warper && (
        <SliderRow
          label="Amount"
          min={0}
          max={1}
          step={0.01}
          value={amount}
          onChange={(v) => updateClip(clip.id, { colorGrade: { ...g, warper: { points: pts, amount: v } } }, 'warper-amt')}
          format={fmtNum}
        />
      )}
    </CollapsibleSection>
  )
}

/* ================================================================ RGB curves (Day 12) */

const CURVE_CHANNELS: { id: 'rgb' | 'r' | 'g' | 'b'; label: string; color: string }[] = [
  { id: 'rgb', label: 'RGB', color: '#e5e7eb' },
  { id: 'r', label: 'R', color: '#fb7185' },
  { id: 'g', label: 'G', color: '#4ade80' },
  { id: 'b', label: 'B', color: '#38bdf8' },
]

/**
 * Day 12 — RGB curves editor: one interactive channel at a time (RGB/R/G/B).
 * Click empty graph = add a control point, drag dots = reshape (x stays sorted),
 * double-click a dot = remove it, chip × = reset the channel. Points are
 * normalized 0..1; the engine samples them into a 256-entry LUT per channel.
 */
function CurvesSection({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const [open, setOpen] = useState(false)
  const [channel, setChannel] = useState<'rgb' | 'r' | 'g' | 'b'>('rgb')
  const dragRef = useRef<number | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const g = clip.colorGrade ?? DEFAULT_COLOR_GRADE
  const points = useMemo(() => g.curves?.[channel] ?? [], [g.curves, channel])
  const activeColor = CURVE_CHANNELS.find((c) => c.id === channel)!.color
  const anyCurves = !!g.curves && Object.values(g.curves).some((c) => (c?.length ?? 0) >= 2)

  const setPoints = (pts: CurvePoint[]) => {
    const curves: NonNullable<ColorGrade['curves']> = { ...(g.curves ?? {}) }
    // 1-point channels are kept as drafts (engine treats <2 points as identity);
    // 0 points clears the channel entirely
    if (pts.length === 0) delete curves[channel]
    else curves[channel] = pts
    const hasAny = Object.values(curves).some((c) => (c?.length ?? 0) >= 1)
    updateClip(clip.id, { colorGrade: { ...g, curves: hasAny ? curves : undefined } }, `curves-${channel}`)
  }

  const svgPoint = (e: { clientX: number; clientY: number }): CurvePoint | null => {
    const svg = svgRef.current
    if (!svg) return null
    const r = svg.getBoundingClientRect()
    return {
      x: clamp((e.clientX - r.left) / r.width, 0, 1),
      y: clamp(1 - (e.clientY - r.top) / r.height, 0, 1),
    }
  }

  const onSvgDown = (e: React.PointerEvent) => {
    const p = svgPoint(e)
    if (!p) return
    // near an existing dot? let its own handler grab the drag instead
    const near = points.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.05)
    if (near !== -1) {
      dragRef.current = near
      ;(e.target as Element).setPointerCapture?.(e.pointerId)
      return
    }
    // add a point into the sorted position
    const pts = [...points, p].sort((a, b) => a.x - b.x)
    setPoints(pts)
    dragRef.current = pts.findIndex((q) => q === p)
  }

  const onSvgMove = (e: React.PointerEvent) => {
    const i = dragRef.current
    if (i == null) return
    const p = svgPoint(e)
    if (!p) return
    const pts = [...points]
    // keep x sorted between neighbours (min 0.01 gap)
    const minX = i === 0 ? 0 : pts[i - 1].x + 0.01
    const maxX = i === pts.length - 1 ? 1 : pts[i + 1].x - 0.01
    pts[i] = { x: clamp(p.x, minX, Math.max(minX, maxX)), y: p.y }
    setPoints(pts)
  }

  const onSvgUp = () => {
    dragRef.current = null
  }

  const onSvgDblClick = (e: React.MouseEvent) => {
    const p = svgPoint(e)
    if (!p) return
    const near = points.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.05)
    if (near !== -1) setPoints(points.filter((_, idx) => idx !== near))
  }

  // polyline path sampled through the curve evaluator (smooth 24 segments)
  const path = useMemo(() => {
    if (points.length < 2) return 'M0,1 L1,0' // identity diagonal (svg y is flipped)
    return Array.from({ length: 25 }, (_, i) => {
      const x = i / 24
      const y = evalCurveAt(points, x)
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(3)},${(1 - y).toFixed(3)}`
    }).join(' ')
  }, [points])

  return (
    <CollapsibleSection
      title="Curves"
      icon={Spline}
      open={open}
      onOpenChange={setOpen}
      sectionId="curves"
      onReset={anyCurves ? () => updateClip(clip.id, { colorGrade: { ...g, curves: undefined } }, true) : undefined}
      hint="Bend a channel's tone curve: click the graph to add points, drag to reshape, double-click a point to remove it."
    >
      <div className="flex gap-1" role="tablist" aria-label="Curve channel">
        {CURVE_CHANNELS.map((c) => {
          const count = g.curves?.[c.id]?.length ?? 0
          return (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={channel === c.id}
              data-nc-curve-ch={c.id}
              onClick={() => setChannel(c.id)}
              className={cn(
                'flex-1 rounded-md border px-1 py-1 text-[10px] font-semibold transition-colors',
                channel === c.id ? 'border-white/30 bg-white/10 text-foreground' : 'border-transparent text-muted-foreground hover:bg-white/5',
              )}
              style={channel === c.id ? { color: c.color } : undefined}
            >
              {c.label}
              {count >= 2 ? ` ·${count}` : ''}
            </button>
          )
        })}
      </div>

      <svg
        ref={svgRef}
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        data-nc-curve-svg={channel}
        className="h-36 w-full cursor-crosshair touch-none rounded-lg border border-(--nc-line) bg-black/50"
        onPointerDown={onSvgDown}
        onPointerMove={onSvgMove}
        onPointerUp={onSvgUp}
        onPointerCancel={onSvgUp}
        onDoubleClick={onSvgDblClick}
        role="application"
        aria-label={`${channel} tone curve editor`}
      >
        {/* quarter grid */}
        {[0.25, 0.5, 0.75].map((v) => (
          <line key={`v${v}`} x1={v} y1={0} x2={v} y2={1} stroke="rgba(255,255,255,0.08)" strokeWidth={0.005} vectorEffect="non-scaling-stroke" />
        ))}
        {[0.25, 0.5, 0.75].map((v) => (
          <line key={`h${v}`} x1={0} y1={v} x2={1} y2={v} stroke="rgba(255,255,255,0.08)" strokeWidth={0.005} vectorEffect="non-scaling-stroke" />
        ))}
        {/* identity diagonal */}
        <line x1={0} y1={1} x2={1} y2={0} stroke="rgba(255,255,255,0.2)" strokeDasharray="0.03 0.03" strokeWidth={0.005} vectorEffect="non-scaling-stroke" />
        {/* the curve */}
        <path d={path} fill="none" stroke={activeColor} strokeWidth={0.012} vectorEffect="non-scaling-stroke" strokeLinecap="round" />
        {/* control points */}
        {points.map((p, i) => (
          <circle
            key={i}
            cx={p.x}
            cy={1 - p.y}
            r={0.035}
            fill={activeColor}
            stroke="rgba(0,0,0,0.7)"
            strokeWidth={0.008}
            vectorEffect="non-scaling-stroke"
            data-nc-curve-dot={i}
            className="cursor-grab"
          >
            <title>{`Point ${i + 1} — in ${Math.round(p.x * 100)}% · out ${Math.round(p.y * 100)}% (double-click to remove)`}</title>
          </circle>
        ))}
      </svg>

      <div className="flex items-center justify-between text-[10px] text-muted-foreground/75">
        <span>
          {points.length < 2
            ? 'Tap the graph to place two points'
            : `${points.length} points · in→out ${Math.round(points[0].y * 100)}%→${Math.round(points[points.length - 1].y * 100)}%`}
        </span>
        <button
          type="button"
          className="rounded px-1.5 py-0.5 hover:bg-white/10 hover:text-foreground disabled:opacity-40"
          disabled={points.length === 0}
          onClick={() => setPoints([])}
        >
          Reset {channel.toUpperCase()}
        </button>
      </div>


      {/* POST-4 - HSL cross-curves + color warper */}
      <HslCurveEditor clip={clip} />
      <WarperEditor clip={clip} />
    </CollapsibleSection>
  )
}

/* ================================================================ color wheels (Day 13) */

/**
 * Map a pad drag (dx, dy from center, screen y flipped) to the wheel's RGB
 * offsets: classic 3-way wheel math — each channel rides a cosine spaced 120°
 * apart, so the push stays hue-balanced and |channel| ≤ strength ≤ 1.
 */
function wheelFromPad(dx: number, dy: number): WheelColor {
  const s = Math.min(1, Math.hypot(dx, dy))
  if (s < 0.02) return { r: 0, g: 0, b: 0 }
  const theta = Math.atan2(-dy, dx)
  const c = (ang: number) => Math.round(s * Math.cos(ang) * 100) / 100
  return { r: c(theta), g: c(theta - (2 * Math.PI) / 3), b: c(theta + (2 * Math.PI) / 3) }
}

/** Inverse map: RGB offsets → handle position + strength for the pad. */
function padFromWheel(v: WheelColor): { x: number; y: number; s: number } {
  const energy = (2 * (v.r * v.r + v.g * v.g + v.b * v.b)) / 3
  const s = Math.min(1, Math.sqrt(Math.max(0, energy)))
  if (s < 0.02) return { x: 0, y: 0, s: 0 }
  const sinT = clamp((v.g - v.b) / (s * Math.sqrt(3) + 1e-6), -1, 1)
  const cosT = clamp((2 * v.r - v.g - v.b) / (3 * s + 1e-6), -1, 1)
  const theta = Math.atan2(sinT, cosT)
  return { x: s * Math.cos(theta), y: -s * Math.sin(theta), s }
}

const WHEEL_DEFS: { id: 'lift' | 'gamma' | 'gain' | 'offset'; label: string; hint: string }[] = [
  { id: 'lift', label: 'Lift', hint: 'pushes SHADOWS toward the wheel color' },
  { id: 'gamma', label: 'Gamma', hint: 'tints MIDTONES' },
  { id: 'gain', label: 'Gain', hint: 'tints HIGHLIGHTS' },
  { id: 'offset', label: 'Offset', hint: 'shifts the WHOLE image' },
]

/** One draggable color wheel pad (hue ring + strength radius). */
function ColorWheel({
  which,
  value,
  onChange,
}: {
  which: 'lift' | 'gamma' | 'gain' | 'offset'
  value: WheelColor
  onChange: (v: WheelColor) => void
}) {
  const padRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef(false)
  const pos = padFromWheel(value)
  const handle = (clientX: number, clientY: number) => {
    const pad = padRef.current
    if (!pad) return
    const r = pad.getBoundingClientRect()
    const dx = (clientX - (r.left + r.width / 2)) / (r.width / 2)
    const dy = (clientY - (r.top + r.height / 2)) / (r.height / 2)
    onChange(wheelFromPad(dx, dy))
  }
  return (
    <div className="flex flex-col items-center gap-1">
      <div
        ref={padRef}
        data-nc-wheel={which}
        role="application"
        aria-label={`${which} color wheel`}
        title={WHEEL_DEFS.find((w) => w.id === which)!.hint}
        className="relative h-[74px] w-[74px] cursor-crosshair touch-none rounded-full border border-(--nc-line)"
        style={{
          background:
            'conic-gradient(from 0deg, #ff4d4d, #ffd24d, #7bff6b, #4dffe0, #4da6ff, #b84dff, #ff4da6, #ff4d4d)',
          boxShadow: 'inset 0 0 18px rgba(0,0,0,0.55)',
        }}
        onPointerDown={(e) => {
          dragRef.current = true
          ;(e.target as Element).setPointerCapture?.(e.pointerId)
          handle(e.clientX, e.clientY)
        }}
        onPointerMove={(e) => {
          if (dragRef.current) handle(e.clientX, e.clientY)
        }}
        onPointerUp={() => {
          dragRef.current = false
        }}
        onPointerCancel={() => {
          dragRef.current = false
        }}
        onDoubleClick={(e) => {
          // dblclick zeroes the wheel
          const pad = padRef.current
          if (!pad) return
          const r = pad.getBoundingClientRect()
          const dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2)
          if (Math.hypot(dx, 0) < 1.2) onChange({ r: 0, g: 0, b: 0 })
        }}
      >
        {/* dimming overlay so the ring stays subtle; handle pops over it */}
        <div className="pointer-events-none absolute inset-0 rounded-full bg-black/35" />
        <div
          data-nc-wheel-dot={which}
          className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-white/20 shadow"
          style={{
            left: `${50 + pos.x * 46}%`,
            top: `${50 + pos.y * 46}%`,
            background: pos.s > 0.02 ? `rgb(${128 + value.r * 110}, ${128 + value.g * 110}, ${128 + value.b * 110})` : 'rgba(255,255,255,0.35)',
          }}
        />
        <span className="pointer-events-none absolute inset-x-0 bottom-[-16px] text-center text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
          {WHEEL_DEFS.find((w) => w.id === which)!.label}
        </span>
      </div>
    </div>
  )
}

/** Day 13 + POST-4 — lift/gamma/gain/offset wheels, log controls, tone+pivot,
 * HDR palette and the RGB mixer. */
function WheelsSection({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const [open, setOpen] = useState(false)
  const g = clip.colorGrade ?? DEFAULT_COLOR_GRADE
  const wheelOn = (w?: WheelColor) => !!w && (w.r !== 0 || w.g !== 0 || w.b !== 0)
  const anyWheels = wheelOn(g.lift) || wheelOn(g.gamma) || wheelOn(g.gain) || wheelOn(g.offset)
  const anyLog = !!g.log && (g.log.low !== 0 || g.log.mid !== 0 || g.log.high !== 0)
  const anyTone = !!g.tone && g.tone.contrast !== 1
  const anyHdr = !!g.hdr && (g.hdr.exposure !== 0 || g.hdr.rolloff !== 0)
  const mixerId = (r: [number, number, number, number]) => r[0] === 1 && r[1] === 0 && r[2] === 0 && r[3] === 0
  const anyMixer = !!g.mixer && !(mixerId(g.mixer.r) && mixerId(g.mixer.g) && mixerId(g.mixer.b))
  const setWheel = (which: 'lift' | 'gamma' | 'gain' | 'offset', v: WheelColor) => {
    // always SET the key (even zero) — applyClipPatch merges grades by spread,
    // so a deleted key would keep the old value; normalizeColorGrade strips
    // all-zero wheels from the stored grade
    updateClip(clip.id, { colorGrade: { ...g, [which]: v } }, `wheel-${which}`)
  }
  const patch = (p: Partial<ColorGrade>, label: string) => updateClip(clip.id, { colorGrade: p }, label)
  return (
    <CollapsibleSection
      title="Color Wheels"
      icon={CircleDot}
      open={open}
      onOpenChange={setOpen}
      sectionId="wheels"
      onReset={
        anyWheels || anyLog || anyTone || anyHdr || anyMixer
          ? () => updateClip(clip.id, { colorGrade: { ...g, lift: undefined, gamma: undefined, gain: undefined, offset: undefined, log: undefined, tone: undefined, hdr: undefined, mixer: undefined } }, true)
          : undefined
      }
      hint="Drag inside a wheel: angle sets the hue push, distance sets the strength. Double-click a wheel to zero it."
    >
      <div className="grid grid-cols-4 gap-1 pb-3">
        {WHEEL_DEFS.map((w) => (
          <ColorWheel key={w.id} which={w.id} value={g[w.id] ?? { r: 0, g: 0, b: 0 }} onChange={(v) => setWheel(w.id, v)} />
        ))}
      </div>

      {/* POST-4 — log controls */}
      <details data-nc-sec-block="log" className="rounded-lg border border-(--nc-line) px-2.5 py-2">
        <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Log controls</summary>
        <div className="mt-2 space-y-1.5">
          <SliderRow label="Low" min={-1} max={1} step={0.01} value={g.log?.low ?? 0} onChange={(v) => patch({ log: { low: v, mid: g.log?.mid ?? 0, high: g.log?.high ?? 0 } }, 'log-low')} />
          <SliderRow label="Mid" min={-1} max={1} step={0.01} value={g.log?.mid ?? 0} onChange={(v) => patch({ log: { low: g.log?.low ?? 0, mid: v, high: g.log?.high ?? 0 } }, 'log-mid')} />
          <SliderRow label="High" min={-1} max={1} step={0.01} value={g.log?.high ?? 0} onChange={(v) => patch({ log: { low: g.log?.low ?? 0, mid: g.log?.mid ?? 0, high: v } }, 'log-high')} />
        </div>
      </details>

      {/* POST-4 — pixel contrast + pivot */}
      <details data-nc-sec-block="tone" className="rounded-lg border border-(--nc-line) px-2.5 py-2">
        <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Contrast + pivot</summary>
        <div className="mt-2 space-y-1.5">
          <SliderRow label="Contrast" min={0.5} max={1.5} step={0.01} value={g.tone?.contrast ?? 1} onChange={(v) => patch({ tone: { contrast: v, pivot: g.tone?.pivot ?? 0.5 } }, 'tone-contrast')} />
          <SliderRow label="Pivot" min={0.25} max={0.75} step={0.01} value={g.tone?.pivot ?? 0.5} onChange={(v) => patch({ tone: { contrast: g.tone?.contrast ?? 1, pivot: v } }, 'tone-pivot')} />
        </div>
      </details>

      {/* POST-4 — HDR palette */}
      <details data-nc-sec-block="hdr" className="rounded-lg border border-(--nc-line) px-2.5 py-2">
        <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">HDR palette</summary>
        <div className="mt-2 space-y-1.5">
          <SliderRow label="Exposure" min={-4} max={4} step={0.05} value={g.hdr?.exposure ?? 0} onChange={(v) => patch({ hdr: { exposure: v, rolloff: g.hdr?.rolloff ?? 0 } }, 'hdr-exposure')} format={(v) => `${v.toFixed(2)} st`} />
          <SliderRow label="Rolloff" min={0} max={1} step={0.01} value={g.hdr?.rolloff ?? 0} onChange={(v) => patch({ hdr: { exposure: g.hdr?.exposure ?? 0, rolloff: v } }, 'hdr-rolloff')} />
        </div>
      </details>

      {/* POST-4 — RGB mixer */}
      <details data-nc-sec-block="mixer" className="rounded-lg border border-(--nc-line) px-2.5 py-2">
        <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">RGB mixer</summary>
        <div className="mt-2 space-y-2">
          {(['r', 'g', 'b'] as const).map((row) => {
            const r = g.mixer?.[row] ?? [row === 'r' ? 1 : 0, row === 'g' ? 1 : 0, row === 'b' ? 1 : 0, 0]
            const setR = (i: number, v: number) => {
              const cur = g.mixer?.[row] ?? [row === 'r' ? 1 : 0, row === 'g' ? 1 : 0, row === 'b' ? 1 : 0, 0]
              const next = [...cur] as [number, number, number, number]
              next[i] = v
              patch({ mixer: { r: row === 'r' ? next : g.mixer?.r ?? [1, 0, 0, 0], g: row === 'g' ? next : g.mixer?.g ?? [0, 1, 0, 0], b: row === 'b' ? next : g.mixer?.b ?? [0, 0, 1, 0] } }, `mixer-${row}-${i}`)
            }
            return (
              <div key={row} className="space-y-1 rounded-md bg-black/20 p-1.5">
                <div className="flex gap-1 text-[9px] font-semibold uppercase text-muted-foreground/70">
                  <span className="w-14">Row {row.toUpperCase()}</span>
                  <span className="flex-1 text-center">×R</span>
                  <span className="flex-1 text-center">×G</span>
                  <span className="flex-1 text-center">×B</span>
                  <span className="w-10 text-right">+off</span>
                </div>
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="flex items-center gap-1">
                    <span className="w-14 text-[10px] text-muted-foreground">{['R in', 'G in', 'B in', 'Offset'][i]}</span>
                    <input
                      type="range"
                      min={i === 3 ? -1 : -2}
                      max={i === 3 ? 1 : 2}
                      step={0.05}
                      value={r[i]}
                      onChange={(e) => setR(i, Number(e.target.value))}
                      className="h-1 flex-1 cursor-pointer accent-amber-400"
                      aria-label={`Mixer ${row.toUpperCase()} row ${['R in', 'G in', 'B in', 'offset'][i]}`}
                    />
                    <span className="w-8 text-right font-mono text-[9px] tabular-nums text-foreground/60">{r[i].toFixed(2)}</span>
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      </details>
    </CollapsibleSection>
  )
}

function LutSection({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const media = useEditor((s) => s.media)
  const [open, setOpen] = useState(false)
  const luts = useMemo(() => media.filter((m) => m.kind === 'lut'), [media])
  const isBuiltin = !!clip.lutId?.startsWith('builtin:')
  const importedName = !isBuiltin && clip.lutId ? luts.find((l) => l.id === clip.lutId)?.name : null
  return (
    <CollapsibleSection
      title="LUT"
      icon={Sparkles}
      open={open}
      onOpenChange={setOpen}
      sectionId="lut"
      hint="Built-in looks are procedural 3D tables — same engine path as imported .cube files, mixable with the intensity slider."
    >
      {/* built-in library (Day 14) */}
      <div className="grid grid-cols-4 gap-1.5" data-nc-builtin-luts>
        {BUILTIN_LUTS.map((l) => {
          const active = clip.lutId === `builtin:${l.id}`
          return (
            <button
              key={l.id}
              type="button"
              data-nc-lut-chip={l.id}
              title={l.name}
              aria-pressed={active}
              onClick={() => updateClip(clip.id, { lutId: active ? null : `builtin:${l.id}`, lutIntensity: 1 }, true)}
              className={cn(
                'group flex flex-col items-center gap-1 rounded-lg border p-1 transition-colors',
                active ? 'border-fuchsia-400/70 bg-fuchsia-500/10' : 'border-(--nc-line) hover:border-white/25',
              )}
            >
              <span
                className="h-7 w-full rounded"
                style={{
                  background:
                    'linear-gradient(120deg, #ff9a56 0%, #ffd56b 38%, #7ad0ff 100%)',
                  filter: l.swatch,
                }}
              />
              <span className="w-full truncate text-center text-[8.5px] leading-tight text-muted-foreground group-hover:text-foreground">
                {l.name}
              </span>
            </button>
          )
        })}
      </div>

      {luts.length > 0 && (
        <SelectRow
          label="Imported"
          value={isBuiltin || !clip.lutId ? 'none' : clip.lutId}
          onChange={(v) => updateClip(clip.id, { lutId: v === 'none' ? null : v }, true)}
        >
          <SelectItem value="none" className="text-xs">
            None
          </SelectItem>
          {luts.map((l) => (
            <SelectItem key={l.id} value={l.id} className="text-xs">
              {l.name}
            </SelectItem>
          ))}
        </SelectRow>
      )}

      {clip.lutId && (
        <SliderRow
          label="Mix"
          min={0}
          max={1}
          step={0.01}
          value={clip.lutIntensity ?? 1}
          onChange={(v) => updateClip(clip.id, { lutIntensity: v }, `lut-int-${clip.id}`)}
          format={fmtPct}
        />
      )}
      {clip.lutId && (
        <p className="text-[10px] leading-snug text-muted-foreground/75">
          Active: {isBuiltin ? BUILTIN_LUTS.find((l) => `builtin:${l.id}` === clip.lutId)?.name : importedName}
        </p>
      )}

      {/* POST-4 — output stage: output LUT + broadcast safe */}
      <details data-nc-sec-block="output" className="rounded-lg border border-(--nc-line) px-2.5 py-2">
        <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Output stage</summary>
        <div className="mt-2 space-y-2">
          <SelectRow
            label="Out LUT"
            value={clip.outputLutId ?? 'none'}
            onChange={(v) => updateClip(clip.id, { outputLutId: v === 'none' ? null : v, outputLutIntensity: 1 }, true)}
          >
            <SelectItem value="none" className="text-xs">
              None
            </SelectItem>
            {BUILTIN_LUTS.map((l) => (
              <SelectItem key={l.id} value={`builtin:${l.id}`} className="text-xs">
                {l.name}
              </SelectItem>
            ))}
            {luts.map((l) => (
              <SelectItem key={l.id} value={l.id} className="text-xs">
                {l.name}
              </SelectItem>
            ))}
          </SelectRow>
          {clip.outputLutId && (
            <SliderRow
              label="Out mix"
              min={0}
              max={1}
              step={0.01}
              value={clip.outputLutIntensity ?? 1}
              onChange={(v) => updateClip(clip.id, { outputLutIntensity: v }, `outlut-int-${clip.id}`)}
              format={fmtPct}
            />
          )}
          <SliderRow
            label="B-safe"
            min={0}
            max={1}
            step={0.01}
            value={clip.broadcastSafe ?? 0}
            onChange={(v) => updateClip(clip.id, { broadcastSafe: v > 0 ? v : 0 }, `bcast-${clip.id}`)}
            format={(v) => (v <= 0 ? 'off' : v.toFixed(2))}
          />
          <p className="text-[10px] leading-snug text-muted-foreground/75">
            Output LUT applies after the grade chain; broadcast safe clamps luma/chroma to legal ranges (clipped colors desaturate instead of tearing).
          </p>
        </div>
      </details>

      {/* POST-4 — color space transform */}
      <details data-nc-sec-block="cst" className="rounded-lg border border-(--nc-line) px-2.5 py-2">
        <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Color space transform</summary>
        <div className="mt-2 space-y-2">
          <SelectRow
            label="In gamut"
            value={clip.cst?.inG ?? 'rec709'}
            onChange={(v) => updateClip(clip.id, { cst: { inG: v, inGa: clip.cst?.inGa ?? 'srgb', outG: clip.cst?.outG ?? 'rec709', outGa: clip.cst?.outGa ?? 'srgb' } }, true)}
          >
            {['rec709', 'rec2020', 'p3-dci'].map((g) => (
              <SelectItem key={g} value={g} className="text-xs">
                {g}
              </SelectItem>
            ))}
          </SelectRow>
          <SelectRow
            label="In gamma"
            value={clip.cst?.inGa ?? 'srgb'}
            onChange={(v) => updateClip(clip.id, { cst: { inG: clip.cst?.inG ?? 'rec709', inGa: v, outG: clip.cst?.outG ?? 'rec709', outGa: clip.cst?.outGa ?? 'srgb' } }, true)}
          >
            {['srgb', 'gamma22', 'gamma24', 'linear'].map((ga) => (
              <SelectItem key={ga} value={ga} className="text-xs">
                {ga}
              </SelectItem>
            ))}
          </SelectRow>
          <SelectRow
            label="Out gamut"
            value={clip.cst?.outG ?? 'rec709'}
            onChange={(v) => updateClip(clip.id, { cst: { inG: clip.cst?.inG ?? 'rec709', inGa: clip.cst?.inGa ?? 'srgb', outG: v, outGa: clip.cst?.outGa ?? 'srgb' } }, true)}
          >
            {['rec709', 'rec2020', 'p3-dci'].map((g) => (
              <SelectItem key={g} value={g} className="text-xs">
                {g}
              </SelectItem>
            ))}
          </SelectRow>
          <SelectRow
            label="Out gamma"
            value={clip.cst?.outGa ?? 'srgb'}
            onChange={(v) => updateClip(clip.id, { cst: { inG: clip.cst?.inG ?? 'rec709', inGa: clip.cst?.inGa ?? 'srgb', outG: clip.cst?.outG ?? 'rec709', outGa: v } }, true)}
          >
            {['srgb', 'gamma22', 'gamma24', 'linear'].map((ga) => (
              <SelectItem key={ga} value={ga} className="text-xs">
                {ga}
              </SelectItem>
            ))}
          </SelectRow>
          <p className="text-[10px] leading-snug text-muted-foreground/75">
            Real 3×3 gamut matrices + gamma curves at the input stage. Identical in/out = passthrough.
          </p>
        </div>
      </details>

      {/* POST-4 — project ACES toggle + 3D LUT creator */}
      <div className="space-y-2 rounded-lg border border-(--nc-line) px-2.5 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground">ACES output (project)</span>
          <AcesSwitch />
        </div>
        <button
          type="button"
          data-nc-bake-cube
          className="w-full rounded-md border border-(--nc-line) px-2 py-1.5 text-[10px] font-semibold text-muted-foreground transition-colors hover:bg-(--nc-panel) hover:text-foreground"
          onClick={() => {
            const g = clip.colorGrade
            if (!g) return
            try {
              const cube = bakeGradeToCube(g, 17)
              const blob = new Blob([cube], { type: 'text/plain' })
              const a = document.createElement('a')
              a.href = URL.createObjectURL(blob)
              a.download = `novacut-grade-${clip.id.slice(-6)}.cube`
              a.click()
              URL.revokeObjectURL(a.href)
              toast('Grade baked to a 17×17×17 .cube — downloaded for use in any NLE')
            } catch {
              toast('Could not bake the grade — try again')
            }
          }}
        >
          Bake grade → .cube (17³)
        </button>
      </div>
    </CollapsibleSection>
  )
}

/** POST-4 — project-wide ACES switch (stored on the project, read by the engine). */
function AcesSwitch() {
  const acesMode = useEditor((s) => s.project.acesMode === true)
  const setAcesMode = useEditor((s) => s.setAcesMode)
  return <Switch checked={acesMode} onCheckedChange={(on) => setAcesMode(on)} aria-label="ACES workflow toggle" data-nc-aces-switch />
}

/* ================================================================ scopes */

/**
 * Scopes (Day 15) — live RGB histogram AND luma waveform of the playhead
 * frame. Samples the preview canvas through the engine (post-composite
 * pixels: filters, grade, LUT and chroma all included) and redraws throttled
 * while the playhead moves.
 */
type ScopeMode = 'histogram' | 'waveform' | 'vectorscope' | 'parade' | 'cie'
const SCOPE_MODES: { id: ScopeMode; label: string }[] = [
  { id: 'histogram', label: 'hist' },
  { id: 'waveform', label: 'luma' },
  { id: 'vectorscope', label: 'vector' },
  { id: 'parade', label: 'parade' },
  { id: 'cie', label: 'CIE' },
]

function ScopesSection() {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<ScopeMode>('histogram')
  const [skinLine, setSkinLine] = useState(true)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  // UX60 Phase 7 (Days 53–54) — the playhead no longer drives this section's
  // re-render: `pausedPlayhead` is null while playing (no re-renders during
  // playback — the sampled frame is already stale by the next tick) and
  // tracks the time only while paused (seek = one redraw).
  const pausedPlayhead = useEditor((s) => (s.isPlaying ? null : s.currentTime))
  // any clip mutation (grade/LUT/filter edits) must also re-scope the frame
  const clipsRef = useEditor((s) => s.project.clips)
  const lastDrawRef = useRef(0)

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const pixels = getEngine().sampleFrame(128)
    if (!pixels) return
    const w = canvas.width
    const h = canvas.height
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = 'rgba(0,0,0,0.4)'
    ctx.fillRect(0, 0, w, h)
    // quarter grid
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'
    ctx.lineWidth = 1
    for (let gx = 1; gx < 4; gx++) {
      ctx.beginPath()
      ctx.moveTo((gx / 4) * w, 0)
      ctx.lineTo((gx / 4) * w, h)
      ctx.stroke()
    }
    if (mode === 'waveform') {
      // ---- luma waveform: x = source column, y = luma (top = 1.0). Sample is
      // 128 wide at 16:9 → 72 rows; plot with additive glow, green luma tint.
      const cols = 128
      const wf = computeLumaWaveform(pixels, cols, 64)
      let max = 1
      for (let i = 0; i < wf.data.length; i++) if (wf.data[i] > max) max = wf.data[i]
      const cellW = w / cols
      const cellH = h / wf.rows
      ctx.globalCompositeOperation = 'lighter'
      for (let x = 0; x < wf.cols; x++) {
        for (let bin = 0; bin < wf.rows; bin++) {
          const v = wf.data[x * wf.rows + bin]
          if (v === 0) continue
          const a = Math.min(1, 0.18 + (v / max) * 0.85)
          ctx.globalAlpha = a
          ctx.fillStyle = bin / wf.rows > 0.85 ? '#d9f99d' : '#4ade80'
          ctx.fillRect(x * cellW, h - (bin + 1) * cellH, Math.max(1, cellW), Math.max(1, cellH))
        }
      }
      // 0 IRE and 100 IRE guide lines
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = 0.5
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'
      ctx.setLineDash([3, 3])
      for (const yr of [0, 1]) {
        ctx.beginPath()
        ctx.moveTo(0, yr === 0 ? h - 1 : 1)
        ctx.lineTo(w, yr === 0 ? h - 1 : 1)
        ctx.stroke()
      }
      ctx.setLineDash([])
      ctx.globalAlpha = 1
      return
    }
    if (mode === 'vectorscope') {
      // POST-4 — vectorscope: hue×sat cloud with graticule + skin-tone line.
      // Honest simplification: hue angle maps directly to the rotation (not
      // BT.601 UV math), disclosed in the caption.
      const cx = w / 2
      const cy = h / 2
      const radius = Math.min(w, h) / 2 - 3
      ctx.strokeStyle = 'rgba(255,255,255,0.14)'
      for (const f of [0.25, 0.5, 0.75, 1]) {
        ctx.beginPath()
        ctx.ellipse(cx, cy, radius * f, radius * f, 0, 0, Math.PI * 2)
        ctx.stroke()
      }
      ctx.globalCompositeOperation = 'lighter'
      const n = pixels.length / 4
      const step = n > 12000 ? 2 : 1
      for (let p = 0; p < n; p += step) {
        const i = p * 4
        if (pixels[i + 3] === 0) continue
        const rr = pixels[i] / 255
        const gg = pixels[i + 1] / 255
        const bb = pixels[i + 2] / 255
        const hs = rgbToHsl(rr, gg, bb)
        const hh = hs[0]
        const ss = hs[1]
        if (ss < 0.02) continue
        const ang = hh * Math.PI * 2
        ctx.globalAlpha = 0.1
        ctx.fillStyle = `hsl(${hh * 360}, 90%, 60%)`
        ctx.fillRect(cx + Math.cos(ang) * ss * radius, cy - Math.sin(ang) * ss * radius, 2, 2)
      }
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = 1
      if (skinLine) {
        const skinHue = 0.075
        const a1 = skinHue * Math.PI * 2
        const a2 = (skinHue + 0.045) * Math.PI * 2
        ctx.strokeStyle = 'rgba(244,114,182,0.85)'
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(cx + Math.cos(a1) * radius * 0.12, cy - Math.sin(a1) * radius * 0.12)
        ctx.lineTo(cx + Math.cos(a2) * radius * 0.62, cy - Math.sin(a2) * radius * 0.62)
        ctx.stroke()
        ctx.lineWidth = 1
      }
      return
    }
    if (mode === 'parade') {
      // POST-4 — RGB parade: three side-by-side per-channel waveforms
      const cols = 128
      const rows = 64
      const panelW = w / 3
      const cellW = panelW / cols
      const cellH = h / rows
      const chans = [
        { c: 0, color: '#fb7185' },
        { c: 1, color: '#4ade80' },
        { c: 2, color: '#38bdf8' },
      ]
      const binsAll = [new Float32Array(cols * rows), new Float32Array(cols * rows), new Float32Array(cols * rows)]
      const n = pixels.length / 4
      for (let p = 0; p < n; p++) {
        const i = p * 4
        if (pixels[i + 3] === 0) continue
        const xx = Math.min(cols - 1, p % 128)
        for (let ch = 0; ch < 3; ch++) {
          const v = pixels[i + ch] / 255
          const bin = Math.min(rows - 1, Math.floor(v * rows))
          binsAll[ch][xx * rows + bin]++
        }
      }
      ctx.globalCompositeOperation = 'lighter'
      for (let panel = 0; panel < 3; panel++) {
        const bins = binsAll[panel]
        let max = 1
        for (const v of bins) if (v > max) max = v
        ctx.fillStyle = chans[panel].color
        for (let x = 0; x < cols; x++) {
          for (let bin = 0; bin < rows; bin++) {
            const v = bins[x * rows + bin]
            if (v === 0) continue
            ctx.globalAlpha = Math.min(1, 0.16 + (v / max) * 0.8)
            ctx.fillRect(panel * panelW + x * cellW, h - (bin + 1) * cellH, Math.max(1, cellW), Math.max(1, cellH))
          }
        }
      }
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = 1
      return
    }
    if (mode === 'cie') {
      // POST-4 — CIE 1931 chromaticity plot with the sRGB gamut triangle
      const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
      const toXY = (rr: number, gg: number, bb: number): [number, number] => {
        const R = lin(rr)
        const G = lin(gg)
        const B = lin(bb)
        const X = 0.4124 * R + 0.3576 * G + 0.1805 * B
        const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B
        const Z = 0.0193 * R + 0.1192 * G + 0.9505 * B
        const s = X + Y + Z
        return s <= 0 ? [0.3127, 0.329] : [X / s, Y / s]
      }
      const primaries = [toXY(1, 0, 0), toXY(0, 1, 0), toXY(0, 0, 1)]
      const mapX = (x: number) => (x / 0.8) * (w - 6) + 3
      const mapY = (y: number) => h - 3 - (y / 0.9) * (h - 6)
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'
      ctx.beginPath()
      primaries.forEach((pr, idx) => {
        if (idx === 0) ctx.moveTo(mapX(pr[0]), mapY(pr[1]))
        else ctx.lineTo(mapX(pr[0]), mapY(pr[1]))
      })
      ctx.closePath()
      ctx.stroke()
      ctx.globalCompositeOperation = 'lighter'
      const n = pixels.length / 4
      const step = n > 12000 ? 2 : 1
      for (let p = 0; p < n; p += step) {
        const i = p * 4
        if (pixels[i + 3] === 0) continue
        const xy = toXY(pixels[i] / 255, pixels[i + 1] / 255, pixels[i + 2] / 255)
        if (xy[0] < 0 || xy[0] > 0.8 || xy[1] < 0 || xy[1] > 0.9) continue
        ctx.globalAlpha = 0.12
        ctx.fillStyle = `rgb(${pixels[i]}, ${pixels[i + 1]}, ${pixels[i + 2]})`
        ctx.fillRect(mapX(xy[0]), mapY(xy[1]), 2, 2)
      }
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = 1
      return
    }
    const hist = computeHistogram(pixels)
    let max = 1
    for (const ch of [hist.r, hist.g, hist.b]) for (const v of ch) if (v > max) max = v
    ctx.globalCompositeOperation = 'screen'
    const channels: [number[], string][] = [
      [hist.r, '#fb7185'],
      [hist.g, '#4ade80'],
      [hist.b, '#38bdf8'],
    ]
    for (const [data, color] of channels) {
      ctx.beginPath()
      ctx.moveTo(0, h)
      for (let x = 0; x < 256; x++) {
        ctx.lineTo((x / 255) * w, h - (data[x] / max) * (h - 2))
      }
      ctx.lineTo(w, h)
      ctx.closePath()
      ctx.globalAlpha = 0.72
      ctx.fillStyle = color
      ctx.fill()
    }
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
  }, [mode, skinLine])

  // redraw when the frame OR the grade changes — throttled with a trailing
  // edge, and deferred one animation frame so the engine's own rAF render
  // (scheduled by the bridge on the same store change) lands FIRST and the
  // scope samples the NEW composite instead of the previous frame
  useEffect(() => {
    if (!open) return
    let raf = 0
    const run = () => {
      lastDrawRef.current = performance.now()
      draw()
    }
    const now = performance.now()
    if (now - lastDrawRef.current < 160) {
      const id = window.setTimeout(() => {
        raf = requestAnimationFrame(run)
      }, 170 - (now - lastDrawRef.current))
      return () => {
        window.clearTimeout(id)
        cancelAnimationFrame(raf)
      }
    }
    raf = requestAnimationFrame(run)
    return () => cancelAnimationFrame(raf)
  }, [open, pausedPlayhead, draw, mode, clipsRef])

  return (
    <CollapsibleSection
      title="Scopes"
      icon={Activity}
      open={open}
      onOpenChange={setOpen}
      sectionId="scopes"
      hint="Read the tonal balance before grading — spikes at the edges mean crushed blacks or blown highlights."
    >
      <div className="flex gap-1" role="tablist" aria-label="Scope mode">
{SCOPE_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={mode === m.id}
            data-nc-scope={m.id}
            onClick={() => setMode(m.id)}
            className={cn(
              'flex-1 rounded-md border px-1 py-1 text-[10px] font-semibold transition-colors',
              mode === m.id ? 'border-white/30 bg-white/10 text-foreground' : 'border-transparent text-muted-foreground hover:bg-white/5',
            )}
          >
            {m.label}
          </button>
        ))}
      </div>
      {mode === 'vectorscope' && (
        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span>Skin-tone line</span>
          <Switch checked={skinLine} onCheckedChange={(v) => setSkinLine(v)} aria-label="Vectorscope skin-tone line" data-nc-skin-line />
        </div>
      )}
      <canvas
        ref={canvasRef}
        width={256}
        height={mode === 'vectorscope' || mode === 'cie' ? 144 : 72}
        aria-label={
          mode === 'waveform'
            ? 'Luma waveform of the playhead frame'
            : mode === 'vectorscope'
              ? 'Vectorscope of the playhead frame'
              : mode === 'parade'
                ? 'RGB parade of the playhead frame'
                : mode === 'cie'
                  ? 'CIE chromaticity diagram of the playhead frame'
                  : 'RGB histogram of the playhead frame'
        }
        role="img"
        data-nc-scope-canvas={mode}
        className="w-full rounded-lg border border-(--nc-line)"
      />
      <p className="text-[10px] leading-snug text-muted-foreground/75">
        {mode === 'waveform'
          ? 'Luma waveform — horizontal axis mirrors the frame, vertical is brightness (0 IRE bottom, 100 top).'
          : mode === 'vectorscope'
            ? 'Vectorscope — hue rotates around the center, saturation is the radius (simplified mapping). The pink line is the skin-tone indicator.'
            : mode === 'parade'
              ? 'RGB parade — red, green and blue waveforms side by side for channel balancing.'
              : mode === 'cie'
                ? 'CIE 1931 chromaticity — the gamut of the frame against the sRGB triangle (white outline).'
                : 'Red · green · blue histogram of the composite frame — updates with the playhead.'}
      </p>
    </CollapsibleSection>
  )
}

/* ================================================================ crop */

const CROP_MAX = 0.45
const r3 = (v: number) => Math.round(v * 1000) / 1000

/* ================================================================ audio FX */

/** One-tap audio FX recipes — each is a partial ClipAudioFx patch. Voice
 * looks (robot/deep/chipmunk/radio/telephone) live in the dedicated Day 22
 * Voice FX gallery above; these stay the generic enhancer/atmosphere set. */
const AUDIO_FX_PRESETS: { id: string; label: string; patch: Partial<ClipAudioFx> }[] = [
  { id: 'clarity', label: 'Dialogue Clarity', patch: { highPass: 90, eqMid: 3, eqHigh: 2, compressor: true, compAmount: 0.45 } },
  { id: 'warm', label: 'Warm Tape', patch: { eqLow: 4, eqHigh: -3 } },
  { id: 'bright', label: 'Bright Air', patch: { eqHigh: 5, eqMid: -2 } },
  { id: 'underwater', label: 'Underwater', patch: { lowPass: 600, reverbMix: 0.35, reverbSize: 0.7 } },
  { id: 'stadium', label: 'Stadium Reverb', patch: { reverbMix: 0.55, reverbSize: 0.85, eqHigh: -4 } },
  { id: 'slapback', label: 'Slapback Echo', patch: { delayMix: 0.45, delayTime: 0.28, delayFeedback: 0.25 } },
  { id: 'hallecho', label: 'Hall Echo', patch: { delayMix: 0.4, delayTime: 0.45, delayFeedback: 0.5, reverbMix: 0.3 } },
  { id: 'chorus', label: 'Chorus Thick', patch: { modKind: 'chorus', modAmount: 0.6 } },
  { id: 'flanger', label: 'Jet Flanger', patch: { modKind: 'flanger', modAmount: 0.7 } },
  { id: 'harmony', label: 'Octave Harmony', patch: { pitch: -12, pitchMix: 0.5 } },
  { id: 'panl', label: 'Pan Left', patch: { pan: -0.75 } },
  { id: 'panr', label: 'Pan Right', patch: { pan: 0.75 } },
]

/**
 * Day 23 — 10-band graphic EQ: ISO octave centers 31 Hz…16 kHz, ±12 dB each,
 * rendered as compact vertical faders (the classic graphic-EQ strip) with
 * one-tap curve presets. Runs in the shared chain — preview and mixdown both.
 */
const EQ10_PRESETS: { id: string; label: string; gains: number[] }[] = [
  { id: 'flat', label: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'bass', label: 'Bass Boost', gains: [7, 6, 5, 3, 1, 0, 0, 0, 0, 0] },
  { id: 'vocal', label: 'Vocal', gains: [-2, -1, 1, 3, 4, 4, 3, 1, 0, -1] },
  { id: 'treble', label: 'Treble', gains: [0, 0, 0, 0, 0, 1, 2, 4, 6, 7] },
  { id: 'loudness', label: 'Loudness', gains: [6, 4, 2, 0, -1, -1, 0, 2, 4, 6] },
  { id: 'vshape', label: 'V-Shape', gains: [6, 5, 3, 1, 0, 0, -1, 1, 4, 6] },
]

function Eq10Band({ eq10, onChange }: { eq10?: number[]; onChange: (gains: number[]) => void }) {
  const gains = EQ10_FREQS.map((_, i) => eq10?.[i] ?? 0)
  const any = gains.some((g) => g !== 0)
  return (
    <div className="space-y-1.5 rounded-lg border border-(--nc-line) bg-(--nc-panel-soft) p-2" data-nc-eq10>
      <div className="flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
        <Activity className="h-3 w-3 shrink-0" />
        10-Band EQ
        {any && (
          <button
            type="button"
            className="ml-auto text-[9px] text-muted-foreground/70 underline-offset-2 hover:text-foreground hover:underline"
            onClick={() => onChange([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])}
            data-nc-eq10-reset
          >
            Reset
          </button>
        )}
      </div>
      <div className="flex items-end justify-between gap-1 px-0.5">
        {EQ10_FREQS.map((f, i) => (
          <div key={f} className="flex min-w-0 flex-1 flex-col items-center gap-1">
            <span className="font-mono text-[8px] tabular-nums text-muted-foreground/70" data-nc-eq10-val={i}>
              {gains[i] > 0 ? `+${gains[i]}` : gains[i]}
            </span>
            <Slider
              orientation="vertical"
              min={-12}
              max={12}
              step={1}
              value={[gains[i]]}
              onValueChange={(v) => {
                const next = [...gains]
                next[i] = v[0] ?? 0
                onChange(next)
              }}
              className="h-20 min-h-0 data-[orientation=vertical]:min-h-0"
              aria-label={`${f} hertz band`}
              data-nc-eq10-band={i}
            />
            <span className="text-[8px] leading-none text-muted-foreground/75">
              {f >= 1000 ? `${f / 1000}k` : f}
            </span>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-1">
        {EQ10_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            data-nc-eq10-preset={p.id}
            onClick={() => onChange([...p.gains])}
            className="rounded-full border border-(--nc-line) bg-(--nc-panel) px-2 py-0.5 text-[9px] text-muted-foreground transition hover:border-emerald-400/50 hover:text-foreground"
          >
            {p.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * Per-clip audio FX chain — pan, 3-band EQ, high/low-pass filters, compressor,
 * reverb, delay, modulation (chorus/flanger/phaser) and the Day 21 voice chain
 * (extract → pitch / tempo / formant). The engine builds the matching WebAudio
 * nodes for preview AND export.
 */
function AudioFxSection({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const extractAudioFromVideo = useEditor((s) => s.extractAudioFromVideo)
  const addMediaAsset = useEditor((s) => s.addMediaAsset)
  const addClip = useEditor((s) => s.addClip)
  const setImporting = useEditor((s) => s.setImporting)
  const fx: Partial<ClipAudioFx> = clip.audioFx ?? {}

  const patch = (p: Partial<ClipAudioFx>, history: boolean | string = 'audio-fx') =>
    updateClip(clip.id, { audioFx: p as ClipAudioFx }, history)

  const applyPreset = (p: Partial<ClipAudioFx>) => {
    // presets start from a clean slate so toggles (e.g. compressor off) reset too
    updateClip(clip.id, { audioFx: { ...p } as ClipAudioFx }, true)
    toast.success(`Audio FX preset applied`)
  }

  // Post-v1.1.0 — Essential Sound role tags: tag the clip, then auto-treat
  // applies the role's proven FX patch in one undoable step.
  const applySoundRole = (role: 'dialogue' | 'music' | 'sfx' | 'ambience') => {
    const preset = SOUND_ROLE_PRESETS[role]
    if (!preset) return
    if (clip.soundRole === role) {
      updateClip(clip.id, { soundRole: undefined, audioFx: null }, true)
      toast('Sound role cleared')
      return
    }
    updateClip(clip.id, { soundRole: role, audioFx: { ...preset.patch } as ClipAudioFx }, true)
    toast.success(`Essential Sound: ${preset.label} ${preset.emoji} — treatment applied`)
  }

  /** decode a clip's source buffer (shared by the sync + ambience tools) */
  const decodeClip = async (c: Clip): Promise<AudioBuffer | null> => {
    if (!c.mediaId) return null
    const asset = useEditor.getState().media.find((m) => m.id === c.mediaId)
    if (!asset?.rawBlob) return null
    try {
      return await decodeSource(asset.rawBlob)
    } catch {
      return null
    }
  }

  // Post-v1.1.0 — Audio Sync Tool: envelope cross-correlation against every
  // other audio-carrying clip; the best match shifts THIS clip's start so
  // both takes line up (dual-system / multi-device sync use case).
  const [syncBusy, setSyncBusy] = useState(false)
  const runSync = async () => {
    if (syncBusy) return
    setSyncBusy(true)
    try {
      const s = useEditor.getState()
      const bufA = await decodeClip(clip)
      if (!bufA) {
        toast.error('No decodable audio on this clip')
        return
      }
      const sr = bufA.sampleRate
      const envA = envelopeOf(bufA, sr)
      let best: { clip: Clip; result: SyncResult } | null = null
      for (const other of s.project.clips) {
        if (other.id === clip.id) continue
        if (other.kind !== 'video' && other.kind !== 'audio') continue
        if (other.muted || !other.mediaId) continue
        const bufB = await decodeClip(other)
        if (!bufB) continue
        const result = correlateEnvelopes({ sr, hop: Math.round((sr * 10) / 1000), envA, envB: envelopeOf(bufB, sr) })
        if (!best || result.confidence > best.result.confidence) best = { clip: other, result }
      }
      if (!best || best.result.confidence < 0.05) {
        toast('No correlated partner found — sync works when clips share the same recording')
        return
      }
      // A's content at time t matches B's at t + lag → startA = startB − lag/speedA
      const shift = -(best.result.offsetSec / Math.max(0.0625, clip.speed ?? 1))
      updateClip(clip.id, { start: Math.max(0, +(clip.start + shift).toFixed(3)) }, true)
      toast.success(`Synced to “${best.clip.name}” — offset ${(best.result.offsetSec > 0 ? '+' : '') + best.result.offsetSec}s, confidence ${Math.round(best.result.confidence * 100)}%`)
    } catch {
      toast.error('Sync analysis failed')
    } finally {
      setSyncBusy(false)
    }
  }

  // Post-v1.1.0 — Ambience Matcher: profile THIS clip's noise floor, then
  // synthesize a matching room-tone bed on an audio track below.
  const [ambBusy, setAmbBusy] = useState(false)
  const runAmbience = async () => {
    if (ambBusy) return
    setAmbBusy(true)
    setImporting(true)
    try {
      const buf = await decodeClip(clip)
      if (!buf) {
        toast.error('No decodable audio to match')
        return
      }
      const profile = analyzeAmbience(buf)
      const bed = await synthesizeAmbienceBed(profile, Math.max(1, clip.duration))
      const blob = encodeWav(bed)
      const file = new File([blob], `Room tone (${clip.name}).wav`, { type: 'audio/wav' })
      const assets = await importFiles([file])
      if (!assets.length) {
        toast.error('Could not build the room-tone bed')
        return
      }
      for (const a of assets) addMediaAsset(a)
      const s = useEditor.getState()
      const targetTrack = [...s.project.tracks].reverse().find((t) => t.kind === 'audio')
      const newClip = createClipFromMedia(s.project, assets[0], targetTrack?.id, Math.max(0, clip.start))
      addClip(newClip)
      toast.success(`Room-tone bed matched to this clip's floor — placed on ${targetTrack?.name ?? 'an audio track'} (−34 dBFS target)`)
    } catch {
      toast.error('Ambience matching failed')
    } finally {
      setAmbBusy(false)
      setImporting(false)
    }
  }

  // Day 22 — voice looks are exclusive: a preset replaces the whole voice
  // chain in one undoable step; tapping the active one clears it.
  const activeVoicePreset = matchVoicePreset(clip.audioFx)
  const applyVoicePreset = (id: VoiceFxPreset['id']) => {
    const preset = VOICE_FX_PRESETS.find((p) => p.id === id)
    if (!preset) return
    if (activeVoicePreset === id) {
      updateClip(clip.id, { audioFx: null }, 'voice-preset')
      toast('Voice FX cleared')
      return
    }
    updateClip(clip.id, { audioFx: { ...preset.fx } as ClipAudioFx }, 'voice-preset')
    toast.success(`Voice FX: ${preset.name} ${preset.emoji}`)
  }

  const pan = fx.pan ?? 0
  const hasFx = !!clip.audioFx && Object.values(clip.audioFx).some((v) => v !== undefined && v !== 0 && v !== 'none' && v !== false)
  const pitchVal = fx.pitch ?? 0
  const formantVal = fx.formant ?? 0
  const tempoVal = clip.speed ?? 1
  const fmtSt = (v: number) => (v === 0 ? 'Off' : `${v > 0 ? '+' : ''}${v} st`)

  /** Day 21 woven flow: extract the soundtrack, then land on the voice chain. */
  const extractAndEditVoice = async () => {
    const res = await extractAudioFromVideo()
    if (res === 'ok') {
      // the store already selected the new audio clip — open the voice chain
      const w = window as unknown as { __ncPropsSectionRequest?: string; __ncPropsSectionTries?: number }
      w.__ncPropsSectionRequest = 'audiofx'
      w.__ncPropsSectionTries = 0
      window.dispatchEvent(new CustomEvent('nc-props-section', { detail: 'audiofx' }))
      toast.success('Voice chain ready — pitch, tempo & formant on the extracted clip 🎙')
    } else if (res === 'no-audio') {
      toast.error('This video has no audio track to extract')
    } else {
      toast('Could not extract audio from this clip')
    }
  }

  return (
    <Section
      title="Audio FX"
      icon={AudioLines}
      sectionId="audiofx"
      onReset={clip.audioFx ? () => updateClip(clip.id, { audioFx: null }, true) : undefined}
    >
      {!hasFx && (
        <p className="text-[10px] leading-snug text-muted-foreground/75">
          Pan, EQ, filters, compressor, reverb, echo, modulation and formant for this clip&apos;s sound — heard in preview and baked into exports.
        </p>
      )}

      {/* Post-v1.1.0 — Essential Sound tags: role + one-tap auto-treat */}
      <div className="space-y-1.5 rounded-lg border border-(--nc-line) bg-(--nc-panel-soft) p-2" data-nc-essential-sound>
        <div className="flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
          <Tags className="h-3 w-3 shrink-0" />
          Essential Sound
        </div>
        <div className="grid grid-cols-4 gap-1">
          {(['dialogue', 'music', 'sfx', 'ambience'] as const).map((role) => {
            const preset = SOUND_ROLE_PRESETS[role]
            const active = clip.soundRole === role
            return (
              <button
                key={role}
                type="button"
                data-nc-sound-role={role}
                aria-pressed={active}
                title={preset.hint}
                onClick={() => applySoundRole(role)}
                className={cn(
                  'flex flex-col items-center gap-0.5 rounded-lg border px-1 py-1.5 text-[10px] transition',
                  active
                    ? 'border-emerald-400/70 bg-emerald-400/10 text-foreground'
                    : 'border-(--nc-line) bg-(--nc-panel) text-muted-foreground hover:border-emerald-400/50 hover:text-foreground'
                )}
              >
                <span aria-hidden>{preset.emoji}</span>
                {preset.label}
              </button>
            )
          })}
        </div>
        <p className="text-[9px] leading-snug text-muted-foreground/75">
          Tag the clip&apos;s role — each tag applies its proven treatment (one undo). Tap again to clear.
        </p>
      </div>

      {/* Post-v1.1.0 — match & align tools (sync + ambience) */}
      <div className="grid grid-cols-2 gap-1.5" data-nc-audio-tools>
        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1.5 text-[11px]"
          disabled={syncBusy}
          data-nc-audio-sync
          onClick={() => void runSync()}
        >
          <AlignHorizontalJustifyCenter className="h-3 w-3" />
          {syncBusy ? 'Analyzing…' : 'Sync to clips'}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1.5 text-[11px]"
          disabled={ambBusy}
          data-nc-ambience-match
          onClick={() => void runAmbience()}
        >
          <Waves className="h-3 w-3" />
          {ambBusy ? 'Matching…' : 'Match room tone'}
        </Button>
      </div>

      {/* Day 22 — voice FX presets: robot / deep / chipmunk / radio / telephone */}
      <div className="space-y-1.5 rounded-lg border border-(--nc-line) bg-(--nc-panel-soft) p-2" data-nc-voice-presets>
        <div className="flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
          <Bot className="h-3 w-3 shrink-0" />
          Voice FX
          <span
            className="ml-auto rounded border border-(--nc-line) px-1 py-px text-[9px]"
            data-nc-voice-preset-active
          >
            {activeVoicePreset
              ? `On: ${VOICE_FX_PRESETS.find((p) => p.id === activeVoicePreset)?.name ?? activeVoicePreset}`
              : 'Off'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {VOICE_FX_PRESETS.map((p) => {
            const active = activeVoicePreset === p.id
            return (
              <button
                key={p.id}
                type="button"
                data-nc-voice-preset={p.id}
                aria-pressed={active}
                title={p.desc}
                onClick={() => applyVoicePreset(p.id)}
                className={cn(
                  'flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left transition',
                  active
                    ? 'border-emerald-400/70 bg-emerald-400/10 text-foreground'
                    : 'border-(--nc-line) bg-(--nc-panel) text-muted-foreground hover:border-emerald-400/50 hover:text-foreground'
                )}
              >
                <span className="text-sm leading-none" aria-hidden>
                  {p.emoji}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[11px] font-medium">{p.name}</span>
                  <span className="block truncate text-[9px] text-muted-foreground/70">{p.desc}</span>
                </span>
              </button>
            )
          })}
        </div>
        <p className="text-[9px] leading-snug text-muted-foreground/75">
          One tap replaces this clip&apos;s voice chain (one undo). Tap the active look again to clear it.
        </p>
      </div>

      {/* Day 21 — voice chain: extract → pitch / tempo / formant */}
      <div className="space-y-1.5 rounded-lg border border-(--nc-line) bg-(--nc-panel-soft) p-2" data-nc-voice-chain>
        <div className="flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
          <Mic2 className="h-3 w-3 shrink-0" />
          Voice Chain
          <span className="ml-auto flex gap-1" aria-label="Voice chain state">
            <span className="rounded border border-(--nc-line) px-1 py-px text-[9px]" data-nc-vc-pitch>Pitch {fmtSt(pitchVal)}</span>
            {clip.kind === 'audio' && (
              <span className="rounded border border-(--nc-line) px-1 py-px text-[9px]" data-nc-vc-tempo>Tempo {tempoVal.toFixed(2)}×</span>
            )}
            <span className="rounded border border-(--nc-line) px-1 py-px text-[9px]" data-nc-vc-formant>Formant {fmtSt(formantVal)}</span>
          </span>
        </div>

        {/* woven: extract the soundtrack, land straight on the chain (video clips) */}
        {clip.kind === 'video' && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 w-full gap-1.5 text-[11px]"
            data-nc-voice-extract-edit
            onClick={extractAndEditVoice}
          >
            <AudioLines className="h-3 w-3" />
            Extract &amp; edit voice
          </Button>
        )}

        {/* tempo — tape-style retiming with duration compensation (audio clips) */}
        {clip.kind === 'audio' && (
          <SliderRow
            label="Tempo"
            min={0.5}
            max={2}
            step={0.05}
            value={tempoVal}
            onChange={(v) =>
              updateClip(
                clip.id,
                { speed: v, duration: Math.max(0.1, (clip.duration * tempoVal) / v) },
                'tempo'
              )
            }
            format={(v) => `${v.toFixed(2)}×`}
          />
        )}

        {/* formant — vocal-tract resonance shift, pitch + tempo preserved */}
        <SliderRow
          label="Formant"
          min={-12}
          max={12}
          step={0.5}
          value={formantVal}
          onChange={(v) => patch({ formant: v }, 'formant')}
          format={fmtSt}
        />
        <p className="text-[9px] leading-snug text-muted-foreground/75">
          {clip.kind === 'video'
            ? 'Extract the soundtrack to edit it as its own clip, or shape this video’s live sound below. Formant moves the vocal-tract resonances — timbre changes while pitch &amp; tempo stay put.'
            : 'Formant moves the vocal-tract resonances — timbre changes while pitch &amp; tempo stay put. Tempo retimes with duration compensation.'}
        </p>
      </div>

      {/* presets */}
      <div className="flex flex-wrap gap-1.5">
        {AUDIO_FX_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => applyPreset(p.patch)}
            className="rounded-full border border-(--nc-line) bg-(--nc-panel) px-2.5 py-1 text-[10px] text-muted-foreground transition hover:border-emerald-400/50 hover:text-foreground"
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* pan */}
      <SliderRow
        label="Pan"
        min={-1}
        max={1}
        step={0.05}
        value={pan}
        onChange={(v) => patch({ pan: v })}
        format={(v) => (Math.abs(v) < 0.02 ? 'Center' : v < 0 ? `L ${Math.round(-v * 100)}` : `R ${Math.round(v * 100)}`)}
      />

      {/* 3-band EQ */}
      <SliderRow label="EQ Low" min={-24} max={24} step={1} value={fx.eqLow ?? 0} onChange={(v) => patch({ eqLow: v })} format={fmtDb} />
      <SliderRow label="EQ Mid" min={-24} max={24} step={1} value={fx.eqMid ?? 0} onChange={(v) => patch({ eqMid: v })} format={fmtDb} />
      <SliderRow label="EQ High" min={-24} max={24} step={1} value={fx.eqHigh ?? 0} onChange={(v) => patch({ eqHigh: v })} format={fmtDb} />

      {/* Day 23 — 10-band graphic EQ (ISO octave centers, ±12 dB) */}
      <Eq10Band eq10={fx.eq10} onChange={(g) => patch({ eq10: g }, 'eq10')} />

      {/* filters */}
      <SliderRow
        label="Cut Low"
        min={0}
        max={800}
        step={10}
        value={fx.highPass ?? 0}
        onChange={(v) => patch({ highPass: v })}
        format={(v) => (v > 20 ? fmtHz(v) : 'Off')}
      />
      <SliderRow
        label="Cut High"
        min={0}
        max={18000}
        step={100}
        value={fx.lowPass ?? 0}
        onChange={(v) => patch({ lowPass: v })}
        format={(v) => (v > 0 ? fmtHz(v) : 'Off')}
      />

      {/* compressor */}
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Comp</span>
        <span className="flex-1 text-[10px] text-muted-foreground/75">even out loud/quiet parts</span>
        <Switch checked={!!fx.compressor} onCheckedChange={(on) => patch({ compressor: on }, true)} aria-label="Compressor" />
      </div>
      {fx.compressor && (
        <SliderRow
          label="Amount"
          min={0}
          max={1}
          step={0.05}
          value={fx.compAmount ?? 0.5}
          onChange={(v) => patch({ compAmount: v })}
          format={fmtPct}
        />
      )}

      {/* Day 24 — restoration: noise gate + spectral de-noise */}
      <div className="space-y-1.5 rounded-lg border border-(--nc-line) bg-(--nc-panel-soft) p-2" data-nc-restoration>
        <div className="flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
          <VolumeX className="h-3 w-3 shrink-0" />
          Restoration
        </div>
        <div className="flex items-center gap-2">
          <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Gate</span>
          <span className="flex-1 text-[10px] text-muted-foreground/75">mute hiss &amp; room tone between words</span>
          <Switch
            checked={!!fx.gate}
            onCheckedChange={(on) => patch({ gate: on }, true)}
            aria-label="Noise gate"
            data-nc-gate-switch
          />
        </div>
        {fx.gate && (
          <>
            <SliderRow
              label="Thresh"
              min={-80}
              max={-1}
              step={1}
              value={fx.gateThreshold ?? -45}
              onChange={(v) => patch({ gateThreshold: v }, 'gate')}
              format={(v) => `${v} dB`}
            />
            <SliderRow
              label="Release"
              min={20}
              max={1500}
              step={10}
              value={fx.gateRelease ?? 220}
              onChange={(v) => patch({ gateRelease: v }, 'gate')}
              format={(v) => `${v} ms`}
            />
          </>
        )}
        <SliderRow
          label="De-noise"
          min={0}
          max={1}
          step={0.05}
          value={fx.denoise ?? 0}
          onChange={(v) => patch({ denoise: v }, 'denoise')}
          format={(v) => (v < 0.005 ? 'Off' : fmtPct(v))}
        />
        <p className="text-[9px] leading-snug text-muted-foreground/75">
          Gate is an envelope follower; de-noise auto-learns the noise floor and subtracts it
          spectrally. Both run live and in exports.
        </p>
      </div>

      {/* granular pitch — tempo-preserving (preview + export) */}
      <SliderRow
        label="Pitch"
        min={-12}
        max={12}
        step={1}
        value={fx.pitch ?? 0}
        onChange={(v) => patch({ pitch: v }, 'pitch')}
        format={(v) => (v === 0 ? 'Off' : `${v > 0 ? '+' : ''}${v} st`)}
      />
      {(fx.pitch ?? 0) !== 0 && (
        <>
          <SliderRow
            label="Pitch Mix"
            min={0}
            max={1}
            step={0.05}
            value={fx.pitchMix ?? 1}
            onChange={(v) => patch({ pitchMix: v }, 'pitch-mix')}
            format={fmtPct}
          />
          <p className="text-[9px] leading-snug text-muted-foreground/75">
            Granular shift — tempo stays put. Blend below 100% for parallel-harmony layers.
          </p>
        </>
      )}

      {/* reverb */}
      <SliderRow
        label="Reverb"
        min={0}
        max={1}
        step={0.05}
        value={fx.reverbMix ?? 0}
        onChange={(v) => patch({ reverbMix: v })}
        format={fmtPct}
      />
      {(fx.reverbMix ?? 0) > 0.001 && (
        <>
          <SliderRow
            label="Room"
            min={0.2}
            max={1}
            step={0.05}
            value={fx.reverbSize ?? 0.6}
            onChange={(v) => patch({ reverbSize: v })}
            format={(v) => (v < 0.4 ? 'Room' : v < 0.7 ? 'Hall' : 'Stadium')}
          />
          <SliderRow
            label="Pre-dly"
            min={0}
            max={0.25}
            step={0.005}
            value={fx.reverbPredelay ?? 0}
            onChange={(v) => patch({ reverbPredelay: v }, 'reverb-predelay')}
            format={(v) => `${Math.round(v * 1000)} ms`}
          />
          <SliderRow
            label="Damp"
            min={0}
            max={1}
            step={0.05}
            value={fx.reverbDamp ?? 0}
            onChange={(v) => patch({ reverbDamp: v }, 'reverb-damp')}
            format={fmtPct}
          />
          {/* Post-v1.1.0 — IR library: 8 space models (early reflections + tone) */}
          <SelectRow
            label="Space"
            value={fx.reverbIR ?? 'default'}
            onChange={(v) => patch({ reverbIR: v === 'default' ? undefined : v }, true)}
          >
            <SelectItem value="default" className="text-[11px]">Default tail</SelectItem>
            {REVERB_SPACES.map((s) => (
              <SelectItem key={s.id} value={s.id} className="text-[11px]">
                {s.name}
              </SelectItem>
            ))}
          </SelectRow>
        </>
      )}

      {/* Post-v1.1.0 — binaural spatializer (HRTF over any stereo output) */}
      <div className="space-y-1.5 rounded-lg border border-(--nc-line) bg-(--nc-panel-soft) p-2" data-nc-spatial>
        <div className="flex items-center gap-2">
          <span className="w-14 shrink-0 text-[11px] text-muted-foreground">3D Space</span>
          <span className="flex-1 text-[10px] text-muted-foreground/75">HRTF binaural placement</span>
          <Switch
            checked={!!fx.spatial}
            onCheckedChange={(on) => patch({ spatial: on }, true)}
            aria-label="Binaural spatializer"
            data-nc-spatial-switch
          />
        </div>
        {!!fx.spatial && (
          <>
            <SliderRow label="Left/Right" min={-1} max={1} step={0.05} value={fx.spatialX ?? 0} onChange={(v) => patch({ spatialX: v }, 'spatial')} format={(v) => (Math.abs(v) < 0.03 ? 'Center' : v < 0 ? `L ${Math.round(-v * 100)}` : `R ${Math.round(v * 100)}`)} />
            <SliderRow label="Height" min={-1} max={1} step={0.05} value={fx.spatialY ?? 0} onChange={(v) => patch({ spatialY: v }, 'spatial')} format={(v) => (Math.abs(v) < 0.03 ? 'Ear level' : v < 0 ? 'Below' : 'Above')} />
            <SliderRow label="Distance" min={0} max={1} step={0.05} value={fx.spatialDist ?? 0.4} onChange={(v) => patch({ spatialDist: v }, 'spatial')} format={(v) => `${(0.5 + 7.5 * v).toFixed(1)} m`} />
            <p className="text-[9px] leading-snug text-muted-foreground/75">
              Binaural HRTF — headphones sell the illusion best; stereo speakers still get the placement.
            </p>
          </>
        )}
      </div>

      {/* delay */}
      <SliderRow
        label="Echo"
        min={0}
        max={1}
        step={0.05}
        value={fx.delayMix ?? 0}
        onChange={(v) => patch({ delayMix: v })}
        format={fmtPct}
      />
      {(fx.delayMix ?? 0) > 0.001 && (
        <>
          <SliderRow label="Time" min={0.05} max={0.9} step={0.01} value={fx.delayTime ?? 0.25} onChange={(v) => patch({ delayTime: v })} format={fmtSec} />
          <SliderRow label="Repeat" min={0} max={0.85} step={0.05} value={fx.delayFeedback ?? 0.3} onChange={(v) => patch({ delayFeedback: v })} format={fmtPct} />
          <div className="flex items-center gap-2" data-nc-pingpong-row>
            <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Ping-Pong</span>
            <span className="flex-1 text-[10px] text-muted-foreground/75">repeats alternate L/R</span>
            <Switch
              checked={!!fx.delayPingPong}
              onCheckedChange={(on) => patch({ delayPingPong: on }, true)}
              aria-label="Ping-pong echo"
              data-nc-pingpong-switch
            />
          </div>
          <div className="flex items-center gap-2" data-nc-analog-row>
            <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Tape</span>
            <span className="flex-1 text-[10px] text-muted-foreground/75">analog wow + saturation</span>
            <Switch
              checked={!!fx.analogDelay}
              onCheckedChange={(on) => patch({ analogDelay: on }, true)}
              aria-label="Analog tape delay"
              data-nc-analog-switch
            />
          </div>
          {!!fx.analogDelay && !!fx.delayPingPong && (
            <p className="text-[9px] leading-snug text-muted-foreground/75">
              Ping-pong keeps its digital repeats — tape analog mode owns the mono echo only.
            </p>
          )}
        </>
      )}

      {/* Post-v1.1.0 — dynamics & repair batch: limiter, multiband, de-esser,
          de-hummer, notch, expander, de-reverb */}
      <div className="space-y-1.5 rounded-lg border border-(--nc-line) bg-(--nc-panel-soft) p-2" data-nc-dynamics>
        <div className="flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
          <Gauge className="h-3 w-3 shrink-0" />
          Dynamics &amp; Repair
        </div>
        <SliderRow
          label="Limit"
          min={-24}
          max={-0.5}
          step={0.5}
          value={fx.limiter && fx.limiter < -0.4 ? fx.limiter : -0.5}
          onChange={(v) => patch({ limiter: v }, 'limiter')}
          format={(v) => (v <= -0.5 && !fx.limiter ? 'Off' : `${v.toFixed(1)} dB ceiling`)}
        />
        <SliderRow
          label="Hard Limit"
          min={-24}
          max={-0.5}
          step={0.5}
          value={fx.hardLimit && fx.hardLimit < -0.4 ? fx.hardLimit : -0.5}
          onChange={(v) => patch({ hardLimit: v }, 'hard-limit')}
          format={(v) => (v <= -0.5 && !fx.hardLimit ? 'Off' : `${v.toFixed(1)} dB clamp`)}
        />
        <div className="flex items-center gap-2">
          <span className="w-14 shrink-0 text-[11px] text-muted-foreground">3-Band</span>
          <span className="flex-1 text-[10px] text-muted-foreground/75">compress lows · mids · highs</span>
          <Switch
            checked={!!fx.mbComp}
            onCheckedChange={(on) => patch({ mbComp: on }, true)}
            aria-label="Multiband compressor"
            data-nc-mb-switch
          />
        </div>
        {!!fx.mbComp && (
          <SliderRow
            label="MB Amount"
            min={0}
            max={1}
            step={0.05}
            value={fx.mbAmount ?? 0.5}
            onChange={(v) => patch({ mbAmount: v }, 'mb')}
            format={fmtPct}
          />
        )}
        <SliderRow
          label="De-esser"
          min={0}
          max={1}
          step={0.05}
          value={fx.deEss ?? 0}
          onChange={(v) => patch({ deEss: v }, 'de-ess')}
          format={(v) => (v < 0.005 ? 'Off' : fmtPct(v))}
        />
        <div className="flex items-center gap-1.5" data-nc-dehum-row>
          <span className="w-14 shrink-0 text-[11px] text-muted-foreground">De-Hum</span>
          <div className="flex flex-1 gap-1">
            {([0, 50, 60] as const).map((m) => (
              <button
                key={m}
                type="button"
                data-nc-dehum={m}
                aria-pressed={(fx.deHum ?? 0) === m}
                onClick={() => patch({ deHum: m }, true)}
                className={cn(
                  'flex-1 rounded-md border px-1 py-1 text-[10px] font-semibold transition-colors',
                  (fx.deHum ?? 0) === m
                    ? 'border-white/30 bg-white/10 text-foreground'
                    : 'border-transparent text-muted-foreground hover:bg-white/5'
                )}
              >
                {m === 0 ? 'Off' : `${m} Hz`}
              </button>
            ))}
          </div>
        </div>
        <SliderRow
          label="Notch"
          min={0}
          max={12000}
          step={10}
          value={fx.notchFreq ?? 0}
          onChange={(v) => patch({ notchFreq: v }, 'notch')}
          format={(v) => (v > 20 ? fmtHz(v) : 'Off')}
        />
        {(fx.notchFreq ?? 0) > 20 && (
          <SliderRow
            label="Notch Q"
            min={1}
            max={30}
            step={1}
            value={fx.notchQ ?? 12}
            onChange={(v) => patch({ notchQ: v }, 'notch-q')}
            format={(v) => `Q ${v}`}
          />
        )}
        <SliderRow
          label="Expand"
          min={0}
          max={1}
          step={0.05}
          value={fx.expander ?? 0}
          onChange={(v) => patch({ expander: v }, 'expander')}
          format={(v) => (v < 0.005 ? 'Off' : fmtPct(v))}
        />
        <SliderRow
          label="De-Reverb"
          min={0}
          max={1}
          step={0.05}
          value={fx.deReverb ?? 0}
          onChange={(v) => patch({ deReverb: v }, 'de-reverb')}
          format={(v) => (v < 0.005 ? 'Off' : fmtPct(v))}
        />
        <p className="text-[9px] leading-snug text-muted-foreground/75">
          Limit = tanh soft-knee brickwall · Hard Limit = sample clamp · De-esser splits at 5.4 kHz · De-Hum notches the mains fundamental + 5 harmonics · De-Reverb ducks echo tails (not a blind dereverb).
        </p>
      </div>

      {/* modulation */}
      <SelectRow
        label="Modulate"
        value={fx.modKind ?? 'none'}
        onChange={(v) => patch({ modKind: v as ClipAudioFx['modKind'] }, true)}
      >
        <SelectItem value="none" className="text-[11px]">None</SelectItem>
        <SelectItem value="chorus" className="text-[11px]">Chorus — thicker</SelectItem>
        <SelectItem value="flanger" className="text-[11px]">Flanger — jet sweep</SelectItem>
        <SelectItem value="phaser" className="text-[11px]">Phaser — swoosh</SelectItem>
        <SelectItem value="ringmod" className="text-[11px]">Ring Mod — robot</SelectItem>
      </SelectRow>
      {fx.modKind && fx.modKind !== 'none' && (
        <SliderRow
          label="Depth"
          min={0}
          max={1}
          step={0.05}
          value={fx.modAmount ?? 0.5}
          onChange={(v) => patch({ modAmount: v })}
          format={fmtPct}
        />
      )}
    </Section>
  )
}

/* ================================================================ shape mask (Day 16) */

const DEFAULT_MASK: ClipMask = { shape: 'rect', x: 0, y: 0, w: 0.6, h: 0.6 }

/** UX60 Phase 7 — keyframe-at-playhead tolerance (half a frame at 30fps) */
const KF_EPS = 0.5 / 30 + 0.001

/**
 * Day 16 — shape mask: cut the clip's draw to a rect or ellipse in canvas
 * space. Position/size sliders, invert toggle, and keyframe diamonds for
 * maskX / maskY / maskScale (the diamonds reuse the shared keyframe engine,
 * so the Animation curve editor picks the tracks up automatically).
 */
function MaskSection({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  // UX60 Phase 7 (Days 53–54) — keyframe-at-playhead is a BOOLEAN selector:
  // this section re-renders only when a keyframe lands on / leaves the
  // playhead, not on every frame of playback (kfAt below does the exact
  // per-property lookup behind the boolean).
  const hasKfAtPlayhead = useEditor((s) =>
    (clip.keyframes ?? []).some((k) => Math.abs(k.time - s.currentTime) <= KF_EPS),
  )
  const addKeyframeAtPlayhead = useEditor((s) => s.addKeyframeAtPlayhead)
  const removeKeyframe = useEditor((s) => s.removeKeyframe)
  const [open, setOpen] = useState(false)
  const mask = clip.mask ?? null

  const patch = (p: Partial<ClipMask>, history: boolean | string = 'mask') =>
    updateClip(clip.id, { mask: { ...DEFAULT_MASK, ...mask, ...p } }, history)

  const kfAt = (prop: KeyframeProperty) => {
    if (!hasKfAtPlayhead) return undefined
    const t = useEditor.getState().currentTime
    return (clip.keyframes ?? []).find((k) => k.property === prop && Math.abs(k.time - t) <= KF_EPS)
  }
  const anyKeys = (prop: KeyframeProperty) => (clip.keyframes ?? []).some((k) => k.property === prop)
  const toggleKf = (prop: KeyframeProperty, label: string) => {
    const existing = kfAt(prop)
    if (existing) {
      removeKeyframe(clip.id, existing.id)
      toast(`Mask keyframe removed`)
    } else {
      addKeyframeAtPlayhead(clip.id, prop)
      toast.success(`Keyframed ${label} at playhead`)
    }
  }
  const kfDiamond = (prop: KeyframeProperty, label: string) => {
    const kf = kfAt(prop)
    const any = anyKeys(prop)
    return (
      <button
        type="button"
        title={kf ? 'Remove mask keyframe at playhead' : any ? 'Add mask keyframe at playhead' : 'Keyframe this mask property at the playhead'}
        aria-label={kf ? `Remove ${prop} keyframe at playhead` : `Add ${prop} keyframe at playhead`}
        aria-pressed={!!kf}
        data-nc-mask-kf={prop}
        onClick={() => toggleKf(prop, label)}
        className={cn(
          'shrink-0 rounded p-0.5 transition-colors',
          kf ? 'text-amber-400' : any ? 'text-muted-foreground/70 hover:text-foreground' : 'text-muted-foreground/65 hover:text-foreground',
        )}
      >
        <Diamond className={cn('size-3', kf && 'fill-current')} />
      </button>
    )
  }

  if (!mask) {
    return (
      <Section title="Shape Mask" icon={SquareDashed}>
        <div className="flex gap-1.5">
          {(['rect', 'ellipse'] as const).map((shape) => (
            <button
              key={shape}
              type="button"
              data-nc-mask-shape={shape}
              onClick={() => updateClip(clip.id, { mask: { ...DEFAULT_MASK, shape } }, true)}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-(--nc-line) py-1.5 text-[10px] font-medium capitalize text-muted-foreground transition-colors hover:border-white/30 hover:text-foreground"
            >
              {shape === 'rect' ? <Square className="size-3" /> : <Circle className="size-3" />}
              {shape}
            </button>
          ))}
        </div>
        <p className="text-[10px] leading-snug text-muted-foreground/75">
          Reveal only part of this clip through a rect or ellipse — keyframable position and scale.
        </p>
      </Section>
    )
  }

  return (
    <CollapsibleSection
      title="Shape Mask"
      icon={SquareDashed}
      open={open}
      onOpenChange={setOpen}
      onReset={() => updateClip(clip.id, { mask: null }, true)}
      hint="The mask lives in canvas space: X/Y offset from center, W/H as fractions of the frame, scale multiplies the size."
    >
      <div className="flex gap-1.5">
        {(['rect', 'ellipse'] as const).map((shape) => (
          <button
            key={shape}
            type="button"
            data-nc-mask-shape={shape}
            aria-pressed={mask.shape === shape}
            onClick={() => patch({ shape }, true)}
            className={cn(
              'flex flex-1 items-center justify-center gap-1.5 rounded-md border py-1.5 text-[10px] font-medium capitalize transition-colors',
              mask.shape === shape ? 'border-fuchsia-400/60 bg-fuchsia-500/10 text-foreground' : 'border-(--nc-line) text-muted-foreground hover:border-white/30 hover:text-foreground',
            )}
          >
            {shape === 'rect' ? <Square className="size-3" /> : <Circle className="size-3" />}
            {shape}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-1">
        <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Pos X</span>
        {kfDiamond('maskX', 'Mask X')}
        <Slider
          value={[mask.x]}
          min={-1}
          max={1}
          step={0.01}
          onValueChange={([v]) => patch({ x: v }, 'mask-x')}
          className="flex-1"
          aria-label="Mask position X"
        />
        <span className="w-9 shrink-0 text-right text-[10px] tabular-nums text-muted-foreground">{mask.x.toFixed(2)}</span>
      </div>
      <div className="flex items-center gap-1">
        <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Pos Y</span>
        {kfDiamond('maskY', 'Mask Y')}
        <Slider
          value={[mask.y]}
          min={-1}
          max={1}
          step={0.01}
          onValueChange={([v]) => patch({ y: v }, 'mask-y')}
          className="flex-1"
          aria-label="Mask position Y"
        />
        <span className="w-9 shrink-0 text-right text-[10px] tabular-nums text-muted-foreground">{mask.y.toFixed(2)}</span>
      </div>
      <SliderRow label="Width" min={0.05} max={1.5} step={0.01} value={mask.w} onChange={(v) => patch({ w: v }, 'mask-w')} format={fmtPct} />
      <SliderRow label="Height" min={0.05} max={1.5} step={0.01} value={mask.h} onChange={(v) => patch({ h: v }, 'mask-h')} format={fmtPct} />
      <div className="flex items-center gap-1">
        <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Scale</span>
        {kfDiamond('maskScale', 'Mask Scale')}
        <Slider
          value={[1]}
          min={0.1}
          max={4}
          step={0.01}
          onValueChange={([v]) => {
            // scale is derived live: apply it to w/h directly so it stays
            // editable after (the diamond keys drive the animated multiply)
            patch({ w: clamp(DEFAULT_MASK.w * v, 0.05, 1.5), h: clamp(DEFAULT_MASK.h * v, 0.05, 1.5) }, 'mask-scale')
          }}
          className="flex-1"
          aria-label="Mask size scale"
        />
      </div>
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Invert</span>
        <span className="flex-1 text-[10px] text-muted-foreground/70">show outside the shape</span>
        <Switch checked={!!mask.invert} onCheckedChange={(on) => patch({ invert: on }, true)} />
      </div>
      <p className="text-[10px] leading-snug text-muted-foreground/75">
        Keyframed Mask X/Y/Scale tracks appear in Animation → curve editor too.
      </p>
    </CollapsibleSection>
  )
}

function CropSection({ clip }: { clip: Clip }) {
  const project = useEditor((s) => s.project)
  const media = useEditor((s) => s.media)
  const updateClip = useEditor((s) => s.updateClip)
  const asset = media.find((m) => m.id === clip.mediaId)

  const crop = clip.crop ?? { x: 0, y: 0, width: 1, height: 1 }
  const insetL = clamp(crop.x, 0, CROP_MAX)
  const insetT = clamp(crop.y, 0, CROP_MAX)
  const insetR = clamp(1 - (crop.x + crop.width), 0, CROP_MAX)
  const insetB = clamp(1 - (crop.y + crop.height), 0, CROP_MAX)
  const hasCrop = !!clip.crop

  const setInsets = (next: { l: number; r: number; t: number; b: number }) => {
    const l = clamp(next.l, 0, CROP_MAX)
    const r = clamp(next.r, 0, Math.min(CROP_MAX, 0.9 - l))
    const t = clamp(next.t, 0, CROP_MAX)
    const b = clamp(next.b, 0, Math.min(CROP_MAX, 0.9 - t))
    updateClip(clip.id, { crop: { x: r3(l), y: r3(t), width: r3(1 - l - r), height: r3(1 - t - b) } }, 'crop')
  }

  const applyRatio = (rw: number, rh: number) => {
    const srcW = asset?.width || project.canvasWidth
    const srcH = asset?.height || project.canvasHeight
    const srcRatio = srcW / srcH
    const target = rw / rh
    let w = 1
    let h = 1
    if (srcRatio > target) w = target / srcRatio
    else h = srcRatio / target
    updateClip(clip.id, { crop: { x: r3((1 - w) / 2), y: r3((1 - h) / 2), width: r3(w), height: r3(h) } }, true)
  }

  return (
    <Section title="Crop" icon={Crop} onReset={hasCrop ? () => updateClip(clip.id, { crop: null }, true) : undefined}>
      <p className="text-[10px] leading-snug text-muted-foreground/75">
        Trim frame edges without moving the picture. Presets crop to a centered aspect ratio.
      </p>
      <SliderRow
        label="Left"
        min={0}
        max={CROP_MAX}
        step={0.01}
        value={insetL}
        onChange={(v) => setInsets({ l: v, r: insetR, t: insetT, b: insetB })}
        format={fmtPct}
      />
      <SliderRow
        label="Right"
        min={0}
        max={CROP_MAX}
        step={0.01}
        value={insetR}
        onChange={(v) => setInsets({ l: insetL, r: v, t: insetT, b: insetB })}
        format={fmtPct}
      />
      <SliderRow
        label="Top"
        min={0}
        max={CROP_MAX}
        step={0.01}
        value={insetT}
        onChange={(v) => setInsets({ l: insetL, r: insetR, t: v, b: insetB })}
        format={fmtPct}
      />
      <SliderRow
        label="Bottom"
        min={0}
        max={CROP_MAX}
        step={0.01}
        value={insetB}
        onChange={(v) => setInsets({ l: insetL, r: insetR, t: insetT, b: v })}
        format={fmtPct}
      />
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        <Button variant="outline" size="sm" className="h-6 px-2 text-[10px]" onClick={() => applyRatio(project.canvasWidth, project.canvasHeight)}>
          Fill frame
        </Button>
        <Button variant="outline" size="sm" className="h-6 px-2 text-[10px]" onClick={() => applyRatio(1, 1)}>
          1:1
        </Button>
        <Button variant="outline" size="sm" className="h-6 px-2 text-[10px]" onClick={() => applyRatio(4, 5)}>
          4:5
        </Button>
        <Button variant="outline" size="sm" className="h-6 px-2 text-[10px]" onClick={() => applyRatio(9, 16)}>
          9:16
        </Button>
        <Button variant="outline" size="sm" className="h-6 px-2 text-[10px]" onClick={() => applyRatio(16, 9)}>
          16:9
        </Button>
      </div>
      <AutoReframeBlock clip={clip} srcRatio={(asset?.width || project.canvasWidth) / (asset?.height || project.canvasHeight)} />
    </Section>
  )
}

/**
 * Day 35 — Auto Reframe: subject-aware crop. Samples 5 frames across the clip
 * through the REAL preview engine (seek + sampleFrame), finds the edge-energy
 * centroid per frame, averages them for temporal stability and positions the
 * largest window of the target aspect around it — one undoable updateClip.
 */
function AutoReframeBlock({ clip, srcRatio }: { clip: Clip; srcRatio: number }) {
  const updateClip = useEditor((s) => s.updateClip)
  const [reframing, setReframing] = useState(false)
  const [receipt, setReceipt] = useState<string | null>(null)

  const runReframe = useCallback(
    async (aspect: number, label: string) => {
      if (reframing) return
      const engine = (
        window as unknown as { __ncEngineInstance?: { seekTo: (t: number) => void; sampleFrame: (n: number) => Uint8ClampedArray | null } }
      ).__ncEngineInstance
      if (!engine) {
        setReceipt('Preview engine not ready — try again in a moment')
        return
      }
      setReframing(true)
      setReceipt(null)
      try {
        const st = useEditor.getState()
        const savedTime = st.currentTime
        // sample 5 frames spread across the clip body (temporal stability)
        const samples: ReturnType<typeof gridEnergyCentroid>[] = []
        for (let i = 0; i < 5; i++) {
          const t = round2(clip.start + (clip.duration * (i + 0.5)) / 5)
          engine.seekTo(Math.min(t, clip.start + clip.duration - 0.05))
          await new Promise((r) => setTimeout(r, 140)) // settle async video seeks
          const px = engine.sampleFrame(96)
          if (px && px.length >= 64) {
            const side = Math.round(Math.sqrt(px.length / 4))
            samples.push(gridEnergyCentroid(px, side, side))
          }
        }
        engine.seekTo(savedTime)
        if (samples.length < 2) {
          setReceipt('Could not read frames — select a video or image clip')
          return
        }
        const centroid = averageCentroids(samples)
        const crop = subjectCropRect(centroid, srcRatio, aspect)
        updateClip(clip.id, { crop }, true)
        setReceipt(
          `${label} reframe — subject energy centered at ${(centroid.cx * 100).toFixed(0)}%·${(centroid.cy * 100).toFixed(0)}% (edge-energy detection, ${(centroid.energy * 100).toFixed(0)}% contrast)`
        )
      } finally {
        setReframing(false)
      }
    },
    [reframing, clip.id, clip.start, clip.duration, srcRatio, updateClip]
  )

  return (
    <div className="space-y-1.5 rounded-lg border border-(--nc-line) bg-(--nc-scrim) p-2" data-nc-reframe>
      <div className="flex items-center gap-1.5">
        <ScanFace className="size-3 text-fuchsia-300" aria-hidden />
        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Auto Reframe</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          variant="outline"
          size="sm"
          disabled={reframing}
          data-nc-reframe-go="9:16"
          onClick={() => void runReframe(9 / 16, '9:16')}
          className="h-6 px-2 text-[10px]"
        >
          {reframing ? 'Sampling…' : 'Subject → 9:16'}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={reframing}
          data-nc-reframe-go="1:1"
          onClick={() => void runReframe(1, '1:1')}
          className="h-6 px-2 text-[10px]"
        >
          Subject → 1:1
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={reframing}
          data-nc-reframe-go="4:5"
          onClick={() => void runReframe(4 / 5, '4:5')}
          className="h-6 px-2 text-[10px]"
        >
          Subject → 4:5
        </Button>
      </div>
      {receipt && (
        <p className="text-[9.5px] leading-snug text-muted-foreground" data-nc-reframe-receipt>
          {receipt}
        </p>
      )}
      <p className="text-[9.5px] leading-snug text-muted-foreground/75">
        Samples 5 frames across the clip and centers the crop on the edge-energy subject — fully editable sliders
        above.
      </p>
    </div>
  )
}

/* ================================================================ single clip editor */

/** Inspector for compound (nested) clips — enter / ungroup, contents list */
function NestedClipPanel({ clip }: { clip: Clip }) {
  const children = clip.nested?.children ?? []
  const span = children.reduce((m, c) => Math.max(m, c.start + c.duration), 0)

  return (
    <section
      data-nc-compound-panel
      className="space-y-3 rounded-xl border border-violet-400/30 bg-violet-950/20 p-3"
    >
      <div className="flex items-center gap-1.5">
        <Layers className="h-[13px] w-[13px] text-violet-300" />
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-violet-200/80">Compound clip</h3>
        <span className="ml-auto rounded-full bg-violet-400/20 px-1.5 text-[9px] font-semibold leading-[14px] text-violet-200">
          ⧉ {children.length}
        </span>
      </div>

      <div className="space-y-1.5 text-[11px] text-muted-foreground">
        <div className="flex justify-between gap-2">
          <span>Duration</span>
          <span className="font-mono text-foreground">{formatTimecode(clip.duration, 30)}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span>Start</span>
          <span className="font-mono text-foreground">{formatTimecode(clip.start, 30)}</span>
        </div>
      </div>

      <div>
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">Contents</p>
        <ul className="max-h-40 space-y-1 overflow-y-auto pr-1">
          {children.map((c) => (
            <li key={c.id} className="flex items-center gap-1.5 rounded-md bg-(--nc-panel) px-2 py-1 text-[11px]">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: c.color }} />
              <span className="min-w-0 flex-1 truncate text-foreground/90">{c.name}</span>
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{c.duration.toFixed(2)}s</span>
            </li>
          ))}
          {children.length === 0 && <li className="px-2 py-1 text-[11px] text-muted-foreground">Empty compound</li>}
        </ul>
      </div>

      <div className="flex gap-2">
        <Button
          size="sm"
          data-nc-open-compound
          className="h-8 flex-1 gap-1.5 bg-violet-600 text-[11px] hover:bg-violet-500"
          onClick={() => {
            if (useEditor.getState().enterNestedClip(clip.id)) {
              toast.success(`Entered ${clip.name} — edits apply to its contents`)
            } else {
              toast('Exit the current compound first')
            }
          }}
        >
          <Layers className="size-3.5" />
          Open compound
        </Button>
        <Button
          size="sm"
          variant="outline"
          data-nc-ungroup
          className="h-8 flex-1 gap-1.5 text-[11px]"
          onClick={() => {
            if (useEditor.getState().ungroupSelectedClip()) toast.success('Compound dissolved back to clips')
          }}
        >
          <X className="size-3.5" />
          Ungroup
        </Button>
      </div>

      <p className="text-[10px] leading-snug text-muted-foreground/75">
        A compound is one timeline block that plays its {children.length} clip{children.length === 1 ? '' : 's'} ({span.toFixed(2)}s of content).
        Transform, filters and FX are applied inside — open the compound to edit them.
      </p>
    </section>
  )
}

/**
 * Day 11 — Adjustment layer inspector: the FX carrier's own controls.
 * Filters / grade / LUT set here apply to every visible clip BELOW the
 * adjustment's track while its time range is active (documented scope).
 */
function AdjustmentPanel({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const patchFilter = (key: keyof Filters, v: number) => updateClip(clip.id, { filters: { [key]: v } }, `adj-${key}`)
  const isDefault =
    clip.filters.brightness === 1 &&
    clip.filters.contrast === 1 &&
    clip.filters.saturation === 1 &&
    clip.filters.hue === 0 &&
    clip.filters.blur === 0 &&
    clip.filters.sepia === 0 &&
    clip.filters.grayscale === 0 &&
    clip.filters.invert === 0 &&
    (() => {
      const g = clip.colorGrade ?? DEFAULT_COLOR_GRADE
      return g.temperature === 0 && g.tint === 0 && g.shadows === 0 && g.highlights === 0 && g.vibrance === 1
    })()
  return (
    <>
      <Section
        title="Adjustment Layer"
        icon={SlidersHorizontal}
        sectionId="adjustment"
        onReset={
          isDefault
            ? undefined
            : () =>
                updateClip(
                  clip.id,
                  { filters: { ...DEFAULT_FILTERS }, colorGrade: { ...DEFAULT_COLOR_GRADE }, lutId: null },
                  true,
                )
        }
      >
        <p className="text-[10px] leading-snug text-amber-300/80">
          Every effect below is applied to ALL clips under this layer while it is active — grade once, affect the whole
          range.
        </p>
        <SliderRow
          label="Brightness"
          min={0}
          max={2}
          step={0.01}
          value={clip.filters.brightness}
          onChange={(v) => patchFilter('brightness', v)}
          format={fmtX}
        />
        <SliderRow
          label="Contrast"
          min={0}
          max={2}
          step={0.01}
          value={clip.filters.contrast}
          onChange={(v) => patchFilter('contrast', v)}
          format={fmtX}
        />
        <SliderRow
          label="Saturation"
          min={0}
          max={2}
          step={0.01}
          value={clip.filters.saturation}
          onChange={(v) => patchFilter('saturation', v)}
          format={fmtX}
        />
        <SliderRow
          label="Hue"
          min={-180}
          max={180}
          step={1}
          value={clip.filters.hue}
          onChange={(v) => patchFilter('hue', v)}
          format={fmtDeg}
        />
        <SliderRow
          label="Blur"
          min={0}
          max={20}
          step={0.1}
          value={clip.filters.blur}
          onChange={(v) => patchFilter('blur', v)}
          format={fmtPx}
        />
      </Section>
      <GradeSection clip={clip} />
      <CurvesSection clip={clip} />
      <WheelsSection clip={clip} />
      <SecondarySection clip={clip} />
      <LutSection clip={clip} />
      <ScopesSection />
      <Section title="Duration" icon={Timer}>
        <SliderRow
          label="Length"
          min={0.5}
          max={30}
          step={0.1}
          value={clip.duration}
          onChange={(v) => updateClip(clip.id, { duration: v }, 'adj-dur')}
          format={fmtSec}
        />
      </Section>
      <ClipActionsRow clipId={clip.id} />
    </>
  )
}

/**
 * Day 29 — per-clip normalize block. Reads the asset's true-peak analysis
 * (computed at import over EVERY sample, not a bucket estimate) and shows the
 * gain it will apply to reach −1 dBFS; the same math drives the live engine
 * and the offline mixdown.
 */
function NormalizeBlock({ clip }: { clip: Clip }) {
  const media = useEditor((s) => s.media)
  const updateClip = useEditor((s) => s.updateClip)
  const asset = clip.mediaId ? media.find((m) => m.id === clip.mediaId) : undefined
  const peak = asset?.peakLevel ?? 0
  const analyzed = peak > 0.001
  // the readout always shows the PROSPECTIVE gain (what enabling would apply),
  // so "0.0 dB" only ever means "already at target"
  const gain = normalizeGainFor(true, asset)
  const peakDb = analyzed ? levelToDbfs(peak).toFixed(1) : null
  const gainDb = analyzed ? 20 * Math.log10(gain) : 0

  return (
    <div className="space-y-1 rounded-lg border border-(--nc-line) bg-(--nc-panel-soft) p-2" data-nc-normalize-block>
      <div className="flex items-center gap-2">
        <span className="flex flex-1 items-center gap-1.5 text-[11px] text-muted-foreground">
          <Activity className="h-3 w-3" />
          Normalize loudness
        </span>
        <Switch
          checked={clip.normalize ?? false}
          onCheckedChange={(on) => updateClip(clip.id, { normalize: on }, true)}
          aria-label="Normalize clip loudness"
          data-nc-normalize-switch
        />
      </div>
      <p className="text-[10px] leading-snug text-muted-foreground/75" data-nc-normalize-readout>
        {analyzed
          ? `True peak ${peakDb} dBFS → ${gainDb > 0.05 ? `+${gainDb.toFixed(1)} dB` : gainDb < -0.05 ? `${gainDb.toFixed(1)} dB` : '0.0 dB'} gain targets −1 dBFS (capped +12 dB) in preview and exports.`
          : 'Peak analysis unavailable for this asset (older import) — re-import the file to enable.'}
      </p>
    </div>
  )
}

function SingleClipEditor({ clip }: { clip: Clip }) {
  const project = useEditor((s) => s.project)
  const media = useEditor((s) => s.media)
  const updateClip = useEditor((s) => s.updateClip)
  const replaceClipMedia = useEditor((s) => s.replaceClipMedia)
  const insertFreezeFrame = useEditor((s) => s.insertFreezeFrame)
  const extractAudioFromVideo = useEditor((s) => s.extractAudioFromVideo)
  // POST-5 — duration tool (exact duration + automatic retime)
  const setClipDurationExact = useEditor((s) => s.setClipDurationExact)
  // UX60 Phase 7 (Days 53–54) — keyframe-at-playhead is a BOOLEAN selector:
  // this whole editor re-renders only when a keyframe lands on / leaves the
  // playhead, not on every frame of playback (kfAt does the exact per-
  // property lookup behind the boolean).
  const hasKfAtPlayhead = useEditor((s) => {
    const eps = 0.5 / (s.project.fps || 30) + 0.001
    return (clip.keyframes ?? []).some((k) => Math.abs(k.time - s.currentTime) <= eps)
  })
  const addKeyframeAtPlayhead = useEditor((s) => s.addKeyframeAtPlayhead)
  const removeKeyframe = useEditor((s) => s.removeKeyframe)
  const beatMarkers = useEditor((s) => s.beatMarkers)
  const [beatDetecting, setBeatDetecting] = useState(false)

  /* ---------- UX60 Phase 4 (Days 25-30) — progressive disclosure ---------- */
  // Simple mode hides pro-only surfaces; contextual tools (chroma, keyframes)
  // surface themselves when the clip actually needs them.
  const simpleMode = useEditor((s) => s.simpleMode)
  // deep-link reveal: the Pro wall's Green Screen card still works in Simple
  // mode — asking for the tool IS the context. Reveal is keyed to the clip so
  // a fresh selection gets a fresh contextual decision (derived comparison,
  // no effect-body setState).
  const [chromaRevealFor, setChromaRevealFor] = useState<string | null>(null)
  const chromaRevealed = chromaRevealFor === clip.id
  useEffect(() => {
    const onEvt = (e: Event) => {
      if ((e as CustomEvent<string>).detail === 'chroma') setChromaRevealFor(clip.id)
    }
    window.addEventListener('nc-props-section', onEvt)
    return () => window.removeEventListener('nc-props-section', onEvt)
  }, [clip.id])
  const greenLike = useGreenScreenLike(clip, simpleMode)
  const hasAnyKeys = (clip.keyframes ?? []).length > 0
  // Green Screen visibility: expert always · Simple only when keying already,
  // the frame looks like a solid backdrop, or the user explicitly asked
  const chromaVisible =
    !simpleMode || !!clip.chromaKey?.enabled || greenLike.likely || chromaRevealed

  /** Day 26 — woven beat sync: detect (if needed) then convert to markers. */
  const detectAndConvertBeats = async () => {
    if (clip.kind !== 'audio' && clip.kind !== 'video') return
    const st = useEditor.getState()
    let times = st.beatMarkers
    let bpm = st.beatBpm
    if (!times.length) {
      const asset = st.media.find((m) => m.id === clip.mediaId)
      if (!asset) {
        toast.error('Source media for this clip was not found')
        return
      }
      setBeatDetecting(true)
      try {
        // Day 62 — rehydrate an evicted asset before decoding
        const { ensureAssetReady } = await import('@/lib/editor/memory-manager')
        const ready = await ensureAssetReady(asset.id)
        if (!ready?.rawBlob) {
          toast.error('Media blob is not loaded — try again in a moment')
          return
        }
        const res = await detectBeats(ready.rawBlob)
        if (!res.times.length) {
          toast('No clear beats found in this clip')
          return
        }
        times = res.times
          .map((t) => clip.start + (t - clip.trimStart) / (clip.speed || 1))
          .filter((t) => t >= 0)
        bpm = res.bpm
        st.setBeatMarkers(times, bpm)
      } catch {
        toast.error('Beat detection failed')
        return
      } finally {
        setBeatDetecting(false)
      }
    }
    const added = useEditor.getState().addBeatMarkersToTimeline(4)
    if (added > 0) {
      toast.success(`${added} downbeat marker${added === 1 ? '' : 's'} added${bpm !== null ? ` — ${Math.round(bpm)} BPM` : ''} 🎵`)
    } else {
      toast('Downbeats already have markers')
    }
  }

  // compounds get their own inspector — transform/FX belong to their contents
  if (clip.kind === 'nested') return <NestedClipPanel clip={clip} />
  // adjustment layers: FX-carrier inspector (Day 11)
  if (clip.kind === 'adjustment') return <AdjustmentPanel clip={clip} />

  const meta = KIND_META[clip.kind]
  const KindIcon = meta.icon
  const isVisual = clip.kind !== 'audio'

  const patchTransform = (key: 'x' | 'y' | 'scale' | 'rotation' | 'opacity', v: number) => {
    const patch: Partial<Transform> = {}
    patch[key] = v
    updateClip(clip.id, { transform: patch }, `prop-${key}`)
  }

  /* --- one-click keyframing from the Transform sliders (Sector 9) --- */
  const keyAtPlayhead = (prop: KeyframeProperty): Keyframe | undefined => {
    const eps = 0.5 / (project.fps || 30) + 0.001
    if (!hasKfAtPlayhead) return undefined
    const t = useEditor.getState().currentTime
    return (clip.keyframes ?? []).find((k) => k.property === prop && Math.abs(k.time - t) <= eps)
  }

  const toggleKeyframe = (prop: KeyframeProperty) => {
    const existing = keyAtPlayhead(prop)
    if (existing) {
      removeKeyframe(clip.id, existing.id)
      toast('Keyframe removed')
    } else {
      addKeyframeAtPlayhead(clip.id, prop)
      toast.success(`Keyframed ${KEYFRAME_PROPERTIES.find((p) => p.id === prop)?.label ?? prop} at playhead`)
    }
  }

  const kfDiamond = (prop: KeyframeProperty) => {
    const kf = keyAtPlayhead(prop)
    const anyKeys = (clip.keyframes ?? []).some((k) => k.property === prop)
    // UX60 Phase 4 (Days 29-30) — keyframe UI only when animation is active:
    // in Simple mode the diamond appears once the property actually has keys
    if (simpleMode && !anyKeys) return null
    return (
      <button
        type="button"
        title={kf ? 'Remove keyframe at playhead' : anyKeys ? 'Add keyframe at playhead' : 'Keyframe this property at the playhead'}
        aria-label={kf ? `Remove ${prop} keyframe at playhead` : `Add ${prop} keyframe at playhead`}
        aria-pressed={!!kf}
        onClick={() => toggleKeyframe(prop)}
        className={cn(
          'shrink-0 rounded p-0.5 transition-colors',
          kf ? 'text-amber-400' : anyKeys ? 'text-muted-foreground/70 hover:text-foreground' : 'text-muted-foreground/65 hover:text-foreground',
        )}
      >
        <Diamond className={cn('size-3', kf && 'fill-current')} />
      </button>
    )
  }

  const nudgeRotation = (delta: number) => {
    let r = clip.transform.rotation + delta
    if (r > 180) r -= 360
    if (r < -180) r += 360
    updateClip(clip.id, { transform: { rotation: r } }, 'rotation')
  }

  const patchFilter = (key: keyof Filters, v: number) => {
    const patch: Partial<Filters> = {}
    patch[key] = v
    updateClip(clip.id, { filters: patch }, `flt-${key}`)
  }

  const changeSpeed = (newSpeed: number) => {
    // speed changes must keep the source span: duration ∝ 1/speed
    updateClip(
      clip.id,
      { speed: newSpeed, duration: Math.max(0.1, (clip.duration * clip.speed) / newSpeed) },
      'speed'
    )
  }

  return (
    <>
      {/* clip header card */}
      <div className="nc-glass flex items-center gap-2.5 rounded-xl p-3">
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
          style={{ backgroundColor: `${clip.color}22` }}
        >
          <KindIcon className="h-4 w-4" style={{ color: clip.color }} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{clip.name}</p>
          <p className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
            <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: clip.color }} />
            {meta.label}
          </p>
        </div>
        <span className="shrink-0 rounded-md border border-(--nc-line) bg-(--nc-panel) px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
          {formatTimecode(clip.duration, project.fps)}
        </span>
      </div>

      {/* transform — visual kinds */}
      {isVisual && (
        <Section
          title="Transform"
          icon={Move}
          sectionId="transform"
          onReset={() =>
            updateClip(clip.id, { transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, flipX: false, flipY: false } }, true)
          }
        >
          <TransformPresetsRow clip={clip} />
          <SliderRow
            label="X"
            min={-1}
            max={1}
            step={0.01}
            value={clip.transform.x}
            onChange={(v) => patchTransform('x', v)}
            format={fmtNum}
            accessory={kfDiamond('x')}
          />
          <SliderRow
            label="Y"
            min={-1}
            max={1}
            step={0.01}
            value={clip.transform.y}
            onChange={(v) => patchTransform('y', v)}
            format={fmtNum}
            accessory={kfDiamond('y')}
          />
          <SliderRow
            label="Scale"
            min={0.05}
            max={3}
            step={0.01}
            value={clip.transform.scale}
            onChange={(v) => patchTransform('scale', v)}
            format={fmtX}
            accessory={kfDiamond('scale')}
          />
          <SliderRow
            label="Rotate"
            min={-180}
            max={180}
            step={1}
            value={clip.transform.rotation}
            onChange={(v) => patchTransform('rotation', v)}
            format={fmtDeg}
            accessory={kfDiamond('rotation')}
          />
          <SliderRow
            label="Opacity"
            min={0}
            max={1}
            step={0.01}
            value={clip.transform.opacity}
            onChange={(v) => patchTransform('opacity', v)}
            format={fmtPct}
            accessory={kfDiamond('opacity')}
          />

          {/* quick mirror + 90° rotate actions */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <Button
              variant="outline"
              size="sm"
              className="h-7 flex-1 gap-1 px-1.5 text-[11px]"
              onClick={() => nudgeRotation(-90)}
              title="Rotate 90° counter-clockwise"
            >
              <RotateCcw className="h-3 w-3" /> −90°
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 flex-1 gap-1 px-1.5 text-[11px]"
              onClick={() => nudgeRotation(90)}
              title="Rotate 90° clockwise"
            >
              <RotateCw className="h-3 w-3" /> +90°
            </Button>
            <Button
              variant={clip.transform.flipX ? 'default' : 'outline'}
              size="sm"
              className="h-7 flex-1 gap-1 px-1.5 text-[11px]"
              onClick={() => updateClip(clip.id, { transform: { flipX: !clip.transform.flipX } }, true)}
              aria-pressed={!!clip.transform.flipX}
              title="Mirror horizontally"
            >
              <FlipHorizontal2 className="h-3 w-3" /> Flip H
            </Button>
            <Button
              variant={clip.transform.flipY ? 'default' : 'outline'}
              size="sm"
              className="h-7 flex-1 gap-1 px-1.5 text-[11px]"
              onClick={() => updateClip(clip.id, { transform: { flipY: !clip.transform.flipY } }, true)}
              aria-pressed={!!clip.transform.flipY}
              title="Mirror vertically"
            >
              <FlipVertical2 className="h-3 w-3" /> Flip V
            </Button>
          </div>

          {/* keyframe legend — only when the keyframe UI is visible (Simple mode
              hides it until a property is animated, UX60 Phase 4) */}
          {(!simpleMode || hasAnyKeys) && (
            <p className="flex items-center gap-1 text-[10px] leading-snug text-muted-foreground/75">
              <Diamond className="size-2.5 fill-current text-amber-400" />
              tap a diamond to key that property at the playhead — values animate between keys (Animation section below)
            </p>
          )}

          {/* fit mode — how the source fills the canvas (video / image) */}
          {(clip.kind === 'video' || clip.kind === 'image') && (
            <div className="flex items-center gap-2">
              <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Fit</span>
              <Select
                value={clip.fit ?? 'cover'}
                onValueChange={(v) => updateClip(clip.id, { fit: v as ClipFit }, true)}
              >
                <SelectTrigger className="h-7 flex-1 text-[11px]" aria-label="Fit mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cover">Cover — fill &amp; crop</SelectItem>
                  <SelectItem value="contain">Contain — fit inside</SelectItem>
                  <SelectItem value="stretch">Stretch — distort</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </Section>
      )}

      {/* crop — video / image */}
      {(clip.kind === 'video' || clip.kind === 'image') && <CropSection clip={clip} />}

      {/* shape mask — pro-only surface (Day 16; hidden in Simple mode, UX60 Phase 4) */}
      {!simpleMode &&
        (clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'text' || clip.kind === 'sticker') && (
          <MaskSection clip={clip} />
        )}

      {/* animation keyframes — contextual: Simple mode surfaces the keyframe UI
          only once a property is actually animated (UX60 Phase 4, Days 29-30) */}
      {(!simpleMode || hasAnyKeys) && <AnimationSection clip={clip} fps={project.fps} />}

      {/* media — video / audio */}
      {(clip.kind === 'video' || clip.kind === 'audio') && (
        <Section title="Media" icon={Gauge} sectionId={['speed-ramp', 'media']}>
          <SliderRow
            label="Speed"
            min={0.25}
            max={4}
            step={0.05}
            value={clip.speed}
            onChange={changeSpeed}
            format={fmtX}
          />
          {/* POST-5 — duration tool: exact duration with automatic retime
              (video/audio compensate speed, clamped 0.25–4×; other kinds just
              change length). Enter or blur commits — one undo step. */}
          <div className="flex items-center gap-2">
            <span className="flex flex-1 items-center gap-1.5 text-[11px] text-muted-foreground">
              <Timer className="h-3 w-3" />
              Duration (s)
            </span>
            <Input
              type="number"
              step="0.1"
              min="0.1"
              data-nc-duration-input
              aria-label="Clip duration in seconds — media clips retime automatically"
              defaultValue={clip.duration.toFixed(2)}
              key={`${clip.id}-${clip.duration}`}
              onBlur={(e) => {
                const v = parseFloat(e.target.value)
                if (!Number.isFinite(v) || Math.abs(v - clip.duration) < 0.01) return
                setClipDurationExact(clip.id, v)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              }}
              className="h-7 w-20 bg-(--nc-panel) text-right text-xs tabular-nums"
            />
          </div>
          {/* speed ramping — pro-only surface (hidden in Simple mode; the plain
              Speed slider above still works, UX60 Phase 4) */}
          {!simpleMode && clip.kind === 'video' && (
            <div className="flex items-center gap-2">
              <span className="flex flex-1 items-center gap-1.5 text-[11px] text-muted-foreground">
                <Activity className="h-3 w-3" />
                Speed ramping
              </span>
              <Switch
                checked={!!clip.speedRamp && clip.speedRamp.length >= 2}
                onCheckedChange={(on) =>
                  updateClip(clip.id, { speedRamp: on ? defaultSpeedRamp() : null }, 'ramp-toggle')
                }
                aria-label="Enable speed ramping"
              />
            </div>
          )}
          {!simpleMode && clip.kind === 'video' && <SpeedRampSection clip={clip} />}
          <SliderRow
            label="Volume"
            min={0}
            max={1}
            step={0.01}
            value={clip.volume}
            onChange={(v) => updateClip(clip.id, { volume: v }, 'clip-vol')}
            format={fmtPct}
          />
          <div className="flex items-center gap-2">
            <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Mute</span>
            <span className="flex flex-1 items-center gap-1 text-[10px] text-muted-foreground">
              <VolumeX className="h-3 w-3" />
              silence this clip
            </span>
            <Switch
              checked={clip.muted}
              onCheckedChange={(on) => updateClip(clip.id, { muted: on }, true)}
              aria-label="Mute — silence this clip"
            />
          </div>

          {/* reverse playback — video only */}
          {clip.kind === 'video' && (
            <div className="space-y-1 rounded-lg border border-(--nc-line) bg-(--nc-panel-soft) p-2">
              <div className="flex items-center gap-2">
                <span className="flex flex-1 items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Rewind className="h-3 w-3" />
                  Reverse playback
                </span>
                <Switch
                  checked={clip.reverse ?? false}
                  onCheckedChange={(on) => updateClip(clip.id, { reverse: on }, true)}
                  aria-label="Reverse playback"
                />
              </div>
              <p className="text-[10px] leading-snug text-muted-foreground/75">
                Plays backwards frame-by-frame; audio is muted while reversed.
              </p>
            </div>
          )}

          {/* freeze frame — video only */}
          {clip.kind === 'video' && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 w-full gap-1.5 text-[11px]"
              onClick={async () => {
                const ok = await insertFreezeFrame()
                if (ok) toast.success('Freeze frame inserted ❄️ — 3s still, clips ripple right')
                else toast('Move the playhead over a video clip first')
              }}
            >
              <Snowflake className="h-3.5 w-3.5" />
              Freeze frame at playhead
            </Button>
          )}

          {/* extract audio — detach the soundtrack into an editable audio clip */}
          {clip.kind === 'video' && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 w-full gap-1.5 text-[11px]"
              onClick={async () => {
                const res = await extractAudioFromVideo()
                if (res === 'ok') toast.success('Audio extracted — editable clip on the audio track, video sound muted')
                else if (res === 'no-audio') toast.error('This video has no audio track to extract')
                else toast('Could not extract audio from this clip')
              }}
            >
              <AudioLines className="h-3.5 w-3.5" />
              Extract audio to track
            </Button>
          )}

          {/* replace source — swap media keeping the timeline slot */}
          {clip.mediaId &&
            (() => {
              const compatible = media.filter((m) =>
                clip.kind === 'audio' ? m.kind === 'audio' : m.kind === 'video' || m.kind === 'image' || m.kind === 'lut'
              )
              if (compatible.length < 1) return null
              return (
                <div className="flex items-center gap-2">
                  <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Source</span>
                  <Select
                    value={clip.mediaId}
                    onValueChange={(v) => {
                      if (replaceClipMedia(clip.id, v)) toast.success('Media replaced — position & duration kept')
                    }}
                  >
                    <SelectTrigger className="h-7 flex-1 text-[11px]" aria-label="Replace source media">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {compatible.map((m) => (
                        <SelectItem key={m.id} value={m.id} className="text-[11px]">
                          {m.kind === 'lut' ? 'LUT' : m.kind} · {m.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )
            })()}

          {/* Day 29 — per-clip normalize: true-peak analysis from import drives
              a gain that brings the clip to −1 dBFS in preview AND exports */}
          {(clip.kind === 'video' || clip.kind === 'audio') && clip.mediaId && (
            <NormalizeBlock clip={clip} />
          )}

          {/* auto-duck — audio clips only */}
          {clip.kind === 'audio' && (
            <div className="space-y-1 rounded-lg border border-(--nc-line) bg-(--nc-panel-soft) p-2">
              <div className="flex items-center gap-2">
                <span className="flex flex-1 items-center gap-1.5 text-[11px] text-muted-foreground">
                  <AudioLines className="h-3 w-3" />
                  Auto-duck under video audio
                </span>
                <Switch
                  checked={clip.autoDuck ?? false}
                  onCheckedChange={(on) => updateClip(clip.id, { autoDuck: on }, true)}
                  aria-label="Auto-duck under video audio"
                />
              </div>
              <p className="text-[10px] leading-snug text-muted-foreground/75">
                Music lowers while the video audio is louder than the threshold — not just while it overlaps.
              </p>
              {(clip.autoDuck ?? false) && (
                <>
                  <SliderRow
                    label="Threshold"
                    min={0.01}
                    max={0.4}
                    step={0.01}
                    value={clip.duckThreshold ?? 0.07}
                    onChange={(v) => updateClip(clip.id, { duckThreshold: v }, 'duck-threshold')}
                    format={(v) => `${Math.round(v * 100)}%`}
                  />
                  <SliderRow
                    label="Depth"
                    min={0}
                    max={0.95}
                    step={0.05}
                    value={clip.duckDepth ?? 0.68}
                    onChange={(v) => updateClip(clip.id, { duckDepth: v }, 'duck-depth')}
                    format={fmtPct}
                  />
                </>
              )}

              {/* Day 26 — woven beat sync: detect beats and drop them on the
                  ruler as real timeline markers (downbeats by default) */}
              <Button
                variant="outline"
                size="sm"
                className="h-7 w-full gap-1.5 text-[11px]"
                data-nc-beats-detect-convert
                disabled={beatDetecting}
                onClick={() => void detectAndConvertBeats()}
              >
                {beatDetecting ? <Loader2 className="h-3 w-3 animate-spin" /> : <AudioWaveform className="h-3 w-3" />}
                {beatDetecting ? 'Detecting beats…' : 'Detect beats → markers'}
              </Button>
            </div>
          )}
        </Section>
      )}

      {/* per-clip audio FX chain — pro-only surface (hidden in Simple mode) */}
      {!simpleMode && (clip.kind === 'video' || clip.kind === 'audio') && <AudioFxSection clip={clip} />}

      {/* filters — CSS layer renders on every visual clip kind */}
      {clip.kind !== 'audio' && (
        <Section
          title="Filters"
          icon={Wand2}
          sectionId="filters"
          onReset={() => updateClip(clip.id, { filters: { ...DEFAULT_FILTERS } }, true)}
        >
          <SliderRow
            label="Bright"
            min={0}
            max={2}
            step={0.01}
            value={clip.filters.brightness}
            onChange={(v) => patchFilter('brightness', v)}
            format={fmtNum}
          />
          <SliderRow
            label="Contrast"
            min={0}
            max={2}
            step={0.01}
            value={clip.filters.contrast}
            onChange={(v) => patchFilter('contrast', v)}
            format={fmtNum}
          />
          <SliderRow
            label="Saturate"
            min={0}
            max={2}
            step={0.01}
            value={clip.filters.saturation}
            onChange={(v) => patchFilter('saturation', v)}
            format={fmtNum}
          />
          <SliderRow
            label="Hue"
            min={-180}
            max={180}
            step={1}
            value={clip.filters.hue}
            onChange={(v) => patchFilter('hue', v)}
            format={fmtDeg}
          />
          <SliderRow
            label="Blur"
            min={0}
            max={20}
            step={0.1}
            value={clip.filters.blur}
            onChange={(v) => patchFilter('blur', v)}
            format={fmtPx}
          />
          <SliderRow
            label="Sepia"
            min={0}
            max={1}
            step={0.01}
            value={clip.filters.sepia}
            onChange={(v) => patchFilter('sepia', v)}
            format={fmtPct}
          />
          <SliderRow
            label="Gray"
            min={0}
            max={1}
            step={0.01}
            value={clip.filters.grayscale}
            onChange={(v) => patchFilter('grayscale', v)}
            format={fmtPct}
          />
          <SliderRow
            label="Invert"
            min={0}
            max={1}
            step={0.01}
            value={clip.filters.invert}
            onChange={(v) => patchFilter('invert', v)}
            format={fmtPct}
          />
        </Section>
      )}

      {/* pro color pipeline — video / image. Simple mode (UX60 Phase 4) hides
          grade/curves/wheels/LUT/scopes entirely and shows Green Screen only
          CONTEXTUALLY: the clip is already keyed, the frame looks like a solid
          backdrop, or the user explicitly asked via deep link. */}
      {(clip.kind === 'video' || clip.kind === 'image') &&
        (!simpleMode ? (
          <>
            <GradeSection clip={clip} />
            <CurvesSection clip={clip} />
            <WheelsSection clip={clip} />
            <SecondarySection clip={clip} />
            <LutSection clip={clip} />
            <ChromaSection clip={clip} />
            <ScopesSection />
          </>
        ) : (
          chromaVisible && <ChromaSection clip={clip} />
        ))}

      {/* text style */}
      {clip.kind === 'text' && clip.textStyle && <TextSection clip={clip} />}

      {/* sticker style */}
      {clip.kind === 'sticker' && clip.sticker && <StickerSection clip={clip} />}

      {/* blend mode — pro-only surface (hidden in Simple mode) */}
      {isVisual && !simpleMode && <BlendSection clip={clip} />}

      {/* fade */}
      <Section title="Fade" icon={Sun}>
        <TransitionHint clip={clip} />
        <SliderRow
          label="In"
          min={0}
          max={3}
          step={0.05}
          value={clip.fadeIn}
          onChange={(v) => updateClip(clip.id, { fadeIn: v }, 'fade-in')}
          format={fmtSec}
        />
        <SliderRow
          label="Out"
          min={0}
          max={3}
          step={0.05}
          value={clip.fadeOut}
          onChange={(v) => updateClip(clip.id, { fadeOut: v }, 'fade-out')}
          format={fmtSec}
        />
        {/* Day 28 — fade curve shapes (shared by engine, mixdown and wedges) */}
        {clip.fadeIn > 0.01 && (
          <div className="flex items-center gap-1" data-nc-fade-curve-in>
            <span className="w-14 shrink-0 text-[10px] text-muted-foreground">In shape</span>
            {(['linear', 'ease', 'hold'] as const).map((c) => (
              <button
                key={c}
                type="button"
                data-nc-fade-curve={c}
                aria-pressed={(clip.fadeInCurve ?? 'linear') === c}
                onClick={() => updateClip(clip.id, { fadeInCurve: c }, 'fade-curve')}
                className={cn(
                  'rounded-full border px-2 py-0.5 text-[9px] capitalize transition',
                  (clip.fadeInCurve ?? 'linear') === c
                    ? 'border-emerald-400/70 bg-emerald-400/10 text-foreground'
                    : 'border-(--nc-line) bg-(--nc-panel) text-muted-foreground hover:text-foreground'
                )}
              >
                {c}
              </button>
            ))}
          </div>
        )}
        {clip.fadeOut > 0.01 && (
          <div className="flex items-center gap-1" data-nc-fade-curve-out>
            <span className="w-14 shrink-0 text-[10px] text-muted-foreground">Out shape</span>
            {(['linear', 'ease', 'hold'] as const).map((c) => (
              <button
                key={c}
                type="button"
                data-nc-fade-curve={c}
                aria-pressed={(clip.fadeOutCurve ?? 'linear') === c}
                onClick={() => updateClip(clip.id, { fadeOutCurve: c }, 'fade-curve')}
                className={cn(
                  'rounded-full border px-2 py-0.5 text-[9px] capitalize transition',
                  (clip.fadeOutCurve ?? 'linear') === c
                    ? 'border-emerald-400/70 bg-emerald-400/10 text-foreground'
                    : 'border-(--nc-line) bg-(--nc-panel) text-muted-foreground hover:text-foreground'
                )}
              >
                {c}
              </button>
            ))}
          </div>
        )}
      </Section>

      {/* image duration */}
      {clip.kind === 'image' && (
        <Section title="Duration" icon={Timer}>
          <SliderRow
            label="Length"
            min={0.5}
            max={30}
            step={0.1}
            value={clip.duration}
            onChange={(v) => updateClip(clip.id, { duration: v }, 'img-dur')}
            format={fmtSec}
          />
        </Section>
      )}

      <ClipActionsRow clipId={clip.id} />
    </>
  )
}

/**
 * Read-only hint when the selected clip is part of an armed transition
 * (true crossfade bridge or wipe mask) — mirrors the timeline chips.
 */
function TransitionHint({ clip }: { clip: Clip }) {
  // selector must return a STABLE reference (project.clips) — filtering inside
  // the selector would allocate a new array per snapshot and loop forever
  const allClips = useEditor((s) => s.project.clips)
  const trackClips = useMemo(() => allClips.filter((c) => c.trackId === clip.trackId), [allClips, clip.trackId])
  const pair = useMemo(() => {
    const pairs = transitionPairsForTrack(trackClips)
    return pairs.find((p) => p.outgoingId === clip.id || p.incomingId === clip.id) ?? null
  }, [trackClips, clip.id])
  if (!pair) return null
  const isOutgoing = pair.outgoingId === clip.id
  const label = isOutgoing
    ? `True crossfade with the next clip · ${pair.window.toFixed(2)}s — this clip keeps playing underneath`
    : clip.wipe
      ? `Wipe reveal (${clip.wipe === 'barnDoors' ? 'barn doors' : clip.wipe}) from the previous clip · ${pair.window.toFixed(2)}s`
      : `True crossfade with the previous clip · ${pair.window.toFixed(2)}s window`
  return <p className="text-[10px] leading-snug text-fuchsia-300/80">{label}</p>
}

/* ================================================================ multi select */

function MultiSelectPanel({ count, firstId }: { count: number; firstId: string | undefined }) {
  return (
    <>
      <div className="nc-glass rounded-xl p-4 text-center">
        <p className="text-sm font-medium">{count} clips selected</p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Select a single clip to edit its properties.
        </p>
      </div>
      {firstId && <ClipActionsRow clipId={firstId} multi />}
    </>
  )
}

/* ================================================================ project panel (nothing selected) */

/** Transient text fields — remounts via key when the real canvas size changes */
function CanvasSizeInputs({
  width,
  height,
  onApply,
}: {
  width: number
  height: number
  onApply: (w: number, h: number) => void
}) {
  const [wText, setWText] = useState(String(width))
  const [hText, setHText] = useState(String(height))

  const apply = () => {
    const w = Math.round(clamp(Number(wText) || width, 256, 3840) / 2) * 2
    const h = Math.round(clamp(Number(hText) || height, 256, 3840) / 2) * 2
    onApply(w, h)
  }

  return (
    <div className="space-y-1">
      <Label className="text-[10px] text-muted-foreground">Custom size</Label>
      <div className="flex items-center gap-1.5">
        <Input
          type="number"
          aria-label="Canvas width"
          min={256}
          max={3840}
          step={2}
          value={wText}
          onChange={(e) => setWText(e.target.value)}
          className="h-8 flex-1 border-(--nc-line) bg-(--nc-panel) text-xs"
        />
        <span className="text-[10px] text-muted-foreground">×</span>
        <Input
          type="number"
          aria-label="Canvas height"
          min={256}
          max={3840}
          step={2}
          value={hText}
          onChange={(e) => setHText(e.target.value)}
          className="h-8 flex-1 border-(--nc-line) bg-(--nc-panel) text-xs"
        />
        <Button
          variant="outline"
          size="sm"
          className="h-8 shrink-0 border-(--nc-line) text-xs hover:border-fuchsia-400/40 hover:text-foreground"
          onClick={apply}
        >
          Apply
        </Button>
      </div>
      <p className="text-[10px] text-muted-foreground/75">
        256–3840 px · rounded to even numbers (recommended).
      </p>
    </div>
  )
}

function ProjectPanel() {
  const project = useEditor((s) => s.project)
  const setProjectName = useEditor((s) => s.setProjectName)
  const setCanvasSize = useEditor((s) => s.setCanvasSize)
  const setFps = useEditor((s) => s.setFps)
  const setProjectBackground = useEditor((s) => s.setProjectBackground)
  const openDialog = useEditor((s) => s.openDialog)

  const presetId =
    CANVAS_PRESETS.find((p) => p.width === project.canvasWidth && p.height === project.canvasHeight)?.id ??
    '16:9'

  return (
    <>
      <Section title="Project" icon={Settings2}>
        <div className="space-y-1">
          <Label className="text-[10px] text-muted-foreground">Name</Label>
          <Input
            value={project.name}
            onChange={(e) => setProjectName(e.target.value)}
            className="h-8 border-(--nc-line) bg-(--nc-panel) text-xs"
          />
        </div>

        <SelectRow
          label="Canvas"
          value={presetId}
          onChange={(v) => {
            const preset = CANVAS_PRESETS.find((p) => p.id === v)
            if (preset) setCanvasSize(preset.width, preset.height)
          }}
        >
          {CANVAS_PRESETS.map((p) => (
            <SelectItem key={p.id} value={p.id} className="text-xs">
              {p.label}
            </SelectItem>
          ))}
        </SelectRow>

        {/* custom canvas size */}
        <CanvasSizeInputs
          key={`${project.canvasWidth}x${project.canvasHeight}`}
          width={project.canvasWidth}
          height={project.canvasHeight}
          onApply={setCanvasSize}
        />

        <SelectRow label="FPS" value={String(project.fps)} onChange={(v) => setFps(Number(v))}>
          {[24, 30, 60].map((f) => (
            <SelectItem key={f} value={String(f)} className="text-xs">
              {f} fps
            </SelectItem>
          ))}
        </SelectRow>

        <div className="flex items-center gap-2">
          <span className="w-14 shrink-0 text-[11px] text-muted-foreground">BG</span>
          <input
            type="color"
            title="Background color"
            value={toHexInput(project.backgroundColor)}
            onChange={(e) => setProjectBackground(e.target.value)}
            className="h-8 w-10 cursor-pointer rounded-md border border-(--nc-line) bg-transparent p-0.5"
          />
          <span className="font-mono text-[10px] text-muted-foreground">{project.backgroundColor}</span>
        </div>
      </Section>

      <div className="nc-glass space-y-2.5 rounded-xl p-3">
        <p className="text-xs leading-relaxed text-muted-foreground">
          Select a clip on the timeline to edit its transform, filters, speed and more.
        </p>
        <Button
          variant="outline"
          size="sm"
          className="h-8 border-(--nc-line) text-xs hover:border-fuchsia-400/40 hover:text-foreground"
          onClick={() => openDialog('shortcuts')}
        >
          View shortcuts
        </Button>
      </div>
    </>
  )
}

/* ================================================================ root panel */

export function PropertiesPanel() {
  const project = useEditor((s) => s.project)
  const selectedIds = useEditor((s) => s.selectedClipIds)
  const panelDensity = useEditor((s) => s.panelDensity)

  const clip = selectedIds.length === 1 ? project.clips.find((c) => c.id === selectedIds[0]) : undefined

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-(--nc-line) px-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Properties</h2>
        {clip && (
          <Badge variant="outline" className="ml-auto text-[9px] uppercase tracking-wide text-muted-foreground">
            {KIND_META[clip.kind].label}
          </Badge>
        )}
      </div>

      <div
        className={cn('flex-1 space-y-3 overflow-y-auto p-3', panelDensity === 'compact' && 'nc-density-compact')}
        data-nc-props-body
      >
        {clip ? (
          <SingleClipEditor clip={clip} />
        ) : selectedIds.length > 1 ? (
          <MultiSelectPanel count={selectedIds.length} firstId={selectedIds[0]} />
        ) : (
          <ProjectPanel />
        )}
      </div>
    </div>
  )
}

export default PropertiesPanel
