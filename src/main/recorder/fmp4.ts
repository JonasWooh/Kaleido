/**
 * 录像 of an HLS stream in fragmented MP4: the fragments carry the time since the broadcaster's encoder started (weeks,
 * on a channel that never stops), so segments appended as they come make a file whose picture begins weeks into its
 * timeline. Move decode (`tfdt`) and index (`sidx`) times together so a file begins at zero. All tracks are moved by the
 * same moment, each in its own time scale, so sound and picture stay as they were to each other. Only those few bytes
 * are changed, in place.
 */

export interface Box { type: string; start: number; body: number; end: number }

/** The header must be in the view. During a preview the payload may still be on disk. */
export function boxAt(view: DataView, at: number, end: number): Box | undefined {
  const headerEnd = Math.min(view.byteLength, end)
  if (at + 8 > headerEnd) return
  let size = view.getUint32(at), body = at + 8
  if (size === 1) {
    if (at + 16 > headerEnd) return
    const large = view.getBigUint64(at + 8)
    if (large > BigInt(end - at)) return
    size = Number(large)
    body = at + 16
  } else if (size === 0) size = end - at
  if (size < body - at || size > end - at) return
  const type = String.fromCharCode(view.getUint8(at + 4), view.getUint8(at + 5), view.getUint8(at + 6), view.getUint8(at + 7))
  return { type, start: at, body, end: at + size }
}

export function* boxes(bytes: Uint8Array, from: number, to: number): Generator<Box> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = from; at + 8 <= to;) {
    const box = boxAt(view, at, to)
    if (!box) return
    yield box
    at = box.end
  }
}
export const child = (bytes: Uint8Array, parent: Box, type: string): Box | undefined => { for (const box of boxes(bytes, parent.body, parent.end)) if (box.type === type) return box; return undefined }

/** Track id → time scale (units per second), from an init segment. */
export function trackTimescales(init: Uint8Array): Map<number, number> {
  const view = new DataView(init.buffer, init.byteOffset, init.byteLength), scales = new Map<number, number>()
  for (const moov of boxes(init, 0, init.length)) {
    if (moov.type !== 'moov') continue
    for (const trak of boxes(init, moov.body, moov.end)) {
      if (trak.type !== 'trak') continue
      const tkhd = child(init, trak, 'tkhd'), mdia = child(init, trak, 'mdia'), mdhd = mdia && child(init, mdia, 'mdhd')
      if (!tkhd || !mdhd || tkhd.end - tkhd.body < 24 || mdhd.end - mdhd.body < 24) continue
      const id = view.getUint32(tkhd.body + (init[tkhd.body] === 1 ? 20 : 12)), scale = view.getUint32(mdhd.body + (init[mdhd.body] === 1 ? 20 : 12))
      if (id > 0 && scale > 0) scales.set(id, scale)
    }
  }
  return scales
}

interface FragmentTime { track: number; at: number; wide: boolean; value: bigint; indexScale?: number }
// A segment index may name a different time scale from the track it indexes.
// Only its earliest presentation time moves. Its byte offsets and durations
// describe the same media. Leaving it on the original clock gives a 30 s clip
// from a 72 s stream a duration of 72 s in players which consult the index.
function fragmentStarts(segment: Uint8Array): FragmentTime[] {
  const view = new DataView(segment.buffer, segment.byteOffset, segment.byteLength), times: FragmentTime[] = []
  for (const moof of boxes(segment, 0, segment.length)) {
    if (moof.type === 'sidx') {
      const body = moof.body, version = segment[body], wide = version === 1, at = body + 12
      if (version > 1 || moof.end - body < (wide ? 32 : 24)) continue
      const indexScale = view.getUint32(body + 8)
      if (indexScale) times.push({ track: view.getUint32(body + 4), indexScale, at, wide,
        value: wide ? view.getBigUint64(at) : BigInt(view.getUint32(at)) })
      continue
    }
    if (moof.type !== 'moof') continue
    for (const traf of boxes(segment, moof.body, moof.end)) {
      if (traf.type !== 'traf') continue
      const tfhd = child(segment, traf, 'tfhd'), tfdt = child(segment, traf, 'tfdt')
      if (!tfhd || !tfdt || tfhd.end - tfhd.body < 8) continue
      const wide = segment[tfdt.body] === 1
      if (tfdt.end - tfdt.body < (wide ? 12 : 8)) continue
      times.push({ track: view.getUint32(tfhd.body + 4), at: tfdt.body + 4, wide, value: wide ? view.getBigUint64(tfdt.body + 4) : BigInt(view.getUint32(tfdt.body + 4)) })
    }
  }
  return times
}
function writeStart(segment: Uint8Array, time: FragmentTime, value: bigint): void {
  if (value < 0n || value >= (time.wide ? 1n << 64n : 1n << 32n)) throw new RangeError('录像时间戳超出范围')
  const view = new DataView(segment.buffer, segment.byteOffset, segment.byteLength)
  if (time.wide) view.setBigUint64(time.at, value)
  else view.setUint32(time.at, Number(value))
}

function timeOffset(time: FragmentTime, by: ReadonlyMap<number, bigint>, scales: ReadonlyMap<number, number> | undefined): bigint | undefined {
  const delta = by.get(time.track)
  if (delta === undefined || !time.indexScale) return delta
  const scale = scales?.get(time.track)
  if (scale) return delta * BigInt(time.indexScale) / BigInt(scale)
}

/**
 * 回看: moves the fragment times of one media segment on by `by` (track id → units of that track), in place. What a
 * later file of a recording lost more than its first file did is put back this way when it is played again, so the
 * files of one connection are one stream again: their pictures follow each other with no step between two files.
 */
export function advanceFragments(segment: Uint8Array, by: ReadonlyMap<number, bigint>, scales: ReadonlyMap<number, number> | undefined): void {
  for (const time of fragmentStarts(segment)) {
    const more = timeOffset(time, by, scales)
    if (more && more > 0n) writeStart(segment, time, time.value + more)
  }
}

function startsByTrack(times: FragmentTime[]): Map<number, bigint> {
  const starts = new Map<number, bigint>()
  for (const time of times) if (!time.indexScale && !starts.has(time.track)) starts.set(time.track, time.value)
  return starts
}

export class Fmp4Rebase {
  /** Track id → what is taken off its fragment times; set by the first segment of a file. */
  private offsets?: Map<number, bigint>
  private previous?: Map<number, bigint>
  constructor(readonly scales: ReadonlyMap<number, number>) {}

  /** The next segment starts a new file. */
  reset(): void { this.offsets = undefined; this.previous = undefined }
  /** What the current file's fragment times lost, track by track; nothing before its first segment. */
  get taken(): ReadonlyMap<number, bigint> | undefined { return this.offsets && new Map(this.offsets) }

  /** Compare original decode clocks before rebasing. Missing metadata cannot establish a seamless split. */
  private continues(next: ReadonlyMap<number, bigint>, previousMs: number): boolean | undefined {
    const previous = this.previous
    if (!previous?.size || !next.size) return undefined
    if (previous.size !== next.size) return false
    for (const [track, at] of next) {
      const before = previous.get(track), scale = this.scales.get(track)
      if (before === undefined || at <= before) return false
      if (!scale) return undefined
      // EXTINF and the encoded track can differ by a few audio samples or video frames.
      if (Math.abs(Number(at - before) * 1000 / scale - previousMs) > 250) return false
    }
    return true
  }

  /** Inspect and rebase once, before the recorder chooses the output file. A clock reset starts a new file
   * even where no split was requested. Returns whether the track clocks continued from the previous segment. */
  apply(segment: Uint8Array, boundary?: { split: boolean; previousMs: number }): boolean | undefined {
    const times = fragmentStarts(segment), next = startsByTrack(times)
    const continuous = boundary && this.continues(next, boundary.previousMs)
    if (boundary?.split || continuous === false) this.offsets = undefined
    this.previous = next
    if (!next.size) return undefined
    if (!this.offsets) {
      // The earliest start among the tracks, as one moment; each track loses that moment in its own units. A track
      // whose scale is not known loses its own first time.
      let earliest: { value: bigint; scale: bigint } | undefined
      for (const [track, value] of this.previous) {
        const scale = this.scales.get(track)
        if (scale && (!earliest || value * earliest.scale < earliest.value * BigInt(scale))) earliest = { value, scale: BigInt(scale) }
      }
      this.offsets = new Map()
      for (const [track, first] of this.previous) {
        const scale = this.scales.get(track)
        const offset = scale && earliest ? earliest.value * BigInt(scale) / earliest.scale : first
        this.offsets.set(track, offset < first ? offset : first)
      }
    }
    for (const time of times) {
      const offset = timeOffset(time, this.offsets, this.scales)
      if (offset === undefined) continue
      writeStart(segment, time, time.value > offset ? time.value - offset : 0n)
    }
    return continuous
  }
}

/** The fragment start times in a file, in seconds per track: for the tests and the research runs. */
export function fragmentTimes(file: Uint8Array): { track: number; seconds: number }[] {
  const scales = trackTimescales(file), view = new DataView(file.buffer, file.byteOffset, file.byteLength), out: { track: number; seconds: number }[] = []
  for (const moof of boxes(file, 0, file.length)) {
    if (moof.type !== 'moof') continue
    for (const traf of boxes(file, moof.body, moof.end)) {
      if (traf.type !== 'traf') continue
      const tfhd = child(file, traf, 'tfhd'), tfdt = child(file, traf, 'tfdt')
      if (!tfhd || !tfdt) continue
      const track = view.getUint32(tfhd.body + 4), value = file[tfdt.body] === 1 ? Number(view.getBigUint64(tfdt.body + 4)) : view.getUint32(tfdt.body + 4)
      out.push({ track, seconds: value / (scales.get(track) ?? 1) })
    }
  }
  return out
}
