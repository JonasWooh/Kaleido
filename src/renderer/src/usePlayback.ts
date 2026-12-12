import { useSyncExternalStore } from 'react'
import { DEFAULT_PLAYBACK_MODE, DEFAULT_PLAYING_LIMIT, type PlaybackState } from '@shared/player'
import { errorMessage, toast } from './toasts'

let state: PlaybackState = { mode: DEFAULT_PLAYBACK_MODE, limit: DEFAULT_PLAYING_LIMIT, rooms: [], revision: -1 }
const listeners = new Set<() => void>()
let off: (() => void) | undefined
function accept(next: PlaybackState) {
  if (next.revision < state.revision) return
  state = next; for (const listener of listeners) listener()
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    off = window.api.player.onPlaybackChanged(accept)
    void window.api.player.playbackState().then(accept).catch(err => toast(errorMessage(err)))
  }
  return () => { listeners.delete(listener); if (!listeners.size) { off?.(); off = undefined } }
}
export function usePlayback() { return useSyncExternalStore(subscribe, () => state) }
export function playerCommand(roomId: number, action: 'mute' | 'play' | 'pause') {
  void window.api.player.command({ roomId, action }).catch(err => toast(errorMessage(err)))
}
