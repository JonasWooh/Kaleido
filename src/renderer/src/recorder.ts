import { useEffect, useSyncExternalStore } from 'react'
import { clock, megabytes, savedQuality, SPACE_URGENT_MS, timeLeft, type RecordOptions, type RecorderSnapshot, type ReplayState, type ShiftTimeline } from '@shared/recorder'
import { RecorderRoomViews, type RecorderRoomView } from './recorderRoom'
import { errorMessage, toast } from './toasts'

/**
 * 录像 as the pages see it: one copy of the main process's state, read when the first part of the page asks and kept
 * up to date by its pushes (at most one a second while files grow).
 */
let snapshot: RecorderSnapshot | undefined
let started = false
const listeners = new Set<() => void>()
const failed = new Map<number, string>()
const announced = new Set<string>()
/**
 * What a recording that stopped with an error was asked to use, by room, so trying again is one click. Kept until a
 * recording of that room starts, not with the error note: any change of the 录像 settings clears those notes, and a new
 * save location is the usual answer to a full disk.
 */
const retry = new Map<number, RecordOptions>()
/** Rooms seen waiting for their next broadcast: the recording that wait leads to begins with nobody pressing anything. */
const awaited = new Set<number>()
let warned = 0
const FRESH_MS = 15_000
const reveal = (roomId: number) => ({ label: '在文件夹中显示', run: () => void recorderAct(() => window.api.recorder.reveal(roomId)) })

// The toast stack is behind Chromium's top layer. The panel and settings
// show the estimate directly. When they close, the next snapshot can still
// deliver a warning if the disk is still low. No timer or repeated toast.
function warnAboutSpace({ space }: RecorderSnapshot): void {
  if (!space?.some(group => group.warning && group.warning > warned)) return
  if (document.querySelector('dialog:modal, :popover-open:not(.app-tooltip)')) return
  const pending = space.flatMap(({ rooms, warning, remainingMs }) =>
    warning && warning > warned && remainingMs !== undefined ? [{ rooms, warning, remainingMs }] : [])
  if (!pending.length) return
  const { rooms, remainingMs } = pending.sort((a, b) => a.remainingMs - b.remainingMs)[0]
  warned = Math.max(...pending.map(group => group.warning))
  // Eight different disks can cross the threshold together. Don't evict
  // another error or cover the whole view with individual notices.
  const subject = pending.length > 1 ? `${pending.length} 个磁盘空间紧张，直播间 ${rooms[0]}`
    : `直播间 ${rooms[0]}` + (rooms.length > 1 ? ` 等 ${rooms.length} 路` : '')
  toast(`${subject}还可录${timeLeft(remainingMs)}（不足 1 GB 时停录）`,
    remainingMs <= SPACE_URGENT_MS ? 'error' : 'info', { duration: 12_000, action: reveal(rooms[0]) })
}

function accept(next: RecorderSnapshot): void {
  warnAboutSpace(next)
  if (next.waitingSaveError && snapshot?.waitingSaveError !== next.waitingSaveError) toast(next.waitingSaveError, 'error')
  // A recording that just failed is said once, wherever the user is looking: it may have started by itself.
  for (const item of next.recordings) {
    // The broadcast a room waited for has come and is being saved: said once, wherever the user is looking, since the
    // start was asked for perhaps hours ago. Not while it only connects: that may still come to nothing.
    if (item.phase === 'waiting') awaited.add(item.roomId)
    else if (item.phase === 'error') awaited.delete(item.roomId)
    else if (item.phase === 'recording' && awaited.delete(item.roomId)) toast(`${item.name || `直播间 ${item.roomId}`} 已开播，开始录像，画质${savedQuality(item, next.settings.qn)}`, 'ok', { duration: 6000 })
    if (item.phase !== 'error') { failed.delete(item.roomId); retry.delete(item.roomId); continue }
    if (item.qn !== undefined || item.splitMinutes !== undefined) retry.set(item.roomId, { ...(item.qn !== undefined ? { qn: item.qn } : {}), ...(item.splitMinutes !== undefined ? { splitMinutes: item.splitMinutes } : {}) })
    else retry.delete(item.roomId)
    const message = item.message ?? '录像失败'
    if (failed.get(item.roomId) === message) continue
    failed.set(item.roomId, message)
    // What was saved before it stopped is still there: one click away, like the file of a recording that ended well.
    toast(`${item.name || `直播间 ${item.roomId}`} 的录像：${message}`, 'error', item.ms > 0 ? { action: reveal(item.roomId) } : {})
  }
  // A recording that ended with picture saved is said once too, with the way to its file: an automatic one ends with
  // nobody watching. Only what ended just now: a page opened later does not announce the past.
  for (const item of next.finished ?? []) {
    const key = `${item.roomId}:${item.endedAt}`
    if (announced.has(key)) continue
    announced.add(key)
    if (Date.now() - item.endedAt > FRESH_MS) continue
    toast(`${item.name || `直播间 ${item.roomId}`} 的录像已保存：${clock(item.ms)} · ${megabytes(item.bytes)}${item.files > 1 ? `，${item.files} 个文件` : ''}`, 'ok', { duration: 8000, action: reveal(item.roomId) })
  }
  for (const key of announced) if (!next.finished?.some(item => `${item.roomId}:${item.endedAt}` === key)) announced.delete(key)
  for (const roomId of [...failed.keys()]) if (!next.recordings.some(item => item.roomId === roomId)) failed.delete(roomId)
  for (const roomId of [...awaited]) if (!next.recordings.some(item => item.roomId === roomId)) awaited.delete(roomId)
  if (next.replay?.message && next.replay.message !== snapshot?.replay?.message)
    toast(`${next.replay.name || `直播间 ${next.replay.roomId}`} · ${next.replay.message}`, 'error')
  snapshot = next
  acceptTimelines(next.shifts ?? [])
}

// Compare once per push. Reading a timeline during a render or from the decoder is a map lookup.
const shiftCache = new Map<number, { key: string; value: ShiftTimeline }>()
function acceptTimelines(next: ShiftTimeline[]): void {
  const present = new Set<number>()
  for (const value of next) {
    present.add(value.roomId)
    const key = JSON.stringify(value)
    if (shiftCache.get(value.roomId)?.key !== key) shiftCache.set(value.roomId, { key, value })
  }
  for (const id of shiftCache.keys()) if (!present.has(id)) shiftCache.delete(id)
  for (const listener of listeners) listener()
}

function listen<T>(onChange: (fn: (value: T) => void) => () => void, get: () => Promise<T>, receive: (value: T) => void): void {
  let pushed = false
  onChange(next => { pushed = true; receive(next) })
  // A delayed initial read must not overwrite a change of broadcast that has already arrived.
  void get().then(initial => { if (!pushed) receive(initial) }).catch(() => { /* Future pushes still apply. */ })
}

export function watchRecordings(): void {
  if (started) return
  started = true
  if (location.hash === '#overlay')
    listen(window.api.player.onTimelinesChanged, window.api.player.timelines, acceptTimelines)
  else listen(window.api.recorder.onChanged, window.api.recorder.get, accept)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  watchRecordings()
  return () => { listeners.delete(listener) }
}

/** Sampled only when opening a player. Keep the normal quality until the initial snapshot is available. */
export function canStartSmall(roomId: number): boolean {
  return !!snapshot && !snapshot.recordings.some(item => item.roomId === roomId && item.phase !== 'error')
}

export function useRecordingRevision(): number { return useSyncExternalStore(subscribe, () => snapshot?.libraryRevision ?? 0) }
export function useRecorder(): RecorderSnapshot | undefined { return useSyncExternalStore(subscribe, () => snapshot) }
const roomViews = new RecorderRoomViews()
/** One room's part of the state, drawn again only when that part changed (see `RecorderRoomViews`). */
export function useRecorderRoom(roomId: number): RecorderRoomView { return useSyncExternalStore(subscribe, () => roomViews.get(snapshot, roomId)) }
/**
 * 回看: what of the room's broadcast a picture can look back into; nothing while there is none. Taken by room and
 * compared by what it holds (every push from the main process is a new object), so that the pictures of other rooms
 * are not drawn again each second some room is recorded.
 */
export function shiftTimeline(roomId: number): ShiftTimeline | undefined {
  return shiftCache.get(roomId)?.value
}
/** Only open menus subscribe to the size of the temporary buffer. */
export function useRoomReplay(roomId: number): boolean { return useSyncExternalStore(subscribe, () => snapshot?.replay?.roomId === roomId) }
export function useReplayState(): ReplayState | undefined {
  const replay = useSyncExternalStore(subscribe, () => snapshot?.replay)
  // The normal broadcasts follow disk batches. Read once on opening so the
  // very first save label includes newly arrived tags. Never undo a newer push.
  useEffect(() => {
    const before = snapshot
    if (!before?.replay) return
    let live = true
    void window.api.recorder.get().then(next => {
      if (live && before === snapshot) accept(next)
    }).catch(() => { /* still subscribed to the writer */ })
    return () => { live = false }
  }, [replay?.tape])
  return replay
}

export function useShiftTape(roomId: number): string | undefined { return useSyncExternalStore(subscribe, () => shiftTimeline(roomId)?.tape) }
export function useShiftTimeline(roomId: number): ShiftTimeline | undefined { return useSyncExternalStore(subscribe, () => shiftTimeline(roomId)) }
/** The quality and splitting the last recording of this room was asked to use, if it stopped with an error (see `retry`). */
export const retryOptions = (roomId: number): RecordOptions | undefined => retry.get(roomId)

/** Runs a recorder request and takes its answer as the new state; a failure is shown. */
export async function recorderAct(action: () => Promise<RecorderSnapshot | null | void>): Promise<boolean> {
  try { const next = await action(); if (next) accept(next); return true }
  catch (error) { toast(errorMessage(error)); return false }
}
