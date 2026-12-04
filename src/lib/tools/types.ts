/**
 * Pro Toolkit catalog — contract.
 *
 * The catalog mirrors the professional post-production tool taxonomy
 * (Premiere Pro / DaVinci Resolve / After Effects / Filmora class) inside
 * NovaCut: every tool of the industry is listed, mapped to what ships today
 * (`live`), what is partially covered (`beta`) and what is on the roadmap
 * (`planned`). Industry job roles are catalogued as `role` entries —
 * the full credit roll of a professional pipeline.
 */

/** Shipment status of a catalog entry. */
export type ToolStatus =
  | 'live' // ships in NovaCut today
  | 'beta' // partially covered by an equivalent shipped feature
  | 'planned' // pro roadmap
  | 'role' // industry job role (reference entry)

/** Deep-link action executed when the user taps a live tool. */
export type ToolAction =
  | 'open-media'
  | 'open-text'
  | 'open-stickers'
  | 'open-effects'
  | 'open-effects-color'
  | 'open-effects-packs'
  | 'open-audio'
  | 'open-ai'
  | 'open-mixer'
  | 'open-export'
  | 'open-theme'
  | 'open-projects'
  | 'open-versions'
  | 'open-history'
  | 'open-templates'
  | 'open-shortcuts'
  | 'open-properties-filters'
  | 'open-properties-grade'
  | 'open-properties-lut'
  | 'open-properties-scopes'
  | 'open-properties-animation'
  | 'open-properties-speed-ramp'
  | 'open-properties-audiofx'
  | 'open-properties-media'
  | 'open-properties-transform'
  | 'open-properties-adjustment'
  | 'open-properties-curves'
  | 'open-properties-wheels'
  | 'open-properties-chroma'
  | 'open-properties-secondary'
  | 'insert-color-bars'
  | 'match-color-reference'
  | 'bake-grade-cube'
  | 'toggle-aces'
  | 'open-keyer-ultra'
  | 'open-keyer-delta'
  | 'open-keyer-linear'
  | 'open-keyer-difference'
  | 'open-keyer-spill'
  | 'open-matte-tools'
  | 'open-properties-text-style'
  | 'open-monitor-safe'
  | 'open-monitor-thirds'
  | 'open-monitor-rulers'
  | 'open-monitor-zebra'
  | 'open-monitor-falsecolor'
  | 'open-monitor-guides'
  | 'open-transport-meter'
  | 'start-guided-tour'
  | 'open-quickstart-checklist'
  | 'auto-cut-to-beat'
  | 'suggest-highlights'
  | 'detect-trim-hints'
  | 'pulse-context-toolbar'
  | 'open-task-templates'
  | 'start-step-by-step'
  | 'open-nl-palette'
  | 'show-smart-defaults'
  | 'toggle-simple-mode'
  | 'show-contextual-tools'
  | 'toggle-panel-density'
  | 'confirm-clear-markers'
  | 'pulse-recovery'
  | 'pulse-empty-ctas'
  | 'open-shortcut-map'
  | 'open-shortcut-sheet'
  | 'toggle-bangla'
  // ---- POST-5 — timeline batch: tools, three-point family, linking, mute ----
  | 'tool-hand'
  | 'tool-zoom'
  | 'tool-rate'
  | 'tool-pen'
  | 'tool-type'
  | 'tool-vtype'
  | 'tool-shape-rect'
  | 'tool-shape-ellipse'
  | 'tool-shape-poly'
  | 'tool-draw'
  | 'tool-insert'
  | 'tool-overlay'
  | 'tool-fit-fill'
  | 'tool-three-point'
  | 'tool-four-point'
  | 'tool-select-forward'
  | 'tool-select-backward'
  | 'tool-link-av'
  | 'tool-duration'
  | 'tool-global-fx-mute'
  | 'tool-patch-help'
  | 'tool-rotate'
  | 'toggle-linked-selection'

/** Top-level catalog section id. */
export type ToolSectionId =
  | 'roles'
  | 'timeline'
  | 'panels'
  | 'color'
  | 'vfx'
  | 'sound'
  | 'motion'
  | 'transitions'
  | 'ai'
  | 'libraries'
  | 'filters'
  | 'delivery'

/** A single catalog entry (tool, panel, effect or industry role). */
export interface ProTool {
  /** Unique slug, e.g. `timeline-razor-tool`. */
  id: string
  /** Canonical industry name (exactly as catalogued). */
  name: string
  /** Owning section id. */
  section: ToolSectionId
  /** Sub-group label inside the section, e.g. `Cutting & trimming`. */
  group: string
  /** Shipment status. */
  status: ToolStatus
  /** One-line English description (8–16 words), concrete and honest. */
  desc: string
  /** Deep-link for live entries (omit for planned / role). */
  action?: ToolAction
}

/** Section metadata rendered as navigation chips. */
export interface ToolSection {
  id: ToolSectionId
  label: string
  emoji: string
  blurb: string
}
