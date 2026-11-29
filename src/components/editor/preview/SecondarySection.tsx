import { useEffect, useRef, useState } from 'react'
import { Pipette, SquareDashed, Wand2 } from 'lucide-react'
import { useEditor } from '@/lib/editor/store'
import { getEngine } from '@/lib/editor/engine'
import { toast } from 'sonner'
import { DEFAULT_COLOR_GRADE } from '@/lib/editor/constants'
import { clamp, round2 } from '@/lib/editor/utils'
import { frameStats, newColorSecondary } from '@/lib/editor/color-science'
import type { Clip, ColorSecondary, ColorSecondaryGrade, ColorWindow, WheelColor } from '@/lib/editor/types'
import { CollapsibleSection, SliderRow, fmtNum } from './PropertiesPanel-shared'

/**
 * POST-4 — Secondary color correction: the matte-driven correction stack.
 * Matte = qualifier (HSL/RGB/Luma/3D) or magic mask (∩ optional power window)
 * → offset/sat/exposure/contrast inside the matte. Includes the frame picker
 * (eyedropper / magic seed / tracker seed / window points), key-palette matte
 * refinement, sizing palette, motion tracker and the color-match two-step.
 */

/* session-scoped pending reference for the color-match two-step */
let pendingColorMatch: { mean: [number, number, number]; std: [number, number, number] } | null = null

const MATTE_SOURCES: { id: ColorSecondary['matteSource']; label: string }[] = [
  { id: 'qualifier', label: 'Qualifier' },
  { id: 'magic', label: 'Magic' },
  { id: 'both', label: 'Magic+Qual' },
]

const QUAL_MODES: { id: 'hsl' | 'rgb' | 'luma' | '3d'; label: string }[] = [
  { id: 'hsl', label: 'HSL' },
  { id: 'rgb', label: 'RGB' },
  { id: 'luma', label: 'Luma' },
  { id: '3d', label: '3D' },
]

const WINDOW_SHAPES: { id: ColorWindow['shape']; label: string }[] = [
  { id: 'circle', label: 'Circle' },
  { id: 'linear', label: 'Linear' },
  { id: 'gradient', label: 'Gradient' },
  { id: 'polygon', label: 'Polygon' },
  { id: 'curve', label: 'Curve' },
]

type PickMode = 'qual' | 'magic' | 'track' | 'points' | null

function Chip({
  active,
  onClick,
  children,
  testId,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
  testId?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      data-testid={testId}
      onClick={onClick}
      className={
        'flex-1 rounded-md border px-1 py-1 text-[10px] font-semibold transition-colors ' +
        (active
          ? 'border-white/30 bg-white/10 text-foreground'
          : 'border-transparent text-muted-foreground hover:bg-white/5')
      }
    >
      {children}
    </button>
  )
}

/** The secondary stack — mounts in the properties panel after Color Wheels. */
export function SecondarySection({ clip }: { clip: Clip }) {
  const updateClip = useEditor((s) => s.updateClip)
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState<PickMode>(null)
  const [sample, setSample] = useState<{ r: number; g: number; b: number } | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const framePx = useRef<Uint8ClampedArray | null>(null)
  const sec = clip.colorSecondary
  const on = !!sec?.enabled
  const q = sec?.qualifier ?? null
  const win = sec?.window ?? null

  const base = sec ?? newColorSecondary()
  const patch = (p: Partial<ColorSecondary>, label: string, history = false) => {
    updateClip(clip.id, { colorSecondary: { ...base, ...p } }, history ? true : label)
  }
  const patchQ = (p: Partial<NonNullable<ColorSecondary['qualifier']>>, label: string) => {
    const cur = sec?.qualifier ?? base.qualifier!
    patch({ qualifier: { ...cur, ...p } }, label)
  }
  const patchW = (p: Partial<ColorWindow>, label: string) => {
    const cur = sec?.window ?? base.window!
    patch({ window: { ...cur, ...p } }, label)
  }
  const patchG = (p: Partial<ColorSecondaryGrade>, label: string) => {
    const cur = sec?.grade ?? base.grade
    patch({ grade: { ...cur, ...p } }, label)
  }

  // redraw the picker when opened or the clip changes
  useEffect(() => {
    if (!open) return
    const px = getEngine().sampleFrame(128)
    if (!px) return
    framePx.current = px
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const w = canvas.width
    const h = canvas.height
    const img = new ImageData(new Uint8ClampedArray(px), w, h)
    ctx.putImageData(img, 0, 0)
  }, [open, sec, clip.id])

  const onPickerClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas || !pick) return
    const r = canvas.getBoundingClientRect()
    const nx = clamp((e.clientX - r.left) / r.width, 0, 1)
    const ny = clamp((e.clientY - r.top) / r.height, 0, 1)
    if (pick === 'qual') {
      const px = framePx.current
      if (!px) return
      const w = canvas.width
      const h = canvas.height
      const x = Math.min(w - 1, Math.round(nx * w))
      const y = Math.min(h - 1, Math.round(ny * h))
      const i = (y * w + x) * 4
      const c = { r: px[i], g: px[i + 1], b: px[i + 2] }
      setSample(c)
      patchQ({ sample: c }, 'qual-sample')
      toast(`Qualifier sampled rgb(${c.r}, ${c.g}, ${c.b})`)
    } else if (pick === 'magic') {
      patch({ magicSeed: { x: round2(nx * 1000) / 1000, y: round2(ny * 1000) / 1000 } }, 'magic-seed')
      toast('Magic-mask seed set — the flood grows from this pixel')
    } else if (pick === 'track') {
      patch({ tracker: { enabled: true, seedX: round2(nx * 1000) / 1000, seedY: round2(ny * 1000) / 1000 } }, 'track-seed')
      toast('Tracker seeded — playback will follow this point')
    } else if (pick === 'points' && win) {
      const lx = clamp((nx - win.x) / Math.max(0.02, win.w), -1, 1)
      const ly = clamp((ny - win.y) / Math.max(0.02, win.h), -1, 1)
      const pts = [...(win.points ?? []), { x: round2(lx * 100) / 100, y: round2(ly * 100) / 100 }]
      patchW({ points: pts }, 'win-points')
    }
    setPick(null)
  }

  const anySecondary = !!sec && (sec.enabled || sec.showMatte)
  const hasWinPoints = !!win && (win.shape === 'polygon' || win.shape === 'curve')
  const hasMatch = !!clip.colorMatch

  return (
    <CollapsibleSection
      title="Secondary"
      icon={Wand2}
      open={open}
      onOpenChange={setOpen}
      sectionId="secondary"
      onReset={anySecondary ? () => updateClip(clip.id, { colorSecondary: null }, true) : undefined}
      hint="Qualifier or magic mask isolates a range, an optional power window trims it spatially, and the grade applies only inside the matte. Use Show matte to see the isolation."
    >
      {/* enable + strength + matte source */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-muted-foreground">Enable secondary</span>
        <SwitchEl
          checked={on}
          onCheckedChange={(v) => updateClip(clip.id, { colorSecondary: sec ? { ...base, enabled: v } : newColorSecondary() }, true)}
          testId="nc-sec-enable"
        />
      </div>
      {sec && (
        <>
          <SliderRow
            label="Strength"
            min={0}
            max={1}
            step={0.01}
            value={sec.strength}
            onChange={(v) => patch({ strength: v }, 'sec-strength')}
            format={fmtNum}
          />
          <div className="flex gap-1" role="group" aria-label="Matte source">
            {MATTE_SOURCES.map((m) => (
              <Chip key={m.id} active={sec.matteSource === m.id} onClick={() => patch({ matteSource: m.id }, 'sec-src')} testId={`nc-sec-src-${m.id}`}>
                {m.label}
              </Chip>
            ))}
          </div>

          {/* frame picker */}
          <div className="rounded-lg border border-(--nc-line) p-2">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Frame picker</span>
              {sample && (
                <span
                  className="h-3.5 w-8 rounded border border-white/20"
                  style={{ background: `rgb(${sample.r}, ${sample.g}, ${sample.b})` }}
                  title={`sampled rgb(${sample.r}, ${sample.g}, ${sample.b})`}
                />
              )}
            </div>
            <canvas
              ref={canvasRef}
              width={128}
              height={72}
              onClick={onPickerClick}
              className={'w-full cursor-crosshair rounded border border-(--nc-line) ' + (pick ? 'ring-1 ring-amber-400' : '')}
              aria-label="Frame picker — click to sample or place seeds"
              role="img"
              data-testid="nc-sec-frame"
            />
            <div className="mt-1.5 grid grid-cols-3 gap-1">
              <Chip active={pick === 'qual'} onClick={() => setPick(pick === 'qual' ? null : 'qual')} testId="nc-sec-pick-qual">
                <span className="flex items-center justify-center gap-1"><Pipette className="h-3 w-3" /> Sample</span>
              </Chip>
              <Chip active={pick === 'magic'} onClick={() => setPick(pick === 'magic' ? null : 'magic')} testId="nc-sec-pick-magic">
                Magic seed
              </Chip>
              <Chip active={pick === 'track'} onClick={() => setPick(pick === 'track' ? null : 'track')} testId="nc-sec-pick-track">
                Track seed
              </Chip>
            </div>
            {pick && <p className="mt-1 text-[10px] text-amber-400/80">Click the frame to place — Esc cancels</p>}
          </div>

          {/* qualifier */}
          {sec.matteSource !== 'magic' && q && (
            <details data-testid="nc-sec-qual" className="rounded-lg border border-(--nc-line) px-2.5 py-2" open>
              <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Qualifier</summary>
              <div className="mt-2 space-y-1.5">
                <div className="flex gap-1" role="group" aria-label="Qualifier mode">
                  {QUAL_MODES.map((m) => (
                    <Chip key={m.id} active={q.mode === m.id} onClick={() => patchQ({ mode: m.id }, 'qual-mode')} testId={`nc-qual-${m.id}`}>
                      {m.label}
                    </Chip>
                  ))}
                </div>
                {q.mode === 'hsl' && (
                  <>
                    <SliderRow label="Hue ±" min={0.005} max={0.5} step={0.005} value={q.hueWidth} onChange={(v) => patchQ({ hueWidth: v }, 'qual-hw')} />
                    <SliderRow label="Sat lo" min={0} max={1} step={0.01} value={q.satLow} onChange={(v) => patchQ({ satLow: v }, 'qual-slo')} />
                    <SliderRow label="Sat hi" min={0} max={1} step={0.01} value={q.satHigh} onChange={(v) => patchQ({ satHigh: v }, 'qual-shi')} />
                  </>
                )}
                {q.mode === 'rgb' && (
                  <>
                    <SliderRow label="R lo" min={0} max={255} step={1} value={q.rLo} onChange={(v) => patchQ({ rLo: v }, 'qual-rlo')} />
                    <SliderRow label="R hi" min={0} max={255} step={1} value={q.rHi} onChange={(v) => patchQ({ rHi: v }, 'qual-rhi')} />
                    <SliderRow label="G lo" min={0} max={255} step={1} value={q.gLo} onChange={(v) => patchQ({ gLo: v }, 'qual-glo')} />
                    <SliderRow label="G hi" min={0} max={255} step={1} value={q.gHi} onChange={(v) => patchQ({ gHi: v }, 'qual-ghi')} />
                    <SliderRow label="B lo" min={0} max={255} step={1} value={q.bLo} onChange={(v) => patchQ({ bLo: v }, 'qual-blo')} />
                    <SliderRow label="B hi" min={0} max={255} step={1} value={q.bHi} onChange={(v) => patchQ({ bHi: v }, 'qual-bhi')} />
                  </>
                )}
                {q.mode === 'luma' && (
                  <>
                    <SliderRow label="Lum lo" min={0} max={1} step={0.01} value={q.lumLow} onChange={(v) => patchQ({ lumLow: v }, 'qual-llo')} />
                    <SliderRow label="Lum hi" min={0} max={1} step={0.01} value={q.lumHigh} onChange={(v) => patchQ({ lumHigh: v }, 'qual-lhi')} />
                  </>
                )}
                {q.mode === '3d' && (
                  <SliderRow label="Radius" min={2} max={441} step={1} value={q.radius} onChange={(v) => patchQ({ radius: v }, 'qual-rad')} />
                )}
                {(q.mode === 'hsl' || q.mode === 'luma') && (
                  <>
                    <SliderRow label="Lum lo" min={0} max={1} step={0.01} value={q.lumLow} onChange={(v) => patchQ({ lumLow: v }, 'qual-llo2')} />
                    <SliderRow label="Lum hi" min={0} max={1} step={0.01} value={q.lumHigh} onChange={(v) => patchQ({ lumHigh: v }, 'qual-lhi2')} />
                  </>
                )}
                <SliderRow label="Soft" min={0} max={1} step={0.01} value={q.soft} onChange={(v) => patchQ({ soft: v }, 'qual-soft')} />
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>Invert matte</span>
                  <SwitchEl checked={q.invert} onCheckedChange={(v) => patchQ({ invert: v }, 'qual-inv')} testId="nc-qual-invert" />
                </div>
                {!q.sample && <p className="text-[10px] text-muted-foreground/75">Tap “Sample” then click the frame to pick the key color.</p>}
              </div>
            </details>
          )}

          {/* magic mask */}
          {sec.matteSource !== 'qualifier' && (
            <details data-testid="nc-sec-magic" className="rounded-lg border border-(--nc-line) px-2.5 py-2">
              <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Magic mask (seed flood)</summary>
              <div className="mt-2 space-y-1.5">
                <SliderRow
                  label="Affinity"
                  min={0}
                  max={1}
                  step={0.01}
                  value={sec.magicTolerance ?? 0.5}
                  onChange={(v) => patch({ magicTolerance: v }, 'magic-tol')}
                />
                <p className="text-[10px] leading-snug text-muted-foreground/75">
                  Deterministic seed-flood (color affinity + edge barrier) — honestly not an ML model. Seed via the frame picker.
                </p>
              </div>
            </details>
          )}

          {/* power window */}
          <details data-testid="nc-sec-window" className="rounded-lg border border-(--nc-line) px-2.5 py-2">
            <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <SquareDashed className="h-3 w-3" /> Power window
              </span>
            </summary>
            <div className="mt-2 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>Window on</span>
                <SwitchEl checked={!!sec.windowOn} onCheckedChange={(v) => patch({ windowOn: v }, 'win-on', true)} testId="nc-win-on" />
              </div>
              {sec.windowOn && win && (
                <>
                  <div className="flex gap-1" role="group" aria-label="Window shape">
                    {WINDOW_SHAPES.map((s) => (
                      <Chip key={s.id} active={win.shape === s.id} onClick={() => patchW({ shape: s.id }, 'win-shape')} testId={`nc-win-${s.id}`}>
                        {s.label}
                      </Chip>
                    ))}
                  </div>
                  <SliderRow label="X" min={0} max={1} step={0.01} value={win.x} onChange={(v) => patchW({ x: v }, 'win-x')} />
                  <SliderRow label="Y" min={0} max={1} step={0.01} value={win.y} onChange={(v) => patchW({ y: v }, 'win-y')} />
                  <SliderRow label="Width" min={0.02} max={1} step={0.01} value={win.w} onChange={(v) => patchW({ w: v }, 'win-w')} />
                  <SliderRow label="Height" min={0.02} max={1} step={0.01} value={win.h} onChange={(v) => patchW({ h: v }, 'win-h')} />
                  <SliderRow label="Rotate" min={-180} max={180} step={1} value={win.rot} onChange={(v) => patchW({ rot: v }, 'win-rot')} />
                  <SliderRow label="Feather" min={0} max={1} step={0.01} value={win.feather} onChange={(v) => patchW({ feather: v }, 'win-feather')} />
                  {win.shape === 'gradient' && (
                    <>
                      <SliderRow label="Ramp lo" min={0} max={1} step={0.01} value={win.gLow} onChange={(v) => patchW({ gLow: v }, 'win-glo')} />
                      <SliderRow label="Ramp hi" min={0} max={1} step={0.01} value={win.gHigh} onChange={(v) => patchW({ gHigh: v }, 'win-ghi')} />
                    </>
                  )}
                  {hasWinPoints && (
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] text-muted-foreground/75">{win.points?.length ?? 0} points — tap “Points” then click the frame</span>
                      <Chip active={pick === 'points'} onClick={() => setPick(pick === 'points' ? null : 'points')} testId="nc-win-points">
                        Points
                      </Chip>
                    </div>
                  )}
                </>
              )}
            </div>
          </details>

          {/* tracker */}
          <details data-testid="nc-sec-tracker" className="rounded-lg border border-(--nc-line) px-2.5 py-2">
            <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Motion tracker</summary>
            <div className="mt-2 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>Track point</span>
                <SwitchEl
                  checked={!!sec.tracker?.enabled}
                  onCheckedChange={(v) => patch({ tracker: { enabled: v, seedX: sec.tracker?.seedX ?? 0.5, seedY: sec.tracker?.seedY ?? 0.5 } }, 'track-on', true)}
                  testId="nc-track-on"
                />
              </div>
              {sec.tracker?.enabled && (
                <>
                  <p className="text-[10px] text-muted-foreground/75">
                    Seed {Math.round(sec.tracker.seedX * 100)}%, {Math.round(sec.tracker.seedY * 100)}% — SAD search ±26 px per frame, re-seeds on backward scrubs.
                  </p>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Window follows track</span>
                    <SwitchEl checked={!!sec.followTrack} onCheckedChange={(v) => patch({ followTrack: v }, 'track-follow', true)} testId="nc-track-follow" />
                  </div>
                </>
              )}
            </div>
          </details>

          {/* secondary grade */}
          <details data-testid="nc-sec-grade" className="rounded-lg border border-(--nc-line) px-2.5 py-2" open>
            <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Correction inside matte</summary>
            <div className="mt-2 space-y-1.5">
              <SliderRow label="Off R" min={-1} max={1} step={0.01} value={sec.grade.offset.r} onChange={(v) => patchG({ offset: { r: v, g: sec.grade.offset.g, b: sec.grade.offset.b } as WheelColor }, 'sg-or')} />
              <SliderRow label="Off G" min={-1} max={1} step={0.01} value={sec.grade.offset.g} onChange={(v) => patchG({ offset: { r: sec.grade.offset.r, g: v, b: sec.grade.offset.b } as WheelColor }, 'sg-og')} />
              <SliderRow label="Off B" min={-1} max={1} step={0.01} value={sec.grade.offset.b} onChange={(v) => patchG({ offset: { r: sec.grade.offset.r, g: sec.grade.offset.g, b: v } as WheelColor }, 'sg-ob')} />
              <SliderRow label="Sat" min={0} max={2} step={0.01} value={sec.grade.sat} onChange={(v) => patchG({ sat: v }, 'sg-sat')} />
              <SliderRow label="Exposure" min={-1} max={1} step={0.01} value={sec.grade.exposure} onChange={(v) => patchG({ exposure: v }, 'sg-exp')} />
              <SliderRow label="Contrast" min={0.5} max={1.5} step={0.01} value={sec.grade.contrast} onChange={(v) => patchG({ contrast: v }, 'sg-con')} />
            </div>
          </details>

          {/* key palette */}
          <details data-testid="nc-sec-keypal" className="rounded-lg border border-(--nc-line) px-2.5 py-2">
            <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Key palette (matte)</summary>
            <div className="mt-2 space-y-1.5">
              <SliderRow label="Soft" min={0.4} max={2.5} step={0.01} value={sec.matteSoft ?? 1} onChange={(v) => patch({ matteSoft: v }, 'kp-soft')} />
              <SliderRow label="Denoise" min={0} max={1} step={0.01} value={sec.matteDenoise ?? 0} onChange={(v) => patch({ matteDenoise: v }, 'kp-denoise')} />
              <SliderRow label="Blur" min={0} max={1} step={0.01} value={sec.matteBlur ?? 0} onChange={(v) => patch({ matteBlur: v }, 'kp-blur')} />
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>Show matte</span>
                <SwitchEl checked={!!sec.showMatte} onCheckedChange={(v) => patch({ showMatte: v }, 'kp-show', true)} testId="nc-show-matte" />
              </div>
            </div>
          </details>

          {/* sizing palette */}
          <details data-testid="nc-sec-sizing" className="rounded-lg border border-(--nc-line) px-2.5 py-2">
            <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Sizing palette</summary>
            <div className="mt-2 space-y-1.5">
              <SliderRow
                label="Zoom"
                min={1}
                max={3}
                step={0.01}
                value={clip.sizing?.zoom ?? 1}
                onChange={(v) => updateClip(clip.id, { sizing: { zoom: v, panX: clip.sizing?.panX ?? 0, panY: clip.sizing?.panY ?? 0, edgeSoft: clip.sizing?.edgeSoft ?? 0 } }, 'sz-zoom')}
              />
              <SliderRow
                label="Pan X"
                min={-1}
                max={1}
                step={0.01}
                value={clip.sizing?.panX ?? 0}
                onChange={(v) => updateClip(clip.id, { sizing: { zoom: clip.sizing?.zoom ?? 1, panX: v, panY: clip.sizing?.panY ?? 0, edgeSoft: clip.sizing?.edgeSoft ?? 0 } }, 'sz-px')}
              />
              <SliderRow
                label="Pan Y"
                min={-1}
                max={1}
                step={0.01}
                value={clip.sizing?.panY ?? 0}
                onChange={(v) => updateClip(clip.id, { sizing: { zoom: clip.sizing?.zoom ?? 1, panX: clip.sizing?.panX ?? 0, panY: v, edgeSoft: clip.sizing?.edgeSoft ?? 0 } }, 'sz-py')}
              />
              <SliderRow
                label="Edge soft"
                min={0}
                max={1}
                step={0.01}
                value={clip.sizing?.edgeSoft ?? 0}
                onChange={(v) => updateClip(clip.id, { sizing: { zoom: clip.sizing?.zoom ?? 1, panX: clip.sizing?.panX ?? 0, panY: clip.sizing?.panY ?? 0, edgeSoft: v } }, 'sz-es')}
              />
            </div>
          </details>

          {/* color match */}
          <details data-testid="nc-sec-match" className="rounded-lg border border-(--nc-line) px-2.5 py-2">
            <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Color match</summary>
            <div className="mt-2 space-y-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  data-testid="nc-match-capture"
                  className="rounded-md border border-(--nc-line) px-2 py-1.5 text-[10px] font-semibold text-muted-foreground hover:bg-(--nc-panel) hover:text-foreground"
                  onClick={() => {
                    const px = getEngine().sampleFrame(160)
                    if (!px) return
                    pendingColorMatch = frameStats(px)
                    toast('Reference captured from the playhead frame — now select the target clip and apply')
                  }}
                >
                  Capture reference
                </button>
                <button
                  type="button"
                  data-testid="nc-match-apply"
                  className="rounded-md border border-(--nc-line) px-2 py-1.5 text-[10px] font-semibold text-muted-foreground hover:bg-(--nc-panel) hover:text-foreground"
                  onClick={() => {
                    if (!pendingColorMatch) {
                      toast('Capture a reference first — it parks the playhead-frame stats')
                      return
                    }
                    const px = getEngine().sampleFrame(160)
                    if (!px) return
                    const src = frameStats(px)
                    updateClip(
                      clip.id,
                      {
                        colorMatch: {
                          refMean: pendingColorMatch.mean,
                          refStd: pendingColorMatch.std,
                          srcMean: src.mean,
                          srcStd: src.std,
                          strength: 1,
                        },
                      },
                      true
                    )
                    toast('Color match applied — Reinhard transfer toward the reference')
                  }}
                >
                  Apply to clip
                </button>
              </div>
              {hasMatch && (
                <>
                  <SliderRow
                    label="Strength"
                    min={0}
                    max={1}
                    step={0.01}
                    value={clip.colorMatch!.strength}
                    onChange={(v) => updateClip(clip.id, { colorMatch: { ...clip.colorMatch!, strength: v } }, 'match-str')}
                  />
                  <button
                    type="button"
                    className="w-full rounded-md px-2 py-1 text-[10px] text-muted-foreground hover:bg-white/10 hover:text-foreground"
                    onClick={() => updateClip(clip.id, { colorMatch: null }, true)}
                  >
                    Clear match
                  </button>
                </>
              )}
            </div>
          </details>
        </>
      )}
    </CollapsibleSection>
  )
}

function SwitchEl({
  checked,
  onCheckedChange,
  testId,
  label,
}: {
  checked: boolean
  onCheckedChange: (v: boolean) => void
  testId?: string
  label?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      data-state={checked ? 'checked' : 'unchecked'}
      onClick={() => onCheckedChange(!checked)}
      className={
        'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ' +
        (checked ? 'bg-(--nc-brand, #f59e0b)' : 'bg-white/15')
      }
    >
      <span
        className={
          'block h-3 w-3 rounded-full bg-white shadow transition-transform ' +
          (checked ? 'translate-x-3.5' : 'translate-x-0.5')
        }
      />
    </button>
  )
}
