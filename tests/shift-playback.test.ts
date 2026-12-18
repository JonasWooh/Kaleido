import { expect, jest, test } from 'bun:test'
import { watchShift, type ShiftPosition } from '../src/renderer/src/shiftPlayback'
import { STARVED_MS } from '../src/renderer/src/streamRetry'

function run(target: number, check: (values: {
  media: { currentTime: number; paused: boolean; seeking: boolean; ended: boolean; held: number; sent: boolean }
  positions: ShiftPosition[]
  events: string[]
  advance: (ms: number) => void
}) => void) {
  jest.useFakeTimers()
  const positions: ShiftPosition[] = [], events: string[] = []
  const media = {
    currentTime: 0, paused: false, seeking: false, ended: false, held: 5, sent: true,
    buffered: { length: 1, end: () => media.held },
  }
  const cancel = watchShift(media as unknown as HTMLVideoElement, 1000, target, {
    sent: () => media.sent, tick: () => {}, position: pos => positions.push(pos),
    drained: () => events.push('drained'), stalled: () => events.push('stalled'),
  })
  try { check({ media, positions, events, advance: ms => jest.advanceTimersByTime(ms) }) }
  finally { cancel(); jest.useRealTimers() }
}

test('a paused element at the end of the buffer stays there, then signals the drained tail only once after resume', () => {
  run(1000, ({ media, positions, events, advance }) => {
    media.currentTime = 4.96
    media.paused = true
    advance(30_000)
    expect(events).toEqual([])
    expect(positions.at(-1)).toMatchObject({ at: 5960, moving: false, startMs: 1000 })
    media.paused = false
    advance(250)
    media.held = 8
    advance(1500)
    expect(events).toEqual([])
    media.currentTime = 7.95
    advance(20_000)
    expect(events).toEqual(['drained'])
  })
})

test('a frozen mid-file decoder triggers stall recovery instead of a jump to the next recording', () => {
  run(1000, ({ media, events, advance }) => {
    media.currentTime = 1.5
    advance(STARVED_MS)
    expect(events).toEqual([])
    advance(500)
    expect(events).toEqual(['stalled'])
  })
})

test('a late append reaches the requested place even if the loader has reported all bytes sent', () => {
  run(3900, ({ media, events, positions, advance }) => {
    media.held = 1
    advance(250)
    media.held = 5
    advance(500)
    expect(media.currentTime).toBeCloseTo(2.9)
    expect(positions.at(-1)).toMatchObject({ at: 3900, startMs: 1000 })
    media.ended = true
    advance(500)
    expect(events).toEqual(['drained'])
  })
})
