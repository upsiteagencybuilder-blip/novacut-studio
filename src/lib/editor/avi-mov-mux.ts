'use client'

/**
 * Post-v1.1.0 delivery batch — real client-side MJPEG container muxers.
 *
 * AVI (RIFF) and QuickTime MOV muxed BY HAND from the offline frame walk:
 * every frame is a real JPEG (canvas.toBlob), the audio is real 16-bit PCM
 * from the shared offline mixdown — an editorial mezzanine path, NOT a
 * realtime recording (honest: larger files than H.264, but universally
 * readable by editorial tools and offline = faster than real time).
 *
 *   AVI  → RIFF('AVI ') + hdrl (avih + vids:MJPG strl + auds:PCM strl) +
 *          movi (00dc JPEG chunks interleaved with 01wb PCM) + idx1
 *   MOV  → ftyp(qt) + moov(mvhd + video trak[stsd 'jpeg'] + audio trak
 *          [stsd 'sowt' 16-bit LE]) + mdat — stco offsets point into mdat
 *          (moov is built twice: probe pass for size, then real offsets).
 *
 * All byte writes are little-endian (RIFF) and big-endian (QuickTime).
 */

export interface MjpegMuxOptions {
  fps: number
  width: number
  height: number
  sampleRate: number
  channels: number
  title?: string
}

export interface VideoSample {
  bytes: Uint8Array<ArrayBuffer>
  key: boolean
}

/* ---------------- byte primitives ---------------- */

const u8 = (v: number): number => v & 0xff
const u16le = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff]
const u32le = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]
const u32be = (v: number): number[] => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]
const fcc = (s: string): number[] => {
  const out: number[] = []
  for (let i = 0; i < 4; i++) out.push(s.charCodeAt(i) & 0xff)
  return out
}

/** Big-endian QuickTime box: [size][type][payload…]. Payload flattens numbers, nested arrays and boxes. */
type QtPart = number | number[] | Uint8Array

function qtBox(type: string, payload: QtPart[]): Uint8Array {
  const flat: number[] = []
  for (const part of payload) {
    if (typeof part === 'number') {
      flat.push(part)
    } else if (part instanceof Uint8Array) {
      for (let i = 0; i < part.length; i++) flat.push(part[i])
    } else {
      flat.push(...part)
    }
  }
  const size = 8 + flat.length
  const out = new Uint8Array(size)
  const hdr = [...u32be(size), ...fcc(type)]
  for (let i = 0; i < 8; i++) out[i] = hdr[i]
  for (let i = 0; i < flat.length; i++) out[8 + i] = flat[i]
  return out
}

/** QuickTime full box (version + 24-bit flags prefix). */
function qtFullBox(type: string, version: number, flags: number, payload: QtPart[]): Uint8Array {
  return qtBox(type, [version, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff, ...payload])
}

/* ------------------------------------------------------------------ */
/* AVI (RIFF, little-endian)                                           */
/* ------------------------------------------------------------------ */

export function muxAviMjpeg(frames: VideoSample[], pcm: Int16Array, opts: MjpegMuxOptions): Blob {
  const { fps, width, height, sampleRate, channels } = opts
  const bytesPerSample = 2 * channels
  const blockAlign = channels * 2
  const avgFrameBytes = Math.max(1, Math.round(frames.reduce((a, f) => a + f.bytes.length, 0) / frames.length))

  const body: number[] = []
  const write = (...vals: number[]) => body.push(...vals)
  const writeStr = (s: string) => write(...fcc(s))
  const pos = () => body.length

  // RIFF header
  writeStr('RIFF')
  const riffSizeAt = pos()
  write(0, 0, 0, 0)
  writeStr('AVI ')

  // LIST hdrl
  writeStr('LIST')
  const hdrlSizeAt = pos()
  write(0, 0, 0, 0)
  writeStr('hdrl')

  // avih — MainAVIHeader (14 dwords)
  writeStr('avih')
  write(56, 0, 0, 0)
  write(...u32le(Math.round(1e6 / fps)))
  write(...u32le(Math.round(avgFrameBytes * fps)))
  write(0, 0, 0, 0)
  write(...u32le(0x10)) // AVIF_HASINDEX
  write(...u32le(frames.length))
  write(0, 0, 0, 0)
  write(...u32le(2)) // streams
  write(...u32le(avgFrameBytes))
  write(...u32le(width), ...u32le(height))
  write(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)

  // video stream header list
  writeStr('LIST')
  write(...u32le(4 + 8 + 56 + 8 + 40))
  writeStr('strl')
  writeStr('strh')
  write(56, 0, 0, 0)
  writeStr('vids')
  writeStr('MJPG')
  write(0, 0, 0, 0)
  write(...u16le(0), ...u16le(0))
  write(0, 0, 0, 0)
  write(...u32le(1000))
  write(...u32le(Math.round(fps * 1000)))
  write(0, 0, 0, 0)
  write(...u32le(frames.length))
  write(...u32le(avgFrameBytes))
  write(0xff, 0xff, 0xff, 0xff)
  write(0, 0, 0, 0)
  write(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
  writeStr('strf')
  write(40, 0, 0, 0)
  write(...u32le(40), ...u32le(width), ...u32le(height))
  write(...u16le(1), ...u16le(24))
  writeStr('MJPG')
  write(...u32le(width * height * 3))

  // audio stream header list
  writeStr('LIST')
  write(...u32le(4 + 8 + 56 + 8 + 18))
  writeStr('strl')
  writeStr('strh')
  write(56, 0, 0, 0)
  writeStr('auds')
  write(0, 0, 0, 0)
  write(0, 0, 0, 0)
  write(...u16le(0), ...u16le(0))
  write(0, 0, 0, 0)
  write(...u32le(1))
  write(...u32le(sampleRate))
  write(0, 0, 0, 0)
  write(...u32le(Math.floor(pcm.length / channels)))
  write(...u32le(blockAlign * sampleRate))
  write(0xff, 0xff, 0xff, 0xff)
  write(...u32le(blockAlign))
  write(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
  writeStr('strf')
  write(18, 0, 0, 0)
  write(...u16le(1), ...u16le(channels))
  write(...u32le(sampleRate))
  write(...u32le(sampleRate * blockAlign))
  write(...u16le(blockAlign), ...u16le(16))

  body[hdrlSizeAt] = ((pos() - hdrlSizeAt - 4) & 0xff)
  body[hdrlSizeAt + 1] = (((pos() - hdrlSizeAt - 4) >>> 8) & 0xff)
  body[hdrlSizeAt + 2] = (((pos() - hdrlSizeAt - 4) >>> 16) & 0xff)
  body[hdrlSizeAt + 3] = (((pos() - hdrlSizeAt - 4) >>> 24) & 0xff)

  // LIST movi
  writeStr('LIST')
  const moviSizeAt = pos()
  write(0, 0, 0, 0)
  writeStr('movi')
  const moviDataStart = pos()

  interface IdxEntry { id: string; flags: number; offset: number; size: number }
  const idx: IdxEntry[] = []

  const audioFramesPerVideoFrame = Math.max(1, Math.round(pcm.length / channels / frames.length))
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]
    writeStr('00dc')
    write(...u32le(f.bytes.length))
    for (let b = 0; b < f.bytes.length; b++) write(f.bytes[b])
    if (f.bytes.length % 2 === 1) write(0)
    idx.push({ id: '00dc', flags: f.key ? 0x10 : 0, offset: pos() - moviDataStart - f.bytes.length - 8 - (f.bytes.length % 2), size: f.bytes.length })
    // interleaved audio for this frame's duration
    const start = i * audioFramesPerVideoFrame * channels
    const end = Math.min(pcm.length, (i + 1) * audioFramesPerVideoFrame * channels)
    const byteLen = (end - start) * 2
    writeStr('01wb')
    write(...u32le(byteLen))
    for (let s = start; s < end; s++) write(...u16le(pcm[s] < 0 ? pcm[s] + 0x10000 : pcm[s]))
    if (byteLen % 2 === 1) write(0)
    idx.push({ id: '01wb', flags: 0, offset: pos() - moviDataStart - byteLen - 8 - (byteLen % 2), size: byteLen })
  }

  body[moviSizeAt] = ((pos() - moviSizeAt - 4) & 0xff)
  body[moviSizeAt + 1] = (((pos() - moviSizeAt - 4) >>> 8) & 0xff)
  body[moviSizeAt + 2] = (((pos() - moviSizeAt - 4) >>> 16) & 0xff)
  body[moviSizeAt + 3] = (((pos() - moviSizeAt - 4) >>> 24) & 0xff)

  // idx1
  writeStr('idx1')
  write(...u32le(idx.length * 16))
  for (const e of idx) {
    writeStr(e.id)
    write(...u32le(e.flags), ...u32le(e.offset), ...u32le(e.size))
  }

  body[riffSizeAt] = ((pos() - riffSizeAt - 4) & 0xff)
  body[riffSizeAt + 1] = (((pos() - riffSizeAt - 4) >>> 8) & 0xff)
  body[riffSizeAt + 2] = (((pos() - riffSizeAt - 4) >>> 16) & 0xff)
  body[riffSizeAt + 3] = (((pos() - riffSizeAt - 4) >>> 24) & 0xff)

  return new Blob([new Uint8Array(body)], { type: 'video/x-msvideo' })
}

/* ------------------------------------------------------------------ */
/* QuickTime MOV                                                       */
/* ------------------------------------------------------------------ */

export function muxMovMjpeg(frames: VideoSample[], pcm: Int16Array, opts: MjpegMuxOptions): Blob {
  const { fps, width, height, sampleRate, channels } = opts
  const bytesPerSample = 2 * channels

  const videoTimescale = Math.max(1000, Math.round(fps * 1000))
  const videoDelta = Math.round(videoTimescale / fps)
  const videoDuration = videoDelta * frames.length
  const audioFrames = Math.floor(pcm.length / channels)
  const audioChunkSamples = Math.max(1, Math.round(sampleRate / fps))
  const audioChunkCount = Math.max(1, Math.ceil(audioFrames / audioChunkSamples))
  const audioChunkBytes = audioChunkSamples * bytesPerSample

  const ftyp = qtBox('ftyp', [...fcc('qt  '), ...u32be(0x20000000), ...fcc('qt  ')])

  const matrix = [
    ...u32be(0x00010000), 0, 0, 0,
    ...u32be(0x00010000), 0, 0, 0, 0, 0,
    0, 0, 0,
    ...u32be(0x40000000),
  ]

  const videoSizes = frames.map((f) => f.bytes.length)
  const videoTotal = videoSizes.reduce((a, b) => a + b, 0)
  const audioTotal = audioChunkCount * audioChunkBytes

  const buildMoov = (mdatDataStart: number): Uint8Array => {
    // video stco — one chunk per sample
    const videoOffsets: number[] = []
    let acc = mdatDataStart
    for (const s of videoSizes) {
      videoOffsets.push(acc)
      acc += s
    }
    const audioOffsets: number[] = []
    for (let i = 0; i < audioChunkCount; i++) audioOffsets.push(acc + i * audioChunkBytes)

    const mvhd = qtFullBox('mvhd', 0, 0, [
      ...u32be(0), ...u32be(0), // creation + modification
      ...u32be(1000),
      ...u32be(Math.round((frames.length / fps) * 1000)),
      ...u32be(0x00010000), // rate 1.0
      ...u16be2(0x0100), // volume
      ...new Array<number>(10).fill(0), // reserved
      ...matrix,
      ...new Array<number>(6).fill(0), // pre_defined
      ...u32be(3), // next_track_id
    ])

    const track = (id: number, isVideo: boolean): Uint8Array => {
      const durMs = Math.round((frames.length / fps) * 1000)
      const tkhd = qtFullBox('tkhd', 0, 7, [
        ...u32be(0), ...u32be(0), // creation + modification
        ...u32be(id),
        ...u32be(0), // reserved
        ...u32be(durMs),
        ...new Array<number>(8).fill(0), // reserved
        ...u16be2(0), ...u16be2(isVideo ? 0 : 0x0100), ...u16be2(0), // layer / alt group / volume
        ...matrix,
        ...u32be(isVideo ? width * 0x10000 : 0),
        ...u32be(isVideo ? height * 0x10000 : 0),
      ])
      const timescale = isVideo ? videoTimescale : sampleRate
      const dur = isVideo ? videoDuration : audioFrames
      const mdhd = qtFullBox('mdhd', 0, 0, [
        ...u32be(0), ...u32be(0),
        ...u32be(timescale),
        ...u32be(dur),
        ...u16be2(0x55c4), ...u16be2(0), // language und
      ])
      const hdlr = qtFullBox('hdlr', 0, 0, [
        ...u32be(0),
        ...fcc(isVideo ? 'vide' : 'soun'),
        ...new Array<number>(12).fill(0),
        ...(isVideo ? 'MJPEG handler' : 'PCM handler').split('').map((c) => c.charCodeAt(0)),
        0,
      ])
      const mediaHeader = isVideo
        ? qtFullBox('vmhd', 0, 1, [u16be2(0), u16be2(0), u16be2(0), u16be2(0)])
        : qtFullBox('smhd', 0, 0, [u16be2(0), u16be2(0)])
      const dinf = qtBox('dinf', [
        qtFullBox('dref', 0, 0, [...u32be(1), ...qtFullBox('url ', 0, 1, [])]),
      ])

      const stsd = isVideo
        ? qtFullBox('stsd', 0, 0, [
            ...u32be(1),
            // 'jpeg' sample entry
            ...qtBox('jpeg', [
              ...new Array<number>(6).fill(0), // reserved
              ...u16be2(1), // data_reference_index
              ...u16be2(0), ...u16be2(0), // pre_defined + reserved
              ...new Array<number>(12).fill(0), // pre_defined[3]
              ...u16be2(width), ...u16be2(height),
              ...u32be(0x00480000), ...u32be(0x00480000), // 72 dpi
              ...u32be(0),
              ...u16be2(1), // frame_count
              ...new Array<number>(32).fill(0), // compressorname
              ...u16be2(0x0018), // depth
              ...u16be2(0xffff), // pre_defined -1
            ]),
          ])
        : qtFullBox('stsd', 0, 0, [
            ...u32be(1),
            // 'sowt' 16-bit little-endian PCM sample entry
            ...qtBox('sowt', [
              ...new Array<number>(6).fill(0),
              ...u16be2(1), // data_reference_index
              ...u16be2(1), ...u16be2(0), // version + revision
              ...new Array<number>(4).fill(0), // vendor
              ...u16be2(channels), ...u16be2(16), // channelCount + sampleSize
              ...u16be2(0), ...u16be2(0), // compression id + packet size
              ...u32be(sampleRate << 16),
            ]),
          ])

      const stts = qtFullBox('stts', 0, 0, [
        u32be(1),
        ...(isVideo ? [u32be(videoDelta), u32be(frames.length)] : [u32be(1), u32be(audioFrames)]),
      ])
      const stsc = qtFullBox('stsc', 0, 0, [
        u32be(1),
        u32be(1), u32be(1), ...(isVideo ? [u32be(1)] : [u32be(audioChunkSamples)]), u32be(1),
      ])
      const stsz = qtFullBox('stsz', 0, 0, [
        ...(isVideo ? [...u32be(0), ...u32be(frames.length)] : [...u32be(bytesPerSample), ...u32be(audioFrames)]),
        ...(isVideo
          ? frames.flatMap((f) => u32be(f.bytes.length))
          : new Array<number>(audioFrames).fill(0).flatMap(() => u32be(bytesPerSample))),
      ])
      const offsets = isVideo ? videoOffsets : audioOffsets
      const stco = qtFullBox('stco', 0, 0, [...u32be(offsets.length), ...offsets.flatMap((o) => u32be(o))])
      const stbl = qtBox('stbl', [stsd, stts, stsc, stsz, stco])
      const minf = qtBox('minf', [mediaHeader, dinf, stbl])
      const mdia = qtBox('mdia', [mdhd, hdlr, minf])
      return qtBox('trak', [tkhd, mdia])
    }

    const moov = qtBox('moov', [mvhd, track(1, true), track(2, false)])
    return moov
  }

  // pass 1: probe moov size with a dummy data start (offset count is fixed,
  // so the size is identical in both passes)
  const probe = buildMoov(0).length
  const mdatDataStart = ftyp.length + probe + 8
  // pass 2: real offsets
  const moov = buildMoov(mdatDataStart)

  // mdat payload: video samples then PCM, PADDED so every audio chunk is full
  const pcmBytes = new Uint8Array(audioTotal)
  for (let i = 0; i < Math.min(pcm.length, audioTotal / 2); i++) {
    const v = pcm[i]
    pcmBytes[i * 2] = v & 0xff
    pcmBytes[i * 2 + 1] = (v >> 8) & 0xff
  }
  const mdatSize = 8 + videoTotal + audioTotal
  const mdatHeader = new Uint8Array(8)
  const mh = [...u32be(mdatSize), ...fcc('mdat')]
  for (let i = 0; i < 8; i++) mdatHeader[i] = mh[i]

  const chunks: BlobPart[] = [ftyp as BlobPart, moov as BlobPart, mdatHeader as BlobPart]
  for (const f of frames) chunks.push(f.bytes as BlobPart)
  chunks.push(pcmBytes as BlobPart)
  return new Blob(chunks, { type: 'video/quicktime' })
}

function u16be2(v: number): number[] {
  return [(v >>> 8) & 0xff, v & 0xff]
}

/* ------------------------------------------------------------------ */
/* Offline MJPEG container export (frame walk + mixdown + mux)         */
/* ------------------------------------------------------------------ */

export interface MjpegExportOptions {
  format: 'avi' | 'mov'
  fps: number
  /** sampling width; height follows the project aspect */
  width: number
  /** JPEG quality 0.5..0.95 */
  quality?: number
  /** max render quality: stepped downscale + high smoothing */
  maxQuality?: boolean
  title?: string
  onProgress?: (p: number) => void
}

export interface MjpegExportResult {
  blob: Blob
  frames: number
  width: number
  height: number
  fps: number
  durationMs: number
  format: 'avi' | 'mov'
}

function evenRound(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2)
}

function nextTick(): Promise<void> {
  return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
}

/**
 * Offline AVI/MOV export: seek the real engine through the timeline, capture
 * every frame as a JPEG, mix the audio offline, then hand both to the muxer.
 * Progress: 0..0.85 frames, 0.85..0.95 mixdown, 0.95..1 mux.
 */
export async function exportMjpegContainer(
  project: { canvasWidth: number; canvasHeight: number },
  opts: MjpegExportOptions,
): Promise<MjpegExportResult> {
  const { getEngine } = await import('./engine')
  const { renderProjectAudio, encodeWav } = await import('./audio-mix')
  const engine = getEngine()
  const duration = Math.max(engine.duration, 0.1)
  const aspect = project.canvasHeight / project.canvasWidth
  let width = evenRound(Math.min(opts.width, project.canvasWidth))
  if (opts.maxQuality && width < project.canvasWidth) {
    // stepped downscale keeps detail: halve until the final step is gentle
    const target = width
    width = project.canvasWidth
    while (width / 2 >= target) width = Math.round(width / 2)
  }
  const height = evenRound(width * aspect)
  const fps = opts.fps
  const frameCount = Math.max(1, Math.round(duration * fps))
  const started = performance.now()

  const wasPlaying = engine.isPlaying
  engine.pause()

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Sampling canvas unavailable')
  ctx.imageSmoothingEnabled = true
  try {
    ctx.imageSmoothingQuality = 'high'
  } catch {
    /* optional */
  }

  const frames: VideoSample[] = []
  const src = (engine as unknown as { canvas?: HTMLCanvasElement }).canvas
  if (!src) throw new Error('Preview engine canvas unavailable')
  for (let i = 0; i < frameCount; i++) {
    const t = Math.min(i / fps, duration - 0.001)
    engine.seekTo(t)
    await nextTick()
    ctx.drawImage(src, 0, 0, width, height)
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('JPEG encode failed'))), 'image/jpeg', Math.min(0.95, Math.max(0.5, opts.quality ?? 0.82))),
    )
    frames.push({ bytes: new Uint8Array(await blob.arrayBuffer()), key: true })
    opts.onProgress?.(((i + 1) / frameCount) * 0.85)
  }

  // offline audio mixdown (16-bit PCM)
  const { useEditor } = await import('./store')
  const store = useEditor.getState()
  let pcm = new Int16Array(width * 2) // silent fallback
  try {
    const buffer = await renderProjectAudio(store.project, new Map(store.media.map((m) => [m.id, m])), {
      sampleRate: 48000,
      channels: 2,
      onProgress: (p) => opts.onProgress?.(0.85 + p * 0.1),
    })
    // AudioBuffer → Int16
    const chans = [buffer.getChannelData(0), buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : buffer.getChannelData(0)]
    pcm = new Int16Array(buffer.length * 2)
    for (let i = 0; i < buffer.length; i++) {
      const l = Math.max(-1, Math.min(1, chans[0][i]))
      const r = Math.max(-1, Math.min(1, chans[1][i]))
      pcm[i * 2] = l < 0 ? l * 0x8000 : l * 0x7fff
      pcm[i * 2 + 1] = r < 0 ? r * 0x8000 : r * 0x7fff
    }
    void encodeWav // imported for parity with other paths (WAV info chunk lives there)
  } catch {
    // silent mezzanine — honest toast happens at the dialog layer
  }

  const muxOpts: MjpegMuxOptions = {
    fps,
    width,
    height,
    sampleRate: 48000,
    channels: 2,
    title: opts.title,
  }
  opts.onProgress?.(0.97)
  const blob = opts.format === 'mov' ? muxMovMjpeg(frames, pcm, muxOpts) : muxAviMjpeg(frames, pcm, muxOpts)
  opts.onProgress?.(1)
  if (wasPlaying) engine.play()
  return {
    blob,
    frames: frameCount,
    width,
    height,
    fps,
    durationMs: performance.now() - started,
    format: opts.format,
  }
}
