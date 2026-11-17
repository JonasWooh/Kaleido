import type { PlayerSurfaceSpec, PlayerViewState } from '@shared/player'
import { updatePlayerHoles, type PlayerHole } from './playerHoles'
import { presentation } from './playerPresentation'

interface Surface {
  element: HTMLElement
  stage: () => HTMLElement
  read: () => { spec: PlayerSurfaceSpec; hole: PlayerHole }
  accept: (state: PlayerViewState) => void
  error: (error: unknown) => void
  activate: boolean
  signature?: string
}
const surfaces = new Map<string, Surface>()
const dirty = new Set<string>()
const motions = new Set<() => void>()
const animated = new Map<Element, Animation[]>()
const writes = new Map<Element, () => void>()
const pending = new Map<string, PlayerSurfaceSpec>()
const removed = new Set<string>()
let frame = 0, inFlight = false, stopWatching: (() => void) | undefined

function requestFrame(): void { if (!frame) frame = requestAnimationFrame(flush) }
function markAll(): void { for (const id of surfaces.keys()) dirty.add(id) }
export function schedulePlayerLayout(): void { markAll(); requestFrame() }

function markAffected(target: Element, siblings = false): boolean {
  const strip = siblings && target.matches('.room-slot') ? target.parentElement : undefined
  let affected = false
  for (const [id, surface] of surfaces) {
    if (strip?.contains(surface.element) || target.contains(surface.element) ||
      (surface.element.contains(target) && target.contains(surface.stage()))) {
      dirty.add(id)
      affected = true
    }
  }
  return affected
}

/** Drag writes happen before the shared geometry read, so card and video use the same frame's position. */
export function addLayoutMotion(draw: () => void): () => void {
  motions.add(draw); requestFrame()
  return () => { motions.delete(draw) }
}

/** One pending write per player. Resize the HTML stage before measuring the native video and its cutout. */
export function queuePlayerLayoutWrite(element: HTMLElement, write: () => void): () => void {
  writes.set(element, write)
  requestFrame()
  return () => { if (writes.get(element) === write) writes.delete(element) }
}

export function watchPlayerMotion(element: Element, animation: Animation): void {
  if (!markAffected(element)) return
  animated.set(element, [...(animated.get(element) ?? []), animation])
  requestFrame()
}

function geometryEvent(event: Event): void {
  if ((event instanceof AnimationEvent || event instanceof TransitionEvent) && event.pseudoElement) return
  const target = event.target
  if (!(target instanceof Element)) { schedulePlayerLayout(); return }
  if (!markAffected(target, event.type !== 'scroll')) return
  if (event.type === 'transitionrun' || event.type === 'animationstart') {
    // Geometry is sampled only while animations of a relevant element are running.
    animated.set(target, target.getAnimations())
  }
  requestFrame()
}

function flush(): void {
  frame = 0
  if (motions.size) { for (const draw of motions) draw(); markAll() }
  for (const [element, write] of writes) { write(); markAffected(element) }
  writes.clear()

  for (const [target, animations] of animated) {
    if (!target.isConnected) { animated.delete(target); continue }
    markAffected(target, true)
    const running = animations.filter(animation => animation.pending || animation.playState === 'running')
    if (running.length) animated.set(target, running)
    else animated.delete(target)
  }

  const holes: PlayerHole[] = [...removed].map(id => ({ id }))
  removed.clear()
  // Read every dirty surface before changing any clip paths or invoking the main process.
  for (const id of dirty) {
    const surface = surfaces.get(id)
    if (!surface) continue
    const value = surface.read()
    holes.push(value.hole)
    const signature = JSON.stringify(value.spec)
    if (surface.activate || signature !== surface.signature) {
      pending.set(id, { ...value.spec, activate: surface.activate || pending.get(id)?.activate })
      surface.signature = signature; surface.activate = false
    }
  }
  dirty.clear()
  if (holes.length) updatePlayerHoles(holes)

  if (!inFlight && pending.size) {
    const specs = [...pending.values()]
    pending.clear(); inFlight = true
    void window.api.player.attach(specs).then(results => {
      for (const result of results) {
        const surface = surfaces.get(result.id)
        if (result.state) surface?.accept(result.state)
        else if (result.error) surface?.error(new Error(result.error))
      }
    }).catch(error => { for (const spec of specs) surfaces.get(spec.id)?.error(error) }).finally(() => {
      inFlight = false
      if (pending.size) requestFrame()
    })
  }
  if (motions.size || animated.size) requestFrame()
}

export function registerPlayerSurface(id: string, value: Omit<Surface, 'signature'>) {
  surfaces.set(id, value)
  if (!stopWatching) {
    const resize = new ResizeObserver(entries => {
      for (const { target } of entries) markAffected(target)
      if (dirty.size) requestFrame()
    })
    const mutation = new MutationObserver(records => {
      for (const { target, attributeName } of records) {
        // The body style is also where playerHoles writes the shared cutout.
        if (target instanceof Element && !(target === document.body && attributeName === 'style')) markAffected(target, true)
      }
      if (dirty.size) requestFrame()
    })
    mutation.observe(document.body, { attributes: true, subtree: true, attributeFilter: ['class', 'style', 'hidden'] })
    const scoped = ['scroll', 'transitionrun', 'transitionend', 'transitioncancel', 'animationstart', 'animationend', 'animationcancel']
    const global = ['resize', 'fullscreenchange']
    for (const event of scoped) window.addEventListener(event, geometryEvent, true)
    for (const event of global) window.addEventListener(event, schedulePlayerLayout, true)
    const off = presentation.subscribe(schedulePlayerLayout)
    stopWatching = () => {
      resize.disconnect(); mutation.disconnect(); off(); animated.clear()
      for (const event of scoped) window.removeEventListener(event, geometryEvent, true)
      for (const event of global) window.removeEventListener(event, schedulePlayerLayout, true)
    }
    sharedResize = resize
  }
  sharedResize?.observe(value.element)
  const invalidate = () => { dirty.add(id); requestFrame() }
  invalidate()
  return {
    invalidate,
    activate: () => { value.activate = true; invalidate() },
    dispose: () => {
      sharedResize?.unobserve(value.element)
      surfaces.delete(id); dirty.delete(id); pending.delete(id); removed.add(id)
      if (!surfaces.size) { stopWatching?.(); stopWatching = undefined; sharedResize = undefined }
      schedulePlayerLayout()
      void window.api.player.detach(id).catch(() => {})
    },
  }
}
let sharedResize: ResizeObserver | undefined
