import { useSyncExternalStore } from 'react'
import type { RecorderSnapshot, RecordingState } from '@shared/recorder'
import { errorMessage, toast } from './toasts'

/**
 * 录像 as the pages see it: one copy of the main process's state, read when the first part of the page asks and kept
 * up to date by its pushes (at most one a second while files grow).
 */
let snapshot: RecorderSnapshot | undefined
let started = false
const listeners = new Set<() => void>()
const failed = new Map<number, string>()

function accept(next: RecorderSnapshot): void {
  // A recording that just failed is said once, wherever the user is looking: it may have started by itself.
  for (const item of next.recordings) {
    if (item.phase !== 'error') { failed.delete(item.roomId); continue }
    const message = item.message ?? '录像失败'
    if (failed.get(item.roomId) === message) continue
    failed.set(item.roomId, message)
    toast(`${item.name || `直播间 ${item.roomId}`} 的录像：${message}`)
  }
  for (const roomId of [...failed.keys()]) if (!next.recordings.some(item => item.roomId === roomId)) failed.delete(roomId)
  snapshot = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!started) {
    started = true
    window.api.recorder.onChanged(accept)
    window.api.recorder.get().then(accept).catch(() => { started = false })
  }
  return () => { listeners.delete(listener) }
}

export function useRecorder(): RecorderSnapshot | undefined { return useSyncExternalStore(subscribe, () => snapshot) }
export function useRecording(roomId: number): RecordingState | undefined { return useRecorder()?.recordings.find(item => item.roomId === roomId) }

/** Runs a recorder request and takes its answer as the new state; a failure is shown. */
export async function recorderAct(action: () => Promise<RecorderSnapshot | null | void>): Promise<boolean> {
  try { const next = await action(); if (next) accept(next); return true }
  catch (error) { toast(errorMessage(error)); return false }
}
