import { expect, test } from 'bun:test'
import type { WallRect } from '../src/shared/wallLayout'
import {
  dragWallGutter, equalizeWallSplit, layoutWallTiles, MIN_TILE, moveWallRoom, nudgeWallGutter, parseWallTree, reconcileWallTree,
  removeWallRooms, seedWallTree, swapWallRooms, wallDropAt, wallRooms, wallView, WALL_GAP, type WallNode, type WallSplit,
} from '../src/shared/wallTiles'

const sizes = [[1600, 900], [1280, 720], [900, 1400], [2560, 1080], [640, 360]] as const

function overlaps(a: WallRect, b: WallRect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/** Tiles cover the wall exactly: no overlap, integer edges, and the covered area equals the wall minus gaps. */
function verifyCover(tree: WallNode, width: number, height: number): Map<number, WallRect> {
  const { rooms, gutters } = layoutWallTiles(tree, width, height)
  const rects = [...rooms.values()]
  for (const rect of rects) {
    for (const value of Object.values(rect)) expect(Number.isInteger(value)).toBe(true)
    expect(rect.x).toBeGreaterThanOrEqual(0); expect(rect.y).toBeGreaterThanOrEqual(0)
    expect(rect.x + rect.width).toBeLessThanOrEqual(width); expect(rect.y + rect.height).toBeLessThanOrEqual(height)
  }
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(overlaps(rects[i], rects[j])).toBe(false)
  const tiles = rects.reduce((sum, rect) => sum + rect.width * rect.height, 0)
  const gaps = gutters.reduce((sum, gutter) => sum + gutter.rect.width * gutter.rect.height, 0)
  expect(tiles + gaps).toBe(width * height)
  for (const gutter of gutters) expect(gutter.axis === 'row' ? gutter.rect.width : gutter.rect.height).toBe(WALL_GAP)
  return rooms
}

const ids = (count: number): number[] => Array.from({ length: count }, (_, index) => 101 + index)

test('seeded arrangements fill every wall size without overlap', () => {
  for (const [width, height] of sizes) {
    for (let count = 1; count <= 12; count++) {
      const tree = seedWallTree(ids(count), width, height)!
      expect(wallRooms(tree).sort()).toEqual(ids(count))
      verifyCover(tree, width, height)
    }
  }
  expect(seedWallTree([], 1600, 900)).toBeUndefined()
  expect(seedWallTree([7], 1600, 900)).toEqual({ room: 7 })
})

test('seeding picks the shape with the most picture', () => {
  expect(seedWallTree(ids(2), 1600, 900)).toMatchObject({ axis: 'row' })
  expect(seedWallTree(ids(2), 900, 1600)).toMatchObject({ axis: 'column' })
  const four = seedWallTree(ids(4), 1600, 900) as WallSplit
  expect(four.axis).toBe('column')
  expect(four.children.map(child => wallRooms(child).length)).toEqual([2, 2])
})

test('stored trees are validated and normalised', () => {
  const nested = { axis: 'row', children: [{ room: 1 }, { axis: 'row', children: [{ room: 2 }, { room: 3 }], sizes: [1, 1] }], sizes: [2, 2] }
  expect(parseWallTree(nested)).toEqual({ axis: 'row', children: [{ room: 1 }, { room: 2 }, { room: 3 }], sizes: [0.5, 0.25, 0.25] })
  expect(parseWallTree({ axis: 'row', children: [{ room: 1 }, { room: 1 }], sizes: [1, 1] })).toBeUndefined()
  expect(parseWallTree({ axis: 'row', children: [{ room: 1 }], sizes: [1] })).toBeUndefined()
  expect(parseWallTree({ axis: 'row', children: [{ room: 1 }, { room: 2 }], sizes: [1, 0] })).toBeUndefined()
  expect(parseWallTree({ axis: 'diagonal', children: [{ room: 1 }, { room: 2 }], sizes: [1, 1] })).toBeUndefined()
  expect(parseWallTree({ room: 1, extra: true })).toBeUndefined()
  expect(parseWallTree({ room: -1 })).toBeUndefined()
  expect(parseWallTree('nope')).toBeUndefined()
  let deep: unknown = { room: 1 }
  for (let depth = 0; depth < 20; depth++) deep = { axis: depth % 2 ? 'row' : 'column', children: [deep, { room: depth + 2 }], sizes: [1, 1] }
  expect(parseWallTree(deep)).toBeUndefined()
})

test('removing rooms gives their space to neighbours and keeps the same object when nothing changes', () => {
  const tree = seedWallTree(ids(4), 1600, 900)!
  expect(removeWallRooms(tree, () => false)).toBe(tree)
  const three = removeWallRooms(tree, room => room === 104)!
  expect(wallRooms(three)).toEqual([101, 102, 103])
  const rooms = verifyCover(three, 1600, 900)
  expect(rooms.get(103)!.width).toBe(1600)
  expect(removeWallRooms(tree, () => true)).toBeUndefined()
})

test('reconcile drops closed rooms and splits the largest tile for new ones', () => {
  const tree = seedWallTree([1, 2], 1600, 900)!
  expect(reconcileWallTree(tree, [1, 2], 1600, 900)).toBe(tree)
  const added = reconcileWallTree(tree, [1, 2, 3], 1600, 900)!
  expect(wallRooms(added).sort()).toEqual([1, 2, 3])
  verifyCover(added, 1600, 900)
  const rooms = layoutWallTiles(added, 1600, 900).rooms
  // Both halves are tall, so the first one is split top/bottom and room 2 keeps its column.
  expect(rooms.get(2)!.height).toBe(900)
  expect(rooms.get(3)!.x).toBe(rooms.get(1)!.x)
  expect(rooms.get(3)!.y).toBeGreaterThan(rooms.get(1)!.y)
  const replaced = reconcileWallTree(added, [3, 9], 1600, 900)!
  expect(wallRooms(replaced).sort()).toEqual([3, 9])
  expect(reconcileWallTree(undefined, [5, 6], 1600, 900)).toEqual(seedWallTree([5, 6], 1600, 900))
  expect(reconcileWallTree(tree, [], 1600, 900)).toBeUndefined()
})

test('dropping on a tile centre swaps, on an edge docks beside it, on the wall band spans the wall', () => {
  const tree = seedWallTree(ids(4), 1600, 900)!
  const layout = layoutWallTiles(tree, 1600, 900).rooms
  const center = (room: number) => { const r = layout.get(room)!; return [r.x + r.width / 2, r.y + r.height / 2] as const }
  const [cx, cy] = center(104)
  expect(wallDropAt(layout, 1600, 900, cx, cy, 101)).toEqual({ target: 104, edge: 'center' })
  expect(wallDropAt(layout, 1600, 900, cx, cy, 104)).toBeUndefined()
  const r104 = layout.get(104)!
  expect(wallDropAt(layout, 1600, 900, r104.x + 30, cy, 101)).toEqual({ target: 104, edge: 'left' })
  expect(wallDropAt(layout, 1600, 900, cx, r104.y + r104.height - 20, 101)).toEqual({ target: 104, edge: 'bottom' })
  expect(wallDropAt(layout, 1600, 900, 6, 450, 101)).toEqual({ target: 'wall', edge: 'left' })
  expect(wallDropAt(layout, 1600, 900, -4, 450, 101)).toBeUndefined()
  expect(wallDropAt(layout, 1600, 900, layout.get(101)!.width + 1, 100, 102)).toBeUndefined()

  const swapped = moveWallRoom(tree, 101, { target: 104, edge: 'center' })
  expect(wallRooms(swapped)).toEqual([104, 102, 103, 101])
  expect(swapRooms(tree)).toEqual(swapped)

  const docked = moveWallRoom(tree, 101, { target: 104, edge: 'left' })
  expect(wallRooms(docked)).toEqual([102, 103, 101, 104])
  const dockedRects = verifyCover(docked, 1600, 900)
  expect(dockedRects.get(102)!.width).toBe(1600)
  expect(dockedRects.get(101)!.y).toBe(dockedRects.get(104)!.y)
  expect(dockedRects.get(101)!.x).toBeLessThan(dockedRects.get(104)!.x)

  const side = moveWallRoom(tree, 104, { target: 'wall', edge: 'right' })
  const sideRects = verifyCover(side, 1600, 900)
  expect(sideRects.get(104)!.height).toBe(900)
  expect(sideRects.get(104)!.x + sideRects.get(104)!.width).toBe(1600)

  expect(moveWallRoom(tree, 101, { target: 101, edge: 'left' })).toBe(tree)
  expect(moveWallRoom(tree, 999, { target: 101, edge: 'left' })).toBe(tree)
  expect(moveWallRoom({ room: 1 }, 1, { target: 'wall', edge: 'left' })).toEqual({ room: 1 })
})

function swapRooms(tree: WallNode): WallNode { return swapWallRooms(tree, 104, 101) }

test('gutters follow the pointer within minimum sizes and snap to 16:9 or equal shares', () => {
  const tree: WallNode = { axis: 'row', children: [{ room: 1 }, { room: 2 }], sizes: [0.5, 0.5] }
  const view = wallView(tree, () => true)!
  expect(view.node).toBe(tree)
  const gutter = layoutWallTiles(view.node, 1603, 600).gutters[0]
  expect(gutter.rect).toEqual({ x: 800, y: 0, width: 3, height: 600 })

  const moved = dragWallGutter(tree, view, gutter, 500.5)
  expect(moved.snap).toBeUndefined()
  expect(layoutWallTiles(moved.tree, 1603, 600).rooms.get(1)!.width).toBe(499)

  // 600px tall: room 1 is exactly 16:9 at 1067px wide.
  const ratio = dragWallGutter(tree, view, gutter, 1067 + 1.5 + 5)
  expect(ratio.snap).toBe('ratio')
  expect(layoutWallTiles(ratio.tree, 1603, 600).rooms.get(1)!.width).toBe(1067)
  expect(dragWallGutter(tree, view, gutter, 1067 + 1.5 + 5, { snap: false }).snap).toBeUndefined()

  const equal = dragWallGutter(moved.tree, wallView(moved.tree, () => true)!, layoutWallTiles(moved.tree, 1603, 600).gutters[0], 805)
  expect(equal.snap).toBe('equal')
  expect(layoutWallTiles(equal.tree, 1603, 600).rooms.get(1)!.width).toBe(800)

  const clamped = dragWallGutter(tree, view, gutter, 10)
  expect(layoutWallTiles(clamped.tree, 1603, 600).rooms.get(1)!.width).toBe(MIN_TILE.width)
  const far = dragWallGutter(tree, view, gutter, 1700)
  expect(layoutWallTiles(far.tree, 1603, 600).rooms.get(2)!.width).toBe(MIN_TILE.width)

  const tight = layoutWallTiles(tree, 300, 600).gutters[0]
  expect(dragWallGutter(tree, view, tight, 100).tree).toBe(tree)

  const nudged = nudgeWallGutter(tree, view, gutter, -40)
  expect(layoutWallTiles(nudged, 1603, 600).rooms.get(1)!.width).toBe(760)
})

test('resizing with hidden rooms writes back to the stored tree and leaves hidden tiles their share', () => {
  const tree: WallNode = { axis: 'row', children: [{ room: 1 }, { room: 2 }, { room: 3 }], sizes: [0.25, 0.25, 0.5] }
  const view = wallView(tree, room => room !== 2)!
  expect(wallRooms(view.node)).toEqual([1, 3])
  const visible = view.node as WallSplit
  expect(visible.sizes[0]).toBeCloseTo(1 / 3)
  const gutter = layoutWallTiles(view.node, 1203, 600).gutters[0]
  const resized = dragWallGutter(tree, view, gutter, 600 + 1.5, { snap: false }).tree as WallSplit
  expect(resized.sizes[1]).toBeCloseTo(0.25)
  expect(resized.sizes[0]).toBeCloseTo(0.375)
  expect(resized.sizes[2]).toBeCloseTo(0.375)

  const equal = equalizeWallSplit(tree, view, visible) as WallSplit
  expect(equal.sizes).toEqual([0.375, 0.25, 0.375])

  const nested: WallNode = { axis: 'row', children: [{ room: 1 }, { axis: 'column', children: [{ room: 2 }, { room: 3 }], sizes: [0.5, 0.5] }], sizes: [0.5, 0.5] }
  const collapsed = wallView(nested, room => room !== 3)!
  expect(collapsed.node).toEqual({ axis: 'row', children: [{ room: 1 }, { room: 2 }], sizes: [0.5, 0.5] })
  expect(collapsed.node).not.toBe(nested)
  expect(wallView(nested, () => false)).toBeUndefined()
})

test('drops with hidden rooms dock beside the target and keep the hidden room stored', () => {
  const tree = seedWallTree(ids(4), 1600, 900)!
  const show = (room: number) => room !== 102
  const moved = moveWallRoom(tree, 101, { target: 104, edge: 'top' })
  expect(wallRooms(moved).sort()).toEqual(ids(4))
  const after = layoutWallTiles(wallView(moved, show)!.node, 1600, 900).rooms
  expect([...after.keys()].sort()).toEqual([101, 103, 104])
  expect(after.get(101)!.x).toBe(after.get(104)!.x)
  expect(after.get(101)!.width).toBe(after.get(104)!.width)
  expect(after.get(101)!.y + after.get(101)!.height + WALL_GAP).toBe(after.get(104)!.y)
  const shown = layoutWallTiles(moved, 1600, 900).rooms
  expect(shown.get(102)!.width).toBe(1600)
})
