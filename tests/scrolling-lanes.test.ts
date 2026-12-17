import { expect, test } from 'bun:test'
import { placeScrollingLines, scrollingFlight, type ScrollingFlight } from '../src/renderer/src/scrollingLanes'

interface Line { key: string; flight?: ScrollingFlight }
const layout = (lanes: ScrollingFlight[], count: number, limit: number) => ({ lanes, count, start: 1920, now: 10_000, gap: 24, speed: 90, limit })

test('a full overlay drops the new line and keeps every line already crossing the screen', () => {
  // A wide strip: 11 lanes, 60 lines in the air, each lane's tail well inside the screen so a lane is free.
  const lanes: ScrollingFlight[] = []
  const flying: Line[] = Array.from({ length: 60 }, (_, i) => {
    const flight = scrollingFlight(i % 11, 1920, 200, 0, 90)
    lanes[i % 11] = flight
    return { key: `old-${i}`, flight }
  })
  const placed = placeScrollingLines([...flying, { key: 'new' }], layout(lanes, 11, 60), () => 120)
  expect(placed.map(line => line.key)).toEqual(flying.map(line => line.key))
  // Room for one more: the oldest waiting line takes it, the rest are dropped.
  const roomy = placeScrollingLines([...flying.slice(1), { key: 'a' }, { key: 'b' }], layout(lanes, 11, 60), () => 120)
  expect(roomy.map(line => line.key)).toEqual([...flying.slice(1).map(line => line.key), 'a'])
  expect(roomy.at(-1)!.flight).toBeDefined()
})

test('a line finds a lane only when one is free and it could be measured', () => {
  const lanes: ScrollingFlight[] = []
  const placed = placeScrollingLines<Line>([{ key: 'a' }, { key: 'unmeasured' }, { key: 'b' }, { key: 'c' }], layout(lanes, 2, 60), line => line.key === 'unmeasured' ? undefined : 100)
  expect(placed.map(line => [line.key, line.flight?.lane])).toEqual([['a', 0], ['b', 1]])
  expect(lanes.map(flight => flight.lane)).toEqual([0, 1])
})
