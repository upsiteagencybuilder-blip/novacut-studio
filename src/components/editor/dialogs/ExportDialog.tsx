'use client'

/**
 * Export dialog — Pro edition.
 * Platform preset grid (resizes the canvas), Day-51 export BUNDLES (named,
 * savable YouTube / Reels / TikTok / Square bundles with a persistent default),
 * quality/fps/format selects, free bitrate slider, custom resolution,
 * audio-track bitrate, timecode burn-in, estimated size, the real-time recording flow — plus an offline
 * AUDIO mixdown (WAV / MP3, faster than real time) and .srt caption sidecar.
 */
import { useEffect, useMemo, useState } from 'react'
import {
  AudioLines,
  BadgeCheck,
  Ban,
  Captions,
  ChevronDown,
  Copy,
  Download,
  FileImage,
  Gauge,
  Images,
  ListVideo,
  MonitorPlay,
  Package,
  PauseCircle,
  Plus,
  Save,
  Settings2,
  Share2,
  Stamp,
  Star,
  TriangleAlert,
  Trash2,
  XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { useEditor } from '@/lib/editor/store'
import { announce } from '@/lib/editor/announce'
import {
  cancelExport,
  exportProjectAudio,
  extensionForMime,
  hevcSupported,
  startExport,
  supportedExportMimeTypes,
} from '@/lib/editor/exporter'
import { exportMjpegContainer } from '@/lib/editor/avi-mov-mux'
import { injectPngMetadata, type ExportMetadata } from '@/lib/editor/audio-mix'
import { ExportFilmStrip, ExportSuccessBurst } from './ExportCelebration'
import { EXPORT_PRESETS, EXPORT_QUALITY_PRESETS } from '@/lib/editor/constants'
import { getSmartDefaultExportPreset, recordExportPreset } from '@/lib/editor/smart-defaults'
import {
  applyBundleToProject,
  bundleNameTaken,
  bundleSummary,
  deleteCustomBundle,
  getDefaultBundleId,
  loadAllBundles,
  matchLadderRung,
  QUALITY_LADDER,
  saveCustomBundle,
  setDefaultBundleId,
  type ExportBundle,
  type LadderRung,
} from '@/lib/editor/export-bundles'
import { buildSrtFromCaptions, buildVttFromCaptions, buildAssFromCaptions, formatBytes, formatTimecode, projectDuration } from '@/lib/editor/utils'
import { exportGif, exportPngSequence } from '@/lib/editor/frame-export'
import {
  brandAssetDuration,
  buildBrandedTimeline,
  DEFAULT_BRANDING,
  ensureImageLoaded,
  loadBrandingKit,
  saveBrandingKit,
  sanitizeBranding,
  watermarkUrlForAsset,
  type BrandingKit,
  type WatermarkPosition,
} from '@/lib/editor/branding'
import {
  makeQueueJob,
  pumpQueue,
  queueSummary,
  useExportQueue,
  type QueueJob,
  type QueueJobSettings,
  type QueueJobStatus,
} from '@/lib/editor/export-queue'
import { cn } from '@/lib/utils'
import { canShareFiles, canShareThisMime, copyText, shareBlobAsFile, shareSummaryText, toastShareOutcome } from '@/lib/editor/share'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'

type ExportFormat = 'webm' | 'mp4' | 'avi' | 'mov'
type AudioFormat = 'wav' | 'mp3'

/** post-v1.1.0 — device-optimized export presets (resolution·fps·bitrate bundles) */
const DEVICE_PRESETS: Array<{ id: string; label: string; emoji: string; width: number; height: number; fps: number; bitrate: number; format: 'mp4' }> = [
  { id: 'iphone', label: 'iPhone', emoji: '📱', width: 1920, height: 1080, fps: 30, bitrate: 12_000_000, format: 'mp4' },
  { id: 'ipad', label: 'iPad', emoji: '🖥️', width: 2224, height: 1668, fps: 30, bitrate: 16_000_000, format: 'mp4' },
  { id: 'android', label: 'Android', emoji: '🤖', width: 1080, height: 1920, fps: 30, bitrate: 10_000_000, format: 'mp4' },
  { id: 'playstation', label: 'PlayStation', emoji: '🎮', width: 1920, height: 1080, fps: 60, bitrate: 20_000_000, format: 'mp4' },
]

function safeFileName(name: string): string {
  const cleaned = (name || '').replace(/[\\/:*?"<>|]+/g, '').trim()
  return cleaned || 'novacut-export'
}

export function ExportDialog() {
  const open = useEditor((s) => s.activeDialog === 'export')
  const exportState = useEditor((s) => s.exportState)
  const resetExport = useEditor((s) => s.resetExport)
  const openDialog = useEditor((s) => s.openDialog)
  const project = useEditor((s) => s.project)

  // UX60 Phase 3 — smart defaults: the last-used platform preset is
  // re-highlighted (NOT auto-applied — canvas changes stay explicit)
  const [presetId, setPresetId] = useState<string | null>(() => {
    const remembered = getSmartDefaultExportPreset()
    return remembered && EXPORT_PRESETS.some((p) => p.id === remembered) ? remembered : null
  })
  const [bitrate, setBitrate] = useState<number>(12_000_000)
  const [format, setFormat] = useState<ExportFormat>('webm')
  const [showCustom, setShowCustom] = useState(false)
  const [customW, setCustomW] = useState('')
  const [customH, setCustomH] = useState('')
  const [lastMime, setLastMime] = useState('video/webm')

  // v2: filename, audio bitrate, burn-in
  const [fileName, setFileName] = useState('')
  const [audioKbps, setAudioKbps] = useState(128)
  const [burnIn, setBurnIn] = useState(false)

  // Day 51: export bundle manager state
  const [bundles, setBundles] = useState<ExportBundle[]>([])
  const [appliedBundleId, setAppliedBundleId] = useState<string | null>(null)
  const [defaultBundleId, setDefaultId] = useState<string | null>(null)
  const [bundleName, setBundleName] = useState('')
  const [showSaveBundle, setShowSaveBundle] = useState(false)

  // v2: offline audio mixdown state
  const [audioFormat, setAudioFormat] = useState<AudioFormat>('wav')
  const [sampleRate, setSampleRate] = useState<'44100' | '48000'>('48000')
  const [channels, setChannels] = useState<'1' | '2'>('2')
  const [mp3Kbps, setMp3Kbps] = useState<'192' | '320'>('192')
  const [audioRendering, setAudioRendering] = useState(false)
  const [loudnessTarget, setLoudnessTarget] = useState<'off' | '-14' | '-16' | '-23'>('off')
  const [audioResult, setAudioResult] = useState<{ url: string; size: number; ext: 'wav' | 'mp3' } | null>(null)

  // Day 53: frame exports (GIF + PNG sequence)
  const [gifWidth, setGifWidth] = useState<'360' | '480' | '640'>('480')
  const [gifFps, setGifFps] = useState<'10' | '12' | '15'>('12')
  const [pngWidth, setPngWidth] = useState<'full' | '1280' | '960' | '640'>('full')
  const [pngFps, setPngFps] = useState<'12' | '24'>('12')
  const [frameBusy, setFrameBusy] = useState<'gif' | 'png' | null>(null)
  const [frameProgress, setFrameProgress] = useState(0)
  const [frameResult, setFrameResult] = useState<{ url: string; size: number; label: string; download: string } | null>(null)

  // Day 54: subtitles — burn toggle + sidecar format
  const [burnCaptions, setBurnCaptions] = useState(true)
  const [sidecarFormat, setSidecarFormat] = useState<'srt' | 'vtt' | 'ass'>('srt')

  // post-v1.1.0 — metadata, max render quality, device presets, source scaling
  const [meta, setMeta] = useState<ExportMetadata>({})
  const [embedMeta, setEmbedMeta] = useState(false)
  const [maxQuality, setMaxQuality] = useState(false)
  const sourceScaling = useEditor((s) => s.project.sourceScaling ?? 'cover')
  const setSourceScaling = useEditor((s) => s.setSourceScaling)

  // Day 55: branding kit — watermark + intro/outro auto-attach
  const [branding, setBrandingState] = useState<BrandingKit>(DEFAULT_BRANDING)
  const setBranding = (patch: Partial<BrandingKit>) =>
    setBrandingState((prev) => {
      const next = { ...prev, ...patch }
      saveBrandingKit(next)
      return next
    })

  // Day 56: export queue
  const queueJobs = useExportQueue((s) => s.jobs)
  const queueAutoDownload = useExportQueue((s) => s.autoDownload)
  const queueRendering = queueJobs.some((j) => j.status === 'rendering')
  const queuePending = queueJobs.filter((j) => j.status === 'queued').length

  const duration = projectDuration(project)
  const phase = exportState.phase
  const fps = project.fps
  // Day 55 — brandable assets (images and videos; videos also donate their poster as watermark)
  const mediaAssets = useEditor((s) => s.media)
  const brandableAssets = useMemo(() => mediaAssets.filter((a) => a.kind === 'image' || a.kind === 'video'), [mediaAssets])
  const introAsset = brandableAssets.find((a) => a.id === branding.introAssetId) ?? null
  const outroAsset = brandableAssets.find((a) => a.id === branding.outroAssetId) ?? null
  const introDur = branding.introEnabled && introAsset ? brandAssetDuration(introAsset) : 0
  const outroDur = branding.outroEnabled && outroAsset ? brandAssetDuration(outroAsset) : 0
  const brandAddsTime = introDur > 0 || outroDur > 0

  // browser-supported export containers (client-only API, safe fallback list)
  const supported = useMemo(() => supportedExportMimeTypes(), [])
  // post-v1.1.0 — HEVC probe (format option only when the browser truly records H.265)
  const hevcOk = useMemo(() => hevcSupported(), [])
  const webmLabel = supported.some((c) => c.format === 'webm' && c.mime.includes('vp9')) ? 'WebM (VP9)' : 'WebM (VP8)'
  const formatOptions: { format: ExportFormat; label: string; supported: boolean }[] = [
    { format: 'webm', label: webmLabel, supported: supported.some((c) => c.format === 'webm') },
    { format: 'mp4', label: 'MP4 (H.264)', supported: supported.some((c) => c.format === 'mp4') },
    // post-v1.1.0 — HEVC when the browser exposes a real recording path
    { format: 'mp4', label: 'MP4 (H.265/HEVC)', supported: hevcOk },
    // offline mezzanine containers — muxed by hand, not realtime
    { format: 'avi', label: 'AVI (MJPEG mezzanine)', supported: true },
    { format: 'mov', label: 'MOV (MJPEG mezzanine)', supported: true },
  ]
  const qualityId = EXPORT_QUALITY_PRESETS.find((q) => q.bitrate === bitrate)?.id ?? 'custom'
  const selectedMime =
    supported.find((c) => c.format === format)?.mime ?? (format === 'mp4' ? 'video/mp4' : 'video/webm')
  // Day 57: Web Share API capability (real per-mime probes)
  const shareFilesSupported = useMemo(() => canShareFiles(), [])
  const shareVideoMimeOk = useMemo(() => canShareThisMime(selectedMime), [selectedMime])
  const estimatedBytes = (bitrate * (duration + introDur + outroDur)) / 8
  const fpsOptions = useMemo(
    () => Array.from(new Set([24, 30, 60, fps])).sort((a, b) => a - b),
    [fps]
  )

  // caption sidecars — SRT, WebVTT and ASS built from AI caption clips
  const srtContent = useMemo(() => buildSrtFromCaptions(project.clips), [project.clips])
  const sidecarContent = useMemo(() => {
    if (sidecarFormat === 'vtt') return buildVttFromCaptions(project.clips)
    if (sidecarFormat === 'ass') return buildAssFromCaptions(project.clips, project.canvasWidth, project.canvasHeight)
    return srtContent
  }, [sidecarFormat, srtContent, project.clips, project.canvasWidth, project.canvasHeight])
  const captionCount = srtContent ? srtContent.trim().split('\n\n').length : 0

  // ---------------- Day 51: bundle manager handlers ----------------

  const applyBundle = (bundle: ExportBundle, opts?: { silent?: boolean }) => {
    const store = useEditor.getState()
    applyBundleToProject(bundle, store)
    setBitrate(bundle.bitrate)
    setFormat(bundle.format)
    setAudioKbps(bundle.audioKbps)
    setBurnIn(bundle.burnIn)
    setPresetId(null)
    setAppliedBundleId(bundle.id)
    if (!opts?.silent) toast.success(`Bundle applied — ${bundle.name} (${bundleSummary(bundle)})`)
  }

  const handleSaveBundle = () => {
    const name = bundleName.trim()
    if (!name) {
      toast.error('Give the bundle a name first')
      return
    }
    if (bundleNameTaken(name)) {
      toast.error(`A bundle named "${name}" already exists`)
      return
    }
    const saved = saveCustomBundle({
      name,
      width: project.canvasWidth,
      height: project.canvasHeight,
      fps: project.fps,
      bitrate,
      format: format === 'avi' || format === 'mov' ? 'mp4' : format, // bundles track MediaRecorder containers only
      audioKbps,
      burnIn,
    })
    setBundles(loadAllBundles())
    setAppliedBundleId(saved.id)
    setBundleName('')
    setShowSaveBundle(false)
    toast.success(`Bundle saved — ${saved.name} (${bundleSummary(saved)})`)
  }

  const handleDeleteBundle = (bundle: ExportBundle) => {
    if (deleteCustomBundle(bundle.id)) {
      setBundles(loadAllBundles())
      if (appliedBundleId === bundle.id) setAppliedBundleId(null)
      // deleting the default bundle clears it server-side (lib) — mirror that in state
      if (defaultBundleId === bundle.id) setDefaultId(null)
      toast.success(`Bundle deleted — ${bundle.name}`)
    }
  }

  const handleToggleDefault = (bundle: ExportBundle) => {
    const isDefault = defaultBundleId === bundle.id
    setDefaultBundleId(isDefault ? null : bundle.id)
    setDefaultId(isDefault ? null : bundle.id)
    toast.success(isDefault ? `Default cleared — ${bundle.name}` : `${bundle.name} is now the default bundle`)
  }

  // Day 52: quality ladder — one rung = resolution + fps + bitrate in a single hit
  const applyRung = (rung: LadderRung) => {
    const store = useEditor.getState()
    store.setCanvasSize(rung.width, rung.height)
    store.setFps(rung.fps)
    setBitrate(rung.bitrate)
    setPresetId(null)
    setAppliedBundleId(null)
    toast.success(`Quality rung set — ${rung.label} (${rung.sub})`)
  }

  const activeRung = matchLadderRung(project.canvasWidth, project.canvasHeight, fps, bitrate)

  // always start paused — the export loop drives the playhead itself
  useEffect(() => {
    if (open) {
      useEditor.getState().pause()
      setFileName(useEditor.getState().project.name || 'novacut-export')
      // Day 55: load the branding kit, dropping references to deleted assets
      setBrandingState(sanitizeBranding(loadBrandingKit(), useEditor.getState().media))
      // Day 51: refresh bundle list; auto-apply the default bundle when one is set
      const all = loadAllBundles()
      setBundles(all)
      const defId = getDefaultBundleId()
      setDefaultId(defId)
      const def = all.find((b) => b.id === defId)
      if (def) {
        applyBundle(def, { silent: true })
      }
    }
  }, [open])

  // free previous result blobs when the dialog closes
  useEffect(() => {
    if (!open && audioResult) {
      URL.revokeObjectURL(audioResult.url)
      setAudioResult(null)
    }
    if (!open && frameResult) {
      URL.revokeObjectURL(frameResult.url)
      setFrameResult(null)
    }
  }, [open, audioResult, frameResult])

  const handlePreset = (id: string) => {
    const preset = EXPORT_PRESETS.find((p) => p.id === id)
    if (!preset) return
    const store = useEditor.getState()
    setPresetId(preset.id)
    recordExportPreset(preset.id)
    setAppliedBundleId(null)
    setBitrate(preset.bitrate)
    store.setCanvasSize(preset.width, preset.height)
    store.setFps(preset.fps)
  }

  const toggleCustom = () => {
    if (!showCustom) {
      setCustomW(String(project.canvasWidth))
      setCustomH(String(project.canvasHeight))
    }
    setShowCustom(!showCustom)
  }

  const applyCustom = () => {
    const w = Math.round(Number(customW))
    const h = Math.round(Number(customH))
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 16 || h < 16 || w > 7680 || h > 4320) {
      toast.error('Enter a resolution between 16 × 16 and 7680 × 4320')
      return
    }
    useEditor.getState().setCanvasSize(w, h)
    setPresetId(null)
    setAppliedBundleId(null)
  }

  const handleStart = async () => {
    const store = useEditor.getState()
    // free any previous result blob before recording a new one
    if (store.exportState.url) URL.revokeObjectURL(store.exportState.url)
    store.pause()

    // Day 55 — branding kit: preload the watermark image BEFORE recording so
    // frame 1 already carries it, and swap in the transient intro/outro timeline
    let watermarkOpts: { url: string; position: WatermarkPosition; scale: number; opacity: number } | null = null
    if (branding.watermarkEnabled && branding.watermarkAssetId) {
      const asset = useEditor.getState().media.find((a) => a.id === branding.watermarkAssetId)
      if (asset) {
        const url = watermarkUrlForAsset(asset)
        try {
          await ensureImageLoaded(url)
          watermarkOpts = { url, position: branding.watermarkPosition, scale: branding.watermarkScale, opacity: branding.watermarkOpacity }
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Watermark image failed to load')
          return
        }
      } else {
        toast.warning('Watermark asset is missing — exporting without it')
      }
    }
    const originalProject = useEditor.getState().project
    const branded = buildBrandedTimeline(originalProject, useEditor.getState().media, branding)
    // Day 60 — the transient branded timeline must NEVER land in IndexedDB
    if (branded) useEditor.getState().pauseAutosave(true)
    if (branded) useEditor.setState({ project: branded.project })

    store.setExportState({ phase: 'recording', progress: 0 })
    try {
      // post-v1.1.0 — AVI/MOV mezzanine: OFFLINE frame walk + hand muxing
      // (no realtime recording; larger files, disclosed in the option label)
      if (format === 'avi' || format === 'mov') {
        const result = await exportMjpegContainer(useEditor.getState().project, {
          format,
          fps,
          width: useEditor.getState().project.canvasWidth,
          quality: maxQuality ? 0.92 : 0.82,
          maxQuality,
          title: embedMeta ? meta.title || originalProject.name : undefined,
          onProgress: (p) => useEditor.getState().setExportState({ progress: p }),
        })
        useEditor.getState().setExportState({
          phase: 'done',
          url: URL.createObjectURL(result.blob),
          sizeBytes: result.blob.size,
          durationMs: result.durationMs,
        })
        announce(`Export finished — the download is ready in the export dialog`)
        useEditor.getState().markExported()
        toast.success(`${format.toUpperCase()} mezzanine — ${result.frames} frames · ${result.width}×${result.height} · offline mux (faster than real time)`, { duration: 6000 })
        return
      }
      const result = await startExport({
        fps,
        videoBitsPerSecond: bitrate,
        format,
        audioBitsPerSecond: audioKbps * 1000,
        burnIn: burnIn ? 'timecode' : undefined,
        skipCaptions: !burnCaptions,
        watermark: watermarkOpts,
        onProgress: (p) => useEditor.getState().setExportState({ progress: p }),
      })
      setLastMime(result.mimeType)
      useEditor.getState().setExportState({
        phase: 'done',
        url: URL.createObjectURL(result.blob),
        sizeBytes: result.blob.size,
        durationMs: result.durationMs,
      })
      // UX60 Phase 6 (Days 44–45) — live-region: export ends off-focus
      announce('Export finished — the download is ready in the export dialog')
      // UX60 Day 7-8 — the checklist's "exported once" step flips here
      useEditor.getState().markExported()
      // Day 54 — honest disclosure when the audio engine could not start
      if (!result.audioIncluded) {
        toast.warning('Exported WITHOUT audio — the audio engine could not start in this environment', {
          duration: 8000,
        })
      }
    } catch (err) {
      const e = err as DOMException
      if (e.name === 'AbortError') {
        useEditor.getState().setExportState({ phase: 'cancelled' })
      } else {
        useEditor
          .getState()
          .setExportState({ phase: 'error', error: e instanceof Error ? e.message : 'Export failed' })
      }
    } finally {
      // Day 55 — restore the real project (the branded copy existed for THIS export only)
      if (branded) {
        useEditor.setState({ project: originalProject })
        useEditor.getState().setCurrentTime(0)
        // Day 60 — unpause autosave and flush the restored state to IndexedDB
        useEditor.getState().pauseAutosave(false)
      }
    }
  }

  const handleAudioExport = async () => {
    const store = useEditor.getState()
    store.pause()
    if (audioResult) {
      URL.revokeObjectURL(audioResult.url)
      setAudioResult(null)
    }
    setAudioRendering(true)
    try {
      const result = await exportProjectAudio(project, store.getMediaMap(), {
        sampleRate: sampleRate === '44100' ? 44100 : 48000,
        channels: channels === '1' ? 1 : 2,
        format: audioFormat,
        mp3Kbps: mp3Kbps === '320' ? 320 : 192,
        loudnessTarget: loudnessTarget === 'off' ? null : Number(loudnessTarget),
        metadata: embedMeta ? { ...meta, title: meta.title || project.name, creator: meta.creator || 'NovaCut Studio' } : undefined,
        onProgress: (p) => useEditor.getState().setExportState({ progress: p }),
      })
      const url = URL.createObjectURL(result.blob)
      setAudioResult({ url, size: result.blob.size, ext: result.extension })
      // auto-download, like the video flow
      const a = document.createElement('a')
      a.href = url
      a.download = `${safeFileName(fileName)}.${result.extension}`
      document.body.appendChild(a)
      a.click()
      a.remove()
      toast.success(
        result.lufs != null && loudnessTarget !== 'off'
          ? `Audio exported — ${result.lufs} LUFS (target ${loudnessTarget}, trim ${(result.loudnessGainDb ?? 0) >= 0 ? '+' : ''}${(result.loudnessGainDb ?? 0).toFixed(1)} dB)`
          : `Audio exported — ${formatBytes(result.blob.size)} ${result.extension.toUpperCase()}`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Audio export failed')
    } finally {
      setAudioRendering(false)
    }
  }

  const handleSidecarDownload = () => {
    if (!sidecarContent) return
    const mime = sidecarFormat === 'vtt' ? 'text/vtt;charset=utf-8' : sidecarFormat === 'ass' ? 'text/plain;charset=utf-8' : 'text/plain;charset=utf-8'
    const blob = new Blob([sidecarContent], { type: mime })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${safeFileName(fileName)}.${sidecarFormat}`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 4000)
    toast.success(`Subtitle sidecar (.${sidecarFormat}) downloaded`)
  }

  const handleFrameExport = async (kind: 'gif' | 'png') => {
    if (frameResult) {
      URL.revokeObjectURL(frameResult.url)
      setFrameResult(null)
    }
    setFrameBusy(kind)
    setFrameProgress(0)
    try {
      if (kind === 'gif') {
        const result = await exportGif(project, {
          fps: Number(gifFps),
          width: Number(gifWidth),
          onProgress: setFrameProgress,
        })
        const url = URL.createObjectURL(result.blob)
        const label = `GIF ${result.width}×${result.height} · ${result.frames} frames · ${formatBytes(result.blob.size)} · ${(result.durationMs / 1000).toFixed(1)}s`
        setFrameResult({ url, size: result.blob.size, label, download: `${safeFileName(fileName)}.gif` })
        const a = document.createElement('a')
        a.href = url
        a.download = `${safeFileName(fileName)}.gif`
        document.body.appendChild(a)
        a.click()
        a.remove()
        toast.success(`GIF exported — ${result.width}×${result.height}, ${result.frames} frames (${formatBytes(result.blob.size)})`)
      } else {
        const result = await exportPngSequence(project, {
          fps: Number(pngFps),
          width: pngWidth === 'full' ? project.canvasWidth : Number(pngWidth),
          onProgress: setFrameProgress,
        })
        const url = URL.createObjectURL(result.blob)
        const label = `PNG ×${result.frames} @ ${result.width}×${result.height} · ${formatBytes(result.blob.size)} · ${(result.durationMs / 1000).toFixed(1)}s`
        setFrameResult({ url, size: result.blob.size, label, download: `${safeFileName(fileName)}-frames.zip` })
        const a = document.createElement('a')
        a.href = url
        a.download = `${safeFileName(fileName)}-frames.zip`
        document.body.appendChild(a)
        a.click()
        a.remove()
        toast.success(`PNG sequence exported — ${result.frames} frames at ${result.width}×${result.height} (${formatBytes(result.blob.size)})`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Frame export failed')
    } finally {
      setFrameBusy(null)
      setFrameProgress(0)
    }
  }

  const handleAddToQueue = () => {
    let watermark: QueueJobSettings['watermark'] = null
    if (branding.watermarkEnabled && branding.watermarkAssetId) {
      const asset = mediaAssets.find((a) => a.id === branding.watermarkAssetId)
      if (asset) {
        watermark = { url: watermarkUrlForAsset(asset), position: branding.watermarkPosition, scale: branding.watermarkScale, opacity: branding.watermarkOpacity }
      }
    }
    const job = makeQueueJob({
      width: project.canvasWidth,
      height: project.canvasHeight,
      fps,
      bitrate,
      format: format === 'avi' || format === 'mov' ? 'mp4' : format, // queue renders via MediaRecorder
      audioKbps,
      burnIn,
      skipCaptions: !burnCaptions,
      watermark,
      branding,
      fileName: safeFileName(fileName),
    })
    useExportQueue.getState().add(job)
    void pumpQueue()
    toast.success(`Queued — ${queueSummary(job.settings)}${queueRendering || queuePending > 0 ? ' · starts after the current job' : ''}`)
  }

  const handleQueueAction = (job: QueueJob) => {
    if (job.status === 'rendering') {
      cancelExport() // the processor marks it cancelled and moves on
    } else {
      if (job.resultUrl) URL.revokeObjectURL(job.resultUrl)
      useExportQueue.getState().remove(job.id)
    }
  }

  // ---------------- Day 57: Web Share + clipboard helpers ----------------

  const shareVideoName = `${safeFileName(fileName)}.${extensionForMime(lastMime)}`

  const handleShareVideo = async () => {
    if (!exportState.url) return
    const outcome = await shareBlobAsFile(exportState.url, shareVideoName, lastMime, {
      title: fileName || 'NovaCut export',
      text: 'Made locally with NovaCut Studio — no watermark, no upload.',
    })
    toastShareOutcome(outcome, 'Video')
  }

  const handleCopyVideoSummary = async () => {
    const ok = await copyText(shareSummaryText(shareVideoName, exportState.sizeBytes ?? 0, `${project.canvasWidth}×${project.canvasHeight} · ${fps}fps`))
    if (ok) toast.success("Share summary copied — video files can't live on the clipboard, so this copies the details")
    else toast.error('Clipboard write failed')
  }

  const handleShareResult = async (url: string, download: string, mime: string, what: string) => {
    const outcome = await shareBlobAsFile(url, download, mime, { title: download })
    toastShareOutcome(outcome, what)
  }

  const handleCopySidecar = async () => {
    if (!sidecarContent) return
    const ok = await copyText(sidecarContent)
    if (ok) toast.success(`.${sidecarFormat} sidecar copied to clipboard`)
    else toast.error('Clipboard write failed')
  }

  const handleClose = (o: boolean) => {
    if (o) return
    if (useEditor.getState().exportState.phase === 'recording') cancelExport()
    openDialog(null)
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-h-[92dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Download className="h-4 w-4 text-fuchsia-400" />
            Export video
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-2">
            Rendered locally in your browser — nothing uploads.
            <Badge
              variant="outline"
              className="gap-1 border-emerald-400/40 bg-emerald-500/10 px-1.5 py-0 text-[9px] font-medium text-emerald-300"
            >
              <BadgeCheck className="h-3 w-3" />
              Watermark-free · 100% local
            </Badge>
          </DialogDescription>
        </DialogHeader>

        {/* ---------------- idle / preparing: settings ---------------- */}
        {(phase === 'idle' || phase === 'preparing') && (
          <div className="space-y-4">
            {/* Day 51: export bundle manager */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Package className="h-3.5 w-3.5 text-fuchsia-400" />
                  Export bundles
                </Label>
                <button
                  type="button"
                  onClick={() => setShowSaveBundle(!showSaveBundle)}
                  className="flex items-center gap-1 text-[11px] text-fuchsia-300 transition-colors hover:text-fuchsia-200"
                >
                  <Save className="h-3 w-3" />
                  {showSaveBundle ? 'Cancel' : 'Save current as bundle'}
                </button>
              </div>

              {showSaveBundle && (
                <div className="space-y-1 rounded-xl border border-(--nc-line) bg-(--nc-panel) p-2">
                  <div className="flex items-center gap-2">
                    <Input
                      value={bundleName}
                      onChange={(e) => setBundleName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveBundle()
                        if (e.key === 'Escape') setShowSaveBundle(false)
                      }}
                      placeholder="Bundle name — e.g. Client Master"
                      aria-label="Bundle name"
                      className="h-8 flex-1 border-(--nc-line) bg-(--nc-sheet) text-xs"
                      maxLength={40}
                    />
                    <Button type="button" size="sm" onClick={handleSaveBundle} className="h-8 px-3 text-xs">
                      Save
                    </Button>
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    Captures the canvas {project.canvasWidth}×{project.canvasHeight} · {project.fps} fps plus quality,
                    format, audio bitrate and burn-in as they are right now.
                  </p>
                </div>
              )}

              <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                {bundles.map((b) => {
                  const selected = appliedBundleId === b.id
                  const isDefault = defaultBundleId === b.id
                  return (
                    <div
                      key={b.id}
                      className={cn(
                        'group flex items-center gap-1 rounded-xl p-px transition-colors',
                        selected ? 'nc-gradient' : 'bg-(--nc-panel-strong) hover:bg-(--nc-line-strong)'
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => applyBundle(b)}
                        className="min-w-0 flex-1 rounded-[11px] bg-(--nc-sheet) px-3 py-1.5 text-left transition-colors hover:bg-(--nc-panel-strong)"
                      >
                        <span
                          className={cn('flex items-center gap-1.5 text-xs font-semibold', selected && 'nc-gradient-text')}
                        >
                          {b.name}
                          {isDefault && (
                            <Badge
                              variant="outline"
                              className="gap-0.5 border-amber-400/40 bg-amber-500/10 px-1 py-0 text-[8px] font-medium text-amber-300"
                            >
                              <Star className="h-2.5 w-2.5" />
                              default
                            </Badge>
                          )}
                        </span>
                        <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                          {bundleSummary(b)}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={isDefault ? `Clear default ${b.name}` : `Set ${b.name} as default bundle`}
                        title={isDefault ? 'Clear default' : 'Set as default'}
                        onClick={() => handleToggleDefault(b)}
                        className={cn(
                          'rounded-lg p-1.5 transition-colors',
                          isDefault ? 'text-amber-300' : 'text-muted-foreground/70 hover:text-amber-300'
                        )}
                      >
                        <Star className={cn('h-3.5 w-3.5', isDefault && 'fill-amber-300')} />
                      </button>
                      {!b.builtin && (
                        <button
                          type="button"
                          aria-label={`Delete bundle ${b.name}`}
                          title="Delete bundle"
                          onClick={() => handleDeleteBundle(b)}
                          className="mr-1.5 rounded-lg p-1.5 text-muted-foreground/70 transition-colors hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
              {defaultBundleId && (
                <p className="text-[10px] text-muted-foreground">
                  The default bundle auto-applies every time this dialog opens.
                </p>
              )}
            </div>

            {/* Day 52: quality ladder */}
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Gauge className="h-3.5 w-3.5 text-fuchsia-400" />
                Quality ladder
              </Label>
              <div className="flex flex-wrap gap-1.5">
                {QUALITY_LADDER.map((rung) => {
                  const active = activeRung?.id === rung.id
                  const est = (rung.bitrate * duration) / 8
                  return (
                    <button
                      key={rung.id}
                      type="button"
                      onClick={() => applyRung(rung)}
                      title={`${rung.width}×${rung.height} · ${rung.fps} fps · ${Math.round(rung.bitrate / 1_000_000)} Mbps`}
                      className={cn(
                        'rounded-xl border px-2.5 py-1.5 text-left transition-colors',
                        active
                          ? 'border-fuchsia-400/60 bg-fuchsia-500/10'
                          : 'border-(--nc-line) bg-(--nc-panel) hover:border-(--nc-line-strong) hover:bg-(--nc-panel-strong)'
                      )}
                    >
                      <span className={cn('block text-[11px] font-semibold', active && 'nc-gradient-text')}>
                        {rung.label}
                      </span>
                      <span className="block text-[9px] text-muted-foreground">
                        {rung.sub} · ~{formatBytes(est)}
                      </span>
                    </button>
                  )
                })}
              </div>
              {activeRung?.note && (
                <p className="flex items-start gap-1.5 text-[10px] text-amber-300/90">
                  <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                  {activeRung.note}
                </p>
              )}
              <p className="text-[10px] text-muted-foreground">
                Export runs in realtime — every rung takes about the project duration; heavier rungs just need more encode headroom.
              </p>
            </div>

            {/* platform presets */}
            <div className="space-y-1.5">
              <Label className="text-[11px] text-muted-foreground">Platform presets</Label>
              <div className="grid grid-cols-2 gap-2">
                {EXPORT_PRESETS.map((p) => {
                  const selected = presetId === p.id
                  return (
                    <div
                      key={p.id}
                      className={cn(
                        'rounded-xl p-px transition-colors',
                        selected ? 'nc-gradient' : 'bg-(--nc-panel-strong) hover:bg-(--nc-line-strong)'
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => handlePreset(p.id)}
                        className="w-full rounded-[11px] bg-(--nc-sheet) px-3 py-2 text-left transition-colors hover:bg-(--nc-panel-strong)"
                      >
                        <span className={cn('block text-xs font-semibold', selected && 'nc-gradient-text')}>
                          {p.label}
                        </span>
                        <span className="mt-0.5 block text-[10px] text-muted-foreground">
                          {p.width}×{p.height} · {p.sub}
                        </span>
                      </button>
                    </div>
                  )
                })}
              </div>
              {presetId && (
                <p className="flex items-center gap-1.5 text-[11px] text-fuchsia-300">
                  <MonitorPlay className="h-3.5 w-3.5" />
                  Canvas resized to match platform
                </p>
              )}
            </div>

            {/* file name */}
            <div className="space-y-1.5">
              <Label htmlFor="export-filename" className="text-[11px] text-muted-foreground">
                File name
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="export-filename"
                  value={fileName}
                  onChange={(e) => setFileName(e.target.value)}
                  placeholder="novacut-export"
                  className="h-9 flex-1 border-(--nc-line) bg-(--nc-panel) text-xs"
                />
                <span className="font-mono text-[10px] text-muted-foreground">.{extensionForMime(selectedMime)}</span>
              </div>
            </div>

            {/* quality + format */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-[11px] text-muted-foreground">Quality</Label>
                <Select
                  value={qualityId}
                  onValueChange={(v) => {
                    const q = EXPORT_QUALITY_PRESETS.find((item) => item.id === v)
                    if (q) setBitrate(q.bitrate)
                  }}
                >
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {EXPORT_QUALITY_PRESETS.map((q) => (
                      <SelectItem key={q.id} value={q.id} className="text-xs">
                        {q.label} · {Math.round(q.bitrate / 1_000_000)} Mbps
                      </SelectItem>
                    ))}
                    {qualityId === 'custom' && (
                      <SelectItem value="custom" disabled className="text-xs">
                        Custom · {(bitrate / 1_000_000).toFixed(1)} Mbps
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-[11px] text-muted-foreground">Format</Label>
                <Select value={format} onValueChange={(v) => setFormat(v as ExportFormat)}>
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {formatOptions.map((f) => (
                      // key includes the label — the two MP4 rows (H.264 / HEVC
                      // probe) share the 'mp4' value by design, so the bare
                      // format id would collide as a React key
                      <SelectItem key={f.format + f.label} value={f.format} disabled={!f.supported} className="text-xs">
                        {f.label}
                        {!f.supported && ' — not supported'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* free bitrate slider */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-[11px] text-muted-foreground">Target bitrate</Label>
                <span className="font-mono text-[11px] tabular-nums text-fuchsia-300">
                  {(bitrate / 1_000_000).toFixed(1)} Mbps
                </span>
              </div>
              <Slider
                aria-label="Target bitrate"
                min={1}
                max={40}
                step={0.5}
                value={[Math.round((bitrate / 1_000_000) * 2) / 2]}
                onValueChange={(v) => setBitrate(Math.round(v[0] * 1_000_000))}
                className="nc-gradient [&_[data-slot=slider-range]]:opacity-0 [&_[data-slot=slider-thumb]]:border-fuchsia-400"
              />
            </div>

            {/* resolution + frame rate */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-[11px] text-muted-foreground">Resolution</Label>
                <div className="flex h-9 items-center rounded-md border border-(--nc-line) bg-(--nc-panel) px-3 font-mono text-xs text-muted-foreground">
                  {project.canvasWidth} × {project.canvasHeight}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-[11px] text-muted-foreground">Frame rate</Label>
                <Select value={String(fps)} onValueChange={(v) => useEditor.getState().setFps(Number(v))}>
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {fpsOptions.map((f) => (
                      <SelectItem key={f} value={String(f)} className="text-xs">
                        {f} fps
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* post-v1.1.0 — device-optimized presets */}
            <div className="space-y-1.5" data-nc-device-presets>
              <Label className="text-[11px] text-muted-foreground">Device presets</Label>
              <div className="flex flex-wrap gap-1.5">
                {DEVICE_PRESETS.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    data-nc-device-preset={d.id}
                    onClick={() => {
                      const st = useEditor.getState()
                      st.setCanvasSize(d.width, d.height)
                      st.setFps(d.fps)
                      setBitrate(d.bitrate)
                      setFormat('mp4')
                      setPresetId(null)
                      setAppliedBundleId(null)
                      toast.success(`${d.label} — ${d.width}×${d.height} · ${d.fps} fps · ${d.format.toUpperCase()}`)
                    }}
                    className="rounded-full border border-(--nc-line) bg-(--nc-panel) px-2.5 py-1 text-[10px] text-muted-foreground transition hover:border-emerald-400/50 hover:text-foreground"
                  >
                    {d.emoji} {d.label}
                  </button>
                ))}
              </div>
              <p className="text-[9px] leading-snug text-muted-foreground/75">
                One tap sets resolution · fps · bitrate together (H.264/HEVC MP4 — device support depends on the player).
              </p>
            </div>

            {/* post-v1.1.0 — source scaling + max render quality */}
            <div className="grid grid-cols-2 gap-3" data-nc-quality-row>
              <div className="space-y-1.5">
                <Label className="text-[11px] text-muted-foreground">Source scaling</Label>
                <Select value={sourceScaling} onValueChange={(v) => setSourceScaling(v as 'cover' | 'contain' | 'stretch')}>
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cover" className="text-xs">Cover — fill, crop edges</SelectItem>
                    <SelectItem value="contain" className="text-xs">Contain — letterbox</SelectItem>
                    <SelectItem value="stretch" className="text-xs">Stretch — distort to fit</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-[11px] text-muted-foreground">Max render quality</Label>
                <div className="flex h-9 items-center gap-2 rounded-md border border-(--nc-line) bg-(--nc-panel) px-3" data-nc-max-quality-row>
                  <Switch checked={maxQuality} onCheckedChange={setMaxQuality} aria-label="Max render quality" data-nc-max-quality-switch />
                  <span className="text-[10px] text-muted-foreground/75">stepped downscale · high smoothing</span>
                </div>
              </div>
            </div>
            <p className="text-[9px] leading-snug text-muted-foreground/75">
              Source scaling refits EVERY clip when the canvas size changes (one undo). Max quality affects the offline exports (AVI/MOV/GIF/PNG); video recording stays browser-managed.
            </p>

            {/* post-v1.1.0 — metadata embedding */}
            <div className="space-y-2 rounded-lg border border-(--nc-line) bg-(--nc-panel-soft) p-2.5" data-nc-metadata>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Metadata</span>
                <span className="flex-1" />
                <Switch checked={embedMeta} onCheckedChange={setEmbedMeta} aria-label="Embed metadata" data-nc-metadata-switch />
              </div>
              {embedMeta && (
                <div className="grid grid-cols-2 gap-2">
                  <Input value={meta.title ?? ''} onChange={(e) => setMeta((m) => ({ ...m, title: e.target.value }))} placeholder="Title" className="h-8 text-xs" data-nc-meta-title />
                  <Input value={meta.creator ?? ''} onChange={(e) => setMeta((m) => ({ ...m, creator: e.target.value }))} placeholder="Creator" className="h-8 text-xs" data-nc-meta-creator />
                  <Input value={meta.comment ?? ''} onChange={(e) => setMeta((m) => ({ ...m, comment: e.target.value }))} placeholder="Comment / rights" className="col-span-2 h-8 text-xs" data-nc-meta-comment />
                  <p className="col-span-2 text-[9px] leading-snug text-muted-foreground/75">
                    Embedded where the container allows: WAV INFO chunks · PNG tEXt · MOV/AVI title. MediaRecorder streams (WebM/MP4) take no metadata — disclosed.
                  </p>
                </div>
              )}
            </div>

            {/* audio track + burn-in */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-[11px] text-muted-foreground">Audio bitrate</Label>
                <Select value={String(audioKbps)} onValueChange={(v) => setAudioKbps(Number(v))}>
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[96, 128, 192, 256].map((k) => (
                      <SelectItem key={k} value={String(k)} className="text-xs">
                        {k} kbps
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-end justify-between gap-3 rounded-md border border-(--nc-line) bg-(--nc-panel) px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-[11px] font-medium">Timecode burn-in</p>
                  <p className="text-[9px] text-muted-foreground">Stamp HH:MM.SS.FF on the picture</p>
                </div>
                <Switch
                  aria-label="Timecode burn-in"
                  checked={burnIn}
                  onCheckedChange={setBurnIn}
                  className="data-[state=checked]:bg-fuchsia-500"
                />
              </div>
            </div>

            {/* custom resolution (collapsible) */}
            <div>
              <button
                type="button"
                onClick={toggleCustom}
                className="flex h-7 w-fit items-center gap-1.5 rounded-lg bg-(--nc-panel) px-2 text-[11px] text-muted-foreground transition hover:bg-(--nc-panel-strong) hover:text-foreground"
              >
                <Settings2 className="h-3.5 w-3.5" />
                Custom resolution
                <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', showCustom && 'rotate-180')} />
              </button>
              {showCustom && (
                <div className="mt-2 flex items-center gap-2">
                  <Input
                    inputMode="numeric"
                    value={customW}
                    onChange={(e) => setCustomW(e.target.value)}
                    placeholder="Width"
                    aria-label="Custom width"
                    className="h-8 w-20 border-(--nc-line) bg-(--nc-panel) text-center font-mono text-xs"
                  />
                  <span className="text-xs text-muted-foreground">×</span>
                  <Input
                    inputMode="numeric"
                    value={customH}
                    onChange={(e) => setCustomH(e.target.value)}
                    placeholder="Height"
                    aria-label="Custom height"
                    className="h-8 w-20 border-(--nc-line) bg-(--nc-panel) text-center font-mono text-xs"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 border border-fuchsia-400/40 px-3 text-xs text-fuchsia-300 hover:bg-fuchsia-500/10 hover:text-fuchsia-200"
                    onClick={applyCustom}
                  >
                    Apply
                  </Button>
                </div>
              )}
            </div>

            {/* summary */}
            <div className="nc-glass space-y-1.5 rounded-xl px-3 py-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Estimated length</span>
                <span className="font-mono tabular-nums">
                  {formatTimecode(duration + introDur + outroDur, fps)}
                  {brandAddsTime && <span className="ml-1 text-[9px] text-rose-300">with branding</span>}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Estimated size</span>
                <span className="font-mono tabular-nums">{formatBytes(estimatedBytes)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">File</span>
                <span className="truncate font-mono text-[11px]">
                  {safeFileName(fileName)}.{extensionForMime(selectedMime)}
                </span>
              </div>
            </div>

            {/* Day 53: frame exports — GIF + PNG sequence */}
            <div className="rounded-xl border border-(--nc-line) bg-(--nc-panel) p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <FileImage className="h-4 w-4 shrink-0 text-violet-400" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold">Frame exports</p>
                    <p className="text-[10px] text-muted-foreground">
                      Offline frame walk — no realtime recording · {Math.round(duration * (frameBusy === 'png' ? Number(pngFps) : Number(gifFps)))} frames for the current selects
                    </p>
                  </div>
                </div>
              </div>
              <div className="mt-2.5 space-y-2">
                {/* GIF row */}
                <div className="flex items-center gap-2">
                  <span className="w-10 shrink-0 text-[10px] font-semibold text-muted-foreground">GIF</span>
                  <Select value={gifWidth} onValueChange={(v) => setGifWidth(v as typeof gifWidth)}>
                    <SelectTrigger aria-label="GIF width" className="h-8 w-28 text-[11px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="360" className="text-[11px]">360 px wide</SelectItem>
                      <SelectItem value="480" className="text-[11px]">480 px wide</SelectItem>
                      <SelectItem value="640" className="text-[11px]">640 px wide</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={gifFps} onValueChange={(v) => setGifFps(v as typeof gifFps)}>
                    <SelectTrigger aria-label="GIF fps" className="h-8 w-24 text-[11px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="10" className="text-[11px]">10 fps</SelectItem>
                      <SelectItem value="12" className="text-[11px]">12 fps</SelectItem>
                      <SelectItem value="15" className="text-[11px]">15 fps</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    size="sm"
                    disabled={duration <= 0 || frameBusy !== null}
                    onClick={() => void handleFrameExport('gif')}
                    className="ml-auto h-8 shrink-0 rounded-lg border border-violet-400/40 bg-violet-500/10 px-3 text-xs font-semibold text-violet-300 hover:bg-violet-500/20"
                  >
                    {frameBusy === 'gif' ? `Encoding… ${Math.round(frameProgress * 100)}%` : 'Export GIF'}
                  </Button>
                </div>
                {/* PNG sequence row */}
                <div className="flex items-center gap-2">
                  <span className="w-10 shrink-0 text-[10px] font-semibold text-muted-foreground">PNG</span>
                  <Select value={pngWidth} onValueChange={(v) => setPngWidth(v as typeof pngWidth)}>
                    <SelectTrigger aria-label="PNG width" className="h-8 w-28 text-[11px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="full" className="text-[11px]">Full width</SelectItem>
                      <SelectItem value="1280" className="text-[11px]">1280 px</SelectItem>
                      <SelectItem value="960" className="text-[11px]">960 px</SelectItem>
                      <SelectItem value="640" className="text-[11px]">640 px</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={pngFps} onValueChange={(v) => setPngFps(v as typeof pngFps)}>
                    <SelectTrigger aria-label="PNG fps" className="h-8 w-24 text-[11px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="12" className="text-[11px]">12 fps</SelectItem>
                      <SelectItem value="24" className="text-[11px]">24 fps</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    size="sm"
                    disabled={duration <= 0 || frameBusy !== null}
                    onClick={() => void handleFrameExport('png')}
                    className="ml-auto h-8 shrink-0 rounded-lg border border-violet-400/40 bg-violet-500/10 px-3 text-xs font-semibold text-violet-300 hover:bg-violet-500/20"
                  >
                    {frameBusy === 'png' ? `Zipping… ${Math.round(frameProgress * 100)}%` : 'Export .zip'}
                  </Button>
                </div>
              </div>
              <p className="mt-1.5 flex items-center gap-1 text-[10px] text-muted-foreground">
                <Images className="h-3 w-3 shrink-0" />
                GIF quantizes to 256 colors per frame at reduced size/fps — the ZIP holds numbered PNGs (frame_00001.png…)
              </p>
              {frameResult && !frameBusy && (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-violet-500/10 px-2.5 py-1.5">
                  <span className="truncate font-mono text-[10px] text-violet-300">{frameResult.label}</span>
                  <span className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Share ${frameResult.download}`}
                      title="Share via the OS sheet (when the device accepts this file type)"
                      disabled={!shareFilesSupported}
                      onClick={() => void handleShareResult(frameResult.url, frameResult.download, frameResult.download.endsWith('.gif') ? 'image/gif' : 'application/zip', frameResult.download.endsWith('.gif') ? 'GIF' : 'PNG sequence')}
                      className="rounded p-1 text-violet-300 transition-colors hover:text-violet-200 disabled:opacity-30"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                    </button>
                    <a
                      href={frameResult.url}
                      download={frameResult.download}
                      className="flex items-center gap-1 text-[10px] font-semibold text-violet-300 underline-offset-2 hover:underline"
                    >
                      <Download className="h-3 w-3" />
                      Download again
                    </a>
                  </span>
                </div>
              )}
            </div>

            {/* audio-only mixdown */}
            <div className="rounded-xl border border-(--nc-line) bg-(--nc-panel) p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <AudioLines className="h-4 w-4 shrink-0 text-emerald-400" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold">Audio only</p>
                    <p className="text-[10px] text-muted-foreground">
                      Offline mixdown — full FX, fades, duck · faster than real time
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  disabled={duration <= 0 || audioRendering}
                  onClick={() => void handleAudioExport()}
                  className="h-8 shrink-0 rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
                >
                  {audioRendering ? 'Rendering…' : 'Export audio'}
                </Button>
              </div>
              <div className="mt-2.5 grid grid-cols-3 gap-2">
                <Select value={audioFormat} onValueChange={(v) => setAudioFormat(v as AudioFormat)}>
                  <SelectTrigger aria-label="Audio format" className="h-8 w-full text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="wav" className="text-[11px]">WAV · lossless</SelectItem>
                    <SelectItem value="mp3" className="text-[11px]">MP3 · compressed</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={sampleRate} onValueChange={(v) => setSampleRate(v as '44100' | '48000')}>
                  <SelectTrigger aria-label="Sample rate" className="h-8 w-full text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="48000" className="text-[11px]">48 kHz</SelectItem>
                    <SelectItem value="44100" className="text-[11px]">44.1 kHz</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={channels} onValueChange={(v) => setChannels(v as '1' | '2')}>
                  <SelectTrigger aria-label="Channels" className="h-8 w-full text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="2" className="text-[11px]">Stereo</SelectItem>
                    <SelectItem value="1" className="text-[11px]">Mono</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {/* Day 30 — loudness normalize: two-pass BS.1770 measurement */}
              <div className="mt-2 flex items-center gap-2" data-nc-loudness-row>
                <span className="text-[10px] text-muted-foreground">Loudness</span>
                <Select value={loudnessTarget} onValueChange={(v) => setLoudnessTarget(v as 'off' | '-14' | '-16' | '-23')}>
                  <SelectTrigger aria-label="Loudness target" className="h-7 w-36 text-[11px]" data-nc-loudness-select>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="off" className="text-[11px]">Off — mix as-is</SelectItem>
                    <SelectItem value="-14" className="text-[11px]">−14 LUFS · streaming</SelectItem>
                    <SelectItem value="-16" className="text-[11px]">−16 LUFS · podcast</SelectItem>
                    <SelectItem value="-23" className="text-[11px]">−23 LUFS · broadcast</SelectItem>
                  </SelectContent>
                </Select>
                <span className="text-[10px] text-muted-foreground/70">two-pass measure + trim</span>
              </div>
              {audioFormat === 'mp3' && (
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-[10px] text-muted-foreground">MP3 bitrate</span>
                  <Select value={mp3Kbps} onValueChange={(v) => setMp3Kbps(v as '192' | '320')}>
                    <SelectTrigger aria-label="MP3 bitrate" className="h-7 w-24 text-[11px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="192" className="text-[11px]">192 kbps</SelectItem>
                      <SelectItem value="320" className="text-[11px]">320 kbps</SelectItem>
                    </SelectContent>
                  </Select>
                  <span className="text-[10px] text-muted-foreground">· renders at 44.1 kHz</span>
                </div>
              )}
              {audioRendering && (
                <p className="mt-2 animate-pulse text-[10px] text-emerald-300">Mixing offline — no waiting on playback…</p>
              )}
              {audioResult && !audioRendering && (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-emerald-500/10 px-2.5 py-1.5">
                  <span className="font-mono text-[10px] text-emerald-300">
                    {safeFileName(fileName)}.{audioResult.ext} · {formatBytes(audioResult.size)}
                  </span>
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Share audio ${safeFileName(fileName)}`}
                      title="Share via the OS sheet (when the device accepts audio files)"
                      disabled={!shareFilesSupported}
                      onClick={() => void handleShareResult(audioResult.url, `${safeFileName(fileName)}.${audioResult.ext}`, audioResult.ext === 'wav' ? 'audio/wav' : 'audio/mpeg', 'Audio')}
                      className="rounded p-1 text-emerald-300 transition-colors hover:text-emerald-200 disabled:opacity-30"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                    </button>
                    <a
                      href={audioResult.url}
                      download={`${safeFileName(fileName)}.${audioResult.ext}`}
                      className="flex items-center gap-1 text-[10px] font-semibold text-emerald-300 underline-offset-2 hover:underline"
                    >
                      <Download className="h-3 w-3" />
                      Download again
                    </a>
                  </span>
                </div>
              )}
            </div>

            {/* captions sidecar */}
            <div className="rounded-xl border border-(--nc-line) bg-(--nc-panel) p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Captions className="h-4 w-4 shrink-0 text-sky-400" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold">Subtitles &amp; captions</p>
                    <p className="text-[10px] text-muted-foreground">
                      {captionCount > 0
                        ? `${captionCount} caption${captionCount > 1 ? 's' : ''} from AI Auto Captions`
                        : 'Run AI Auto Captions first — caption clips become sidecar cues'}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={`Copy ${sidecarFormat} to clipboard`}
                    title="Copy the caption text to the clipboard"
                    disabled={!sidecarContent}
                    onClick={() => void handleCopySidecar()}
                    className="flex h-8 items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/10 px-2.5 text-xs font-semibold text-sky-300 transition-colors hover:bg-sky-500/20 disabled:opacity-30"
                  >
                    <Copy className="h-3 w-3" />
                    Copy
                  </button>
                  <Button
                    size="sm"
                    disabled={!sidecarContent}
                    onClick={handleSidecarDownload}
                    className="h-8 shrink-0 rounded-lg border border-sky-400/40 bg-sky-500/10 px-3 text-xs font-semibold text-sky-300 hover:bg-sky-500/20"
                  >
                    Download .{sidecarFormat}
                  </Button>
                </div>
              </div>

              {/* Day 54 — burn toggle + sidecar format */}
              <div className="mt-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold">Burn captions into the exported video</p>
                    <p className="text-[10px] text-muted-foreground">
                      Off = captions stay OUT of the picture — ship them as the sidecar instead. Preview always shows them.
                    </p>
                  </div>
                  <Switch
                    aria-label="Burn captions into exported video"
                    checked={burnCaptions}
                    onCheckedChange={(v) => setBurnCaptions(v)}
                    className="shrink-0"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-muted-foreground">Sidecar format</span>
                  <Select value={sidecarFormat} onValueChange={(v) => setSidecarFormat(v as typeof sidecarFormat)}>
                    <SelectTrigger aria-label="Sidecar format" className="h-7 w-32 text-[11px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="srt" className="text-[11px]">SubRip (.srt)</SelectItem>
                      <SelectItem value="vtt" className="text-[11px]">WebVTT (.vtt)</SelectItem>
                      <SelectItem value="ass" className="text-[11px]">SubStation (.ass)</SelectItem>
                    </SelectContent>
                  </Select>
                  {sidecarFormat === 'ass' && captionCount > 0 && (
                    <span className="text-[10px] text-muted-foreground/70">style from the first caption</span>
                  )}
                </div>
              </div>
            </div>

            {/* Day 55: branding kit — watermark + intro/outro auto-attach */}
            <div className="overflow-hidden rounded-xl border border-(--nc-line) bg-(--nc-panel) p-3" data-nc-branding-card>
              <div className="flex items-center gap-2">
                <Stamp className="h-4 w-4 shrink-0 text-rose-400" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold">Branding kit</p>
                  <p className="text-[10px] text-muted-foreground">Watermark + intro/outro — applied to this export only</p>
                </div>
              </div>

              {/* watermark row */}
              <div className="mt-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold">Logo watermark</p>
                    <p className="text-[10px] text-muted-foreground">Painted on the exported picture — preview unaffected</p>
                  </div>
                  <Switch
                    aria-label="Logo watermark"
                    checked={branding.watermarkEnabled}
                    onCheckedChange={(v) => setBranding({ watermarkEnabled: v })}
                    className="shrink-0 data-[state=checked]:bg-rose-500"
                  />
                </div>
                {branding.watermarkEnabled && (
                  <div className="space-y-2 rounded-lg bg-(--nc-sheet) p-2">
                    <div className="flex items-center gap-2">
                      <Select
                        value={branding.watermarkAssetId ?? ''}
                        onValueChange={(v) => setBranding({ watermarkAssetId: v })}
                      >
                        <SelectTrigger aria-label="Watermark asset" className="h-7 min-w-0 flex-1 text-[11px]">
                          <SelectValue placeholder="Pick an asset…" />
                        </SelectTrigger>
                        <SelectContent>
                          {brandableAssets.map((a) => (
                            <SelectItem key={a.id} value={a.id} className="text-[11px]">
                              {a.name}{a.kind === 'video' ? ' (poster)' : ''}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select
                        value={branding.watermarkPosition}
                        onValueChange={(v) => setBranding({ watermarkPosition: v as WatermarkPosition })}
                      >
                        <SelectTrigger aria-label="Watermark corner" className="h-7 w-24 shrink-0 text-[11px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="tl" className="text-[11px]">Top left</SelectItem>
                          <SelectItem value="tr" className="text-[11px]">Top right</SelectItem>
                          <SelectItem value="bl" className="text-[11px]">Bottom left</SelectItem>
                          <SelectItem value="br" className="text-[11px]">Bottom right</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-10 shrink-0 text-[10px] text-muted-foreground">Size</span>
                      <Slider
                        aria-label="Watermark size"
                        min={5}
                        max={40}
                        step={1}
                        value={[Math.round(branding.watermarkScale * 100)]}
                        onValueChange={(v) => setBranding({ watermarkScale: v[0] / 100 })}
                        className="flex-1 [&_[data-slot=slider-thumb]]:border-rose-400"
                      />
                      <span className="w-8 shrink-0 text-right font-mono text-[10px] tabular-nums text-rose-300">
                        {Math.round(branding.watermarkScale * 100)}%
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-10 shrink-0 text-[10px] text-muted-foreground">Opacity</span>
                      <Slider
                        aria-label="Watermark opacity"
                        min={10}
                        max={100}
                        step={5}
                        value={[Math.round(branding.watermarkOpacity * 100)]}
                        onValueChange={(v) => setBranding({ watermarkOpacity: v[0] / 100 })}
                        className="flex-1 [&_[data-slot=slider-thumb]]:border-rose-400"
                      />
                      <span className="w-8 shrink-0 text-right font-mono text-[10px] tabular-nums text-rose-300">
                        {Math.round(branding.watermarkOpacity * 100)}%
                      </span>
                    </div>
                    <p className="text-[10px] text-muted-foreground/70">
                      Video picks use their poster frame as the watermark image.
                    </p>
                  </div>
                )}
              </div>

              {/* intro / outro rows */}
              <div className="mt-2 space-y-1.5">
                {([
                  { key: 'intro' as const, label: 'Intro — auto-attach first', asset: introAsset, id: branding.introAssetId, dur: introDur },
                  { key: 'outro' as const, label: 'Outro — auto-attach last', asset: outroAsset, id: branding.outroAssetId, dur: outroDur },
                ]).map((row) => (
                  <div key={row.key} className="flex items-center gap-2">
                    <Switch
                      aria-label={row.label}
                      checked={branding[`${row.key}Enabled`]}
                      onCheckedChange={(v) => setBranding({ [`${row.key}Enabled`]: v } as Partial<BrandingKit>)}
                      className="shrink-0 data-[state=checked]:bg-rose-500"
                    />
                    <span className="w-32 shrink-0 text-[11px] font-medium">{row.label}</span>
                    {branding[`${row.key}Enabled`] ? (
                      <Select value={row.id ?? ''} onValueChange={(v) => setBranding({ [`${row.key}AssetId`]: v } as Partial<BrandingKit>)}>
                        <SelectTrigger aria-label={`${row.key} asset`} className="h-7 min-w-0 flex-1 text-[11px]">
                          <SelectValue placeholder="Pick an asset…" />
                        </SelectTrigger>
                        <SelectContent>
                          {brandableAssets.map((a) => (
                            <SelectItem key={a.id} value={a.id} className="text-[11px]">
                              {a.name} · {a.kind === 'image' ? '2.5s' : `${a.duration.toFixed(1)}s`}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <span className="flex-1 text-[10px] text-muted-foreground/75">off</span>
                    )}
                  </div>
                ))}
              </div>
              {brandAddsTime && (
                <p className="mt-1.5 text-[10px] text-rose-300/90">
                  This export runs ~{formatTimecode(duration + introDur + outroDur, fps)} — the intro/outro are attached for THIS export only; your project timeline is restored untouched afterwards.
                </p>
              )}
            </div>

            {/* Day 56: export queue */}
            <div className="rounded-xl border border-(--nc-line) bg-(--nc-panel) p-3" data-nc-queue-card>
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <ListVideo className="h-4 w-4 shrink-0 text-teal-400" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold">
                      Export queue
                      {queueJobs.length > 0 && (
                        <Badge variant="outline" className="ml-1.5 border-teal-400/40 bg-teal-500/10 px-1.5 py-0 text-[9px] text-teal-300">
                          {queueJobs.length}
                        </Badge>
                      )}
                    </p>
                    <p className="text-[10px] text-muted-foreground">Renders one at a time — keeps draining with this dialog closed</p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-[10px] text-muted-foreground">Auto-dl</span>
                  <Switch
                    aria-label="Auto download queue results"
                    checked={queueAutoDownload}
                    onCheckedChange={(v) => useExportQueue.getState().setAutoDownload(v)}
                    className="data-[state=checked]:bg-teal-500"
                  />
                </div>
              </div>

              <Button
                size="sm"
                disabled={duration <= 0}
                onClick={handleAddToQueue}
                className="mt-2 h-8 w-full rounded-lg border border-teal-400/40 bg-teal-500/10 px-3 text-xs font-semibold text-teal-300 hover:bg-teal-500/20"
              >
                <Plus className="h-3.5 w-3.5" />
                Add current settings to queue
              </Button>

              {queueJobs.length > 0 && (
                <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto pr-1">
                  {queueJobs.map((job) => (
                    <div key={job.id} className="nc-mi-lift rounded-lg bg-(--nc-sheet) px-2.5 py-1.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            'h-1.5 w-1.5 shrink-0 rounded-full',
                            job.status === 'queued' && 'bg-muted-foreground',
                            job.status === 'rendering' && 'animate-pulse bg-fuchsia-400',
                            job.status === 'done' && 'bg-emerald-400',
                            job.status === 'failed' && 'bg-rose-400',
                            job.status === 'cancelled' && 'bg-yellow-400'
                          )}
                        />
                        <span className="min-w-0 flex-1 truncate text-[11px] font-medium">{job.label}</span>
                        <span className="shrink-0 font-mono text-[9px] text-muted-foreground">{queueSummary(job.settings)}</span>
                        {job.status === 'done' && job.resultUrl ? (
                          <a
                            href={job.resultUrl}
                            download={`${job.settings.fileName}.${job.resultExt}`}
                            aria-label={`Download ${job.label}`}
                            className="shrink-0 rounded p-0.5 text-emerald-300 hover:text-emerald-200"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                        ) : (
                          <button
                            type="button"
                            aria-label={job.status === 'rendering' ? `Cancel ${job.label}` : `Remove ${job.label}`}
                            onClick={() => handleQueueAction(job)}
                            className="shrink-0 rounded p-0.5 text-muted-foreground/75 transition-colors hover:text-rose-400"
                          >
                            {job.status === 'rendering' ? <Ban className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                          </button>
                        )}
                      </div>
                      {job.status === 'rendering' && (
                        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-(--nc-panel-strong)">
                          <div className="nc-gradient h-full rounded-full transition-all" style={{ width: `${Math.max(3, job.progress * 100)}%` }} />
                        </div>
                      )}
                      {job.status === 'failed' && (
                        <p className="mt-0.5 truncate text-[9px] text-rose-300">{job.error}</p>
                      )}
                      {job.status === 'done' && (
                        <p className="mt-0.5 text-[9px] text-emerald-300/80">{formatBytes(job.sizeBytes ?? 0)} · .{job.resultExt}</p>
                      )}
                      {job.status === 'cancelled' && <p className="mt-0.5 text-[9px] text-yellow-300/80">cancelled before finishing</p>}
                    </div>
                  ))}
                </div>
              )}
              {queueJobs.some((j) => j.status !== 'queued' && j.status !== 'rendering') && (
                <button
                  type="button"
                  onClick={() => useExportQueue.getState().clearFinished()}
                  className="mt-1.5 text-[10px] text-muted-foreground transition-colors hover:text-foreground"
                >
                  Clear finished jobs
                </button>
              )}
              <p className="mt-1.5 text-[10px] text-muted-foreground/70">
                Jobs run strictly one at a time on the single render engine — queued jobs wait for any direct export to finish, and the tab must stay visible while a job records.
              </p>
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <p className="text-[11px] leading-relaxed text-amber-200">
                Keep this tab visible and in the foreground while exporting video — browsers pause hidden tabs. The
                audio mixdown does not need the tab in focus.
              </p>
            </div>

            {duration <= 0 && (
              <p className="text-[11px] text-rose-300">Timeline is empty — add some clips before exporting.</p>
            )}

            <Button
              variant="ghost"
              disabled={duration <= 0 || queueRendering}
              onClick={() => void handleStart()}
              className="nc-gradient nc-glow-hover h-10 w-full rounded-xl font-semibold text-white hover:opacity-90"
            >
              <Download className="h-4 w-4" />
              {queueRendering ? `Queue rendering — ${queuePending} waiting…` : 'Start export'}
            </Button>
          </div>
        )}

        {/* ---------------- recording: live progress ---------------- */}
        {(phase === 'recording' || phase === 'finalizing') && (
          <div className="space-y-4 py-2">
            <div className="text-center">
              <div className="nc-gradient-text text-3xl font-bold tabular-nums">
                {Math.round(exportState.progress * 100)}%
              </div>
              <p className="mt-1.5 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-500 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" />
                </span>
                {phase === 'finalizing' ? 'Finalizing the file…' : 'Recording in real time…'}
              </p>
            </div>

            {/* Day 55-56 — film-strip progress: segments fill as the render advances */}
            <ExportFilmStrip
              progress={phase === 'finalizing' ? 1 : exportState.progress}
              finalizing={phase === 'finalizing'}
            />

            <div className="h-2 w-full overflow-hidden rounded-full bg-(--nc-panel-strong)">
              <div
                className="nc-gradient h-full rounded-full transition-all"
                style={{ width: `${Math.max(2, exportState.progress * 100)}%` }}
              />
            </div>

            <div className="flex items-center justify-between font-mono text-xs tabular-nums text-muted-foreground">
              <span>{formatTimecode(duration * exportState.progress, fps)}</span>
              <span>{formatTimecode(duration, fps)}</span>
            </div>

            <Button
              variant="outline"
              className="h-9 w-full border-rose-500/40 text-xs text-rose-300 hover:bg-rose-500/10 hover:text-rose-200"
              onClick={cancelExport}
            >
              Cancel export
            </Button>
          </div>
        )}

        {/* ---------------- done: result ---------------- */}
        {phase === 'done' && (
          <div className="space-y-3">
            <div className="text-center">
              {/* Day 55-56 — one-shot success burst behind the check (restrained, brand palette) */}
              <ExportSuccessBurst />
              <p className="nc-gradient-text mt-2 font-bold">Export complete!</p>
              <div className="mt-2 flex items-center justify-center gap-2">
                <span className="rounded-md border border-(--nc-line) bg-(--nc-panel) px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                  {formatBytes(exportState.sizeBytes ?? 0)}
                </span>
                <span className="rounded-md border border-(--nc-line) bg-(--nc-panel) px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                  {((exportState.durationMs ?? 0) / 1000).toFixed(1)}s
                </span>
                <span className="rounded-md border border-(--nc-line) bg-(--nc-panel) px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                  {extensionForMime(lastMime).toUpperCase()}
                </span>
              </div>
            </div>

            {exportState.url && (
              <video
                src={exportState.url}
                controls
                className="mt-1 max-h-56 w-full rounded-lg border border-(--nc-line)"
              />
            )}

            <Button asChild className="nc-gradient h-10 w-full rounded-xl font-semibold text-white hover:opacity-90">
              <a
                href={exportState.url}
                download={`${safeFileName(fileName)}.${extensionForMime(lastMime)}`}
              >
                <Download className="h-4 w-4" />
                Download video
              </a>
            </Button>

            {/* Day 57 — Web Share + clipboard */}
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="outline"
                disabled={!exportState.url || !shareVideoMimeOk}
                title={shareVideoMimeOk ? 'Open the OS share sheet with the video file' : "This device's share sheet can't take video files"}
                onClick={() => void handleShareVideo()}
                className="h-9 rounded-xl border-(--nc-line) text-xs hover:bg-(--nc-panel-strong)"
              >
                <Share2 className="h-3.5 w-3.5" />
                Share video
              </Button>
              <Button
                variant="outline"
                onClick={() => void handleCopyVideoSummary()}
                className="h-9 rounded-xl border-(--nc-line) text-xs hover:bg-(--nc-panel-strong)"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy summary
              </Button>
            </div>
            {!shareVideoMimeOk && (
              <p className="text-[10px] text-muted-foreground">
                The OS share sheet on this device can't take video files (typical on desktop) — download first, then attach anywhere. On phones the Share button hands the real file to the system sheet.
              </p>
            )}

            <Button
              variant="ghost"
              className="h-9 w-full text-xs text-muted-foreground hover:text-foreground"
              onClick={resetExport}
            >
              Export again
            </Button>
          </div>
        )}

        {/* ---------------- error ---------------- */}
        {phase === 'error' && (
          <div className="space-y-3 py-2 text-center">
            <XCircle className="mx-auto h-10 w-10 text-rose-400" />
            <p className="font-semibold">Export failed</p>
            <p className="text-xs text-muted-foreground">
              {exportState.error ?? 'Something went wrong while recording.'}
            </p>
            <Button
              variant="ghost"
              className="nc-gradient h-10 w-full rounded-xl font-semibold text-white hover:opacity-90"
              onClick={resetExport}
            >
              Try again
            </Button>
          </div>
        )}

        {/* ---------------- cancelled ---------------- */}
        {phase === 'cancelled' && (
          <div className="space-y-3 py-2 text-center">
            <PauseCircle className="mx-auto h-10 w-10 text-yellow-400" />
            <p className="font-semibold">Export cancelled</p>
            <p className="text-xs text-muted-foreground">The recording was stopped before finishing.</p>
            <Button
              variant="ghost"
              className="nc-gradient h-10 w-full rounded-xl font-semibold text-white hover:opacity-90"
              onClick={resetExport}
            >
              Start again
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export default ExportDialog
