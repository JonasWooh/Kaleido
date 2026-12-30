import { expect, test } from 'bun:test'
import {
  AlignmentClock, bufferedSeekTime, calibratedDecision, createLatencyState, decide, effectiveTarget, holdAtStart, MAX_BOOST, MAX_START_HOLD_MS, playbackBuffer, recordStall,
  segmentedTargets, START_BUFFER, STALL_WINDOW_MS, WARMUP_MS, WARMUP_TARGET,
} from '../src/renderer/src/latencyController'

const low = { target: 0.4, sync: 0.8, chase: 2 }
const timeRanges = (ranges: [number, number][]) => ({
  length: ranges.length, start: (i: number) => ranges[i][0], end: (i: number) => ranges[i][1],
})

test('buffer gaps cannot satisfy the start-up hold or become an automatic seek destination', () => {
  const ranges = timeRanges([[0, 3], [62.9, 63]])
  const { continuous, lead } = playbackBuffer(ranges, 2.9)
  expect(continuous).toBeCloseTo(0.1)
  expect(lead).toBeCloseTo(60.1)
  expect(playbackBuffer(ranges, 62).continuous).toBe(0)
  expect(holdAtStart(createLatencyState(0), continuous, 100)).toBe(true)
  expect(bufferedSeekTime(ranges, 2.9, 1)).toBeUndefined()
  expect(bufferedSeekTime(ranges, 2.9, 1, true)).toBe(62.9)
  expect(bufferedSeekTime(timeRanges([[0, 3], [60, 63]]), 2.9, 1)).toBe(62)
  expect(bufferedSeekTime(timeRanges([[0, 3]]), 2.9, 1)).toBeUndefined()
  expect(playbackBuffer(timeRanges([]), 0)).toEqual({ continuous: 0, lead: 0 })
})

test('warm-up keeps a cushion, then the target drops to the mode', () => {
  const state = createLatencyState(0)
  expect(effectiveTarget(state, low, 1000)).toBe(WARMUP_TARGET)
  expect(effectiveTarget(state, low, WARMUP_MS + 1)).toBe(0.4)
  // The start-up backlog (a GOP from the CDN cache) is skipped, keeping the warm-up cushion.
  expect(decide(state, low, 4, 100)).toEqual({ rate: 1, jumpTo: WARMUP_TARGET, target: WARMUP_TARGET })
  // During warm-up a buffer of 1.2 s is fine; after it, 1.2 s is above target and is caught up gently.
  expect(decide(state, low, 1.2, 1000).rate).toBe(1)
  expect(decide(state, low, 1.2, WARMUP_MS + 1).rate).toBe(1.1)
})

test('stalls raise the target for a while, capped, and it recovers', () => {
  const state = createLatencyState(-WARMUP_MS)
  recordStall(state, 0)
  recordStall(state, 1000)
  expect(effectiveTarget(state, low, 2000)).toBeCloseTo(1.2)
  for (let i = 0; i < 20; i++) recordStall(state, 2000 + i)
  expect(effectiveTarget(state, low, 3000)).toBeCloseTo(0.4 + MAX_BOOST)
  expect(effectiveTarget(state, low, 2020 + STALL_WINDOW_MS)).toBe(0.4)
})

test('rate: faster above target, slower when the cushion is nearly empty, normal around target', () => {
  const state = createLatencyState(-WARMUP_MS)
  expect(decide(state, low, 0.5, 0)).toEqual({ rate: 1, target: 0.4 })
  expect(decide(state, low, 0.9, 0)).toEqual({ rate: 1.1, target: 0.4 })
  expect(decide(state, low, 0.1, 0)).toEqual({ rate: 0.95, target: 0.4 })
  expect(decide(state, low, 2.5, 0)).toEqual({ rate: 1, jumpTo: 0.4, target: 0.4 })
})

test('start-up hold: paused until a cushion is buffered, but never longer than the cap', () => {
  const state = createLatencyState(0)
  expect(holdAtStart(state, 0.4, 100)).toBe(true)
  expect(holdAtStart(state, START_BUFFER, 600)).toBe(false)
  expect(state.started).toBe(true)
  // Once started it never holds again, even if the buffer drops (that is a stall, handled by the rate).
  expect(holdAtStart(state, 0, 700)).toBe(false)
  const slow = createLatencyState(0)
  expect(holdAtStart(slow, 0.1, MAX_START_HOLD_MS - 1)).toBe(true)
  expect(holdAtStart(slow, 0.1, MAX_START_HOLD_MS)).toBe(false)
})

test('HLS keeps at least 1.5 segments and does not speed up on every segment arrival', () => {
  const normal = { target: 1, sync: 1.8, chase: 4 }, stable = { target: 2.5, sync: 4, chase: 8 }
  // FLV (no segments) is unchanged.
  expect(segmentedTargets(low, 0)).toBe(low)
  // 1 s segments (Bilibili's fMP4 HLS): low and standard both keep 1.5 s; stable already keeps more.
  expect(segmentedTargets(low, 1)).toEqual({ target: 1.5, sync: 2.5, chase: 3.5, swing: 1 })
  expect(segmentedTargets(normal, 1)).toEqual({ target: 1.5, sync: 2.5, chase: 4, swing: 1 })
  expect(segmentedTargets(stable, 1)).toEqual({ target: 2.5, sync: 4, chase: 8, swing: 1 })
  // A 6 s TS segment keeps 9 s, with room for one whole segment above it before speeding up.
  expect(segmentedTargets(normal, 6)).toEqual({ target: 9, sync: 15, chase: 21, swing: 6 })
  const state = createLatencyState(-WARMUP_MS), hls = segmentedTargets(normal, 1)
  // The buffer swings by a segment as 1 s segments land: from 1 to 2.5 s it plays at normal speed.
  for (const ahead of [1, 1.5, 2, 2.4]) expect(decide(state, hls, ahead, 0).rate).toBe(1)
  expect(decide(state, hls, 2.6, 0).rate).toBe(1.1)
  // Half a segment under the target it already slows down (FLV waits until 40 % of the target), so the buffer settles
  // around the target instead of wherever start-up left it (H.265 run on room 1907445415: 1.38 s on average, 0.47 s at least).
  expect(decide(state, hls, 0.9, 0).rate).toBe(0.95)
  expect(decide(state, normal, 0.9, 0).rate).toBe(1)
  // A jump lands half a segment above the target: the buffer drains until the next segment lands, so the average after
  // it is about the target (landing on the target itself was followed by a brief stall on room 1907445415).
  expect(decide(state, hls, 4.5, 0)).toEqual({ rate: 1, jumpTo: 2, target: 1.5 })
  expect(decide(state, normal, 4.5, 0)).toEqual({ rate: 1, jumpTo: 1, target: 1 })
  // After stalls the target rises and the slow-down line with it.
  for (let i = 0; i < 3; i++) recordStall(state, i)
  expect(decide(state, hls, 2, 10)).toEqual({ rate: 0.95, target: 2.7 })
})

test('a jump is never to less than half the chase distance', () => {
  const state = createLatencyState(-WARMUP_MS)
  for (let i = 0; i < 5; i++) recordStall(state, i)
  // Target 2.4 after stalls: chase becomes 4.8 so 3 s behind is caught up by rate, not by a jump.
  expect(decide(state, low, 3, 10).jumpTo).toBeUndefined()
})

test('a manual offset is added after warm-up, stall and segment targets, including automatic jumps', () => {
  const state = createLatencyState(0)
  recordStall(state, 1000)
  for (const target of [low, segmentedTargets(low, 2)]) for (const now of [1200, 9000, 50000]) {
    for (const ahead of [0, 0.2, 1, 1.7, 2, 4, 10, 18]) {
      const normal = decide(state, target, ahead, now)
      const delayed = calibratedDecision(state, target, ahead + 9, now, ahead + 9, 9)
      expect(delayed.rate).toBe(normal.rate)
      expect(delayed.target).toBeCloseTo(normal.target + 9)
      if (normal.jumpTo === undefined) expect(delayed.jumpTo).toBeUndefined()
      else expect(delayed.jumpTo).toBeCloseTo(normal.jumpTo + 9)
    }
  }
})

test('repeated alignment changes account for decoder time and only seek within the current range', () => {
  const clock = new AlignmentClock(), media = timeRanges([[0, 20], [30, 32]])
  expect(clock.move(2, media, 14, 0)).toEqual({ seek: 12 })
  expect(clock.move(2, media, 12.2, 250)).toEqual({ rate: 1.1 })
  // A second edit before the first correction finishes uses the same clock.
  expect(clock.move(3, media, 12.475, 500)).toEqual({ seek: 11.5 })
  expect(clock.move(3, media, 11.75, 750)).toBeUndefined()
  expect(clock.move(0, media, 12, 1000)).toEqual({ seek: 15 })
  expect(clock.move(0, media, 15.25, 1250)).toBeUndefined()
  expect(clock.move(4, media, 30.5, 2000)).toEqual({ waitMs: 4000 })
  expect(clock.move(0, media, 30.5, 3000)).toEqual({ seek: 31.2 })
  expect(clock.move(5, media, 25, 3500)).toBeUndefined()
  expect(clock.move(5, media, 30, 3750)).toEqual({ waitMs: 5000 })
})
