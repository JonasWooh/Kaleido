import { expect, test } from 'bun:test'
import { readingOrder, wallAdmission } from '../src/shared/wallAdmission'

const live = (...ids: number[]) => ids.map(roomId => ({ roomId, live: true }))
const admitted = (...args: Parameters<typeof wallAdmission>) => [...wallAdmission(...args)].sort((a, b) => a - b)

test('entering the wall: pictures already playing keep theirs, the free slots go to live tiles in screen order', () => {
  expect(admitted({ tiles: live(1, 2, 3, 4, 5), sessions: [], limit: 3 })).toEqual([1, 2, 3])
  // 5 was playing in its column before: it keeps its picture and the rest fill up after it.
  expect(admitted({ tiles: live(1, 2, 3, 4, 5), sessions: [{ roomId: 5, playing: true }], limit: 3 })).toEqual([1, 2, 5])
  expect(admitted({ tiles: live(1, 2, 3, 4, 5), sessions: [], limit: null })).toEqual([1, 2, 3, 4, 5])
  // Offline and still-connecting tiles cannot play; their places go to the next one.
  expect(admitted({ tiles: [{ roomId: 1, live: false }, { roomId: 2, live: true, waiting: true }, ...live(3, 4, 5)], sessions: [], limit: 2 })).toEqual([3, 4])
})

test('pausing a picture gives its slot to the first tile still waiting; the paused tile keeps its own picture', () => {
  const tiles = live(1, 2, 3, 4, 5)
  const playing = [1, 2, 3].map(roomId => ({ roomId, playing: true }))
  expect(admitted({ tiles, sessions: playing, limit: 3 })).toEqual([1, 2, 3])
  // Until 2026-12-17 the paused 1 (live, first in order) took the slot straight back and 4 stayed 「请先暂停其他画面」.
  const paused = [{ roomId: 1, playing: false }, ...playing.slice(1)]
  expect(admitted({ tiles, sessions: paused, limit: 3 })).toEqual([1, 2, 3, 4])
  // 4 has started: nothing else is let in; pausing a second one lets 5 in.
  const four = [...paused, { roomId: 4, playing: true }]
  expect(admitted({ tiles, sessions: four, limit: 3 })).toEqual([1, 2, 3, 4])
  expect(admitted({ tiles, sessions: four.map(item => item.roomId === 2 ? { ...item, playing: false } : item), limit: 3 })).toEqual([1, 2, 3, 4, 5])
})

test('a picture shown elsewhere takes a slot; a lower limit lets nobody new in and stops nobody', () => {
  // 9 plays in the picture window, not on the wall.
  expect(admitted({ tiles: live(1, 2, 3), sessions: [{ roomId: 9, playing: true }], limit: 2 })).toEqual([1, 9])
  const sessions = [1, 2, 3].map(roomId => ({ roomId, playing: true }))
  expect(admitted({ tiles: live(1, 2, 3, 4), sessions, limit: 2 })).toEqual([1, 2, 3])
  // Raised again: the waiting tile starts.
  expect(admitted({ tiles: live(1, 2, 3, 4), sessions, limit: 4 })).toEqual([1, 2, 3, 4])
})

test('screen order: rows top to bottom, each left to right; tiles not laid out come last, in their order', () => {
  const rects = new Map([[1, { x: 400, y: 0 }], [2, { x: 0, y: 0.4 }], [3, { x: 0, y: 300 }], [4, { x: 200, y: 299.6 }]])
  expect(readingOrder([1, 2, 3, 4], id => rects.get(id))).toEqual([2, 1, 3, 4])
  expect(readingOrder([3, 1, 2], () => ({ x: 0, y: 0 }))).toEqual([3, 1, 2])
  // Not laid out yet: after the placed ones, in their own order, instead of taking the top-left place.
  expect(readingOrder([5, 1, 6, 2], id => rects.get(id))).toEqual([2, 1, 5, 6])
  // Tops a little apart each step are rows of their own, in a consistent order whatever the input order.
  const steps = new Map([[1, { x: 0, y: 1.6 }], [2, { x: 0, y: 0.8 }], [3, { x: 0, y: 0 }]])
  expect(readingOrder([1, 2, 3], id => steps.get(id))).toEqual([3, 2, 1])
  expect(readingOrder([3, 1, 2], id => steps.get(id))).toEqual([3, 2, 1])
  // The free layout's order decides who waits: the tile read first gets the slot.
  const tiles = readingOrder([1, 2, 3, 4], id => rects.get(id)).map(roomId => ({ roomId, live: true }))
  expect(admitted({ tiles, sessions: [], limit: 1 })).toEqual([2])
})
