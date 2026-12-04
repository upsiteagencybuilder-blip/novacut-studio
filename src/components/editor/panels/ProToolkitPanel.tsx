'use client'

/**
 * Pro Toolkit — the full professional post-production catalog inside NovaCut.
 *
 * Every industry tool, panel and role (Premiere / Resolve / After Effects /
 * Filmora taxonomy) mapped to what ships today:
 *   live    → taps deep-link straight into the shipped feature
 *   beta    → partially covered by a shipped equivalent
 *   planned → honest pro roadmap
 *   role    → industry job roles (reference credit roll)
 */

import { useMemo, useState } from 'react'
import { ArrowUpRight, Search, X } from 'lucide-react'
import { toast } from 'sonner'
import { useEditor } from '@/lib/editor/store'
import { getSmartDefaultsSummary } from '@/lib/editor/smart-defaults'
import {
  PRO_CATALOG,
  PRO_SECTIONS,
  catalogCounts,
} from '@/lib/tools/catalog'
import type { ProTool, ToolAction, ToolSectionId } from '@/lib/tools/types'
import { rovingGridKeydown } from '@/lib/editor/roving'

/* ---------------- status styling (token-driven color combos) ---------------- */

const STATUS_META: Record<
  ProTool['status'],
  { label: string; dot: string; chip: string }
> = {
  live: {
    label: 'LIVE',
    dot: 'bg-emerald-400',
    chip: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  },
  beta: {
    label: 'BETA',
    dot: 'bg-amber-400',
    chip: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
  },
  planned: {
    label: 'SOON',
    dot: 'bg-muted-foreground/50',
    chip: 'border-(--nc-line) bg-(--nc-panel-strong) text-muted-foreground',
  },
  role: {
    label: 'ROLE',
    dot: 'bg-violet-400',
    chip: 'border-violet-400/30 bg-violet-400/10 text-violet-300',
  },
}

type StatusFilter = 'all' | ProTool['status']

const STATUS_FILTERS: { id: Exclude<StatusFilter, 'all'>; label: string }[] = [
  { id: 'live', label: 'Live' },
  { id: 'beta', label: 'Beta' },
  { id: 'planned', label: 'Roadmap' },
  { id: 'role', label: 'Roles' },
]

/* ---------------- deep-link actions ---------------- */

/** AI catalog tools land on the sub-tab that actually hosts their controls */
const AI_SUBTAB_BY_TOOL: Record<string, 'assistant' | 'video' | 'create'> = {
  'ai-copilot-editing': 'assistant',
  'ai-text-to-video': 'create',
  'ai-silence-detection': 'video',
  'ai-audio-denoise': 'video',
  'ai-speech-to-text': 'video',
  'ai-caption-translate': 'video',
  'ai-text-to-speech': 'create',
}

function useToolAction() {
  const setPanelTab = useEditor((s) => s.setPanelTab)
  const setAiSubTab = useEditor((s) => s.setAiSubTab)
  const openDialog = useEditor((s) => s.openDialog)
  return useMemo(() => {
    /** effects-panel deep-link with a category preselected (mount-race safe) */
    const openEffectsCategory = (category: string) => {
      const w = window as unknown as { __ncEffectsCategoryRequest?: string }
      w.__ncEffectsCategoryRequest = category
      setPanelTab('effects')
      window.dispatchEvent(new CustomEvent('nc-effects-category', { detail: category }))
    }
    /** properties-panel deep-link — expands + scrolls to the requested section */
    const openPropsSection = (section: string) => {
      const w = window as unknown as { __ncPropsSectionRequest?: string; __ncPropsSectionTries?: number }
      w.__ncPropsSectionRequest = section
      w.__ncPropsSectionTries = 0
      if (!useEditor.getState().selectedClipIds.length) {
        toast('Select a clip first — then tap this tool to jump to its controls')
      }
      window.dispatchEvent(new CustomEvent('nc-props-section', { detail: section }))
    }
    const map: Record<ToolAction, (tool: ProTool) => void> = {
      'open-media': () => setPanelTab('media'),
      'open-text': () => setPanelTab('text'),
      'open-stickers': () => setPanelTab('stickers'),
      'open-effects': () => setPanelTab('effects'),
      'open-effects-color': () => openEffectsCategory('color'),
      'open-effects-packs': () => openEffectsCategory('packs'),
      'open-audio': () => setPanelTab('audio'),
      'open-ai': (tool) => {
        setAiSubTab(AI_SUBTAB_BY_TOOL[tool.id] ?? 'assistant')
        setPanelTab('ai')
      },
      'open-mixer': () => openDialog('mixer'),
      'open-export': () => {
        useEditor.getState().pause()
        openDialog('export')
      },
      'open-theme': () => openDialog('theme'),
      'open-projects': () => openDialog('projects'),
      'open-versions': () => openDialog('versions'),
      'open-history': () => openDialog('history'),
      'open-templates': () => {
        // the dialog mounts AFTER this click — hand the tab over via a
        // pending flag the body reads on mount (race-free)
        try {
          sessionStorage.setItem('nc.projectsTab', 'templates')
        } catch {
          /* private mode — dialog still opens on the default tab */
        }
        openDialog('projects')
      },
      'open-shortcuts': () => openDialog('shortcuts'),
      'open-properties-filters': () => openPropsSection('filters'),
      'open-properties-grade': () => openPropsSection('grade'),
      'open-properties-lut': () => openPropsSection('lut'),
      'open-properties-scopes': () => openPropsSection('scopes'),
      'open-properties-animation': () => openPropsSection('animation'),
      'open-properties-speed-ramp': () => openPropsSection('speed-ramp'),
      'open-properties-audiofx': () => openPropsSection('audiofx'),
      'open-properties-media': () => openPropsSection('media'),
      'open-properties-transform': () => openPropsSection('transform'),
      'open-properties-adjustment': () => openPropsSection('adjustment'),
      'open-properties-curves': () => openPropsSection('curves'),
      'open-properties-wheels': () => openPropsSection('wheels'),
      'open-properties-chroma': () => openPropsSection('chroma'),
      /* ---- POST-4 — color batch deep links ---- */
      'open-properties-secondary': () => openPropsSection('secondary'),
      'insert-color-bars': () => {
        useEditor.getState().insertColorBars()
      },
      'match-color-reference': () => {
        openPropsSection('secondary')
        toast('Color Match — capture the reference frame, then apply to the selected clip')
      },
      'bake-grade-cube': () => {
        openPropsSection('lut')
        toast('3D LUT Creator — the bake button lives in the LUT section')
      },
      'toggle-aces': () => {
        const st = useEditor.getState()
        const next = !(st.project.acesMode === true)
        st.setAcesMode(next)
        toast(next ? 'ACES output ON — fitted tone transform on every frame (honest approximation)' : 'ACES output OFF')
      },
      /* ---- batch 3 — keyer engines + matte tools ---- */
      'open-keyer-ultra': () => {
        openPropsSection('chroma')
        window.dispatchEvent(new CustomEvent('nc-keyer-select', { detail: 'ultra' }))
        toast('Ultra Keyer engine selected — enable the key to use it (auto spill + light wrap inside)')
      },
      'open-keyer-delta': () => {
        openPropsSection('chroma')
        window.dispatchEvent(new CustomEvent('nc-keyer-select', { detail: 'delta' }))
        toast('Delta Keyer engine selected — add screen samples, the closest match wins per pixel')
      },
      'open-keyer-linear': () => {
        openPropsSection('chroma')
        window.dispatchEvent(new CustomEvent('nc-keyer-select', { detail: 'linear' }))
        toast('Linear Color Keyer selected — axis-aligned distance with an optional match color')
      },
      'open-keyer-difference': () => {
        openPropsSection('chroma')
        window.dispatchEvent(new CustomEvent('nc-keyer-select', { detail: 'difference' }))
        toast('Difference Keyer selected — park on an empty frame and capture the clean plate')
      },
      'open-keyer-spill': () => {
        openPropsSection('chroma')
        toast('Spill suppressor lives at the top of Green Screen — it works with the key OFF too')
      },
      /* ---- POST-5 — timeline batch: tools, three-point family, linking, mute ---- */
      'tool-hand': () => {
        useEditor.getState().setToolMode('hand')
        toast('Hand tool — drag the timeline body to pan')
      },
      'tool-zoom': () => {
        useEditor.getState().setToolMode('zoom')
        toast('Zoom tool — drag a ruler range to fill the view (click steps in, Alt-click out)')
      },
      'tool-rate': () => {
        useEditor.getState().setToolMode('rate')
        toast('Rate stretch — drag a clip edge; the same source span retimes into the new length')
      },
      'tool-pen': () => {
        useEditor.getState().setToolMode('pen')
        toast('Pen tool — click a clip to drop a keyframe (opacity on visuals, volume on audio)')
      },
      'tool-type': () => {
        useEditor.getState().setToolMode('type')
        toast('Type tool — click the preview to place text exactly there')
      },
      'tool-vtype': () => {
        useEditor.getState().setToolMode('vtype')
        toast('Vertical type — click the preview; glyphs stack top→bottom (CJK / side captions)')
      },
      'tool-shape-rect': () => {
        useEditor.getState().setToolMode('shape-rect')
        toast('Rectangle — drag on the preview to size a shape layer')
      },
      'tool-shape-ellipse': () => {
        useEditor.getState().setToolMode('shape-ellipse')
        toast('Ellipse — drag on the preview to size a shape layer')
      },
      'tool-shape-poly': () => {
        useEditor.getState().setToolMode('shape-poly')
        toast('Polygon — drag on the preview to size a shape layer')
      },
      'tool-draw': () => {
        useEditor.getState().setToolMode('draw')
        toast('Free draw — sketch a hand-drawn stroke on the preview')
      },
      'tool-insert': () => {
        useEditor.getState().insertSourceAtPlayhead()
      },
      'tool-overlay': () => {
        useEditor.getState().overlaySourceAtPlayhead()
      },
      'tool-fit-fill': () => {
        useEditor.getState().fitToFillInOut()
      },
      'tool-three-point': () => {
        useEditor.getState().threePointEdit()
      },
      'tool-four-point': () => {
        useEditor.getState().fourPointEdit()
      },
      'tool-select-forward': () => {
        useEditor.getState().selectTrackForward()
      },
      'tool-select-backward': () => {
        useEditor.getState().selectTrackBackward()
      },
      'tool-link-av': () => {
        useEditor.getState().linkSelectedAv()
      },
      'tool-duration': () => {
        openPropsSection('media')
        toast('Duration tool — set exact seconds in Properties → Media; media clips retime automatically')
      },
      'tool-global-fx-mute': () => {
        useEditor.getState().toggleGlobalFxMute()
      },
      'tool-patch-help': () => {
        toast('Patch targets — click the V/A chips in the track headers; Insert / Overlay write into the patched track')
      },
      'tool-rotate': () => {
        const st = useEditor.getState()
        if (st.selectedClipIds.length !== 1) toast('Select one clip — the rotation handle rides the selection box')
        else toast('Rotation — drag the stem handle above the selected clip (snaps at 45°)')
      },
      'toggle-linked-selection': () => {
        const st = useEditor.getState()
        st.setLinkedSelection(!st.linkedSelection)
        toast(st.linkedSelection ? 'Linked selection ON — linked audio/video edit as one' : 'Linked selection OFF — clips edit independently')
      },
      'open-matte-tools': () => {
        openPropsSection('chroma')
        toast('Matte tools — despeckle, solidify and choke/grow sit inside Green Screen')
      },
      'open-properties-text-style': () => openPropsSection('text'),
      'open-monitor-safe': () => {
        useEditor.getState().setMonitor('safe', true)
        toast('Safe margins on — action 93% / title 90% over the preview')
      },
      'open-monitor-thirds': () => {
        useEditor.getState().setMonitor('thirds', true)
        toast('Thirds grid on — rule-of-thirds over the preview')
      },
      'open-monitor-rulers': () => {
        useEditor.getState().setMonitor('rulers', true)
        toast('Pixel rulers on — canvas-edge rulers in project pixels')
      },
      'open-monitor-zebra': () => {
        useEditor.getState().setMonitor('zebra', true)
        toast('Zebra stripes on — threshold adjustable in the Monitor menu')
      },
      'open-monitor-falsecolor': () => {
        useEditor.getState().setMonitor('falsecolor', true)
        toast('False color on — exposure bands painted over the preview')
      },
      'open-monitor-guides': () => {
        useEditor.getState().setMonitor('guides', true)
        toast('Guides on — drag the amber lines, double-click removes one')
      },
      'open-transport-meter': () => {
        window.dispatchEvent(new CustomEvent('nc-pulse-transport-meter'))
        toast('True-peak meter is live in the transport, beside the volume control')
      },
      'start-guided-tour': () => {
        window.dispatchEvent(new CustomEvent('nc-start-tour'))
        toast('Coach tour starting — follow the amber highlights, Esc skips')
      },
      'open-quickstart-checklist': () => {
        setPanelTab('media')
        // the card mounts with the media tab — pulse AFTER it can listen
        window.setTimeout(() => window.dispatchEvent(new CustomEvent('nc-pulse-checklist')), 200)
        toast('Quick-start checklist lives at the top of the Media panel')
      },
      /* ---- UX60 Phase 2 — smart assistance ---- */
      'auto-cut-to-beat': () => {
        window.dispatchEvent(new CustomEvent('nc-auto-cut-beat'))
        toast('Auto-cut to beat — detecting the music grid, then cutting on it')
      },
      'suggest-highlights': () => {
        window.dispatchEvent(new CustomEvent('nc-suggest-highlights'))
        toast('Scanning the timeline for dead air — the suggestion card appears bottom-right')
      },
      'detect-trim-hints': () => {
        window.dispatchEvent(new CustomEvent('nc-detect-trim-hints'))
      },
      'pulse-context-toolbar': () => {
        window.dispatchEvent(new CustomEvent('nc-pulse-context-toolbar'))
        toast('Context toolbar appears over the preview when exactly one clip is selected')
      },
      /* ---- UX60 Phase 3 — guided workflows ---- */
      'open-task-templates': () => {
        try {
          sessionStorage.setItem('nc.projectsTab', 'templates')
          sessionStorage.setItem('nc.templatesMode', 'task')
        } catch {
          /* private mode — dialog still opens */
        }
        openDialog('projects')
      },
      'start-step-by-step': () => {
        const guided = useEditor.getState().guided
        if (guided) {
          window.dispatchEvent(new CustomEvent('nc-pulse-guided-banner'))
          toast(`Step-by-step is live — step ${guided.step + 1} of “${guided.templateName}”`)
        } else {
          try {
            sessionStorage.setItem('nc.projectsTab', 'templates')
            sessionStorage.setItem('nc.templatesMode', 'task')
          } catch {
            /* private mode */
          }
          openDialog('projects')
          toast('Apply a task project first — the guided banner starts with it')
        }
      },
      'open-nl-palette': () => {
        openDialog('palette')
        toast('Type a sentence — “make my title bigger and gold”, “cut at the chorus”')
      },
      'show-smart-defaults': () => {
        const summary = getSmartDefaultsSummary()
        toast(`Smart defaults — ${summary}`)
      },
      /* ---- UX60 Phase 4 — progressive disclosure ---- */
      'toggle-simple-mode': () => {
        const on = !useEditor.getState().simpleMode
        useEditor.getState().setSimpleMode(on)
        toast.success(
          on
            ? 'Simple mode on — pro-only controls hidden. The header switch (or this card) brings everything back.'
            : 'Expert mode — every pro control is visible again.'
        )
      },
      'show-contextual-tools': () => {
        // in Simple mode the Green Screen panel is contextual — asking for it
        // via this deep link IS the context (SingleClipEditor reveals on the
        // nc-props-section event); in Expert mode it just focuses the section
        openPropsSection('chroma')
        toast('Contextual tools — Green Screen appears for solid-backdrop frames; keyframe controls appear once you animate')
      },
      'toggle-panel-density': () => {
        const next = useEditor.getState().panelDensity === 'compact' ? 'comfortable' : 'compact'
        useEditor.getState().setPanelDensity(next)
        toast.success(`Panel density: ${next} — persisted per device`)
      },
      /* ---- UX60 Phase 5 — forgiveness & error-proofing ---- */
      'confirm-clear-markers': () => {
        const st = useEditor.getState()
        const n = (st.project.markers ?? []).length
        if (!n) {
          toast('No markers on the timeline yet — add one with Shift+M, then this guard shows its impact preview')
          return
        }
        // routes through the real impact-preview confirm dialog (undoable)
        st.clearMarkers()
        toast('Destructive-action guard — confirm or keep everything')
      },
      'pulse-recovery': () => {
        const st = useEditor.getState()
        st.showRecoveryBanner({ savedAt: st.project.updatedAt, preview: true })
        toast('Draft-recovery preview — after an unexpected exit this banner appears automatically')
      },
      'pulse-empty-ctas': () => {
        setPanelTab('media')
        // pulse AFTER the media tab mounts its empty state
        window.setTimeout(() => window.dispatchEvent(new CustomEvent('nc-pulse-empty-ctas')), 200)
        toast('Every empty surface ships its next-best action — the Media panel shows two when empty')
      },
      /* ---- UX60 Phase 6 — accessibility & language ---- */
      'open-shortcut-map': () => {
        openDialog('shortcuts')
        toast('The complete keyboard map — Alt+1–9 jumps panels, arrows rove grids, Tab reaches every control')
      },
      'open-shortcut-sheet': () => {
        openDialog('shortcuts')
        toast('Printable sheet — every current binding on one page; opening the print dialog')
        // the dialog (and its hidden print sheet) mounts after the click
        window.setTimeout(() => window.print(), 400)
      },
      'toggle-bangla': () => {
        const next = document.cookie.includes('novacut.locale=bn') ? 'en' : 'bn'
        document.cookie = `novacut.locale=${next}; path=/; max-age=31536000; samesite=lax`
        toast.success(next === 'bn' ? 'বাংলা UI চালু — প্রধান ইন্টারফেস বাংলায় দেখাবে (deep tooltips English-এ থাকবে)' : 'English UI — the primary chrome is back in English')
        window.setTimeout(() => window.location.reload(), 700)
      },
    }
    return map
  }, [setPanelTab, setAiSubTab, openDialog])
}

/* ---------------- tool card ---------------- */

function ToolCard({
  tool,
  onOpen,
}: {
  tool: ProTool
  onOpen: Record<ToolAction, (tool: ProTool) => void>
  showSection?: boolean
}) {
  const meta = STATUS_META[tool.status]
  const actionable = tool.status === 'live' && tool.action

  const body = (
    <>
      <div className="flex min-w-0 items-center gap-1.5">
        <span className={`size-1.5 shrink-0 rounded-full ${meta.dot}`} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold leading-tight text-foreground">
          {tool.name}
        </span>
        {actionable ? (
          <ArrowUpRight className="size-3 shrink-0 text-emerald-300" aria-hidden />
        ) : (
          <span className={`shrink-0 rounded-full border px-1.5 py-px text-[8px] font-bold leading-[1.4] tracking-wide ${meta.chip}`}>
            {meta.label}
          </span>
        )}
      </div>
      <p className="mt-1 line-clamp-2 text-[10px] leading-snug text-muted-foreground">{tool.desc}</p>
    </>
  )

  if (actionable) {
    return (
      <button
        type="button"
        data-nc-item
        onClick={() => onOpen[tool.action as ToolAction](tool)}
        title={`${tool.name} — open in NovaCut`}
        className="nc-glass block w-full rounded-lg p-2.5 text-left transition hover:border-emerald-400/40 hover:bg-(--nc-panel-strong) focus-visible:outline-2 focus-visible:outline-emerald-400/60 active:scale-[0.98]"
      >
        {body}
      </button>
    )
  }
  return (
    <div className="nc-glass rounded-lg p-2.5" title={tool.name}>
      {body}
    </div>
  )
}

/* ================= panel ================= */

export function ProToolkitPanel() {
  const counts = useMemo(() => catalogCounts(), [])
  const [query, setQuery] = useState('')
  const [section, setSection] = useState<ToolSectionId | 'all'>('all')
  const [status, setStatus] = useState<StatusFilter>('all')
  const onOpen = useToolAction()

  const q = query.trim().toLowerCase()

  const results = useMemo(() => {
    return PRO_CATALOG.filter((t) => {
      if (section !== 'all' && t.section !== section) return false
      if (status !== 'all' && t.status !== status) return false
      if (q && !(t.name.toLowerCase().includes(q) || t.desc.toLowerCase().includes(q) || t.group.toLowerCase().includes(q))) {
        return false
      }
      return true
    })
  }, [q, section, status])

  // group results by their sub-group label, preserving first-appearance order
  const groups = useMemo(() => {
    const map = new Map<string, ProTool[]>()
    for (const t of results) {
      const list = map.get(t.group)
      if (list) list.push(t)
      else map.set(t.group, [t])
    }
    return Array.from(map.entries())
  }, [results])

  const activeSection = PRO_SECTIONS.find((s) => s.id === section)

  return (
    <div className="flex min-h-0 flex-col gap-3">
      {/* header — the panel chrome already carries the title, this row carries the numbers */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] tabular-nums text-muted-foreground">
          <span className="font-semibold text-foreground">{counts.total}</span> tools catalogued
        </span>
        <span className="flex items-center gap-1 text-[10px] tabular-nums text-muted-foreground">
          <span className="size-1.5 rounded-full bg-emerald-400" aria-hidden />
          {counts.live} live now
        </span>
      </div>

      {/* search */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Search ${counts.total} pro tools…`}
          aria-label="Search the pro toolkit catalog"
          className="h-9 w-full rounded-lg border border-(--nc-line) bg-(--nc-panel) pl-8 pr-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-(--nc-accent)/50 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setQuery('')}
            className="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-(--nc-panel-strong) hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        )}
      </div>

      {/* section chips */}
      <div className="-mx-0.5 flex gap-1.5 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button
          type="button"
          aria-pressed={section === 'all'}
          onClick={() => setSection('all')}
          className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition ${
            section === 'all'
              ? 'nc-gradient border-transparent text-white'
              : 'border-(--nc-line) bg-(--nc-panel) text-muted-foreground hover:text-foreground'
          }`}
        >
          All · {counts.total}
        </button>
        {PRO_SECTIONS.map((s) => {
          const active = section === s.id
          return (
            <button
              key={s.id}
              type="button"
              aria-pressed={active}
              onClick={() => setSection(s.id)}
              title={s.blurb}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition ${
                active
                  ? 'nc-gradient border-transparent text-white'
                  : 'border-(--nc-line) bg-(--nc-panel) text-muted-foreground hover:text-foreground'
              }`}
            >
              <span className="mr-1 opacity-80" aria-hidden>{s.emoji}</span>
              {s.label} · {counts.bySection[s.id]}
            </button>
          )
        })}
      </div>

      {/* status chips — toggleable; tap the active chip to clear */}
      <div className="-mx-0.5 flex gap-1.5 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {STATUS_FILTERS.map((f) => {
          const active = status === f.id
          const n = counts[f.id as 'live' | 'beta' | 'planned' | 'role']
          return (
            <button
              key={f.id}
              type="button"
              aria-pressed={active}
              onClick={() => setStatus(active ? 'all' : f.id)}
              className={`shrink-0 rounded-full border px-2 py-0.5 text-[9.5px] font-semibold transition ${
                active
                  ? 'border-(--nc-accent)/50 bg-(--nc-accent)/15 text-foreground'
                  : 'border-(--nc-line) text-muted-foreground hover:text-foreground'
              }`}
            >
              {f.label} · {n}
            </button>
          )
        })}
      </div>

      {/* section blurb */}
      {activeSection && (
        <p className="-mt-1 text-[10px] leading-snug text-muted-foreground">
          <span className="mr-1" aria-hidden>{activeSection.emoji}</span>
          {activeSection.blurb}
        </p>
      )}

      {/* results — container queries drive the column count so the same panel
          breathes in the narrow desktop rail AND the wide mobile sheet.
          UX60 Phase 6: the whole wall is arrow-key rovable. */}
      <div
        className="@container nc-scroll min-h-0 flex-1 space-y-4 overflow-y-auto pb-2 lg:max-h-[calc(100vh-23rem)]"
        onKeyDown={rovingGridKeydown}
        data-nc-pro-wall
      >
        {groups.length === 0 ? (
          <div className="rounded-xl border border-dashed border-(--nc-line-strong) p-6 text-center">
            <p className="text-xs font-medium text-foreground">No tools match “{query}”</p>
            <p className="mt-1 text-[10px] text-muted-foreground">Try a shorter term, or clear the status filter.</p>
          </div>
        ) : (
          groups.map(([group, tools]) => (
            <section key={group}>
              <h4 className="mb-1.5 flex items-center gap-2 text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                {group}
                <span className="h-px flex-1 bg-(--nc-line)" aria-hidden />
                <span className="tabular-nums">{tools.length}</span>
              </h4>
              <div className="grid grid-cols-1 gap-1.5 @[400px]:grid-cols-2">
                {tools.map((t) => (
                  <ToolCard key={t.id} tool={t} onOpen={onOpen} />
                ))}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  )
}

export default ProToolkitPanel
