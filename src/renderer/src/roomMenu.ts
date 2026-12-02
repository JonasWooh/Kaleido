import type { MouseEvent } from 'react'

export interface RoomMenuRequest { roomId: number; x: number; y: number }
interface Host { open: (request: RoomMenuRequest) => void; close: (roomId: number) => void }

/**
 * The places that list open rooms (the strip above the columns, the focus navigation, the directory) share one menu and
 * one way to close a room. The app owns both; these lists only say which room was meant, so none of them needs the
 * app's handlers passed down to it.
 */
let host: Host | undefined
export function hostRoomMenu(next: Host): () => void {
  host = next
  return () => { if (host === next) host = undefined }
}

/** For `onContextMenu`. A menu opened from the keyboard has no pointer position and hangs under the element instead. */
export function openRoomMenu(roomId: number, event: MouseEvent<HTMLElement>): void {
  if (!host) return
  event.preventDefault()
  const keyboard = !event.clientX && !event.clientY, box = event.currentTarget.getBoundingClientRect()
  host.open({ roomId, x: keyboard ? box.left + 12 : event.clientX, y: keyboard ? box.bottom : event.clientY })
}

/** Close a room from one of those lists: the app asks first when that would stop a running 独轮车. */
export const requestRoomClose = (roomId: number): void => host?.close(roomId)
