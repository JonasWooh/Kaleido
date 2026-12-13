import { useMemo, useSyncExternalStore } from 'react'

/**
 * One unsent text per account and room, shared by every input of that room: its column's and its wall tile's show and
 * edit the same one. In memory, for this run.
 */
interface Draft { text: string; revision: number }

const drafts = new Map<string, Draft>()
const listeners = new Map<string, Set<() => void>>()
const keyOf = (uid: number, roomId: number): string => `${uid}:${roomId}`

function write(key: string, text: string, edited: boolean): void {
  const previous = drafts.get(key)
  if (!edited && (previous?.text ?? '') === text) return
  drafts.set(key, { text, revision: (previous?.revision ?? 0) + (edited ? 1 : 0) })
  if (previous?.text !== text) for (const listener of listeners.get(key) ?? []) listener()
}

/** What the person typed, picked or recalled. */
export const editDraft = (uid: number, roomId: number, text: string): void => write(keyOf(uid, roomId), text, true)
/** Clearing a submitted text, or putting it back after a failed send: not an edit, so `draftRevision` stays. */
export const putDraft = (uid: number, roomId: number, text: string): void => write(keyOf(uid, roomId), text, false)
/** An edit that has not reached the text yet (an IME composition starting). */
export const touchDraft = (uid: number, roomId: number): void => write(keyOf(uid, roomId), drafts.get(keyOf(uid, roomId))?.text ?? '', true)
/** Changes with every edit: a send that failed puts its text back only into a draft nobody touched since. */
export const draftRevision = (uid: number, roomId: number): number => drafts.get(keyOf(uid, roomId))?.revision ?? 0
export const readDraft = (uid: number, roomId: number): string => drafts.get(keyOf(uid, roomId))?.text ?? ''

function subscribeTo(key: string): (listener: () => void) => () => void {
  return listener => {
    let set = listeners.get(key)
    if (!set) listeners.set(key, set = new Set())
    set.add(listener)
    return () => { set.delete(listener); if (!set.size) listeners.delete(key) }
  }
}

export function useDraft(uid: number, roomId: number): string {
  const key = keyOf(uid, roomId)
  return useSyncExternalStore(useMemo(() => subscribeTo(key), [key]), () => drafts.get(key)?.text ?? '')
}

/** For a marker that only says a draft is waiting: re-renders when that changes, not on every keystroke. */
export function useHasDraft(uid: number, roomId: number): boolean {
  const key = keyOf(uid, roomId)
  return useSyncExternalStore(useMemo(() => subscribeTo(key), [key]), () => Boolean(drafts.get(key)?.text))
}
