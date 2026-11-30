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
