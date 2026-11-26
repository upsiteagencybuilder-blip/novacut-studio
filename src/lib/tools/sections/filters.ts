import type { ProTool } from '../types'

/**
 * Pro Toolkit — filters section.
 * AE/Filmora-style effect tools mapped to NovaCut: CSS-filter sliders
 * (blur, invert, brightness...), 60 vision effects (pixelate, mirror,
 * kaleidoscope, duotone, VHS, poster, glow...), 90 canvas overlays
 * (particles, grain, vignette, light leaks) and 220 color presets.
 */

export const FILTERS_TOOLS: ProTool[] = [
  // -------- Blur & sharpen --------
  { id: 'filter-gaussian-blur', name: 'Gaussian Blur', section: 'filters', group: 'Blur & sharpen', status: 'live', desc: 'Blur slider in clip properties applies CSS gaussian blur' },
  { id: 'filter-fast-box-blur', name: 'Fast Box Blur', section: 'filters', group: 'Blur & sharpen', status: 'live', desc: 'Separable running-sum box blur (O(n) per pass, 1–3 iteration variants) — the cheap speed blur, deterministic across preview and export', action: 'open-effects' },
  { id: 'filter-directional-blur', name: 'Directional Blur', section: 'filters', group: 'Blur & sharpen', status: 'live', desc: 'Motion-streak sampling along an angle — 0°/90°/diagonal variants fake speed without touching the other axis', action: 'open-effects' },
  { id: 'filter-radial-blur', name: 'Radial Blur', section: 'filters', group: 'Blur & sharpen', status: 'live', desc: '12-sample spin and zoom radial kernels around the frame center — vortex whirling and dolly-zip burst variants', action: 'open-effects' },
  { id: 'filter-camera-blur', name: 'Camera Blur', section: 'filters', group: 'Blur & sharpen', status: 'live', desc: 'Defocus approximation: stacked box blur + a subtle chromatic fringe (R leads, B lags) — out-of-focus glass feel in three apertures', action: 'open-effects' },
  { id: 'filter-bilateral-blur', name: 'Bilateral Blur', section: 'filters', group: 'Blur & sharpen', status: 'live', desc: 'Range-aware kernel (luminance-edge stopping weight inside a 5×5 neighborhood) — smooths flats while edges survive; honest scope: small-window approximation, not a full joint-bilateral', action: 'open-effects' },
  { id: 'filter-sharpness-slider', name: 'Sharpness Slider', section: 'filters', group: 'Blur & sharpen', status: 'live', desc: 'One-knob crispness — fixed-radius unsharp mask behind the scenes (Crisp / Punchy presets in the effects browser)', action: 'open-effects' },
  { id: 'filter-unsharp-mask', name: 'Unsharp Mask', section: 'filters', group: 'Blur & sharpen', status: 'live', desc: 'Classic radius + amount + threshold sharpening — Fine Detail and Halation Cut variants, deterministic per frame', action: 'open-effects' },

  // -------- Generate --------
  { id: 'filter-lens-flare-effect', name: 'Lens Flare Effect', section: 'filters', group: 'Generate', status: 'live', desc: 'Positional flare: anamorphic streak + core/halo + 4-ghost chain toward frame center, three hue presets (Golden Hour / Anamorphic Blue / Ember Glint) with deterministic shimmer', action: 'open-effects' },
  { id: 'filter-lightning-effect', name: 'Lightning Effect', section: 'filters', group: 'Generate', status: 'live', desc: 'Procedural bolts — hashed jitter paths with fork branches, ambient flash wash and a 2.2 s strike envelope; 1–3 bolts per preset, fully deterministic from (seed, time)', action: 'open-effects' },
  { id: 'filter-grid-generator', name: 'Grid Generator', section: 'filters', group: 'Generate', status: 'live', desc: 'Adjustable grid overlays — Rule of Thirds / Blueprint / Graph Paper presets with size, color and thickness baked into the render', action: 'open-effects' },
  { id: 'filter-ramp-generator', name: 'Ramp Generator (Gradient)', section: 'filters', group: 'Generate', status: 'live', desc: 'Two-color gradients at any angle — soft-light tint maps (Sunset, Teal-Orange) and a normal backdrop wash variant', action: 'open-effects' },
  { id: 'filter-noise-generator', name: 'Noise Generator', section: 'filters', group: 'Generate', status: 'live', desc: 'Procedural noise fields for mattes and texture — mono Film Static / TV Snow and a 3-channel Data Storm, density-controlled, drift keyed to time', action: 'open-effects' },
  { id: 'filter-grain-generator', name: 'Grain Generator', section: 'filters', group: 'Generate', status: 'live', desc: 'Deterministic grain overlays render over the composite' },

  // -------- Distort & warp --------
  { id: 'filter-dust-scratches', name: 'Dust & Scratches Filter', section: 'filters', group: 'Distort & warp', status: 'live', desc: 'Luminance-median outlier replacement — specks and scratches deviating past the threshold get the window median instead; radius 1–2 variants', action: 'open-effects' },
  { id: 'filter-artifact-removal', name: 'Artifact Removal Tool', section: 'filters', group: 'Distort & warp', status: 'live', desc: 'Deblocking smoothing along 8×8 block boundaries only — compression seams soften while real detail between blocks survives; honest scope: smoothing pass, not a learned codec inverse', action: 'open-effects' },
  { id: 'filter-corner-pin', name: 'Corner Pin Effect', section: 'filters', group: 'Distort & warp', status: 'live', desc: 'TRUE perspective warp (solved 8-DOF homography, per-pixel inverse map) in four presets — Skew Left/Right, Keystone Up, Billboard; interactive draggable corners stay roadmap', action: 'open-effects' },
  { id: 'filter-transform-effect', name: 'Transform Effect', section: 'filters', group: 'Distort & warp', status: 'live', desc: 'Position, scale and rotation sliders with keyframes in properties' },
  { id: 'filter-mirror-effect', name: 'Mirror Effect', section: 'filters', group: 'Distort & warp', status: 'live', desc: 'Vision mirror presets reflect the frame in five modes', action: 'open-effects' },
  { id: 'filter-magnify-effect', name: 'Magnify Effect', section: 'filters', group: 'Distort & warp', status: 'live', desc: 'Loupe-style circular enlargement with a feathered rim — Center Loupe and Corner Inspection presets with real zoomed resampling', action: 'open-effects' },
  { id: 'filter-spherize-effect', name: 'Spherize Effect', section: 'filters', group: 'Distort & warp', status: 'live', desc: 'Radial bulge through r′ = r^(1+amount) inverse mapping — Bubble Bulge and Fisheye Dome wrap the frame on a sphere', action: 'open-effects' },
  { id: 'filter-twirl-effect', name: 'Twirl Effect', section: 'filters', group: 'Distort & warp', status: 'live', desc: 'Angular swirl with quadratic edge falloff (torque dies off toward the rim) — Soft Vortex and Hypno Twist', action: 'open-effects' },
  { id: 'filter-wave-warp-effect', name: 'Wave Warp Effect', section: 'filters', group: 'Distort & warp', status: 'live', desc: 'Animated sine displacement along y with time-driven phase — Flag Breeze, Water Ripple and Jelly Wobble; deterministic per (seed, time)', action: 'open-effects' },
  { id: 'filter-turbulent-displace', name: 'Turbulent Displace', section: 'filters', group: 'Distort & warp', status: 'live', desc: 'Two-octave drifting value-noise warp — Heat Shimmer, Water Wobble and Reality Glitch; every frame derived from (seed, time)', action: 'open-effects' },

  // -------- Stylize --------
  { id: 'filter-find-edges', name: 'Find Edges Filter', section: 'filters', group: 'Stylize', status: 'live', desc: 'Sobel edge detection presets — pencil-sketch (inverted) or edge-glow outlines', action: 'open-effects' },
  { id: 'filter-posterize-effect', name: 'Posterize Effect', section: 'filters', group: 'Stylize', status: 'live', desc: 'Vision poster presets crush colors into poster tones', action: 'open-effects' },
  { id: 'filter-solarize-effect', name: 'Solarize Effect', section: 'filters', group: 'Stylize', status: 'live', desc: 'Two vision presets invert tones above a threshold with intensity blending — applied from the effects browser', action: 'open-effects' },
  { id: 'filter-threshold-filter', name: 'Threshold Filter', section: 'filters', group: 'Stylize', status: 'live', desc: 'Two vision presets snap luma to pure black/white around an adjustable level', action: 'open-effects' },
  { id: 'filter-utility-effects', name: 'Utility Effects (Image Mask · Crop · Tilt-Shift)', section: 'filters', group: 'Stylize', status: 'live', desc: 'Tilt-Shift ships — gradient-blur focus band (Miniature City / Portrait Focus); Crop already lives in clip properties; Image Mask stays roadmap', action: 'open-effects' },

  // -------- Color effects --------
  { id: 'filter-tint-effect', name: 'Tint Effect', section: 'filters', group: 'Color effects', status: 'live', desc: 'Duotone vision effect maps shadows and highlights to two colors', action: 'open-effects' },
  { id: 'filter-tritone-effect', name: 'Tritone Effect', section: 'filters', group: 'Color effects', status: 'live', desc: 'Two vision presets map shadows/mids/highs to three-color tonal gradients', action: 'open-effects' },
  { id: 'filter-color-balance', name: 'Color Balance Filter', section: 'filters', group: 'Color effects', status: 'live', desc: 'Per-tonal-range RGB push via the interactive lift/gamma/gain wheels in clip properties', action: 'open-properties-wheels' },
  { id: 'filter-leave-color', name: 'Leave Color Filter', section: 'filters', group: 'Color effects', status: 'live', desc: 'Hue-distance selective desaturation — everything outside the target hue + tolerance drops toward luminance (Keep the Grass / Sin City Red / Golden Road)', action: 'open-effects' },
  { id: 'filter-change-color-tool', name: 'Change Color Tool', section: 'filters', group: 'Color effects', status: 'live', desc: 'HSL hue rotation of a sampled color range — Grass→Emerald, Red Car→Cyan and Sky→Dusk presets with tolerance control; luma and saturation preserved', action: 'open-effects' },
  { id: 'filter-invert-effect', name: 'Invert Effect', section: 'filters', group: 'Color effects', status: 'live', desc: 'Invert slider flips colors to negative in properties' },
  { id: 'filter-lut-library', name: 'LUT (Look-Up Tables) Library', section: 'filters', group: 'Color effects', status: 'live', desc: 'Color category holds 220 one-tap looks; import .cube LUTs from Media', action: 'open-effects-color' },

  // -------- Overlay packs --------
  { id: 'filter-filters-library', name: 'Filters Library', section: 'filters', group: 'Overlay packs', status: 'live', desc: 'Effects browser collects every effect category with search', action: 'open-effects' },
  { id: 'filter-overlay-pack-gallery', name: 'Overlay Pack Gallery', section: 'filters', group: 'Overlay packs', status: 'live', desc: 'Six curated packs bundle the ninety canvas overlays into one-tap look families', action: 'open-effects-packs' },
  { id: 'filter-overlays-library', name: 'Overlays Library', section: 'filters', group: 'Overlay packs', status: 'live', desc: 'Ninety canvas overlays from vignettes to zoom pulses', action: 'open-effects' },
  { id: 'filter-light-leaks', name: 'Light Leaks & Lens Flare Overlays', section: 'filters', group: 'Overlay packs', status: 'live', desc: 'Twelve light leak overlays sweep and flicker in four hues, curated in the Light Leaks pack', action: 'open-effects-packs' },
  { id: 'filter-film-grain-overlays', name: 'Film Grain & Scratches Overlays', section: 'filters', group: 'Overlay packs', status: 'beta', desc: 'Grain overlays (fine/film/heavy) ship in the Film Grain pack, scratch layers stay roadmap', action: 'open-effects-packs' },
  { id: 'filter-rain-snow-overlays', name: 'Rain & Snow Overlays', section: 'filters', group: 'Overlay packs', status: 'live', desc: 'Particle overlays render rain, snow, dust and bubbles', action: 'open-effects' },
  { id: 'filter-boris-newblue-panel', name: 'Boris FX & NewBlueFX Panel', section: 'filters', group: 'Overlay packs', status: 'planned', desc: 'Third-party plugin suites for specialty looks remain roadmap' },
]
