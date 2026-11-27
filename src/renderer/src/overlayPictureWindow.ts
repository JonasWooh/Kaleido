import { OVERLAY_PICTURE_WINDOW_NAME } from '@shared/overlay'
import { type ChildDocument, prepareChildWindow } from './childWindow'

/**
 * The overlay's picture in option B: an `about:blank` this page opens and draws (DomPlayers.tsx). The main process
 * makes it a view under the overlay's own page (OverlayService.adoptPicture) instead of a window. The overlay's page
 * keeps the messages and the controls; this page holds only the mirror of the room's player, which stays here.
 */
let child: ChildDocument | undefined
const listeners = new Set<() => void>()
const emit = (): void => { for (const listener of listeners) listener() }

/** Opens the picture's page unless there is one. Nothing opens while the main process expects no picture. */
export function openOverlayPicture(): void {
  if (child && !child.window.closed) return
  releaseOverlayPicture()
  let opened: Window | null = null
  try { opened = window.open('about:blank', OVERLAY_PICTURE_WINDOW_NAME) } catch { opened = null }
  if (!opened) return
  const prepared = prepareChildWindow(opened, { title: '置顶弹幕窗画面', className: 'overlay-picture-root' })
  child = prepared
  // The main process closes it when the overlay closes or stops showing the picture, and when this page goes.
  opened.addEventListener('pagehide', () => { if (child === prepared) releaseOverlayPicture() })
  emit()
}

/** Lets go of the picture's page, closing it if the main process has not already. */
export function releaseOverlayPicture(): void {
  if (!child) return
  const old = child
  child = undefined
  old.dispose()
  try { if (!old.window.closed) old.window.close() } catch { /* already gone */ }
  emit()
}

export const overlayPicture = (): ChildDocument | undefined => child
export const subscribeOverlayPicture = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
