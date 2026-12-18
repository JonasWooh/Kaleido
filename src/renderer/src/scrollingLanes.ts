export interface ScrollingFlight {
  lane: number
  start: number
  width: number
  at: number
  duration: number
  speed: number
}

/** Pick a lane only after its preceding line has fully entered the picture. All lines in a viewport move at one speed. */
export function nextScrollingLane(lanes: readonly ScrollingFlight[], count: number, start: number, now: number, gap: number, first = 0): number {
  for (let lane = first; lane < count; lane++) {
    const tail = lanes[lane]
    if (!tail || tail.start + tail.width - tail.speed * (now - tail.at) / 1000 + gap <= start) return lane
  }
  return -1
}

export function scrollingFlight(lane: number, start: number, width: number, now: number, speed: number): ScrollingFlight {
  return { lane, start, width, at: now, speed, duration: (start + width) / speed }
}

export interface ScrollingLayout { lanes: ScrollingFlight[]; count: number; start: number; now: number; gap: number; speed: number; limit: number }

/**
 * Gives the waiting lines (no `flight` yet) a lane, oldest first, and records each in `layout.lanes`. A line that finds
 * every lane busy, cannot be measured, or comes when `limit` lines are already in the air is dropped: nothing piles
 * up, and a line already crossing the screen is never cut short.
 */
export function placeScrollingLines<T extends { flight?: ScrollingFlight }>(lines: readonly T[], layout: ScrollingLayout, width: (line: T) => number | undefined): T[] {
  const { lanes, count, start, now, gap, speed } = layout
  let room = layout.limit
  for (const line of lines) if (line.flight) room--
  const placed: T[] = []
  for (const line of lines) {
    if (line.flight) { placed.push(line); continue }
    if (room <= 0) continue
    const lane = nextScrollingLane(lanes, count, start, now, gap)
    if (lane < 0) continue
    const measured = width(line)
    if (measured === undefined) continue
    const flight = scrollingFlight(lane, start, measured, now, speed)
    lanes[lane] = flight
    placed.push({ ...line, flight })
    room--
  }
  return placed
}
