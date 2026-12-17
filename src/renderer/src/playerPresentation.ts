import { useLayoutEffect } from 'react'
import type { PlayerVariant } from '../../shared/player'

export type PlayerEffect = 'clear' | 'blur' | 'conceal'
/**
 * Option B: what a picture in the page takes from the layers over it. The page draws no blur of its own, and the panels
 * that ask for one leave the picture in view, so only a strong modal counts: under it 超分 and 补帧 stop and give the
 * graphics card back (LivePlayer's `effect`), and the picture itself stays. A picture in a window of its own (小窗, the
 * overlay's) or in fullscreen is not under the modal.
 */
export function embeddedEffect(variant: PlayerVariant, fullscreen: boolean, effect: PlayerEffect): 'clear' | 'conceal' {
  return effect === 'conceal' && !fullscreen && variant !== 'popout' && variant !== 'overlay' ? 'conceal' : 'clear'
}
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
