import { expect, test } from 'bun:test'
import {
  createLatencyState, decide, effectiveTarget, holdAtStart, MAX_BOOST, MAX_START_HOLD_MS, recordStall, START_BUFFER, STALL_WINDOW_MS, WARMUP_MS, WARMUP_TARGET,
} from '../src/renderer/src/latencyController'

const low = { target: 0.4, sync: 0.8, chase: 2 }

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

test('a jump is never to less than half the chase distance', () => {
  const state = createLatencyState(-WARMUP_MS)
  for (let i = 0; i < 5; i++) recordStall(state, i)
  // Target 2.4 after stalls: chase becomes 4.8 so 3 s behind is caught up by rate, not by a jump.
  expect(decide(state, low, 3, 10).jumpTo).toBeUndefined()
})
