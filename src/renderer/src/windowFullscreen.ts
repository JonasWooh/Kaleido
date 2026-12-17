import { useSyncExternalStore } from 'react'
import { createWindowFullscreen } from './windowFullscreenState'
import { toast } from './toasts'

export type { FullscreenOwner } from './windowFullscreenState'

/** The page's one copy of the main window's full screen (windowFullscreenState.ts). */
const page = createWindowFullscreen(() => window.api.appWindow, text => toast(text))

export const toggleWindowFullscreen = page.toggle
export const releaseWindowFullscreen = page.release

export function useWindowFullscreen(): boolean {
  return useSyncExternalStore(page.subscribe, page.now)
}
