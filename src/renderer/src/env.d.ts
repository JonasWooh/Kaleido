import type { BiliApi } from '@shared/types'

declare global {
  /** Defined (true) only by test builds: exposes `window.__playerProbe` for the video-in-DOM experiments. */
  const __PLAYER_PROBE__: boolean | undefined
  /** Defined (true) only by `bun run package:internal`: a build for testers that does not name the repository. */
  const __INTERNAL_BUILD__: boolean | undefined
  /** Vite: true while served by the development server. */
  interface ImportMeta { readonly env: { readonly DEV: boolean } }
  interface Window {
    api: BiliApi
  }
}
