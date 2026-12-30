import { boxAt, boxes, child } from './fmp4'

export interface Picture { codec: string; description?: Uint8Array; data: Uint8Array }
/** Each read returns an owned buffer of precisely the requested length. */
export type ReadBytes = (at: number, size: number) => Promise<Uint8Array>

/** A keyframe larger than this is not read for a preview (a 4K one is a few MB). */
export const MAX_FRAME = 8 << 20
const hex = (value: number): string => value.toString(16).padStart(2, '0')

/** `hvc1.1.6.L120.90`: the name of an H.265 stream's profile, tier and level, from its configuration record (ISO 14496-15, E.3). */
function hevcCodec(record: Uint8Array): string | undefined {
  if (record.length < 13) return undefined
  const space = ['', 'A', 'B', 'C'][record[1] >> 6], tier = record[1] & 0x20 ? 'H' : 'L', profile = record[1] & 0x1f
  // The compatibility flags are written with their bits in the other order.
  let flags = ((record[2] << 24) | (record[3] << 16) | (record[4] << 8) | record[5]) >>> 0, reversed = 0
  for (let bit = 0; bit < 32; bit++) { reversed = ((reversed << 1) | (flags & 1)) >>> 0; flags >>>= 1 }
  const constraints = [...record.subarray(6, 12)]
  while (constraints.length && !constraints[constraints.length - 1]) constraints.pop()
  return [`hvc1.${space}${profile}`, reversed.toString(16), `${tier}${record[12]}`, ...constraints.map(byte => byte.toString(16))].join('.')
}

type Format = 'avc' | 'hevc' | 'av1'
export function previewCodec(kind: Format, record: Uint8Array): string | undefined {
  if (kind === 'hevc') return hevcCodec(record)
  if (record.length < 4) return
  if (kind === 'avc') return `avc1.${hex(record[1])}${hex(record[2])}${hex(record[3])}`
  // AV1CodecConfigurationRecord, AV1-ISOBMFF section 2.3 and section 5.
  if (record[0] !== 0x81) return
  const profile = record[1] >> 5, level = String(record[1] & 31).padStart(2, '0')
  const depth = record[2] & 0x40 ? (record[2] & 0x20 ? '12' : '10') : '08'
  return `av01.${profile}.${level}${record[2] & 0x80 ? 'H' : 'M'}.${depth}`
}

// A preview reads one independently decodable sample. No index of all frames,
// no extra work when writing a recording. Never cross the committed segment.
export const MAX_METADATA = 1 << 20
const viewOf = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

interface Video {
  id: number
  description: Uint8Array
  codec: string
  size: number
  flags: number
  entry: number
}

/** A visual sample entry, plus the defaults a fragment may omit (trex).
 * HLS uses a single video rendition per init. Reject encrypted or ambiguous sample entries. */
export function initVideo(init: Uint8Array): Video | undefined {
  const view = viewOf(init)
  const moov = child(init, { start: 0, body: 0, end: init.length, type: '' }, 'moov')
  if (!moov) return
  for (const track of boxes(init, moov.body, moov.end)) {
    if (track.type !== 'trak') continue
    const tkhd = child(init, track, 'tkhd'), mdia = child(init, track, 'mdia')
    if (!tkhd || !mdia || tkhd.end - tkhd.body < 24 || init[tkhd.body] > 1) continue
    const id = view.getUint32(tkhd.body + (init[tkhd.body] ? 20 : 12))
    const hdlr = child(init, mdia, 'hdlr')
    if (!id || !hdlr || hdlr.body + 12 > hdlr.end || view.getUint32(hdlr.body + 8) !== 0x76696465) continue // vide
    const minf = child(init, mdia, 'minf'), stbl = minf && child(init, minf, 'stbl'), stsd = stbl && child(init, stbl, 'stsd')
    if (!stsd || stsd.body + 8 > stsd.end || view.getUint32(stsd.body + 4) !== 1) return
    const entry = boxAt(view, stsd.body + 8, stsd.end)
    if (!entry || entry.body + 78 > entry.end) return
    const format = entry.type === 'avc1' || entry.type === 'avc3' ? 'avc'
      : entry.type === 'hev1' || entry.type === 'hvc1' ? 'hevc' : entry.type === 'av01' ? 'av1' : undefined
    if (!format) return
    const config = child(init, { ...entry, body: entry.body + 78 }, format === 'avc' ? 'avcC' : format === 'hevc' ? 'hvcC' : 'av1C')
    if (!config) return
    const description = init.slice(config.body, config.end)
    const codec = previewCodec(format, description)
    if (!codec) return
    const video = { id, codec, description, size: 0, flags: 0, entry: 1 }
    const mvex = child(init, moov, 'mvex')
    if (mvex) for (const trex of boxes(init, mvex.body, mvex.end)) {
      if (trex.type !== 'trex' || trex.body + 24 > trex.end || view.getUint32(trex.body + 4) !== id) continue
      video.entry = view.getUint32(trex.body + 8)
      video.size = view.getUint32(trex.body + 16)
      video.flags = view.getUint32(trex.body + 20)
      break
    }
    return video
  }
}

interface Sample { at: number; size: number }
/** First sample of a video track in a fragment, in moof-relative coordinates.
 * An audio fragment may come first. A present but unusable video run ends this lookup. */
function firstVideo(moof: Uint8Array, video: Video): Sample | null | undefined {
  const view = viewOf(moof), root = boxAt(view, 0, moof.length)
  if (!root) return null
  let priorTrack = false
  for (const traf of boxes(moof, root.body, root.end)) {
    if (traf.type !== 'traf') continue
    const tfhd = child(moof, traf, 'tfhd')
    if (!tfhd || tfhd.body + 8 > tfhd.end) return null
    if (view.getUint32(tfhd.body + 4) !== video.id) { priorTrack = true; continue }
    const tf = view.getUint32(tfhd.body)
    // HLS requires movie-fragment relative addressing. Only the four optional
    // defaults and default-base-is-moof are valid here (no external base or empty track).
    if ((tf & ~0x02003a) || (priorTrack && !(tf & 0x020000))) return null
    let p = tfhd.body + 8
    const field = (flag: number, standard: number): number => {
      if (!(tf & flag)) return standard
      p += 4
      return p <= tfhd.end ? view.getUint32(p - 4) : 0
    }
    if (field(2, video.entry) !== 1) return null
    if (tf & 8) p += 4
    let size = field(16, video.size), flags = field(32, video.flags)
    if (p > tfhd.end) return null
    const trun = child(moof, traf, 'trun')
    if (!trun || trun.body + 12 > trun.end) return null
    const tr = view.getUint32(trun.body), count = view.getUint32(trun.body + 4)
    if ((tr & ~0x01000f05) || !count || !(tr & 1) || ((tr & 4) && (tr & 0x400))) return null
    const at = view.getInt32(trun.body + 8)
    p = trun.body + 12
    const stride = [0x100, 0x200, 0x400, 0x800].reduce((n, flag) => n + (tr & flag ? 4 : 0), 0)
    if (p + (tr & 4 ? 4 : 0) + count * stride > trun.end) return null
    if (tr & 4) { flags = view.getUint32(p); p += 4 }
    if (tr & 0x100) p += 4
    if (tr & 0x200) { size = view.getUint32(p); p += 4 }
    if (tr & 0x400) flags = view.getUint32(p)
    // A dependent first picture needs other samples. A hover must never decode a GOP.
    if (!size || size > MAX_FRAME || at < moof.length || (flags & 0x10000) || (flags & 0x03000000) === 0x01000000) return null
    return { at, size }
  }
}

/** Read a small window for box headers. Skip unrelated media by offset and
 * require the entire sample, including its last byte, inside a single mdat. */
export async function fragmentPicture(video: Video, length: number, read: ReadBytes): Promise<Picture | undefined> {
  let base = 0, at = 0, budget = MAX_METADATA
  let window: Uint8Array = new Uint8Array(0)
  let view = viewOf(window), sample: Sample | undefined
  while (at + 8 <= length) {
    if (Math.min(at + 16, length) > base + window.length) {
      const size = Math.min(8192, length - at)
      if ((budget -= size) < 0) return
      window = await read(at, size)
      view = viewOf(window)
      base = at
    }
    const box = boxAt(view, at - base, length - base)
    if (!box) return
    if (box.type === 'moof') {
      if (sample) return
      const size = box.end - box.start
      if (box.end > window.length && (budget -= size) < 0) return
      const moof = box.end <= window.length ? window.subarray(box.start, box.end) : await read(at, size)
      const sync = firstVideo(moof, video)
      if (sync === null) return
      if (sync) sample = { at: at + sync.at, size: sync.size }
    } else if (box.type === 'mdat' && sample && sample.at < base + box.end) {
      if (sample.at < base + box.body || sample.at + sample.size > base + box.end) return
      const data = sample.at + sample.size <= base + window.length
        ? window.slice(sample.at - base, sample.at - base + sample.size) : await read(sample.at, sample.size)
      return { codec: video.codec, description: video.description, data }
    }
    at = base + box.end
  }
}
