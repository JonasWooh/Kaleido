/**
 * One frame for every write that moves a picture's box: a drag's draw (a column, a wall seam) and a player's new height
 * are applied together in the same animation frame, so a card and the picture in it never show two positions.
 */
const motions = new Set<() => void>()
const writes = new Map<Element, () => void>()
let frame = 0

function requestFrame(): void { if (!frame) frame = requestAnimationFrame(flush) }

/** Runs `draw` every frame until the returned function is called. */
export function addLayoutMotion(draw: () => void): () => void {
  motions.add(draw); requestFrame()
  return () => { motions.delete(draw) }
}

/** One pending write per player, applied in the next frame. */
export function queuePlayerLayoutWrite(element: HTMLElement, write: () => void): () => void {
  writes.set(element, write)
  requestFrame()
  return () => { if (writes.get(element) === write) writes.delete(element) }
}

function flush(): void {
  frame = 0
  for (const draw of motions) draw()
  for (const write of writes.values()) write()
  writes.clear()
  if (motions.size) requestFrame()
}
