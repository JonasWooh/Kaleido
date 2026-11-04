import { expect, test } from 'bun:test'
import { unionRectangles } from '../src/renderer/src/playerHoles'

test('overlapping video holes form a union without parity-cancelling intersections', () => {
  const source = [{ left: 0, top: 0, right: 10, bottom: 10 }, { left: 5, top: 5, right: 15, bottom: 15 }, { left: 2, top: 8, right: 12, bottom: 20 }]
  const result = unionRectangles(source)
  for (let x = -1; x < 17; x++) for (let y = -1; y < 22; y++) {
    const contains = (r: typeof source[number]) => r.left <= x + 0.5 && x + 0.5 < r.right && r.top <= y + 0.5 && y + 0.5 < r.bottom
    expect(result.filter(contains).length).toBe(source.some(contains) ? 1 : 0)
  }
  expect(unionRectangles([{ left: 0, top: 0, right: 10, bottom: 10 }, { left: 5, top: 0, right: 15, bottom: 10 }])).toEqual([{ left: 0, top: 0, right: 15, bottom: 10 }])
})
