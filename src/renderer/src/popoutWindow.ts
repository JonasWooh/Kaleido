import { POPOUT_WINDOW_NAME } from '@shared/player'
import { type ChildDocument, prepareChildWindow } from './childWindow'

/**
 * The picture window of option B: an `about:blank` window this page opens and draws (React portal, see DomPlayers.tsx).
 * It is the same origin and the same process, so the room's player stays in this page and the window shows a mirror of
 * it. The main process allows exactly this one window and gives it its frame, place and always-on-top level.
 */
let child: ChildDocument | undefined
const listeners = new Set<() => void>()
const emit = (): void => { for (const listener of listeners) listener() }

/**
 * Moves the room into the picture window, opening the window if there is none. It throws when the window cannot be
 * opened; nothing has changed then, and the picture stays where it was.
 */
export async function openPopoutWindow(roomId: number): Promise<void> {
  // The main process checks the room, takes the picture back from the overlay and notes that a window is expected.
  await window.api.popout.open(roomId)
  if (child && !child.window.closed) return
  releasePopoutWindow()
  let opened: Window | null = null
  try {
    opened = window.open('about:blank', POPOUT_WINDOW_NAME)
    if (!opened) throw new Error('窗口没有打开，画面留在原处')
    child = prepareChildWindow(opened, { title: '小窗播放', className: 'popout-root' })
  } catch (error) {
    try { opened?.close() } catch { /* already gone */ }
    await window.api.popout.close().catch(() => {})
    throw error
  }
  emit()
}

/** The window is closed (the main process says so): let go of its document. */
export function releasePopoutWindow(): void {
  if (!child) return
  const old = child
  child = undefined
  old.dispose()
  emit()
}

export const popoutWindow = (): ChildDocument | undefined => child
export const subscribePopoutWindow = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
