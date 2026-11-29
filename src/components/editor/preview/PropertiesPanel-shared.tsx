'use client'

/**
 * POST-4 refactor — shared properties-panel primitives (CollapsibleSection,
 * SliderRow, fmt helpers, deep-link focus hook) extracted so the
 * SecondarySection lives in its own file without a component cycle.
 */

import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, RotateCcw, type LucideIcon } from 'lucide-react'
import { useLabel } from '@/lib/i18n/labels'
import { cn } from '@/lib/utils'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Slider } from '@/components/ui/slider'
import { clamp } from '@/lib/editor/utils'

/**
 * Deep-link target ids shared with the Pro Toolkit catalog actions
 * (open-properties-*). Requested via the `nc-props-section` event or the
 * `__ncPropsSectionRequest` pending flag (covers the mobile-sheet mount race).
 */
export type PropsSectionId = 'filters' | 'grade' | 'curves' | 'wheels' | 'lut' | 'scopes' | 'chroma' | 'secondary' | 'animation' | 'speed-ramp' | 'audiofx' | 'media' | 'transform' | 'adjustment' | 'text'

export const fmtPct = (v: number) => `${Math.round(v * 100)}%`
export const fmtNum = (v: number) => String(Math.round(v * 100) / 100)

export function usePropsSectionFocus(
  sectionId: PropsSectionId | PropsSectionId[] | undefined,
  onTarget?: () => void
) {
  const ref = useRef<HTMLElement | null>(null)
  const cbRef = useRef(onTarget)
  useEffect(() => {
    cbRef.current = onTarget
  })

  useEffect(() => {
    if (!sectionId) return
    const ids = Array.isArray(sectionId) ? sectionId : [sectionId]
    let flashTimer: number | undefined
    const focus = () => {
      cbRef.current?.()
      window.setTimeout(() => {
        const el = ref.current
        if (!el) return
        el.scrollIntoView({ behavior: 'smooth', block: 'start' })
        el.classList.remove('nc-section-flash')
        // restart the animation even when the same section is targeted twice
        void el.offsetWidth
        el.classList.add('nc-section-flash')
        window.clearTimeout(flashTimer)
        flashTimer = window.setTimeout(() => el.classList.remove('nc-section-flash'), 1700)
      }, 60)
    }
    const onEvt = (e: Event) => {
      if (ids.includes((e as CustomEvent<string>).detail as PropsSectionId)) focus()
    }
    window.addEventListener('nc-props-section', onEvt)
    // mount race: the request fired before this panel (mobile sheet) mounted
    const w = window as unknown as { __ncPropsSectionRequest?: string }
    if (w.__ncPropsSectionRequest && ids.includes(w.__ncPropsSectionRequest as PropsSectionId)) {
      w.__ncPropsSectionRequest = undefined
      focus()
    }
    return () => {
      window.removeEventListener('nc-props-section', onEvt)
      window.clearTimeout(flashTimer)
    }
  }, [Array.isArray(sectionId) ? sectionId.join('|') : sectionId])

  return ref
}

/** color inputs only accept #rgb/#rrggbb — normalize anything else */

export function SliderRow({
  label,
  min,
  max,
  step,
  value,
  onChange,
  format,
  accessory,
}: {
  label: string
  min: number
  max: number
  step: number
  value: number
  onChange: (v: number) => void
  format?: (v: number) => string
  /** optional right-side control (e.g. keyframe diamond) */
  accessory?: ReactNode
}) {
  /* UX60 Phase 7 (Days 53–54) — interaction latency: every pointermove used
     to push a store commit (full panel + timeline + preview re-render per
     move). Now the thumb + readout run on a LOCAL value (only this row
     re-renders — instant at pointer speed), the store commits are throttled
     to ~15Hz during the drag (the monitor-meter cadence — still live in the
     preview canvas), and the exact final value commits on release. History
     stays ONE undo step via the store's 900ms same-label dedupe. */
  const [drag, setDrag] = useState<number | null>(null)
  const pendingRef = useRef<number | null>(null)
  const timerRef = useRef<number | null>(null)
  const lastCommitRef = useRef(0)
  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    [],
  )
  const commitThrottled = (v: number) => {
    pendingRef.current = v
    if (timerRef.current !== null) return
    const wait = Math.max(0, 66 - (performance.now() - lastCommitRef.current))
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      lastCommitRef.current = performance.now()
      const p = pendingRef.current
      pendingRef.current = null
      if (p !== null) onChange(p)
    }, wait)
  }
  const commitFinal = (v: number) => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    pendingRef.current = null
    setDrag(null)
    onChange(v)
  }
  // clamp only what the thumb shows — the real value may exceed the range (e.g. corner-drag scale)
  const safe = drag ?? Math.min(Math.max(value, min), max)
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 text-[11px] text-muted-foreground">{label}</span>
      <Slider
        className="h-4 flex-1"
        min={min}
        max={max}
        step={step}
        value={[safe]}
        onValueChange={(v) => {
          const next = v[0] ?? min
          setDrag(next)
          commitThrottled(next)
        }}
        onValueCommit={(v) => commitFinal(v[0] ?? min)}
      />
      {accessory}
      <span className="w-10 shrink-0 text-right font-mono text-[10px] tabular-nums text-foreground/70">
        {format ? format(drag ?? value) : fmtNum(drag ?? value)}
      </span>
    </div>
  )
}


export function CollapsibleSection({
  title,
  icon: Icon,
  open,
  onOpenChange,
  onReset,
  hint,
  sectionId,
  children,
}: {
  title: string
  icon: LucideIcon
  open: boolean
  onOpenChange: (open: boolean) => void
  onReset?: () => void
  hint?: string
  /** deep-link target for Pro Toolkit `open-properties-*` actions */
  sectionId?: PropsSectionId
  children: ReactNode
}) {
  const ref = usePropsSectionFocus(sectionId, () => onOpenChange(true))
  const l = useLabel()
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <section ref={ref} data-nc-section="collapsible" className="rounded-xl border border-(--nc-line) bg-(--nc-panel-soft)">
        <div className="flex items-center gap-1.5 px-3 py-2.5" data-nc-section-head>
          <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
            <Icon className="h-[13px] w-[13px] shrink-0 text-muted-foreground" />
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{l(title)}</h3>
            <ChevronDown
              className={cn(
                'ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform',
                open && 'rotate-180'
              )}
            />
          </CollapsibleTrigger>
          {onReset && (
            <button
              type="button"
              title={`Reset ${title.toLowerCase()}`}
              onClick={onReset}
              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-(--nc-panel) hover:text-foreground"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          )}
        </div>
        <CollapsibleContent>
          <div className="space-y-3 px-3 pb-3" data-nc-section-body>
            {hint && <p className="text-[10px] leading-snug text-muted-foreground/75">{hint}</p>}
            {children}
          </div>
        </CollapsibleContent>
      </section>
    </Collapsible>
  )
}

