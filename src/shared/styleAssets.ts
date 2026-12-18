import type { StyleAssets } from './types'

/** Both official configs answered: the 荣耀等级 badges (with the bubbles from the same config) and the 大航海 icons. */
export const isCompleteStyleAssets = (assets: StyleAssets): boolean =>
  Object.keys(assets.wealthMedals).length > 0 && Object.keys(assets.guardIcons).length > 0

/**
 * When the renderer asks again after a result with a part missing: the main process keeps such a result 5 minutes, so
 * no sooner than that, then less and less often. Four tries cover about an hour and a half; after them the network
 * coming back (`online`) is the only thing that asks again.
 */
export const STYLE_ASSETS_RETRY_MS = [5, 10, 20, 40].map(minutes => minutes * 60_000)

/**
 * The network coming back asks again at once, but on a connection that keeps dropping only once a minute and at most
 * as many times as the timer steps, so a -352 is never hammered.
 */
export const STYLE_ASSETS_ONLINE_GAP_MS = 60_000
