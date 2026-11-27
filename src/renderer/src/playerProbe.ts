import { inspectPlayerRooms } from './playerRegistry'

/**
 * Test builds only (`__PLAYER_PROBE__`, see tests/research/video-in-dom-*.cjs): lets the video-in-DOM experiments read
 * each room's source element, its mirror, how often the player connected, its lease, and the media events it fired.
 * Nothing here changes how a picture plays.
 */
const EVENTS = ['emptied', 'loadstart', 'abort', 'pause', 'play', 'playing', 'waiting', 'stalled', 'error', 'ended', 'loadedmetadata'] as const
type Counts = Record<(typeof EVENTS)[number], number>
interface Attempt { attempts: number; leaseOwner?: string; instance: number }

const enabled = typeof __PLAYER_PROBE__ !== 'undefined' && __PLAYER_PROBE__ === true
const counts = new Map<number, Counts>()
const attempts = new Map<number, Attempt>()
const watched = new WeakSet<Element>()
let instances = 0

/** One number per mounted `LivePlayer`: a new one for a room means the player itself was rebuilt. */
export const probeInstance = (): number => ++instances
/** One connection attempt of the room's player, with the lease it asked for. */
export function probeAttempt(roomId: number, owner: string, instance: number): void {
  if (!enabled) return
  const entry = attempts.get(roomId)
  attempts.set(roomId, { instance, leaseOwner: owner, attempts: entry?.instance === instance ? entry.attempts + 1 : 1 })
}

/**
 * One pass of the room's latency controller (four a second while it plays). Readable in either mode, as
 * `window.__latencyTicks[roomId]` of the page the player runs in: whether the control keeps working in the background.
 */
export function probeTick(roomId: number): void {
  if (!enabled) return
  const ticks = (window as unknown as { __latencyTicks?: Record<number, number> }).__latencyTicks ??= {}
  ticks[roomId] = (ticks[roomId] ?? 0) + 1
}

function watch(roomId: number, container: HTMLElement): void {
  if (watched.has(container)) return
  watched.add(container)
  const count = counts.get(roomId) ?? Object.fromEntries(EVENTS.map(event => [event, 0])) as Counts
  counts.set(roomId, count)
  // Media events do not bubble, but they are captured on the way down.
  for (const event of EVENTS) container.addEventListener(event, e => { if (e.target instanceof HTMLVideoElement) count[event]++ }, true)
}

export function installPlayerProbe(): void {
  if (!enabled) return
  const read = () => inspectPlayerRooms().map(room => {
    watch(room.roomId, room.container)
    const video = room.container.querySelector('video'), quality = video?.getVideoPlaybackQuality()
    return {
      roomId: room.roomId, owner: room.owner, surfaces: room.surfaces, parked: room.parked, video, mirror: room.mirror?.video,
      mirrorState: room.mirror?.probe(), connected: Boolean(video?.isConnected), paused: video?.paused, muted: video?.muted,
      currentTime: video?.currentTime, width: video?.videoWidth, totalVideoFrames: quality?.totalVideoFrames, droppedVideoFrames: quality?.droppedVideoFrames,
      events: { ...(counts.get(room.roomId) ?? {}) }, ...attempts.get(room.roomId),
      phase: room.ui?.phase, requested: room.view?.requested, listening: room.view?.listening, variant: room.view?.variant,
    }
  })
  const probe = {
    rooms: read,
    room: (roomId: number) => read().find(room => room.roomId === roomId),
    /** JSON-safe: the same, without the elements. */
    state: (roomId: number) => { const room = read().find(item => item.roomId === roomId); if (!room) return null; const { video: _video, mirror: _mirror, ...rest } = room; return rest },
  }
  ;(window as unknown as { __playerProbe: typeof probe }).__playerProbe = probe
  // Counting starts with the room, not with the first read.
  setInterval(() => { for (const room of inspectPlayerRooms()) watch(room.roomId, room.container) }, 200)
}
