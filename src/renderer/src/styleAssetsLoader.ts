import { isCompleteStyleAssets, STYLE_ASSETS_ONLINE_GAP_MS, STYLE_ASSETS_RETRY_MS } from '../../shared/styleAssets'
import type { StyleAssets } from '@shared/types'

export interface StyleAssetsLoaderDeps {
  get(retry: boolean): Promise<StyleAssets>
  /** Called with each answer that differs from the last one shown. */
  show(assets: StyleAssets): void
  /** Subscribes to the network coming back; returns the unsubscribe. */
  onOnline(listener: () => void): () => void
  setTimer?(run: () => void, ms: number): unknown
  clearTimer?(timer: unknown): void
  now?(): number
}

const size = (assets: StyleAssets): string =>
  [assets.wealthMedals, assets.bubbles, assets.guardIcons, assets.rankIcons].map(part => Object.keys(part).length).join()

/**
 * Asks once, and again while the answer has a part missing (the network not up yet at start-up, a -352): on the
 * `STYLE_ASSETS_RETRY_MS` steps and whenever the network comes back (spaced by `STYLE_ASSETS_ONLINE_GAP_MS`, as many
 * times as there are steps). Stops for good once complete. Returns the stop.
 */
export function loadStyleAssets(deps: StyleAssetsLoaderDeps): () => void {
  const setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms))
  const clearTimer = deps.clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>))
  const now = deps.now ?? Date.now
  let stopped = false, busy = false, complete = false, tries = 0, onlineTries = 0, lastOnline = -Infinity, shown = ''
  let timer: unknown
  const load = (retry: boolean): void => {
    if (stopped || busy || complete) return
    busy = true
    if (timer !== undefined) clearTimer(timer)
    timer = undefined
    deps.get(retry).then((value) => {
      if (stopped) return
      complete = isCompleteStyleAssets(value)
      // A retry that brings nothing new leaves every message row as it is.
      const next = size(value)
      if (next !== shown) { shown = next; deps.show(value) }
    }, (err: unknown) => console.warn('style assets unavailable', err)).finally(() => {
      busy = false
      if (stopped || complete || tries >= STYLE_ASSETS_RETRY_MS.length) return
      timer = setTimer(() => { timer = undefined; load(true) }, STYLE_ASSETS_RETRY_MS[tries++])
    })
  }
  load(false)
  const unsubscribe = deps.onOnline(() => {
    if (stopped || busy || complete || onlineTries >= STYLE_ASSETS_RETRY_MS.length || now() - lastOnline < STYLE_ASSETS_ONLINE_GAP_MS) return
    onlineTries++
    lastOnline = now()
    load(true)
  })
  return () => {
    stopped = true
    if (timer !== undefined) clearTimer(timer)
    unsubscribe()
  }
}
