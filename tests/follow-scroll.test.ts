import { expect, test } from 'bun:test'
import { AT_END_PX, fromEnd, GLIDE_MS, glideStep, MIN_USER_SCROLL_PX, scrollChange } from '../src/renderer/src/followScroll'

const box = (top: number, height = 5000, client = 400) => ({ top, height, client })

test('a size change is layout, whatever the position did', () => {
  expect(scrollChange(box(4600), box(4500, 5001))).toBe('layout')
  expect(scrollChange(box(4600), box(4600, 5000, 399))).toBe('layout')
})

test('a device-pixel snap is nobody\'s movement; a few pixels are', () => {
  // 125 % scaling: one device pixel is 0.8 CSS px; 150 %: 0.67.
  expect(scrollChange(box(4600), box(4599.2))).toBe('still')
  expect(scrollChange(box(4600), box(4601.6))).toBe('still')
  expect(scrollChange(box(4600), box(4600 - MIN_USER_SCROLL_PX))).toBe('up')
  expect(scrollChange(box(4600), box(4600 + MIN_USER_SCROLL_PX))).toBe('down')
  // Snaps that pile up (the baseline stays while they are 'still') do count once they reach the threshold.
  expect(scrollChange(box(4600), box(4600 - 3 * 0.8))).toBe('up')
})

test('the end reads within rounding on either side', () => {
  expect(fromEnd(box(4600))).toBe(0)
  // A fractional position slightly past the rounded end, or short of it.
  expect(Math.abs(fromEnd(box(4600.8)))).toBeLessThan(AT_END_PX)
  expect(Math.abs(fromEnd(box(4598.8)))).toBeLessThan(AT_END_PX)
})

/** Frames of `ms` each, with rows of `arrival` pixels arriving every `every` frames; returns positions and the end. */
function run(start: number, end: number, { ms = 1000 / 60, arrival = 0, every = 3 } = {}) {
  let top = start, bottom = end, previous = 0, frame = 0
  const tops: number[] = []
  for (let elapsed = ms; ; elapsed += ms) {
    if (arrival && ++frame % every === 0) bottom += arrival
    const step = glideStep(bottom - top, elapsed, previous)
    top += step
    tops.push(top)
    previous = elapsed
    if (elapsed >= GLIDE_MS) break
  }
  return { tops, bottom }
}

test('the glide eases out and lands on the end on time', () => {
  for (const ms of [1000 / 60, 1000 / 144, 1000 / 360]) {
    const { tops, bottom } = run(0, 900, { ms })
    expect(tops.at(-1)).toBeCloseTo(bottom, 6)
    // Always forward, never past the end, fastest first.
    for (let i = 1; i < tops.length; i++) expect(tops[i]).toBeGreaterThanOrEqual(tops[i - 1])
    expect(Math.max(...tops)).toBeLessThanOrEqual(bottom + 1e-6)
    expect(tops[0]).toBeGreaterThan(tops.at(-1)! - tops.at(-2)!)
    // A cubic ease-out: halfway through the time, seven eighths of the way.
    const half = tops[Math.round(tops.length / 2) - 1]
    expect(half / bottom).toBeGreaterThan(0.8)
  }
})

test('rows arriving during the glide move its target and it still lands on the newest', () => {
  const { tops, bottom } = run(0, 600, { arrival: 34, every: 2 })
  expect(bottom).toBeGreaterThan(600)
  expect(tops.at(-1)).toBeCloseTo(bottom, 6)
  for (let i = 1; i < tops.length; i++) expect(tops[i]).toBeGreaterThanOrEqual(tops[i - 1])
})

test('nothing to cover, nothing to move; a late frame finishes the way', () => {
  expect(glideStep(0, 50, 30)).toBe(0)
  expect(glideStep(-3, 50, 30)).toBe(0)
  expect(glideStep(120, GLIDE_MS + 40, GLIDE_MS - 10)).toBe(120)
  expect(glideStep(120, 30, 30)).toBe(0)
})
