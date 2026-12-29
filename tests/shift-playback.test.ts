import { expect, jest, test } from 'bun:test'
import { finishReopenedRecording, watchShift, type ShiftPosition } from '../src/renderer/src/shiftPlayback'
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

test('a late append reopens a finished FLV source until the audio and picture queues both drain', () => {
  const audio = Object.assign(new EventTarget(), { updating: false })
  const video = Object.assign(new EventTarget(), { updating: false })
  let ends = 0
  const source = Object.assign(new EventTarget(), {
    readyState: 'open', sourceBuffers: [video, audio],
    endOfStream() { source.readyState = 'ended'; ends++; source.dispatchEvent(new Event('sourceended')) },
  })
  finishReopenedRecording(source as unknown as MediaSource)
  source.dispatchEvent(new Event('sourceopen'))
  expect(ends).toBe(0)
  source.endOfStream()
  video.updating = audio.updating = true
  source.readyState = 'open'
  source.dispatchEvent(new Event('sourceopen'))
  video.updating = false
  video.dispatchEvent(new Event('updateend'))
  expect(ends).toBe(1)
  audio.updating = false
  audio.dispatchEvent(new Event('updateend'))
  expect(ends).toBe(2)
  // The loader can also leave a trailing fragment already appended by the time sourceopen runs.
  source.readyState = 'open'
  source.dispatchEvent(new Event('sourceopen'))
  expect(ends).toBe(3)
  // If a seek or a room close detached the old source, its last update no longer matters.
  source.readyState = 'open'
  audio.updating = true
  source.dispatchEvent(new Event('sourceopen'))
  source.readyState = 'closed'
  audio.updating = false
  audio.dispatchEvent(new Event('updateend'))
  expect(ends).toBe(3)
})
