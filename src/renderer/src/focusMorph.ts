import { inDomPlayers, pageHidden } from './playerMode'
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
const STILL_FADE_MS = 160
/** The widest frame worth drawing for a picture that is on screen for a third of a second, moving (as the main process caps it). */
const STILL_MAX_WIDTH = 1280

/**
 * Entering and leaving focus mode as one movement instead of a cut: the room's chat column, its avatar and name, and
 * its picture travel from where they are to where they will be, and what is new (the stage's bar and action row, or
 * the app's top bar on the way back) comes in from its own edge. See `html.focus-morphing` in styles/player.css.
 *
 * The parts are named view-transition groups, so the browser moves snapshots on the compositor and nothing reflows
 * per frame. The picture itself is a native view under the page and cannot be part of a snapshot, so one captured
 * frame stands in for it while it travels; the live picture is underneath at its new place when the frame fades.
 *
 * With pictures in the page (option B) the frame is drawn from the room's `<video>` here, and the live picture at both
 * ends is covered while the frame travels, as the native view is hidden behind the page then. Moving the live picture's
 * box itself instead showed the old and the new picture at different sizes, one over the other (E7, 2026-11-27): the
 * focus stage is not 16:9, so the picture sits inside the two boxes differently.
 */
type Part = 'chat' | 'video' | 'avatar' | 'name' | 'bar' | 'actions' | 'topbar'
/** A frame standing in for a picture: decoded from the main process's capture, or drawn from the page's own video (option B). */
export type Still = HTMLImageElement | HTMLCanvasElement
const stillSize = (frame: Still) => frame instanceof HTMLCanvasElement ? { width: frame.width, height: frame.height } : { width: frame.naturalWidth, height: frame.naturalHeight }

let preparing = false, generation = 0
const requested = new Map<number, { at: number; frame: Promise<Still | undefined> }>()
const wait = (ms: number) => new Promise<undefined>(resolve => setTimeout(resolve, ms))
const slotOf = (roomId: number) => document.querySelector<HTMLElement>(`.room-slot[data-room-id="${roomId}"]`)
const playingSurface = (slot: Element | null) => slot?.querySelector<HTMLElement>('.player-surface.is-active:has(.live-player.phase-playing)') ?? null

export function canMorphFocus(): boolean {
  return !pageHidden() && typeof document.startViewTransition === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Option B: the room's current frame, drawn from its `<video>` in this page. It costs a millisecond or so and needs no
 * round trip, so it is drawn when asked for and never kept. Nothing while the picture has no frame to show.
 */
function pageStill(roomId: number): HTMLCanvasElement | undefined {
  const video = document.querySelector<HTMLVideoElement>(`.player-source[data-room-id="${roomId}"] video`)
  if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight) return undefined
  const scale = Math.min(1, STILL_MAX_WIDTH / video.videoWidth)
  const canvas = document.createElement('canvas')
  canvas.className = 'focus-still'
  canvas.setAttribute('aria-hidden', 'true')
  canvas.width = Math.round(video.videoWidth * scale)
  canvas.height = Math.round(video.videoHeight * scale)
  try { canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height) } catch { return undefined }
  return canvas
}

/** One decoded frame of the room's picture, or nothing. Shared with the wall transition (wallMorph.ts). */
export function requestStill(roomId: number): Promise<Still | undefined> {
  if (inDomPlayers()) return Promise.resolve(pageStill(roomId))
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
  // Option B draws its frame at the click itself; there is nothing to fetch ahead.
  if (!inDomPlayers() && playingSurface(slotOf(roomId))) void requestStill(roomId)
}

function clearParts(): void {
  for (const element of document.querySelectorAll<HTMLElement>('[data-focus-part]')) delete element.dataset.focusPart
}
function clearDestination(): void {
  for (const element of document.querySelectorAll<HTMLElement>('[data-focus-dest]')) delete element.dataset.focusDest
  for (const element of document.querySelectorAll<HTMLElement>('[data-focus-cover]')) delete element.dataset.focusCover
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
function cover(surface: HTMLElement, frame: Still | undefined): void {
  surface.style.animation = 'none'
  // Option B: the live picture in this surface is covered until the transition ends (styles/integrations.css).
  surface.dataset.focusCover = ''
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
export function place(surface: HTMLElement, frame: Still): void {
  const outer = surface.getBoundingClientRect(), box = (surface.querySelector('.live-player-stage') ?? surface).getBoundingClientRect()
  const size = stillSize(frame), scale = Math.min(box.width / size.width, box.height / size.height)
  const w = size.width * scale, h = size.height * scale
  Object.assign(frame.style, { left: `${box.left - outer.left + (box.width - w) / 2}px`, top: `${box.top - outer.top + (box.height - h) / 2}px`, width: `${w}px`, height: `${h}px` })
}
/** How much of the column lies below its message list. Focus mode drops the gift row there, which moves every line. */
function belowList(slot: Element): number {
  const column = slot.querySelector('.room-column'), list = column?.querySelector('.event-list')
  return column && list ? column.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom : 0
}
const centre = (rect: DOMRect) => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })

let rules: HTMLStyleElement | undefined
/**
 * The two values a transition measures: the point a lone picture grows from or shrinks into (relative to its own box),
 * and how far the old chat image is slid so its lines sit on the new one's. They go into a style sheet of their own.
 * Custom properties on the root element would reach the view-transition pseudo-elements just as well, but changing an
 * inherited property there makes the browser restyle the whole document, every message row of every room included.
 * Called without arguments to clear them.
 */
function measured(origin?: { x: number; y: number }, chatShift = 0): void {
  const text = [
    origin && `html.focus-morphing::view-transition-new(focus-video):only-child, html.focus-morphing::view-transition-old(focus-video):only-child { transform-origin: ${Math.round(origin.x)}px ${Math.round(origin.y)}px; }`,
    chatShift && `html.focus-morphing::view-transition-old(focus-chat) { object-position: left calc(100% + ${chatShift}px); }`,
  ].filter(Boolean).join('\n')
  if (!rules && !text) return
  if (!rules) { rules = document.createElement('style'); rules.dataset.focusMorph = ''; rules.dataset.mainOnly = ''; document.head.append(rules) }
  if (rules.textContent !== text) rules.textContent = text
}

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
  let frame: Still | undefined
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
  root.classList.add('focus-morphing')
  root.classList.remove('focus-local')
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
    const shift = Math.round(gapBefore - belowList(slot))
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
    measured(lone && anchor?.width ? { x: centre(anchor).x - lone.left, y: centre(anchor).y - lone.top } : undefined, shift)
  }
  const finish = (): void => {
    settle?.disconnect()
    if (turn !== generation) return
    if (frame && landing?.isConnected && frame.parentElement === landing) place(landing, frame)
    root.classList.remove('focus-morphing', 'focus-leaving', 'focus-local')
    measured()
    clearParts(); clearDestination()
    for (const image of document.querySelectorAll<HTMLElement>('.focus-still')) {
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

/**
 * Opening or closing a column's picture: the picture area grows out of, or shrinks into, the column's picture button
 * while the column cross-fades to its new arrangement (its newest lines and its input do not move, so they simply
 * stay). On the way out one captured frame shrinks in place of the picture.
 *
 * Only this column takes part (`html.focus-local`). The rest of the window is not turned into a fading snapshot and
 * keeps its cut-outs, so the other rooms go on playing and scrolling untouched while this runs.
 */
export async function morphPlayer(roomId: number, opening: boolean, update: () => void): Promise<void> {
  const slot = slotOf(roomId), root = document.documentElement
  // Not on top of another transition, and not for a room that is laid out as the focus stage rather than a column.
  const plain = (): boolean => !canMorphFocus() || !slot?.isConnected || root.classList.contains('focus-morphing') || slot.classList.contains('is-focused')
  if (plain() || preparing || !slot) { update(); return }
  preparing = true
  let frame: Still | undefined
  try {
    const [still] = await Promise.all([
      !opening && playingSurface(slot) ? Promise.race([requestStill(roomId), wait(STILL_WAIT_MS)]) : undefined,
      opening ? Promise.race([loadStage(), wait(STAGE_LOAD_MS)]) : undefined,
    ])
    frame = still
  } catch { /* No frame: the picture area shrinks black. */ }
  finally { preparing = false }
  requested.delete(roomId)
  if (plain()) { update(); return }

  const turn = ++generation
  clearParts(); clearDestination()
  for (const image of document.querySelectorAll('.focus-still')) image.remove()
  const from = opening ? null : slot.querySelector<HTMLElement>('.room-column .player-surface'), fromRect = from?.getBoundingClientRect()
  tag(slot.querySelector('.room-column'), 'chat')
  if (from) cover(from, frame)
  root.classList.add('focus-morphing', 'focus-local')
  root.classList.toggle('focus-leaving', !opening)

  let ran = false
  const run = (): void => {
    if (ran) return
    ran = true
    flushSync(update)
    if (turn !== generation) return
    clearParts()
    const to = opening ? slot.querySelector<HTMLElement>('.room-column .player-surface') : null
    tag(slot.querySelector('.room-column'), 'chat')
    if (to) { to.dataset.focusDest = ''; cover(to, undefined) }
    else frame?.remove()
    const lone = to?.getBoundingClientRect() ?? fromRect, anchor = slot.querySelector('.room-header .player-toggle')?.getBoundingClientRect()
    measured(lone && anchor?.width ? { x: centre(anchor).x - lone.left, y: centre(anchor).y - lone.top } : undefined)
  }
  const finish = (): void => {
    if (turn !== generation) return
    root.classList.remove('focus-morphing', 'focus-local', 'focus-leaving')
    measured()
    clearParts(); clearDestination()
    for (const image of document.querySelectorAll('.focus-still')) image.remove()
  }
  try {
    const transition = document.startViewTransition(run)
    void transition.ready.catch(() => {})
    void transition.finished.then(finish, finish)
  } catch {
    run()
    finish()
  }
}