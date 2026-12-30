import type { PlayerSurfaceSpec, PlayerUiState, PlayerVariant, PlayerViewState } from '@shared/player'
import { createMirror, type Mirror } from './playerMirror'
import { onPageVisibility, pageHidden } from './playerMode'

/**
 * Option B of plan-video-in-dom: every room's player lives in this page. Each room has one container that its
 * `LivePlayer` is rendered into (a React portal, see DomPlayers.tsx) for as long as the room plays, whatever shows it.
 *
 * A `PlayerSurface` is a place the room can be shown: a column, the focus stage, a wall tile, the picture window. The
 * registry picks one of them (picture window before focus before wall before column) and moves the container into its
 * slot, in the same task, so the `<video>` never leaves the document and its decoder is never rebuilt. A surface in a
 * window this page opened gets a mirror of the picture instead, and the container waits, hidden, in this page.
 *
 * The main process still decides what may play and what is heard (PlayerViewService). It is told one surface per
 * room, the one picked here, through `attach` / `detach`.
 */
const RANK: Record<PlayerVariant, number> = { overlay: 5, popout: 4, focus: 3, wall: 2, column: 1 }

interface Surface { id: string; variant: PlayerVariant; startSmall?: boolean; slot: HTMLElement | null; rendered: boolean; fullscreen: boolean; order: number }
export interface RoomSnapshot {
  roomId: number
  container: HTMLDivElement
  view?: PlayerViewState
  ui?: PlayerUiState
  /** The surface that shows the room now, and what kind it is. */
  ownerId?: string
  ownerVariant?: PlayerVariant
  error?: string
}
interface Room {
  roomId: number
  container: HTMLDivElement
  surfaces: Map<string, Surface>
  owner?: Surface
  mirror?: Mirror
  view?: PlayerViewState
  ui?: PlayerUiState
  error?: string
  /** The next report asks the main process to start the room if it has no session (a surface appeared, or 播放). */
  activate: boolean
  /** What the main process was last told, so the same is not sent twice; cleared to send it again (after a refusal). */
  told?: string
  /**
   * A surface of the room was sent to the main process and not taken back. Not `told`: a refused room's surface stays
   * there with its reason while `told` is cleared, and the last of its surfaces going must still be said.
   */
  attached: boolean
  snapshot: RoomSnapshot
}

const rooms = new Map<number, Room>()
const roomListeners = new Map<number, Set<() => void>>()
const listListeners = new Set<() => void>()
let list: RoomSnapshot[] = []
let order = 0, started = false
let parking: HTMLDivElement | undefined
let sizes: ResizeObserver | undefined
const slots = new WeakMap<Element, { room: Room; surface: Surface }>()
const pending = new Map<number, PlayerSurfaceSpec>()
let flushing = false

const specId = (roomId: number): string => `dom-${roomId}`

function start(): void {
  if (started) return
  started = true
  window.api.player.onViewChanged(acceptView)
  // 播放 from a window that shows a refused room without placing it (the overlay's controls), passed on by the main
  // process: tried again as this page's own 播放 does. A room with a session has a player that hears its own commands.
  window.api.player.onCommand(command => {
    const room = command?.action === 'play' ? rooms.get(command.roomId) : undefined
    if (room && !room.view?.surfaceId && room.surfaces.size) { room.activate = true; room.error = undefined; publish(room); report(room) }
  })
  // The players of this page tell their state here themselves (`acceptPlayerUi`); the main process does not send it back.
  window.api.player.onUiChanged(acceptPlayerUi)
  onPageVisibility(() => { for (const room of rooms.values()) report(room) })
}

/**
 * A room's player state, for the controls of every surface of that room (and only that room's). Told by the room's
 * `LivePlayer` in this page as it changes, before it reports to the main process: that saves the controls a round trip
 * through the main process, twice a second for each picture while its buffer moves.
 */
export function acceptPlayerUi(state: PlayerUiState | undefined): void {
  const room = state && rooms.get(state.roomId)
  if (!room || !room.view?.surfaceId) return
  room.ui = state
  publish(room, false)
}

function park(): HTMLDivElement {
  if (!parking) {
    parking = document.createElement('div')
    parking.className = 'player-parking'
    parking.setAttribute('aria-hidden', 'true')
    document.body.append(parking)
  }
  return parking
}

/** In one step: a `<video>` that is out of the document when the task ends is paused by the browser. */
function move(container: HTMLDivElement, target: HTMLElement): void {
  if (container.parentNode === target) return
  const atomic = target as HTMLElement & { moveBefore?: (node: Node, before: Node | null) => void }
  try {
    if (atomic.moveBefore && container.isConnected && target.isConnected) { atomic.moveBefore(container, null); return }
  } catch { /* an ordinary move keeps a connected, playing element playing too */ }
  target.appendChild(container)
}

function publish(room: Room, players = true): void {
  room.snapshot = { roomId: room.roomId, container: room.container, view: room.view, ui: room.ui, ownerId: room.owner?.id, ownerVariant: room.owner?.variant, error: room.error }
  if (players) { list = [...rooms.values()].map(item => item.snapshot); for (const listener of listListeners) listener() }
  else { const at = list.findIndex(item => item.roomId === room.roomId); if (at >= 0) list[at] = room.snapshot }
  for (const listener of roomListeners.get(room.roomId) ?? []) listener()
}

function remove(room: Room): void {
  room.mirror?.dispose(); room.mirror = undefined
  rooms.delete(room.roomId)
  pending.delete(room.roomId)
  list = [...rooms.values()].map(item => item.snapshot)
  for (const listener of listListeners) listener()
  for (const listener of roomListeners.get(room.roomId) ?? []) listener()
  // After React has unmounted the player from it (the listeners above), so the element is released, not just hidden.
  queueMicrotask(() => { if (rooms.get(room.roomId)?.container !== room.container) room.container.remove() })
}

function ensure(roomId: number): Room {
  let room = rooms.get(roomId)
  if (room) return room
  const container = document.createElement('div')
  container.className = 'player-source'
  container.dataset.roomId = String(roomId)
  park().append(container)
  room = { roomId, container, surfaces: new Map(), activate: false, attached: false, snapshot: { roomId, container } }
  rooms.set(roomId, room)
  return room
}

function acceptView(state: PlayerViewState): void {
  const room = state.roomId === undefined ? undefined : rooms.get(state.roomId)
  if (!room || (room.view && state.revision <= room.view.revision)) return
  // Before React hears of it: a room that is no longer heard falls silent in this very task. The main process sends
  // the rooms that lose their sound first, so two sources never sound at once.
  if (!state.listening) for (const media of room.container.querySelectorAll<HTMLMediaElement>('video, audio')) media.muted = true
  room.view = state
  if (state.surfaceId) room.error = undefined
  else {
    if (state.error) room.error = state.error
    room.ui = undefined; room.told = undefined
    if (!room.surfaces.size) { remove(room); return }
  }
  publish(room)
}

/** The surface that shows the room: the best one that is actually laid out, otherwise none (the player waits hidden). */
function pick(room: Room): Surface | undefined {
  let best: Surface | undefined
  for (const surface of room.surfaces.values()) {
    if (!surface.slot?.isConnected || !surface.rendered) continue
    if (!best || RANK[surface.variant] > RANK[best.variant] || (RANK[surface.variant] === RANK[best.variant] && surface.order > best.order)) best = surface
  }
  return best
}

function place(room: Room): void {
  const owner = pick(room), slot = owner?.slot ?? null
  if (slot && slot.ownerDocument === document) {
    move(room.container, slot)
    room.mirror?.dispose(); room.mirror = undefined
  } else {
    move(room.container, park())
    if (room.mirror && room.mirror.slot !== slot) { room.mirror.dispose(); room.mirror = undefined }
    if (slot && !room.mirror) room.mirror = createMirror(room.container, slot)
  }
  const changed = room.owner !== owner
  room.owner = owner
  if (changed) publish(room)
  report(room)
}

/** A player can be requested before its first slot is laid out, e.g. while
 * entering the wall. Its initial quality must use the very same surface. */
function target(room: Room): Surface | undefined {
  return room.owner ?? [...room.surfaces.values()].sort((a, b) => RANK[b.variant] - RANK[a.variant] || b.order - a.order)[0]
}

/** Tells the main process which surface the room has now. Calls are sent in order, a batch at a time. */
function report(room: Room): void {
  if (!rooms.has(room.roomId)) return
  if (!room.surfaces.size) {
    pending.delete(room.roomId)
    const attached = room.attached
    room.told = undefined; room.activate = false; room.attached = false
    if (attached) void window.api.player.detach(specId(room.roomId)).catch(() => {})
    // The main process ends the session a moment later, unless a surface comes back; without a session there is nothing to wait for.
    if (!room.view?.surfaceId) remove(room)
    return
  }
  const owner = room.owner, mirrored = Boolean(room.mirror)
  // A room with surfaces but none laid out (its column is hidden behind the wall, say) keeps playing, unseen.
  const any = target(room)!
  const spec: PlayerSurfaceSpec = { id: specId(room.roomId), roomId: room.roomId, variant: any.variant, bounds: { x: 0, y: 0, width: 2, height: 2 },
    visible: Boolean(owner) && (mirrored || !pageHidden()), fullscreen: owner?.fullscreen ?? false, effect: 'clear' }
  const signature = JSON.stringify(spec)
  if (!room.activate && signature === room.told) return
  room.told = signature
  room.attached = true
  pending.set(room.roomId, { ...spec, activate: room.activate || pending.get(room.roomId)?.activate })
  room.activate = false
  if (!flushing) { flushing = true; queueMicrotask(flush) }
}

function flush(): void {
  flushing = false
  if (!pending.size) return
  const specs = [...pending.values()]
  pending.clear()
  void window.api.player.attach(specs).then(results => {
    for (const [index, result] of results.entries()) {
      const room = rooms.get(specs[index].roomId)
      if (!room) continue
      if (result.state) acceptView(result.state)
      else if (result.error) { room.error = result.error; room.told = undefined; publish(room) }
    }
  }).catch(error => {
    for (const spec of specs) { const room = rooms.get(spec.roomId); if (room) { room.error = error instanceof Error ? error.message : String(error); room.told = undefined; publish(room) } }
  })
}

function observeSlot(room: Room, surface: Surface, slot: HTMLElement | null): void {
  if (surface.slot && surface.slot.ownerDocument === document) { sizes?.unobserve(surface.slot); slots.delete(surface.slot) }
  surface.slot = slot
  if (!slot) { surface.rendered = false; return }
  // A window this page opened always shows its content. In this page a slot can be mounted yet not laid out: the
  // columns stay mounted behind the monitor wall, and a hidden surface must not take the picture from a shown one.
  if (slot.ownerDocument !== document) { surface.rendered = true; return }
  surface.rendered = slot.getClientRects().length > 0
  sizes ??= new ResizeObserver(entries => {
    const affected = new Set<Room>()
    for (const entry of entries) {
      const found = slots.get(entry.target)
      if (!found) continue
      const rendered = entry.target.getClientRects().length > 0
      if (rendered !== found.surface.rendered) { found.surface.rendered = rendered; affected.add(found.room) }
    }
    // Still before this frame is painted, so the picture is never missing for a frame.
    for (const room of affected) if (rooms.get(room.roomId) === room) place(room)
  })
  slots.set(slot, { room, surface })
  sizes.observe(slot)
}

export interface SurfaceHandle {
  /** Where the picture goes inside this surface; nothing while the surface shows a notice instead. */
  setSlot(slot: HTMLElement | null): void
  /** Read once by a new player. Changing a tile's role never reattaches its surface. */
  setStartSmall(value: boolean): void
  setFullscreen(fullscreen: boolean): void
  /** The 播放 button of a surface whose room is not playing. */
  activate(): void
  dispose(): void
}

export function registerPlayerSurface(id: string, roomId: number, variant: PlayerVariant): SurfaceHandle {
  start()
  const room = ensure(roomId)
  const surface: Surface = { id, variant, slot: null, rendered: false, fullscreen: false, order: ++order }
  room.surfaces.set(id, surface)
  room.activate = true
  place(room)
  const mine = (): boolean => rooms.get(roomId) === room && room.surfaces.get(id) === surface
  return {
    setSlot(slot) { if (!mine() || surface.slot === slot) return; observeSlot(room, surface, slot); place(room) },
    setStartSmall(value) { if (mine()) surface.startSmall = value },
    setFullscreen(fullscreen) { if (!mine() || surface.fullscreen === fullscreen) return; surface.fullscreen = fullscreen; report(room) },
    activate() { if (!mine()) return; room.activate = true; room.error = undefined; publish(room); report(room) },
    dispose() {
      if (!mine()) return
      observeSlot(room, surface, null)
      room.surfaces.delete(id)
      // While the old slot is still in the document: the player goes straight to the next surface or to its parking place.
      place(room)
    },
  }
}

export const subscribePlayers = (listener: () => void): (() => void) => { listListeners.add(listener); return () => { listListeners.delete(listener) } }
export const playerRooms = (): RoomSnapshot[] => list
export function subscribePlayerRoom(roomId: number, listener: () => void): () => void {
  const listeners = roomListeners.get(roomId) ?? new Set<() => void>()
  roomListeners.set(roomId, listeners)
  listeners.add(listener)
  return () => { listeners.delete(listener); if (!listeners.size) roomListeners.delete(roomId) }
}
export function startsInSmallTile(roomId: number): boolean {
  const room = rooms.get(roomId)
  return !!room && target(room)?.startSmall === true
}
export const playerRoom = (roomId: number): RoomSnapshot | undefined => rooms.get(roomId)?.snapshot

/**
 * The 播放 key bringing back a room the 暂停 key stopped (mediaKeys.ts), while `held` says nothing else has played or
 * closed it since. Not in 单画面 while another room plays: that room was chosen after the pause, and starting this one
 * would stop it. Asked of the main process at the press, the one place that knows the mode and what plays.
 */
export async function resumeFromKey(roomId: number, held: () => boolean): Promise<void> {
  if (!held()) return
  const playback = await window.api.player.playbackState()
  if (!held() || (playback.mode === 'single' && playback.rooms.some(room => room.roomId !== roomId && room.playing))) return
  await window.api.player.command({ roomId, action: 'play', resume: true })
}

/** For the test probe only (playerProbe.ts). */
export function inspectPlayerRooms() {
  return [...rooms.values()].map(room => ({ roomId: room.roomId, container: room.container, mirror: room.mirror, owner: room.owner && { id: room.owner.id, variant: room.owner.variant },
    surfaces: [...room.surfaces.values()].map(surface => ({ id: surface.id, variant: surface.variant, rendered: surface.rendered, slot: Boolean(surface.slot) })),
    parked: room.container.parentElement === parking, view: room.view, ui: room.ui }))
}
