import type { DanmakuReply } from '@shared/types'
import { useMemo, useSyncExternalStore } from 'react'

/**
 * One unsent text per account and room, shared by every input of that room: its column's and its wall tile's show and
 * edit the same one. In memory, for this run.
 */
interface Reply { target: DanmakuReply; name: string; original: string }
interface Draft {
  text: string
  revision: number
  beforeRecall?: string
  reply?: Reply
  pendingReply?: boolean
}

const drafts = new Map<string, Draft>()
const listeners = new Map<string, Set<() => void>>()
const keyOf = (uid: number, roomId: number): string => `${uid}:${roomId}`

function set(key: string, draft: Draft): void {
  const previous = drafts.get(key)
  drafts.set(key, draft)
  if (previous?.text !== draft.text || previous?.reply !== draft.reply) for (const listener of listeners.get(key) ?? []) listener()
}

function write(key: string, text: string, edited: boolean, beforeRecall?: string): void {
  const previous = drafts.get(key)
  if (!edited && (previous?.text ?? '') === text) return
  set(key, { text, reply: previous?.reply, beforeRecall, revision: (previous?.revision ?? 0) + (edited ? 1 : 0) })
}

/** What the person typed, picked or recalled. */
export const editDraft = (uid: number, roomId: number, text: string, beforeRecall?: string): void => write(keyOf(uid, roomId), text, true, beforeRecall)
/** Clearing a submitted text, or putting it back after a failed send: not an edit, so `draftRevision` stays. */
export const putDraft = (uid: number, roomId: number, text: string): void => write(keyOf(uid, roomId), text, false)
/** An edit that has not reached the text yet (an IME composition starting). */
export const touchDraft = (uid: number, roomId: number): void => write(keyOf(uid, roomId), drafts.get(keyOf(uid, roomId))?.text ?? '', true)
/** Changes with every edit: a send that failed puts its text back only into a draft nobody touched since. */
export const draftRevision = (uid: number, roomId: number): number => drafts.get(keyOf(uid, roomId))?.revision ?? 0
export const readDraft = (uid: number, roomId: number): string => drafts.get(keyOf(uid, roomId))?.text ?? ''

export const readReply = (uid: number, roomId: number): Reply | undefined => drafts.get(keyOf(uid, roomId))?.reply

/** A reply starts empty, even when another input is showing a recalled line. Never silently retarget typed text. */
export function beginReply(target: DanmakuReply, name: string): boolean {
  const key = keyOf(target.accountUid, target.roomId), old = drafts.get(key)
  if (old?.reply) {
    if (old.reply.target.id === target.id && old.reply.target.uid === target.uid) return true
    if (old.text || old.beforeRecall) return false
  }
  const original = old?.reply?.original ?? old?.beforeRecall ?? old?.text ?? ''
  set(key, { text: '', reply: { target, name, original }, revision: (old?.revision ?? 0) + 1 })
  return true
}

export function cancelReply(uid: number, roomId: number): void {
  const key = keyOf(uid, roomId), old = drafts.get(key)
  if (old?.reply) set(key, { text: old.reply.original, revision: old.revision + 1 })
}

/** Closing the room or switching account also invalidates any in-flight restoration. */
export function discardReplies(roomId?: number): void {
  for (const [key, draft] of drafts) {
    if (roomId !== undefined && !key.endsWith(':' + roomId)) continue
    if (draft.reply || draft.pendingReply) set(key, { text: draft.reply?.original ?? draft.text, revision: draft.revision + 1 })
  }
}

/** Snapshot both lanes. A late failure must not replace a subsequent edit, IME composition or a new target. */
export function submitDraft(uid: number, roomId: number, text: string, reply: Reply | undefined): (() => void) | undefined {
  const key = keyOf(uid, roomId), old = drafts.get(key)
  if (!old || old.text !== text || old.reply !== reply) return
  const cleared = { text: reply?.original ?? '', revision: old.revision, pendingReply: Boolean(reply) }
  set(key, cleared)
  return () => { if (drafts.get(key) === cleared) set(key, { text, reply, revision: old.revision }) }
}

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

export function useReply(uid: number, roomId: number): Reply | undefined {
  const key = keyOf(uid, roomId)
  return useSyncExternalStore(useMemo(() => subscribeTo(key), [key]), () => drafts.get(key)?.reply)
}

/** For a marker that only says a draft is waiting: re-renders when that changes, not on every keystroke. */
export function useHasDraft(uid: number, roomId: number): boolean {
  const key = keyOf(uid, roomId)
  return useSyncExternalStore(useMemo(() => subscribeTo(key), [key]), () => Boolean(drafts.get(key)?.text || drafts.get(key)?.reply))
}
