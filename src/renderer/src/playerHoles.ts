/** Each visible surface contributes a hole; updating one room never paints over another room's video. */
const holes = new Map<string, { rect: DOMRect; host: HTMLElement | null; raised: boolean }>()
const occludedHosts = new Set<HTMLElement>()
export interface PlayerHole { id: string; rect?: DOMRect; host?: HTMLElement | null; raised?: boolean }
interface Rect { left: number; right: number; top: number; bottom: number }
/** Disjoint strips keep overlapping videos transparent with an even-odd clip path. */
export function unionRectangles(rects: Rect[]): Rect[] {
  if (rects.length < 2) return rects
  const ys = [...new Set(rects.flatMap(r => [r.top, r.bottom]))].sort((a, b) => a - b)
  const result: Rect[] = []
  let previous = new Map<string, Rect>()
  for (let i = 0; i < ys.length - 1; i++) {
    const top = ys[i], bottom = ys[i + 1], next = new Map<string, Rect>()
    const spans = rects.filter(r => r.top <= top && r.bottom >= bottom).map(r => [r.left, r.right]).sort((a, b) => a[0] - b[0])
    const merged: number[][] = []
    for (const span of spans) {
      const last = merged.at(-1)
      if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]); else merged.push(span.slice())
    }
    for (const [left, right] of merged) {
      const key = `${left}:${right}`, prior = previous.get(key)
      const rect = prior && prior.bottom === top ? prior : { left, right, top, bottom }
      if (rect === prior) rect.bottom = bottom; else result.push(rect)
      next.set(key, rect)
    }
    previous = next
  }
  return result
}
function clip(element: HTMLElement, rects: DOMRect[], borderBox = false): string {
  const bounds = element === document.body ? undefined : element.getBoundingClientRect()
  const x = bounds ? bounds.x + (borderBox ? 0 : element.clientLeft) : 0
  const y = bounds ? bounds.y + (borderBox ? 0 : element.clientTop) : 0
  const paths = unionRectangles(rects).map(r => `${r.left-x}px ${r.top-y}px, ${r.left-x}px ${r.bottom-y}px, ${r.right-x}px ${r.bottom-y}px, ${r.right-x}px ${r.top-y}px, ${r.left-x}px ${r.top-y}px, 0 0`)
  return paths.length ? `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${paths.join(', ')})` : 'none'
}
export function updatePlayerHoles(updates: PlayerHole[]): void {
  const hosts = new Set<HTMLElement>([document.body])
  for (const { id, rect, host = null, raised = false } of updates) {
    const previous = holes.get(id)?.host
    if (previous) hosts.add(previous)
    if (host) hosts.add(host)
    if (rect) holes.set(id, { rect, host, raised }); else holes.delete(id)
  }
  const paints = [...hosts].map(element => {
    const rects = [...holes.values()].filter(h => element === document.body || h.host === element).map(h => h.rect)
    return { element, clip: clip(element, rects), active: rects.length > 0 }
  })
  // Native video sits below the shared UI view. Neighbour text and controls must also yield to
  // a dragged video's rectangle, including chat-only columns which have no video hole of their own.
  const foreground = [...holes.values()].filter(h => h.raised)
  const candidates = new Set(occludedHosts)
  if (foreground.length) for (const column of document.querySelectorAll<HTMLElement>('.room-column')) candidates.add(column)
  const occlusions = [...candidates].map(element => {
    const rects = foreground.filter(h => h.host !== element).map(h => h.rect)
    return { element, value: rects.length ? clip(element, rects, true) : '' }
  })
  for (const { element, clip: value, active } of paints) {
    if (element !== document.body) element.classList.toggle('player-cutout-host', active)
    if (element.style.getPropertyValue('--player-background-clip') !== value) element.style.setProperty('--player-background-clip', value)
  }
  for (const { element, value } of occlusions) {
    if (element.style.clipPath !== value) element.style.clipPath = value
    if (value) occludedHosts.add(element); else occludedHosts.delete(element)
  }
}
