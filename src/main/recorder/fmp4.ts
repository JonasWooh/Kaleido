/**
 * 录像 of an HLS stream in fragmented MP4: the fragments carry the time since the broadcaster's encoder started (weeks,
 * on a channel that never stops), so segments appended as they come make a file whose picture begins weeks into its
 * timeline. Each fragment's start time (`tfdt`) is moved here so a file begins at zero. All tracks are moved by the
 * same moment, each in its own time scale, so sound and picture stay as they were to each other. Only those few bytes
 * are changed, in place.
 */

interface Box { type: string; start: number; body: number; end: number }

function* boxes(bytes: Uint8Array, from: number, to: number): Generator<Box> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let at = from
  while (at + 8 <= to) {
    let size = view.getUint32(at), body = at + 8
    if (size === 1) { if (at + 16 > to) return; const large = view.getBigUint64(at + 8); if (large > BigInt(Number.MAX_SAFE_INTEGER)) return; size = Number(large); body = at + 16 }
    else if (size === 0) size = to - at
    if (size < body - at || at + size > to) return
    yield { type: String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]), start: at, body, end: at + size }
    at += size
  }
}
const child = (bytes: Uint8Array, parent: Box, type: string): Box | undefined => { for (const box of boxes(bytes, parent.body, parent.end)) if (box.type === type) return box; return undefined }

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

export class Fmp4Rebase {
  /** Track id → what is taken off its fragment times; set by the first segment of a file. */
  private offsets?: Map<number, bigint>
  constructor(private readonly scales: ReadonlyMap<number, number>) {}

  /** The next segment starts a new file. */
  reset(): void { this.offsets = undefined }

  /** Moves the fragment times of one media segment, in place. A segment that cannot be read is left as it is. */
  apply(segment: Uint8Array): void {
    const view = new DataView(segment.buffer, segment.byteOffset, segment.byteLength)
    const times: { track: number; at: number; wide: boolean; value: bigint }[] = []
    for (const moof of boxes(segment, 0, segment.length)) {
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
    if (!times.length) return
    if (!this.offsets) {
      // The earliest start among the tracks, as one moment; each track loses that moment in its own units. A track
      // whose scale is not known loses its own first time.
      let earliest: { value: bigint; scale: bigint } | undefined
      const firsts = new Map<number, bigint>()
      for (const time of times) {
        if (firsts.has(time.track)) continue
        firsts.set(time.track, time.value)
        const scale = this.scales.get(time.track)
        if (scale && (!earliest || time.value * earliest.scale < earliest.value * BigInt(scale))) earliest = { value: time.value, scale: BigInt(scale) }
      }
      this.offsets = new Map()
      for (const [track, first] of firsts) {
        const scale = this.scales.get(track)
        const offset = scale && earliest ? earliest.value * BigInt(scale) / earliest.scale : first
        this.offsets.set(track, offset < first ? offset : first)
      }
    }
    for (const time of times) {
      const offset = this.offsets.get(time.track)
      if (offset === undefined) continue
      const moved = time.value > offset ? time.value - offset : 0n
      if (time.wide) view.setBigUint64(time.at, moved)
      else view.setUint32(time.at, Number(moved & 0xffffffffn))
    }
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
