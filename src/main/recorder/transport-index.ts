import type { ShiftPart } from './shift'

/** One entry per segment the original playlist allowed a decoder to start
 * from. A saved transport stream has no such index inside the file. */
export interface TransportIndex { at: number[]; ms: number[]; duration: number }

/** Ordinary recordings keep the prefix preceding their first independent
 * segment. Clips concatenate complete, playable ranges starting at firstAt. */
export function transportIndex(parts: readonly ShiftPart[], firstAt?: number): TransportIndex | undefined {
  if (parts[0]?.kind !== 'ts') return
  const index: TransportIndex = { at: [], ms: [], duration: 0 }
  let offset = 0
  for (const [position, part] of parts.entries()) {
    const from = firstAt === undefined ? 0 : position === 0 ? firstAt : part.keyAt[0]
    const start = part.keyAt.findIndex(at => at >= from)
    if (start < 0) return
    const time = part.keyMs[start]
    for (let i = start; i < part.keyAt.length; i++) {
      index.at.push(offset + part.keyAt[i] - from)
      index.ms.push(index.duration + part.keyMs[i] - time)
    }
    offset += part.written - from
    index.duration += part.ms - time
  }
  return index
}

/** Standard HLS VOD playlist. Every range starts on a recorded entry;
 * no re-encoding or second copy of an evening's video is needed. */
export function transportPlaylist(index: TransportIndex, size: number, url: string): string | undefined {
  if (!Array.isArray(index.at) || !index.at.length || index.at.length !== index.ms?.length) return
  const entries: string[] = []
  let longest = 0
  for (let i = 0; i < index.at.length; i++) {
    const at = index.at[i], end = index.at[i + 1] ?? size
    const duration = ((index.ms[i + 1] ?? index.duration) - index.ms[i]) / 1000
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isSafeInteger(at) || at < 0 || end <= at || end > size) return
    longest = Math.max(longest, duration)
    entries.push(`#EXTINF:${duration},`, `#EXT-X-BYTERANGE:${end - at}@${at}`, url)
  }
  return ['#EXTM3U', '#EXT-X-VERSION:4', `#EXT-X-TARGETDURATION:${Math.ceil(longest)}`, '#EXT-X-PLAYLIST-TYPE:VOD',
    ...entries, '#EXT-X-ENDLIST', ''].join('\n')
}
