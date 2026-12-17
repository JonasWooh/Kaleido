import { type ComponentProps, lazy, useState } from 'react'

type Module = typeof import('./RoomPlayer')
let loaded: Module['RoomPlayer'] | undefined
let loading: Promise<Module> | undefined

/** Fetches the player's code once. Anything mounted after it resolves renders at once, with no loading state. */
export function loadRoomPlayer(): Promise<Module> {
  return loading ??= import('./RoomPlayer').then(module => { loaded = module.RoomPlayer; return module }, error => { loading = undefined; throw error })
}
const lazyPlayer = () => lazy(() => loadRoomPlayer().then(module => ({ default: module.RoomPlayer })))

/**
 * The room's player or focus stage, in its own chunk. `React.lazy` alone always shows its fallback once, even for code
 * that is already in memory, and React then holds the real content back for a few hundred milliseconds. The focus
 * transition captures the new layout right after the state change, so code that has been loaded is rendered directly.
 * The choice is made once per mount: switching component type later would remount a playing picture. The lazy one is
 * made per mount too (all of them share one load): one whose load failed keeps failing, so a stage opened again after
 * 聚焦画面出错 tries again.
 */
export function RoomPlayerView(props: ComponentProps<Module['RoomPlayer']>) {
  const [View] = useState(() => loaded ?? lazyPlayer())
  return <View {...props}/>
}
