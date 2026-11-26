import type { WallRect } from './wallLayout'

/**
 * Free arrangement for the monitor wall: a split tree whose leaves are rooms. Tiles always cover the wall with no
 * overlap, so every native video keeps a rectangle of its own and the UI never has to stack pictures.
 */
export type WallAxis = 'row' | 'column'
export interface WallLeaf { room: number }
export interface WallSplit { axis: WallAxis; children: WallNode[]; sizes: number[] }
export type WallNode = WallLeaf | WallSplit
export type WallEdge = 'left' | 'right' | 'top' | 'bottom'
export type WallDrop = { target: number; edge: WallEdge | 'center' } | { target: 'wall'; edge: WallEdge }

export interface WallGutter {
  key: string
  /** The visible split this gutter belongs to, and the gap after child `index`. */
  split: WallSplit
  index: number
  axis: WallAxis
  rect: WallRect
  bounds: WallRect
}
export interface WallTileLayout { rooms: Map<number, WallRect>; gutters: WallGutter[] }
/** A tree with hidden rooms removed. `source` maps each visible split back to the stored split it came from. */
export interface WallView { node: WallNode; source: Map<WallSplit, { path: number[]; indices: number[] }> }

export const WALL_GAP = 3
export const MIN_TILE = { width: 160, height: 90 }
const RATIO = 16 / 9
const MAX_ROOMS = 64
const MAX_DEPTH = 16
const SNAP_PX = 8
const CENTER_ZONE = 0.25
const WALL_BAND = 18

export const isLeaf = (node: WallNode): node is WallLeaf => 'room' in node
export const wallRooms = (node: WallNode | undefined): number[] =>
  !node ? [] : isLeaf(node) ? [node.room] : node.children.flatMap(wallRooms)
const contains = (node: WallNode, room: number): boolean =>
  isLeaf(node) ? node.room === room : node.children.some(child => contains(child, room))
const axisOf = (edge: WallEdge): WallAxis => edge === 'left' || edge === 'right' ? 'row' : 'column'
const before = (edge: WallEdge): boolean => edge === 'left' || edge === 'top'

function scaled(sizes: number[]): number[] {
  const total = sizes.reduce((sum, size) => sum + size, 0)
  return total > 0 && Number.isFinite(total) ? sizes.map(size => size / total) : sizes.map(() => 1 / sizes.length)
}

/** Collapses one-child splits and merges a split into a parent of the same direction. */
export function normalizeWallTree(node: WallNode): WallNode {
  if (isLeaf(node)) return node
  const children: WallNode[] = [], sizes: number[] = []
  const share = scaled(node.sizes)
  node.children.forEach((child, index) => {
    const next = normalizeWallTree(child)
    if (!isLeaf(next) && next.axis === node.axis) {
      next.children.forEach((grandchild, inner) => { children.push(grandchild); sizes.push(share[index] * next.sizes[inner]) })
    } else { children.push(next); sizes.push(share[index]) }
  })
  if (children.length === 1) return children[0]
  return { axis: node.axis, children, sizes: scaled(sizes) }
}

/** Reads a stored tree. Anything malformed, duplicated or oversized is rejected as a whole. */
export function parseWallTree(value: unknown): WallNode | undefined {
  const seen = new Set<number>()
  const visit = (node: unknown, depth: number): WallNode | undefined => {
    if (depth > MAX_DEPTH || !node || typeof node !== 'object') return undefined
    const record = node as Record<string, unknown>
    if ('room' in record) {
      const room = record.room
      if (Object.keys(record).length !== 1 || typeof room !== 'number' || !Number.isSafeInteger(room) || room <= 0 || seen.has(room)) return undefined
      seen.add(room)
      return seen.size > MAX_ROOMS ? undefined : { room }
    }
    const { axis, children, sizes } = record
    if ((axis !== 'row' && axis !== 'column') || !Array.isArray(children) || !Array.isArray(sizes)) return undefined
    if (children.length < 2 || children.length > MAX_ROOMS || sizes.length !== children.length) return undefined
    if (!sizes.every(size => typeof size === 'number' && Number.isFinite(size) && size > 0)) return undefined
    const parsed: WallNode[] = []
    for (const child of children) {
      const next = visit(child, depth + 1)
      if (!next) return undefined
      parsed.push(next)
    }
    return { axis, children: parsed, sizes: [...sizes] as number[] }
  }
  const tree = visit(value, 0)
  return tree && normalizeWallTree(tree)
}

/** Removes rooms. Returns the same object when nothing changes, so memoised layouts stay put. */
export function removeWallRooms(node: WallNode | undefined, drop: (room: number) => boolean): WallNode | undefined {
  if (!node) return undefined
  const visit = (current: WallNode): WallNode | undefined => {
    if (isLeaf(current)) return drop(current.room) ? undefined : current
    let changed = false
    const children: WallNode[] = [], sizes: number[] = []
    current.children.forEach((child, index) => {
      const next = visit(child)
      if (next !== child) changed = true
      if (next) { children.push(next); sizes.push(current.sizes[index]) }
    })
    if (!changed) return current
    if (!children.length) return undefined
    return { axis: current.axis, children, sizes }
  }
  const next = visit(node)
  return next === node ? node : next && normalizeWallTree(next)
}

/**
 * The tree as drawn: hidden rooms are left out and their space goes to their neighbours. Splits are not merged here,
 * so each visible split still matches exactly one stored split and a resize can be written back.
 */
export function wallView(node: WallNode, show: (room: number) => boolean): WallView | undefined {
  const source: WallView['source'] = new Map()
  const visit = (current: WallNode, path: number[]): WallNode | undefined => {
    if (isLeaf(current)) return show(current.room) ? current : undefined
    const children: WallNode[] = [], sizes: number[] = [], indices: number[] = []
    current.children.forEach((child, index) => {
      const next = visit(child, [...path, index])
      if (next) { children.push(next); sizes.push(current.sizes[index]); indices.push(index) }
    })
    if (!children.length) return undefined
    if (children.length === 1) return children[0]
    const same = children.length === current.children.length && children.every((child, index) => child === current.children[index])
    const split: WallSplit = same ? current : { axis: current.axis, children, sizes: scaled(sizes) }
    source.set(split, { path, indices })
    return split
  }
  const visible = visit(node, [])
  return visible && { node: visible, source }
}

function edges(start: number, extent: number, sizes: number[], gap: number): number[][] {
  const count = sizes.length
  const available = Math.max(0, extent - gap * (count - 1))
  const result: number[][] = []
  let total = 0
  for (let index = 0; index < count; index++) {
    const from = Math.round(total * available)
    total += sizes[index]
    const to = index === count - 1 ? available : Math.round(total * available)
    result.push([start + from + gap * index, start + to + gap * index])
  }
  return result
}

/** Integer rectangles; neighbours are separated by exactly `gap` pixels and the outer edges touch the wall. */
export function layoutWallTiles(node: WallNode | undefined, width: number, height: number, gap = WALL_GAP): WallTileLayout {
  const rooms = new Map<number, WallRect>(), gutters: WallGutter[] = []
  const w = Math.max(0, Math.floor(width)), h = Math.max(0, Math.floor(height))
  const visit = (current: WallNode, rect: WallRect, key: string): void => {
    if (isLeaf(current)) { rooms.set(current.room, rect); return }
    const row = current.axis === 'row'
    const spans = edges(row ? rect.x : rect.y, row ? rect.width : rect.height, current.sizes, gap)
    current.children.forEach((child, index) => {
      const [from, to] = spans[index]
      const childRect = row ? { x: from, y: rect.y, width: Math.max(0, to - from), height: rect.height }
        : { x: rect.x, y: from, width: rect.width, height: Math.max(0, to - from) }
      visit(child, childRect, `${key}.${index}`)
      if (index < spans.length - 1) {
        const next = spans[index + 1][0]
        gutters.push({
          key: `${key}:${index}`, split: current, index, axis: current.axis, bounds: rect,
          rect: row ? { x: to, y: rect.y, width: next - to, height: rect.height } : { x: rect.x, y: to, width: rect.width, height: next - to },
        })
      }
    })
  }
  if (node && w > 0 && h > 0) visit(node, { x: 0, y: 0, width: w, height: h }, 'r')
  return { rooms, gutters }
}

/** Visible picture area of a tile once a 16:9 video is fitted inside it. */
const pictureArea = (width: number, height: number): number => {
  const fitted = Math.min(width, height * RATIO)
  return fitted * fitted / RATIO
}

function balanced(count: number, lines: number): number[] {
  const base = Math.floor(count / lines), extra = count % lines
  return Array.from({ length: lines }, (_, index) => base + (index < extra ? 1 : 0))
}

/** Starting arrangement: equal lines of equal tiles, choosing the shape that shows the most picture. */
export function seedWallTree(rooms: number[], width: number, height: number, gap = WALL_GAP): WallNode | undefined {
  const unique = [...new Set(rooms)].slice(0, MAX_ROOMS)
  if (!unique.length) return undefined
  if (unique.length === 1) return { room: unique[0] }
  const w = width > 0 ? width : 1600, h = height > 0 ? height : 900
  let best: { lines: number[]; rows: boolean; area: number } | undefined
  for (const rows of [true, false]) {
    for (let count = 1; count <= unique.length; count++) {
      const lines = balanced(unique.length, count)
      const lineExtent = ((rows ? h : w) - gap * (count - 1)) / count
      const area = lines.reduce((sum, tiles) => {
        const tileExtent = ((rows ? w : h) - gap * (tiles - 1)) / tiles
        return sum + tiles * (rows ? pictureArea(tileExtent, lineExtent) : pictureArea(lineExtent, tileExtent))
      }, 0)
      // Near-ties keep the earlier shape: rows before columns, fewer lines first.
      if (!best || area > best.area * 1.01) best = { lines, rows, area }
    }
  }
  const { lines, rows } = best!
  let next = 0
  const children = lines.map((tiles): WallNode => {
    const leaves = unique.slice(next, next += tiles).map(room => ({ room }))
    return leaves.length === 1 ? leaves[0] : { axis: rows ? 'row' : 'column', children: leaves, sizes: leaves.map(() => 1 / leaves.length) }
  })
  return normalizeWallTree(children.length === 1 ? children[0] : { axis: rows ? 'column' : 'row', children, sizes: children.map(() => 1 / children.length) })
}

/** Puts `room` beside the `target` tile, sharing that tile's space. */
function dockBeside(node: WallNode, room: number, target: number, edge: WallEdge): WallNode {
  const axis = axisOf(edge), leaf = { room }
  if (isLeaf(node)) {
    if (node.room !== target) return node
    return { axis, children: before(edge) ? [leaf, node] : [node, leaf], sizes: [0.5, 0.5] }
  }
  const index = node.children.findIndex(child => contains(child, target))
  if (index < 0) return node
  const child = node.children[index]
  if (isLeaf(child) && node.axis === axis) {
    const children = [...node.children], sizes = [...node.sizes], half = sizes[index] / 2
    children.splice(before(edge) ? index : index + 1, 0, leaf)
    sizes.splice(index, 1, half, half)
    return { axis, children, sizes }
  }
  const children = [...node.children]
  children[index] = dockBeside(child, room, target, edge)
  return { ...node, children }
}

/** Puts `room` along a whole edge of the wall. */
function dockWall(node: WallNode, room: number, edge: WallEdge): WallNode {
  const axis = axisOf(edge), leaf = { room }
  if (!isLeaf(node) && node.axis === axis) {
    const share = 1 / (node.children.length + 1)
    const sizes = node.sizes.map(size => size * (1 - share))
    return before(edge) ? { axis, children: [leaf, ...node.children], sizes: [share, ...sizes] }
      : { axis, children: [...node.children, leaf], sizes: [...sizes, share] }
  }
  const share = isLeaf(node) ? 1 / 2 : 1 / 3
  return before(edge) ? { axis, children: [leaf, node], sizes: [share, 1 - share] } : { axis, children: [node, leaf], sizes: [1 - share, share] }
}

export function swapWallRooms(node: WallNode, a: number, b: number): WallNode {
  if (a === b) return node
  const visit = (current: WallNode): WallNode => isLeaf(current)
    ? current.room === a ? { room: b } : current.room === b ? { room: a } : current
    : { ...current, children: current.children.map(visit) }
  return contains(node, a) && contains(node, b) ? visit(node) : node
}

/** Applies a drop: the centre swaps two tiles, an edge docks the room there. */
export function moveWallRoom(node: WallNode, room: number, drop: WallDrop): WallNode {
  if (drop.target === room || !contains(node, room)) return node
  if (drop.target !== 'wall' && !contains(node, drop.target)) return node
  if (drop.target !== 'wall' && drop.edge === 'center') return swapWallRooms(node, room, drop.target)
  const rest = removeWallRooms(node, id => id === room)
  if (!rest) return node
  if (drop.target === 'wall') return normalizeWallTree(dockWall(rest, room, drop.edge))
  return drop.edge === 'center' ? node : normalizeWallTree(dockBeside(rest, room, drop.target, drop.edge))
}

/** Removes closed rooms and gives each newly opened room half of the largest tile. */
export function reconcileWallTree(node: WallNode | undefined, rooms: number[], width: number, height: number, gap = WALL_GAP): WallNode | undefined {
  const open = new Set(rooms)
  let tree = removeWallRooms(node, room => !open.has(room))
  const placed = new Set(wallRooms(tree))
  const missing = [...open].filter(room => !placed.has(room)).slice(0, Math.max(0, MAX_ROOMS - placed.size))
  if (!tree) return seedWallTree(missing, width, height, gap)
  const w = width > 0 ? width : 1600, h = height > 0 ? height : 900
  for (const room of missing) {
    let largest: [number, WallRect] | undefined
    for (const entry of layoutWallTiles(tree, w, h, gap).rooms) {
      if (!largest || entry[1].width * entry[1].height > largest[1].width * largest[1].height) largest = entry
    }
    if (!largest) break
    const [target, rect] = largest
    tree = normalizeWallTree(dockBeside(tree, room, target, rect.width >= rect.height * RATIO ? 'right' : 'bottom'))
  }
  return tree
}

function nodeAt(node: WallNode, path: number[]): WallNode | undefined {
  let current: WallNode | undefined = node
  for (const index of path) current = current && !isLeaf(current) ? current.children[index] : undefined
  return current
}

function withSizes(node: WallNode, path: number[], sizes: number[]): WallNode {
  if (!path.length) return isLeaf(node) ? node : { ...node, sizes }
  if (isLeaf(node)) return node
  const children = [...node.children]
  children[path[0]] = withSizes(children[path[0]], path.slice(1), sizes)
  return { ...node, children }
}

/** Writes new sizes for a visible split back into the stored tree, leaving hidden siblings their share. */
function applyVisibleSizes(tree: WallNode, view: WallView, split: WallSplit, sizes: number[]): WallNode {
  const source = view.source.get(split)
  const stored = source && nodeAt(tree, source.path)
  if (!source || !stored || isLeaf(stored)) return tree
  const share = source.indices.reduce((sum, index) => sum + stored.sizes[index], 0)
  const next = [...stored.sizes]
  source.indices.forEach((index, position) => { next[index] = sizes[position] * share })
  return withSizes(tree, source.path, scaled(next))
}

/** Smallest extent a subtree can take along an axis without any tile going below the minimum size. */
export function minWallExtent(node: WallNode, axis: WallAxis, gap = WALL_GAP): number {
  if (isLeaf(node)) return axis === 'row' ? MIN_TILE.width : MIN_TILE.height
  const values = node.children.map(child => minWallExtent(child, axis, gap))
  return node.axis === axis ? values.reduce((sum, value) => sum + value, 0) + gap * (values.length - 1) : Math.max(...values)
}

export interface GutterDrag { tree: WallNode; snap?: 'ratio' | 'equal' }

/**
 * Moves one gutter so its centre follows `pointer` (wall coordinates on the gutter's axis). Tiles keep the minimum
 * size, and the gutter snaps where a neighbouring tile becomes exactly 16:9 or the pair becomes equal.
 */
export function dragWallGutter(tree: WallNode, view: WallView, gutter: WallGutter, pointer: number, options: { gap?: number; snap?: boolean } = {}): GutterDrag {
  const gap = options.gap ?? WALL_GAP
  const { split, index, axis, bounds } = gutter
  const row = axis === 'row'
  const start = row ? bounds.x : bounds.y, extent = row ? bounds.width : bounds.height, cross = row ? bounds.height : bounds.width
  const available = extent - gap * (split.children.length - 1)
  if (available <= 0) return { tree }
  const sizes = scaled(split.sizes)
  const preceding = sizes.slice(0, index).reduce((sum, size) => sum + size, 0)
  const pair = sizes[index] + sizes[index + 1]
  // Child `index` starts here; the pointer sits in the middle of the gap after it.
  const origin = start + preceding * available + index * gap
  const minA = minWallExtent(split.children[index], axis, gap), minB = minWallExtent(split.children[index + 1], axis, gap)
  const pairPx = pair * available
  if (minA + minB > pairPx) return { tree }
  let first = pointer - gap / 2 - origin
  let snap: GutterDrag['snap']
  if (options.snap !== false) {
    const candidates: { at: number; kind: 'ratio' | 'equal' }[] = [{ at: pairPx / 2, kind: 'equal' }]
    const ratio = row ? RATIO : 1 / RATIO
    if (isLeaf(split.children[index])) candidates.push({ at: cross * ratio, kind: 'ratio' })
    if (isLeaf(split.children[index + 1])) candidates.push({ at: pairPx - cross * ratio, kind: 'ratio' })
    let nearest: { at: number; kind: 'ratio' | 'equal' } | undefined
    for (const candidate of candidates) {
      if (candidate.at < minA || candidate.at > pairPx - minB) continue
      if (Math.abs(candidate.at - first) <= SNAP_PX && (!nearest || Math.abs(candidate.at - first) < Math.abs(nearest.at - first))) nearest = candidate
    }
    if (nearest) { first = nearest.at; snap = nearest.kind }
  }
  first = Math.max(minA, Math.min(pairPx - minB, first))
  const next = [...sizes]
  next[index] = first / available
  next[index + 1] = pair - next[index]
  return { tree: applyVisibleSizes(tree, view, split, next), ...(snap ? { snap } : {}) }
}

/** Gives every tile of one visible split the same share. */
export function equalizeWallSplit(tree: WallNode, view: WallView, split: WallSplit): WallNode {
  return applyVisibleSizes(tree, view, split, split.children.map(() => 1 / split.children.length))
}

/** Nudges a gutter by a fraction of its split, for keyboard resizing. */
export function nudgeWallGutter(tree: WallNode, view: WallView, gutter: WallGutter, pixels: number, gap = WALL_GAP): WallNode {
  const centre = (gutter.axis === 'row' ? gutter.rect.x + gutter.rect.width / 2 : gutter.rect.y + gutter.rect.height / 2) + pixels
  return dragWallGutter(tree, view, gutter, centre, { gap, snap: false }).tree
}

/** Where a dragged tile would land. Points in the gap or on the tile itself give nothing. */
export function wallDropAt(rooms: Map<number, WallRect>, width: number, height: number, x: number, y: number, source: number): WallDrop | undefined {
  if (x < 0 || y < 0 || x > width || y > height) return undefined
  const band: [WallEdge, number][] = [['left', x], ['right', width - x], ['top', y], ['bottom', height - y]]
  const outer = band.filter(([, distance]) => distance <= WALL_BAND).sort((a, b) => a[1] - b[1])[0]
  if (outer && rooms.size > 1) return { target: 'wall', edge: outer[0] }
  for (const [room, rect] of rooms) {
    if (x < rect.x || y < rect.y || x >= rect.x + rect.width || y >= rect.y + rect.height) continue
    if (room === source || rect.width <= 0 || rect.height <= 0) return undefined
    const u = (x - rect.x) / rect.width, v = (y - rect.y) / rect.height
    const nearest = ([['left', u], ['right', 1 - u], ['top', v], ['bottom', 1 - v]] as [WallEdge, number][]).sort((a, b) => a[1] - b[1])[0]
    return nearest[1] > CENTER_ZONE ? { target: room, edge: 'center' } : { target: room, edge: nearest[0] }
  }
  return undefined
}

export const sameWallTree = (a: WallNode | undefined, b: WallNode | undefined): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)
