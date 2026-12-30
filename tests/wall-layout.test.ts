import { peekScale } from '../src/renderer/src/wallPeek'
import { expect, test } from 'bun:test'
import { isSmallWallTile, orderWallRooms, parseWallOrder, swapWallOrder, wallLayout, type WallLayoutInput, type WallRect } from '../src/shared/wallLayout'

const aspect = 16 / 9
const sizes = [
  [1280, 720],
  [1920, 1080],
  [1080, 1920],
  [2560, 1080],
  [800, 600],
] as const

function overlaps(a: WallRect, b: WallRect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width &&
    a.y < b.y + b.height && b.y < a.y + a.height
}

function largestIntegerTileArea(maxWidth: number, maxHeight: number): number {
  for (let width = Math.floor(maxWidth); width >= 0; width -= 1) {
    const height = Math.round(width / aspect)
    if (height <= Math.floor(maxHeight) && Math.abs(width - height * aspect) <= 1) return width * height
  }
  return 0
}

function verifyRects(input: WallLayoutInput, rects: WallRect[]): void {
  const width = Math.floor(input.width)
  const height = Math.floor(input.height)
  expect(rects).toHaveLength(input.count)

  for (const rect of rects) {
    expect(Number.isInteger(rect.x)).toBe(true)
    expect(Number.isInteger(rect.y)).toBe(true)
    expect(Number.isInteger(rect.width)).toBe(true)
    expect(Number.isInteger(rect.height)).toBe(true)
    expect(rect.x).toBeGreaterThanOrEqual(0)
    expect(rect.y).toBeGreaterThanOrEqual(0)
    expect(rect.x + rect.width).toBeLessThanOrEqual(width)
    expect(rect.y + rect.height).toBeLessThanOrEqual(height)
    expect(Math.abs(rect.width - rect.height * aspect)).toBeLessThanOrEqual(1)
  }

  for (let first = 0; first < rects.length; first += 1) {
    for (let second = first + 1; second < rects.length; second += 1) {
      expect(overlaps(rects[first], rects[second])).toBe(false)
    }
  }
}

test('grid layouts fit every supported room count and window size', () => {
  for (const [width, height] of sizes) {
    for (let count = 1; count <= 12; count += 1) {
      const input = { count, width, height, kind: 'grid' as const }
      const rects = wallLayout(input)
      verifyRects(input, rects)

      const selectedArea = rects[0].width * rects[0].height
      for (let columns = 1; columns <= count; columns += 1) {
        const rows = Math.ceil(count / columns)
        const tileWidth = Math.min(
          (width - (columns - 1) * 3) / columns,
          aspect * (height - (rows - 1) * 3) / rows,
        )
        expect(selectedArea).toBeGreaterThanOrEqual(largestIntegerTileArea(tileWidth, tileWidth / aspect))
      }
    }
  }
})

test('opening quality follows the rendered geometry, including a spotlight that fits only equal tiles', () => {
  const slots = (count: number, width = 1100, height = 820) => wallLayout({ count, width, height, kind: 'spotlight' })
  expect(isSmallWallTile('spotlight', slots(2), 1)).toBe(false)
  expect(isSmallWallTile('spotlight', slots(10, 1440, 450), 9)).toBe(false)
  expect(isSmallWallTile('spotlight', slots(6, 0, 0), 1)).toBe(false)
  expect(isSmallWallTile('spotlight', slots(6), 0)).toBe(false)
  expect(isSmallWallTile('spotlight', slots(6), 6)).toBe(false)
  for (const size of [4, 6]) for (const [width, height] of [[720, 480], [1100, 820]]) {
    const rects = slots(size, width, height)
    for (let i = 1; i < size; i++) {
      expect(isSmallWallTile('spotlight', rects, i)).toBe(true)
      expect(isSmallWallTile('grid', rects, i)).toBe(false)
      expect(isSmallWallTile('free', rects, i)).toBe(false)
    }
  }
})

test('spotlight layouts keep the main tile largest and side tiles at least 160px wide', () => {
  for (const [width, height] of sizes) {
    for (let count = 1; count <= 12; count += 1) {
      const input = { count, width, height, kind: 'spotlight' as const }
      const rects = wallLayout(input)
      verifyRects(input, rects)

      for (const tile of rects.slice(1)) {
        expect(tile.width).toBeGreaterThanOrEqual(160)
        expect(rects[0].width * rects[0].height).toBeGreaterThanOrEqual(tile.width * tile.height)
      }
    }
  }
})

test('empty and zero-sized containers return safely', () => {
  expect(wallLayout({ count: 0, width: 1280, height: 720, kind: 'grid' })).toEqual([])
  expect(wallLayout({ count: 4, width: 0, height: 720, kind: 'grid' })).toHaveLength(4)
  expect(wallLayout({ count: 4, width: 1280, height: 0, kind: 'spotlight' })).toHaveLength(4)
  expect(wallLayout({ count: 2, width: 0, height: 0, kind: 'grid' })).toEqual([
    { x: 0, y: 0, width: 0, height: 0 },
    { x: 0, y: 0, width: 0, height: 0 },
  ])
})

test('the wall order puts dragged rooms first and keeps new rooms in column order', () => {
  expect(orderWallRooms([1, 2, 3], undefined)).toEqual([1, 2, 3])
  expect(orderWallRooms([1, 2, 3, 4], [3, 1])).toEqual([3, 1, 2, 4])
  // A closed room drops out; a room listed twice counts once.
  expect(orderWallRooms([1, 2], [9, 2, 2, 1])).toEqual([2, 1])
  expect(swapWallOrder([1, 2, 3, 4], 1, 3)).toEqual([3, 2, 1, 4])
  expect(swapWallOrder([1, 2, 3], 1, 9)).toEqual([1, 2, 3])
  expect(parseWallOrder([3, 1, 2])).toEqual([3, 1, 2])
  for (const bad of [null, 'x', [], [1, 1], [0], [1.5], ['1'], Array.from({ length: 65 }, (_, i) => i + 1)]) expect(parseWallOrder(bad)).toBeUndefined()
})

test('hold-to-enlarge fits the picture itself in the grid at the same aspect ratio, even in a thin tile', () => {
  const grid = { width: 1320, height: 840 }
  for (const [width, height] of [[1920, 1080], [1080, 1920], [801, 131], [800, 800]]) {
    for (const tile of [{ width: 90, height: 800 }, { width: 600, height: 48 }, { width: 240, height: 132 }]) {
      const factor = peekScale(tile, grid, { width, height }) * Math.min(tile.width / width, tile.height / height)
      expect(factor).toBeCloseTo(Math.min((grid.width - 24) / width, (grid.height - 24) / height))
    }
  }
  expect(peekScale(grid, grid, { width: 1920, height: 1080 })).toBe(1)
  expect(peekScale(grid, grid, { width: 0, height: 0 })).toBe(1)
})
