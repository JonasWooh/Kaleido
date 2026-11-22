import { flushSync } from 'react-dom'
import { loadRoomPlayer } from './roomPlayerLoader'

/** How long a click waits for the picture's frame before going ahead without one. */
const STILL_WAIT_MS = 90
/** A frame asked for when the pointer went down is still good for the click that follows. */
const STILL_FRESH_MS = 400
/** How long a first-ever entry waits for the stage's lazily loaded code. */
const STAGE_LOAD_MS = 300
/** Once loaded, the stage still mounts a tick after the state change. */
const STAGE_WAIT_MS = 200
const ENTER_MS = 340, EXIT_MS = 240
const STILL_FADE_MS = 160

/**
 * Entering and leaving focus mode as one movement instead of a cut: the room's chat column, its avatar and name, and
 * its picture travel from where they are to where they will be, and what is new (the stage's bar and action row, or
 * the app's top bar on the way back) comes in from its own edge. See `html.focus-morphing` in styles/player.css.
 *
 * The parts are named view-transition groups, so the browser moves snapshots on the compositor and nothing reflows
 * per frame. The picture itself is a native view under the page and cannot be part of a snapshot, so one captured
 * frame stands in for it while it travels; the live picture is underneath at its new place when the frame fades.
 */
type Part = 'chat' | 'video' | 'avatar' | 'name' | 'bar' | 'actions' | 'topbar'

let preparing = false, generation = 0
const requested = new Map<number, { at: number; frame: Promise<HTMLImageElement | undefined> }>()
const wait = (ms: number) => new Promise<undefined>(resolve => setTimeout(resolve, ms))
const slotOf = (roomId: number) => document.querySelector<HTMLElement>(`.room-slot[data-room-id="${roomId}"]`)
const playingSurface = (slot: Element | null) => slot?.querySelector<HTMLElement>('.player-surface.is-active:has(.live-player.phase-playing)') ?? null

export function canMorphFocus(): boolean {
  return !document.hidden && typeof document.startViewTransition === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches
}

function requestStill(roomId: number): Promise<HTMLImageElement | undefined> {
  const recent = requested.get(roomId)
  if (recent && performance.now() - recent.at < STILL_FRESH_MS) return recent.frame
  const frame = Promise.resolve().then(() => window.api.player.still(roomId)).then(async url => {
    if (!url) return undefined
    // Decoded before it is used, so the very first snapshot already shows it. The same element serves both sides.
    const image = new Image()
    image.className = 'focus-still'
    image.alt = ''
    image.draggable = false
    image.src = url
    await image.decode()
    return image.naturalWidth && image.naturalHeight ? image : undefined
  }).catch(() => undefined)
  requested.set(roomId, { at: performance.now(), frame })
  return frame
}

const loadStage = (): Promise<undefined> => loadRoomPlayer().then(() => undefined, () => undefined)

/** Call when a press on a focus control begins: the frame and the stage's code are then usually ready when the click arrives. */
export function warmFocusMorph(roomId: number): void {
  if (!canMorphFocus()) return
  void loadStage()
  if (playingSurface(slotOf(roomId))) void requestStill(roomId)
}

function clearParts(): void {
  for (const element of document.querySelectorAll<HTMLElement>('[data-focus-part]')) delete element.dataset.focusPart
}
function clearDestination(): void {
  for (const element of document.querySelectorAll<HTMLElement>('[data-focus-dest]')) delete element.dataset.focusDest
}
function tag(element: Element | null | undefined, part: Part): void {
  if (element instanceof HTMLElement) element.dataset.focusPart = part
}
/**
 * Puts the captured frame over the picture's box (its stage once the player has drawn one, the whole surface before
 * that), exactly where the picture itself sits inside it, and names the frame as the travelling part. The same shape
 * on both sides means it only grows or shrinks; the letterbox around it belongs to the layout behind. Without a
 * frame the box itself travels, black. The surface's own entrance fade is dropped so the first snapshot is solid.
 */
function cover(surface: HTMLElement, frame: HTMLImageElement | undefined): void {
  surface.style.animation = 'none'
  const box = surface.querySelector<HTMLElement>('.live-player-stage') ?? surface
  if (!frame) { tag(box, 'video'); return }
  if (frame.parentElement !== surface) surface.append(frame)
  tag(frame, 'video')
  place(surface, frame)
}
/**
 * Sizes the frame to the picture's rectangle as the surface stands now. A surface that has just mounted is a
 * placeholder of a fixed height until its player draws the stage at the height the user chose, so this runs again
 * whenever the surface changes size; the frame stays a child of the surface and is never renamed or moved in the tree.
 */
function place(surface: HTMLElement, frame: HTMLImageElement): void {
  const outer = surface.getBoundingClientRect(), box = (surface.querySelector('.live-player-stage') ?? surface).getBoundingClientRect()
  const scale = Math.min(box.width / frame.naturalWidth, box.height / frame.naturalHeight)
  const w = frame.naturalWidth * scale, h = frame.naturalHeight * scale
  Object.assign(frame.style, { left: `${box.left - outer.left + (box.width - w) / 2}px`, top: `${box.top - outer.top + (box.height - h) / 2}px`, width: `${w}px`, height: `${h}px` })
}
/** How much of the column lies below its message list. Focus mode drops the gift row there, which moves every line. */
function belowList(slot: Element): number {
  const column = slot.querySelector('.room-column'), list = column?.querySelector('.event-list')
  return column && list ? column.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom : 0
}
const centre = (rect: DOMRect) => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })

/**
 * Runs `update` (the state change that enters or leaves focus mode for `roomId`) inside the transition. Without the
 * View Transition API, with reduced motion or in a hidden window it simply runs. A second call while the first is
 * still fetching its frame is dropped: it would toggle a state that has not changed yet.
 */
export async function morphFocus(roomId: number, entering: boolean, update: () => void): Promise<void> {
  const slot = slotOf(roomId)
  if (!canMorphFocus() || !slot) { update(); return }
  if (preparing) return
  preparing = true
  let frame: HTMLImageElement | undefined
  try {
    // A room whose picture was never opened has not loaded the stage's code yet. Without it the new layout would be
    // captured empty, so this waits longer than for the frame; it is a one-time cost and both waits are bounded.
    const [still] = await Promise.all([
      playingSurface(slot) ? Promise.race([requestStill(roomId), wait(STILL_WAIT_MS)]) : undefined,
      entering ? Promise.race([loadStage(), wait(STAGE_LOAD_MS)]) : undefined,
    ])
    frame = still
  } catch { /* No frame: the picture's box travels black. The switch itself must still happen. */ }
  finally { preparing = false }
  requested.delete(roomId)
  if (!slot.isConnected || !canMorphFocus()) { update(); return }

  const root = document.documentElement, turn = ++generation
  // A transition that is still running is replaced by this one.
  clearParts(); clearDestination()
  for (const image of document.querySelectorAll('.focus-still')) image.remove()

  // Before: name what is there now.
  const from = slot.querySelector<HTMLElement>('.player-surface'), fromRect = from?.getBoundingClientRect()
  const button = entering ? slot.querySelector('.room-header .focus-toggle')?.getBoundingClientRect() : undefined
  const gapBefore = belowList(slot)
  tag(slot.querySelector('.room-column'), 'chat')
  if (from) cover(from, frame)
  if (entering) {
    tag(slot.querySelector('.room-identity .room-avatar'), 'avatar'); tag(slot.querySelector('.room-identity .room-name'), 'name')
    tag(document.querySelector('.topbar'), 'topbar')
  } else {
    tag(slot.querySelector('.focus-bar .focus-avatar'), 'avatar'); tag(slot.querySelector('.focus-bar .focus-name'), 'name')
    tag(slot.querySelector('.focus-bar'), 'bar'); tag(slot.querySelector('.focus-actions'), 'actions')
  }
  root.style.setProperty('--focus-morph-ms', `${entering ? ENTER_MS : EXIT_MS}ms`)
  root.classList.add('focus-morphing')
  root.classList.toggle('focus-leaving', !entering)

  // Whether this room's player is far enough along to draw its stage (rather than a "not playing" notice).
  const hadStage = Boolean(from?.querySelector('.live-player-stage'))
  let ran = false, settle: ResizeObserver | undefined, landing: HTMLElement | undefined
  const run = async (): Promise<void> => {
    if (ran) return
    ran = true
    flushSync(update)
    if (turn !== generation) return
    if (entering) {
      const deadline = performance.now() + STAGE_WAIT_MS
      while (!slot.querySelector('.focus-player .player-surface') && performance.now() < deadline) await wait(8)
    }
    // After: name the same parts where they are now.
    clearParts()
    const to = slot.querySelector<HTMLElement>(entering ? '.focus-player .player-surface' : '.room-column .player-surface')
    // The destination's player draws its stage a moment after it mounts, once it has heard back about the room's
    // picture. Until then the surface is a placeholder of another height, and the picture would land at the wrong size.
    if (to && hadStage) {
      const deadline = performance.now() + STAGE_WAIT_MS
      while (!to.querySelector('.live-player-stage') && performance.now() < deadline) await wait(8)
    }
    tag(slot.querySelector('.room-column'), 'chat')
    // Where the picture lands is black from the first snapshot, whatever its player has drawn so far.
    if (to) {
      to.dataset.focusDest = ''
      cover(to, frame)
      // If the stage still arrives late, or changes height, the frame follows it.
      if (frame) { settle = new ResizeObserver(() => { if (frame.parentElement === to) place(to, frame) }); settle.observe(to); landing = to }
    } else frame?.remove()
    // The old column image is slid so that its lines sit on the new one's while they cross-fade.
    root.style.setProperty('--focus-chat-shift', `${Math.round(gapBefore - belowList(slot))}px`)
    if (entering) {
      tag(slot.querySelector('.focus-bar .focus-avatar'), 'avatar'); tag(slot.querySelector('.focus-bar .focus-name'), 'name')
      tag(slot.querySelector('.focus-bar'), 'bar'); tag(slot.querySelector('.focus-actions'), 'actions')
    } else {
      tag(slot.querySelector('.room-identity .room-avatar'), 'avatar'); tag(slot.querySelector('.room-identity .room-name'), 'name')
      tag(document.querySelector('.topbar'), 'topbar')
    }
    // A picture with no counterpart grows out of, or shrinks into, the room's focus button.
    const lone = entering ? (!from && to ? to.getBoundingClientRect() : undefined) : (from && !to ? fromRect : undefined)
    const anchor = entering ? button : slot.querySelector('.room-header .focus-toggle')?.getBoundingClientRect()
    if (lone && anchor?.width) {
      const point = centre(anchor)
      root.style.setProperty('--focus-origin', `${Math.round(point.x - lone.left)}px ${Math.round(point.y - lone.top)}px`)
    } else root.style.removeProperty('--focus-origin')
  }
  const finish = (): void => {
    settle?.disconnect()
    if (turn !== generation) return
    if (frame && landing?.isConnected && frame.parentElement === landing) place(landing, frame)
    root.classList.remove('focus-morphing', 'focus-leaving')
    for (const name of ['--focus-morph-ms', '--focus-origin', '--focus-chat-shift']) root.style.removeProperty(name)
    clearParts(); clearDestination()
    for (const image of document.querySelectorAll<HTMLImageElement>('.focus-still')) {
      if (image !== frame) { image.remove(); continue }
      // The live picture is underneath by now.
      image.animate([{ opacity: 1 }, { opacity: 0 }], { duration: STILL_FADE_MS, easing: 'ease-out' }).finished.then(() => image.remove(), () => image.remove())
    }
  }
  try {
    const transition = document.startViewTransition(run)
    // Chromium may skip the capture. The update still runs.
    void transition.ready.catch(() => {})
    void transition.finished.then(finish, finish)
  } catch {
    await run()
    finish()
  }
}
