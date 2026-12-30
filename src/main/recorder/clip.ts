import { mkdir, open, rm, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { fileStamp, MIN_RECORD_FREE_BYTES, roomFolderName, type ReplaySeconds } from '../../shared/recorder'
import { FlvRemuxer, KEYFRAME_SLOTS } from './flv'
import { advanceFragments, Fmp4Rebase, trackTimescales } from './fmp4'
import { PartFile } from './part'
import { transportIndex, type TransportIndex } from './transport-index'
import { follows, shiftBytes, ShiftPart, type ShiftStart } from './shift'

interface ClipRange { start: ShiftStart; last: number; ms: number }
export interface ClipFile { path: string; ms: number; bytes: number; index?: TransportIndex }

/**
 * Take the same preceding independent picture a seek would show. This keeps
 * the start of the requested minute, sometimes with part of one extra GOP.
 * A single downloaded file may not straddle a clock or init change.
 */
export function clipRange(parts: readonly ShiftPart[], seconds: ReplaySeconds): ClipRange | undefined {
  const last = parts.findLastIndex(p => p.keyAt[0] < p.complete && p.completeMs > p.keyMs[0])
  if (last < 0 || (parts[last].kind === 'fmp4' && !parts[last].init)) return
  const end = parts[last].base + parts[last].completeMs, target = end - Math.min(seconds, 60) * 1000
  let index = last
  while (index > 0) {
    const part = parts[index], before = parts[index - 1]
    if (part.base + part.keyMs[0] <= target || part.gap || before.kind !== part.kind) break
    if (part.kind === 'flv' ? !(before.keyAt[0] < before.complete) : !follows(parts, index)) break
    index--
  }
  const first = parts[index]
  const key = Math.max(0, first.keyMs.findLastIndex((ms, i) => first.base + ms <= target && first.keyAt[i] < first.complete))
  const start = { index, at: first.keyAt[key], ms: first.base + first.keyMs[key] }
  return { start, last, ms: end - start.ms }
}

/** The live writer can append a keyframe or split again while the file is being made.
 * Copy the index at the click. The reader is limited to the complete prefix, including
 * the last unflushed tag, never the first half of the next tag. */
function freeze(part: ShiftPart): ShiftPart {
  const copy = new ShiftPart(part.path, part.offset, part.flags, { written: part.complete })
  copy.base = part.base; copy.ms = part.completeMs; copy.closed = true
  copy.kind = part.kind; copy.init = part.init; copy.zero = part.zero
  for (let i = 0; i < part.keyAt.length && part.keyAt[i] < copy.written; i++) {
    copy.keyAt.push(part.keyAt[i]); copy.keyMs.push(part.keyMs[i])
  }
  for (const entry of part.configs) if (entry.from < copy.written) copy.configs.push(entry)
  for (let i = 0; i < part.segAt.length && part.segAt[i] + part.segSize[i] <= copy.written; i++) {
    copy.segAt.push(part.segAt[i]); copy.segSize.push(part.segSize[i])
  }
  return copy
}

async function createOutput(folder: string, extension: string): Promise<PartFile> {
  await mkdir(folder, { recursive: true })
  const stem = fileStamp(new Date()) + '-片段'
  for (let count = 1; ; count++) {
    const path = join(folder, `${stem}${count === 1 ? '' : '-' + count}.${extension}`)
    try { return new PartFile(path, Date.now, await open(path, 'wx')) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
  }
}

async function read(file: FileHandle, at: number, length: number): Promise<Uint8Array> {
  const bytes = new Uint8Array(length)
  for (let n = 0; n < length;) {
    const { bytesRead } = await file.read(bytes, n, length - n, at + n)
    if (!bytesRead) throw new Error('缓存文件不完整')
    n += bytesRead
  }
  return bytes
}

/** One init for the entire clip. Undo each file's own time origin, then move
 * the common origin to the selected independent segment, preserving A/V skew. */
async function* hlsBytes(parts: readonly ShiftPart[], start: ShiftStart): AsyncGenerator<Uint8Array> {
  const first = parts[0], origin = first.zero
  let clock: Fmp4Rebase | undefined
  for (const part of parts) {
    const file = await open(part.path, 'r')
    try {
      if (part === first && part.init) {
        const init = await read(file, 0, part.init)
        yield init
        if (part.kind === 'fmp4') clock = new Fmp4Rebase(trackTimescales(init))
      }
      const from = part.segmentAt(part === first ? start.at : part.keyAt[0])
      if (from < 0) throw new Error('缺少可播放的片段')
      const delta = origin && part.zero && part !== first
        ? new Map([...part.zero].map(([id, zero]) => [id, zero - origin.get(id)!])) : undefined
      for (let i = from; i < part.segAt.length; i++) {
        const segment = await read(file, part.segAt[i], part.segSize[i])
        if (clock && delta) advanceFragments(segment, delta, clock.scales)
        clock?.apply(segment)
        yield segment
      }
    } finally { await file.close() }
  }
}

export async function writeClip(source: readonly ShiftPart[], range: ClipRange, root: string, name: string, roomId: number,
  freeBytes: (folder: string) => Promise<number | undefined>): Promise<ClipFile> {
  const chosen = source.slice(range.start.index, range.last + 1), parts = chosen.map(freeze)
  const first = parts[0], start = { ...range.start, index: 0 }
  const folder = join(root, roomFolderName(name, roomId))
  await Promise.all(chosen.map(p => p.flush()))
  const free = await freeBytes(folder)
  if (free === undefined) throw new Error('无法检查录像位置的可用空间')
  const budget = free - MIN_RECORD_FREE_BYTES
  const needed = parts.reduce((total, p) => total + p.written - (p === first ? start.at : p.keyAt[0]), first.init)
  const full = '可用空间不足，保存片段后需保留至少 1 GB'
  if (budget < needed) throw new Error(full)
  const file = await createOutput(folder, first.kind === 'fmp4' ? 'mp4' : first.kind)
  const write = (bytes: Uint8Array): void => {
    if (file.taken + bytes.length > budget) throw new Error(full)
    file.write(bytes)
  }
  try {
    let ms = range.ms
    if (first.kind === 'flv') {
      const frames = parts.reduce((total, p) => total + p.keyAt.length, 0)
      const remux = new FlvRemuxer({ write, tag: () => file.mark() }, Math.min(frames, KEYFRAME_SLOTS))
      const input = shiftBytes({ parts, ended: () => true }, start, new AbortController().signal, { leadMs: Infinity })
      for await (const bytes of input) {
        remux.push(bytes)
        if (file.due) await file.flush()
      }
      if (!remux.keyframes || !remux.ms) throw new Error('缺少可播放的画面')
      ms = remux.ms
      await file.close(remux.patches())
    } else {
      for await (const bytes of hlsBytes(parts, start)) {
        write(bytes); file.mark()
        if (file.due) await file.flush()
      }
      await file.close()
    }
    const index = transportIndex(parts, start.at)
    return { path: file.path, ms, bytes: file.written, ...(index ? { index } : {}) }
  } catch (error) {
    await file.close().catch(() => {})
    await rm(file.path, { force: true })
    throw error
  }
}
