import { inDomPlayers, pageHidden } from './playerMode'
import { flushSync } from 'react-dom'
import { place, requestStill, type Still } from './focusMorph'
import { loadMonitorWall } from './wallLoader'

export type WallView = 'columns' | 'wall'

/**
 * Going from the room columns to the monitor wall and back as one movement instead of a cut. Every room's column
 * becomes its tile: a playing picture travels into the tile as one captured frame, a column without a picture opens
 * into its tile from its header, the room's name flies to the tile's corner, and the chat lists and the top bar step
 * out of the way. See `html.wall-morphing` in styles/wall.css.
 *
 * Like focusMorph.ts, the parts are view-transition groups named for the length of one transition, so the browser
 * moves snapshots on the compositor. The native pictures cannot be part of a snapshot and are not moved frame by
 * frame either (several of them resizing every frame would stutter): they jump to their new places at once, hidden
 * while the transition runs, and the captured frames fade away over them when it ends. With pictures in the page
 * (option B) the frames are drawn from the rooms' own videos and the live pictures are covered instead of hidden.
 *
 * Asking for the other view while it runs turns it around from wherever it is: the animations run back, and the page
 * returns to where it started just before they reach their beginning.
 */

/** How long a switch waits for the playing pictures' frames; a late frame is left out, its picture travels black. */
const STILL_WAIT_MS = 120
/** How long a first-ever entry waits for the wall's code. */
const LOAD_WAIT_MS = 300
/** Code that has loaded still mounts within a tick of the state change. */
const MOUNT_WAIT_MS = 200
const STILL_FADE_MS = 160
/** A turned-around transition hands over to the real page this close to its beginning, before it ends by itself. */
const LAST_FRAME_MS = 20
/** Columns leave, or arrive, one after another this far apart, the sixth and later ones together. */
const STAGGER_MS = 24
const STAGGER_MAX = 5
/** On the way back the columns appear once the tiles have begun to shrink into them. */
const ARRIVE_DELAY_MS = 110
const PLAYING = '.player-surface.is-active:has(.live-player.phase-playing:not(.audio-only))'

interface Morph {
  turn: number
  /** What the page shows, and where the person wants to end up. They differ while a turned-around transition runs back. */
  dom: WallView
  heading: WallView
  show: (view: WallView) => void
  preparing: boolean
  reduced: boolean
  transition?: ViewTransition
  stills: Map<number, Still>
  named: HTMLElement[]
  /**
   * Rooms that travel between a column on screen and their tile; only their parts are named. Every other tile is part
   * of the window's own cross-fade, so a wall of twenty rooms is not captured as sixty separate pictures.
   */
  paired: Set<number>
  watch: number
  ended: boolean
}
/** The columns on screen when the wall was last entered: on the way back their tiles are the ones that travel. */
let lastPaired = new Set<number>()

let current: Morph | undefined, generation = 0, sheet: HTMLStyleElement | undefined
const listeners = new Set<() => void>()
let heading: WallView | undefined
/** Tells subscribers (App keeps the room columns asleep while they travel back) where a running switch is going. */
function announce(): void {
  const next = current?.heading
  if (next === heading) return
  heading = next
  for (const listener of listeners) listener()
}
export function subscribeWallMorph(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
/** Which switch a frame belongs to now. A frame reused by the next switch is not removed by the previous one's fade. */
const owner = new WeakMap<Still, number>()
const wait = (ms: number) => new Promise<undefined>(resolve => setTimeout(resolve, ms))
const canMorph = (): boolean => !pageHidden() && typeof document.startViewTransition === 'function'
const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches
const domView = (): WallView => document.querySelector('.app.is-wall') ? 'wall' : 'columns'

/** Where the window is heading while a switch runs; nothing when none does. */
export function wallHeading(): WallView | undefined { return heading }

/** Call when a press on the 监控室 button or the wall's 退出 begins: the code and the frames are then usually ready for the click. */
export function warmWallMorph(): void {
  void loadMonitorWall().catch(() => {})
  // Option B draws its frames when the switch begins; there is nothing to fetch ahead.
  if (!canMorph() || reducedMotion() || current || inDomPlayers()) return
  for (const roomId of playingRooms(domView())) void requestStill(roomId)
}

/** Columns at least partly in view, in their order on screen. Columns scrolled away have no tile to fly to or from. */
function visibleColumns(): { id: number; column: HTMLElement }[] {
  const area = document.querySelector('.rooms')?.getBoundingClientRect()
  if (!area || area.width < 1) return []
  const found: { id: number; column: HTMLElement }[] = []
  for (const slot of document.querySelectorAll<HTMLElement>('.rooms .room-slot[data-room-id]')) {
    const column = slot.querySelector<HTMLElement>('.room-column'), id = Number(slot.dataset.roomId)
    if (!column || !id || slot.classList.contains('is-leaving')) continue
    const rect = column.getBoundingClientRect()
    if (rect.width >= 1 && rect.right > area.left + 1 && rect.left < area.right - 1) found.push({ id, column })
  }
  return found
}

function playingRooms(side: WallView): number[] {
  if (side === 'columns') return visibleColumns().filter(({ column }) => column.querySelector(PLAYING)).map(({ id }) => id)
  return [...document.querySelectorAll<HTMLElement>('.monitor-wall .wall-tile[data-room-id]')]
    .filter(tile => tile.querySelector(`:scope > ${PLAYING}`)).map(tile => Number(tile.dataset.roomId))
}

function name(morph: Morph, element: Element | null | undefined, value: string, kind: string): void {
  if (!(element instanceof HTMLElement)) return
  element.style.setProperty('view-transition-name', value)
  element.style.setProperty('view-transition-class', kind)
  morph.named.push(element)
}
function unname(morph: Morph): void {
  for (const element of morph.named) { element.style.removeProperty('view-transition-name'); element.style.removeProperty('view-transition-class') }
  morph.named = []
}

/** The frame goes where the picture is inside the surface; the surface around it is black, as it is around the live picture. */
function cover(surface: HTMLElement, still: Still): void {
  surface.dataset.wallDest = ''
  if (still.parentElement !== surface) surface.append(still)
  place(surface, still)
}

/** The columns' parts. Leaving, the columns go one after another; arriving, they come after the tiles have begun to shrink. */
function nameColumns(morph: Morph, arriving: boolean): string[] {
  const rules: string[] = []
  const columns = visibleColumns()
  if (!arriving) { morph.paired = new Set(columns.map(({ id }) => id)); lastPaired = morph.paired }
  columns.forEach(({ id, column }, index) => {
    const col = `wall-col-${id}`
    name(morph, column, col, 'wall-col')
    const delay = (arriving ? ARRIVE_DELAY_MS : 0) + Math.min(index, STAGGER_MAX) * STAGGER_MS
    if (delay) rules.push(`html.wall-morphing::view-transition-${arriving ? 'new' : 'old'}(${col}) { animation-delay: ${delay}ms !important; }`)
    // A column's picture box becomes its tile; a column without a picture opens into it from its header.
    const surface = column.querySelector<HTMLElement>('.player-surface'), still = morph.stills.get(id)
    const box = surface && surface.getBoundingClientRect().height >= 1 ? surface : column.querySelector<HTMLElement>('.room-header')
    name(morph, box, `wall-tile-${id}`, 'wall-tile')
    if (still && surface && box === surface) { cover(surface, still); name(morph, still, `wall-pic-${id}`, 'wall-pic') }
    name(morph, column.querySelector('.room-header .room-name'), `wall-tag-${id}`, 'wall-tag')
  })
  name(morph, document.querySelector('.topbar'), 'wall-topbar', 'wall-edge')
  return rules
}

function nameWall(morph: Morph): void {
  for (const tile of document.querySelectorAll<HTMLElement>('.monitor-wall .wall-tile[data-room-id]')) {
    const id = Number(tile.dataset.roomId), surface = tile.querySelector<HTMLElement>(':scope > .player-surface'), still = morph.stills.get(id)
    // Every playing tile shows its frame, so none goes black under the cross-fade; only paired ones travel.
    if (still && surface) cover(surface, still)
    if (!morph.paired.has(id)) continue
    name(morph, tile, `wall-tile-${id}`, 'wall-tile')
    name(morph, tile.querySelector('.wall-tile-tag'), `wall-tag-${id}`, 'wall-tag')
    if (still && surface) name(morph, still, `wall-pic-${id}`, 'wall-pic')
  }
  name(morph, document.querySelector('.monitor-wall .wall-bar'), 'wall-bar', 'wall-edge')
}

/** The stagger delays, in a style sheet of their own: per-element custom properties do not reach the transition's pseudo-elements. */
function writeRules(rules: string[]): void {
  const text = rules.join('\n')
  if (!sheet && !text) return
  if (!sheet) { sheet = document.createElement('style'); sheet.dataset.wallMorph = ''; sheet.dataset.mainOnly = ''; document.head.append(sheet) }
  if (sheet.textContent !== text) sheet.textContent = text
}

/** After running back, the frames cover the pictures of the side the page returned to until those show again. */
function land(morph: Morph): void {
  for (const [id, still] of morph.stills) {
    const surface = morph.dom === 'wall'
      ? document.querySelector<HTMLElement>(`.monitor-wall .wall-tile[data-room-id="${id}"] > .player-surface`)
      : document.querySelector<HTMLElement>(`.rooms .room-slot[data-room-id="${id}"] .room-column .player-surface`)
    if (surface && surface.getBoundingClientRect().height >= 1) cover(surface, still)
    else still.remove()
  }
}

function fade(still: Still, turn: number): void {
  if (owner.get(still) !== turn || !still.isConnected) return
  const remove = (): void => { if (owner.get(still) === turn) { owner.delete(still); still.remove() } }
  still.animate([{ opacity: 1 }, { opacity: 0 }], { duration: STILL_FADE_MS, easing: 'ease-out' }).finished.then(remove, remove)
}

function end(morph: Morph): void {
  if (morph.ended) return
  morph.ended = true
  cancelAnimationFrame(morph.watch)
  if (current === morph) current = undefined
  // Cut short by the browser, for instance by another transition: the page still ends where the person was heading.
  if (morph.dom !== morph.heading) {
    flushSync(() => morph.show(morph.heading))
    morph.dom = morph.heading
    unname(morph)
    land(morph)
  }
  unname(morph)
  if (morph.turn === generation) {
    document.documentElement.classList.remove('wall-morphing', 'wall-leaving', 'wall-reduced')
    writeRules([])
  }
  for (const element of document.querySelectorAll<HTMLElement>('[data-wall-dest]')) delete element.dataset.wallDest
  // The live pictures are underneath by now.
  for (const still of morph.stills.values()) fade(still, morph.turn)
  announce()
}

/** The transition shows where it started again: the page goes back there under it, and the transition ends on that page. */
function arrive(morph: Morph): void {
  flushSync(() => morph.show(morph.heading))
  morph.dom = morph.heading
  unname(morph)
  land(morph)
  morph.transition?.skipTransition()
  end(morph)
}

function turnAround(morph: Morph): void {
  if (morph.ended || !morph.transition) return
  const animations = document.getAnimations().filter(animation => (animation.effect as KeyframeEffect | null)?.pseudoElement?.startsWith('::view-transition'))
  // Still capturing: there is nothing to reverse yet, and `ready` turns it around.
  if (!animations.length) return
  for (const animation of animations) animation.reverse()
  cancelAnimationFrame(morph.watch)
  const tick = (): void => {
    morph.watch = 0
    // Turned around once more: it runs forward again and ends by itself.
    if (morph.ended || morph.heading === morph.dom) return
    const back = animations.every(animation => animation.playState === 'finished' || (animation.playbackRate < 0 && Number(animation.currentTime ?? 0) <= LAST_FRAME_MS))
    if (back) arrive(morph)
    else morph.watch = requestAnimationFrame(tick)
  }
  morph.watch = requestAnimationFrame(tick)
}

async function start(to: WallView, show: (view: WallView) => void): Promise<void> {
  const from: WallView = to === 'wall' ? 'columns' : 'wall', reduced = reducedMotion()
  const morph: Morph = { turn: ++generation, dom: from, heading: to, show, preparing: true, reduced, stills: new Map(), named: [], paired: from === 'wall' ? lastPaired : new Set(), watch: 0, ended: false }
  current = morph
  announce()
  const deadline = wait(STILL_WAIT_MS)
  try {
    await Promise.all([
      to === 'wall' ? Promise.race([loadMonitorWall().catch(() => undefined), wait(LOAD_WAIT_MS)]) : undefined,
      ...(reduced ? [] : playingRooms(from)).map(roomId => Promise.race([requestStill(roomId), deadline]).then(still => { if (still) morph.stills.set(roomId, still) })),
    ])
  } catch { /* Frames are optional. The switch itself must still happen. */ }
  // Asked to go back before anything moved: nothing to undo.
  if (morph.ended) return
  morph.preparing = false
  if (!canMorph()) { morph.ended = true; current = undefined; morph.show(morph.heading); announce(); return }

  for (const still of morph.stills.values()) {
    // A frame still fading out from the previous switch is taken over.
    for (const animation of still.getAnimations()) animation.cancel()
    owner.set(still, morph.turn)
  }
  const root = document.documentElement
  root.classList.add('wall-morphing')
  root.classList.toggle('wall-leaving', to === 'columns')
  root.classList.toggle('wall-reduced', reduced)
  // With reduced motion the window simply cross-fades; nothing is named and no picture travels.
  const rules = reduced ? [] : from === 'columns' ? nameColumns(morph, false) : (nameWall(morph), [])
  writeRules(rules)

  let ran = false
  const update = async (): Promise<void> => {
    if (ran) return
    ran = true
    // Turned back before the page changed: it stays as it is, and `ready` drops the transition.
    if (morph.heading !== to) { unname(morph); return }
    flushSync(() => morph.show(to))
    morph.dom = to
    if (morph.ended) return
    if (to === 'wall') {
      const until = performance.now() + MOUNT_WAIT_MS
      while (!document.querySelector('.monitor-wall .wall-grid') && performance.now() < until) await wait(8)
    }
    unname(morph)
    if (reduced) return
    if (to === 'wall') nameWall(morph)
    else rules.push(...nameColumns(morph, true))
    writeRules(rules)
  }
  try {
    const transition = document.startViewTransition(update)
    morph.transition = transition
    void transition.ready.then(() => {
      if (morph.heading !== morph.dom) turnAround(morph)
      else if (morph.dom === from) transition.skipTransition()
    }, () => {})
    void transition.finished.then(() => end(morph), () => end(morph))
  } catch {
    await update()
    end(morph)
  }
}

/**
 * Switches to `to` through `show` (the state change between the columns and the wall) as one movement. Called while a
 * switch runs: the same way is ignored, the other way turns it around. Without the View Transition API or in a hidden
 * window it simply switches.
 */
export function morphWall(to: WallView, show: (view: WallView) => void): void {
  const running = current
  if (running) {
    running.show = show
    if (running.heading === to) return
    running.heading = to
    if (running.preparing) { running.ended = true; current = undefined }
    else turnAround(running)
    announce()
    return
  }
  if (domView() === to || !canMorph()) { show(to); return }
  void start(to, show)
}
