import { useSyncExternalStore } from 'react'

/**
 * The signed-in account's name, for the rows that tint messages mentioning it. It changes at login and logout only, so
 * the message lists read it from here instead of having it passed down through every column.
 */
let current = '', uid = 0
const listeners = new Set<() => void>()
export function setSelfName(name: string, account = 0): void {
  if (name === current && uid === account) return
  uid = account
  current = name
  for (const listener of [...listeners]) listener()
}
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const currentSelfUid = (): number => uid
export const useSelfUid = (): number => useSyncExternalStore(subscribe, currentSelfUid)
export const useSelfName = (): string => useSyncExternalStore(subscribe, () => current)
/** For code outside rendering (sendEcho.ts tells a hidden sender's copy by it). */
export const currentSelfName = (): string => current