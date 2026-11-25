import type { RoomEventBatch } from '@shared/types'

type Listener = (batch: RoomEventBatch) => void
const listeners = new Map<number | undefined, Set<Listener>>()
let unsubscribe: (() => void) | undefined

/** Share one preload callback. Listeners may subscribe to every batch or to one room. */
export function onRoomEvents(listener: Listener, roomId?: number): () => void {
  const group = listeners.get(roomId) ?? new Set<Listener>()
  listeners.set(roomId, group)
  group.add(listener)
  unsubscribe ??= window.api.rooms.onEvents(batches => {
    for (const batch of batches) {
      listeners.get(undefined)?.forEach(notify => notify(batch))
      listeners.get(batch.roomId)?.forEach(notify => notify(batch))
    }
  })
  return () => {
    group.delete(listener)
    if (!group.size && listeners.get(roomId) === group) listeners.delete(roomId)
    if (!listeners.size) { unsubscribe?.(); unsubscribe = undefined }
  }
}
