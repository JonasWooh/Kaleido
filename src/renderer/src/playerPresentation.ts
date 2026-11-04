import { useLayoutEffect } from 'react'

export type PlayerEffect = 'clear' | 'blur' | 'conceal'
const layers = new Map<symbol, PlayerEffect>()
const listeners = new Set<() => void>()
export const presentation = {
  current(): PlayerEffect { return [...layers.values()].includes('conceal') ? 'conceal' : [...layers.values()].includes('blur') ? 'blur' : 'clear' },
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
}
/** Explicit visual policy, independent of accessibility roles and panel business state. */
export function usePlayerPresentation(effect: PlayerEffect, enabled = true): void {
  useLayoutEffect(() => {
    if (!enabled || effect === 'clear') return
    const key = Symbol()
    layers.set(key, effect); for (const fn of listeners) fn()
    return () => { layers.delete(key); for (const fn of listeners) fn() }
  }, [effect, enabled])
}
