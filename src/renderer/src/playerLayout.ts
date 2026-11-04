import type { PlayerSurfaceSpec, PlayerViewState } from '@shared/player'
import { updatePlayerHoles, type PlayerHole } from './playerHoles'
import { presentation } from './playerPresentation'

interface Surface {
  element: HTMLElement
  read: () => { spec: PlayerSurfaceSpec; hole: PlayerHole; moving: boolean }
  accept: (state: PlayerViewState) => void
  error: (error: unknown) => void
  activate: boolean
  signature?: string
}
const surfaces = new Map<string, Surface>()
const motions = new Set<() => void>()
const pending = new Map<string, PlayerSurfaceSpec>()
const removed = new Set<string>()
let frame = 0, inFlight = false, stopWatching: (() => void) | undefined

export function schedulePlayerLayout(): void { if (!frame) frame = requestAnimationFrame(flush) }
/** Drag writes happen before the shared geometry read, so card and video use the same frame's position. */
export function addLayoutMotion(draw: () => void): () => void {
  motions.add(draw); schedulePlayerLayout()
  return () => { motions.delete(draw) }
}
function flush(): void {
  frame = 0
  for (const draw of motions) draw()
  const holes: PlayerHole[] = [...removed].map(id => ({ id }))
  removed.clear()
  let moving = motions.size > 0
  // Read every surface before changing any clip paths or invoking the main process.
  for (const [id, surface] of surfaces) {
    const value = surface.read()
    holes.push(value.hole); moving ||= value.moving
    const signature = JSON.stringify(value.spec)
    if (surface.activate || signature !== surface.signature) {
      pending.set(id, { ...value.spec, activate: surface.activate || pending.get(id)?.activate })
      surface.signature = signature; surface.activate = false
    }
  }
  updatePlayerHoles(holes)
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
      if (pending.size) schedulePlayerLayout()
    })
  }
  if (moving) schedulePlayerLayout()
}
export function registerPlayerSurface(id: string, value: Omit<Surface, 'signature'>) {
  surfaces.set(id, value)
  if (!stopWatching) {
    const resize = new ResizeObserver(schedulePlayerLayout)
    for (const surface of surfaces.values()) resize.observe(surface.element)
    const mutation = new MutationObserver(records => {
      if (records.some(record => record.target instanceof Element && [...surfaces.values()].some(s => record.target instanceof Element && (record.target.contains(s.element) || s.element.contains(record.target))))) schedulePlayerLayout()
    })
    mutation.observe(document.body, { attributes: true, subtree: true, attributeFilter: ['class', 'style', 'hidden'] })
    const events = ['resize', 'scroll', 'fullscreenchange', 'transitionrun', 'transitionend', 'animationstart', 'animationend']
    for (const event of events) window.addEventListener(event, schedulePlayerLayout, true)
    const off = presentation.subscribe(schedulePlayerLayout)
    stopWatching = () => {
      resize.disconnect(); mutation.disconnect(); off()
      for (const event of events) window.removeEventListener(event, schedulePlayerLayout, true)
    }
    // All later registrations share this observer.
    sharedResize = resize
  } else sharedResize?.observe(value.element)
  schedulePlayerLayout()
  return {
    activate: () => { value.activate = true; schedulePlayerLayout() },
    dispose: () => {
      sharedResize?.unobserve(value.element)
      surfaces.delete(id); pending.delete(id); removed.add(id)
      if (!surfaces.size) { stopWatching?.(); stopWatching = undefined; sharedResize = undefined }
      schedulePlayerLayout()
      void window.api.player.detach(id).catch(() => {})
    },
  }
}
let sharedResize: ResizeObserver | undefined
