import type { BiliApi } from '@shared/types'

declare global {
  /** Defined (true) only by test builds: exposes `window.__playerProbe` for the video-in-DOM experiments. */
  const __PLAYER_PROBE__: boolean | undefined
  interface Window {
    api: BiliApi
  }
}
