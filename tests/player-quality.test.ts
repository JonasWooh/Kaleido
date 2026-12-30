import { expect, test } from 'bun:test'
import { openingQuality } from '../src/renderer/src/playerQuality'

test('only new muted small tiles with no room choice can use the lighter opening quality', () => {
  const items = new Map<string, string>()
  const store = { getItem: (key: string) => items.get(key) ?? null }
  expect(openingQuality(12, false, store)).toBe(10000)
  expect(openingQuality(12, true, store)).toBe(250)
  expect(items.size).toBe(0)
  items.set('player.qn.v1', '10000') // default written on settings transfer
  expect(openingQuality(12, true, store)).toBe(250)
  items.set('player.qn.v1.12', '10000') // explicit room quality
  expect(openingQuality(12, true, store)).toBe(10000)
  items.set('player.qn.v1', '150')
  expect(openingQuality(13, true, store)).toBe(150)
  expect(openingQuality(12, true, store)).toBe(10000)
  items.set('player.qn.v1.12', '400')
  expect(openingQuality(12, true, store)).toBe(400)
  expect(openingQuality(12, false, store)).toBe(400)
  expect(openingQuality(12, true, { getItem() { throw Error('storage unavailable') } })).toBe(10000)
})
