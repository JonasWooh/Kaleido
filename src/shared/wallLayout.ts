/** `free` is laid out by wallTiles.ts; wallLayout() treats it like the grid. */
export type WallLayoutKind = 'grid' | 'spotlight' | 'free'

export interface WallRect {
  x: number
  y: number
  width: number
  height: number
}

export interface WallLayoutInput {
  count: number
  width: number
  height: number
  gap?: number
  aspect?: number
  kind: WallLayoutKind
}

interface FloatRect {
  x: number
  y: number
  width: number
  height: number
}

interface SpotlightCandidate {
  rects: FloatRect[]
  mainArea: number
}

const DEFAULT_GAP = 3
const DEFAULT_ASPECT = 16 / 9
const MIN_SIDE_WIDTH = 160

function fitTile(x: number, y: number, width: number, height: number, aspect: number): FloatRect {
  const tileWidth = Math.max(0, Math.min(width, height * aspect))
  const tileHeight = tileWidth / aspect
  return {
    x: x + (width - tileWidth) / 2,
    y: y + (height - tileHeight) / 2,
    width: tileWidth,
    height: tileHeight,
  }
}

function roundRect(rect: FloatRect, containerWidth: number, containerHeight: number, aspect: number): WallRect {
  const left = Math.round(rect.x)
  const top = Math.round(rect.y)
  const roundedWidth = Math.round(rect.x + rect.width) - left
  const roundedHeight = Math.round(rect.y + rect.height) - top
  const maxWidth = Math.max(0, containerWidth - left)
  const maxHeight = Math.max(0, containerHeight - top)
  const minWidth = Math.max(0, roundedWidth - 2)
  const maxCandidateWidth = Math.min(maxWidth, roundedWidth + 2)
  const minHeight = Math.max(0, roundedHeight - 2)
  const maxCandidateHeight = Math.min(maxHeight, roundedHeight + 2)
  let best: { width: number; height: number; distance: number } | null = null

  for (let width = minWidth; width <= maxCandidateWidth; width += 1) {
    for (let height = minHeight; height <= maxCandidateHeight; height += 1) {
      if (Math.abs(width - height * aspect) > 1) continue
      const distance = Math.abs(width - rect.width) + Math.abs(height - rect.height)
      if (best === null || distance < best.distance || (distance === best.distance && width * height > best.width * best.height)) {
        best = { width, height, distance }
      }
    }
  }

  return { x: left, y: top, width: best?.width ?? 0, height: best?.height ?? 0 }
}

function gridLayout(count: number, width: number, height: number, gap: number, aspect: number): FloatRect[] {
  let bestColumns = 1
  let bestTileWidth = 0
  let bestTileHeight = 0
  let bestArea = -1
  let bestRows = count

  for (let columns = 1; columns <= count; columns += 1) {
    const rows = Math.ceil(count / columns)
    const availableWidth = Math.max(0, width - gap * (columns - 1))
    const availableHeight = Math.max(0, height - gap * (rows - 1))
    const maxTileWidth = Math.min(availableWidth / columns, aspect * availableHeight / rows)
    const maxTileHeight = maxTileWidth / aspect
    let tileWidth = Math.floor(maxTileWidth)
    let tileHeight = Math.round(tileWidth / aspect)

    while (tileWidth > 0 && (tileHeight > maxTileHeight || Math.abs(tileWidth - tileHeight * aspect) > 1)) {
      tileWidth -= 1
      tileHeight = Math.round(tileWidth / aspect)
    }

    const area = tileWidth * tileHeight
    if (area > bestArea) {
      bestColumns = columns
      bestTileWidth = tileWidth
      bestTileHeight = tileHeight
      bestArea = area
      bestRows = rows
    }
  }

  const tileWidth = bestTileWidth
  const tileHeight = bestTileHeight
  const totalHeight = bestRows * tileHeight + gap * (bestRows - 1)
  const top = Math.round((height - totalHeight) / 2)
  const rects: FloatRect[] = []

  for (let index = 0; index < count; index += 1) {
    const row = Math.floor(index / bestColumns)
    const rowStart = row * bestColumns
    const tilesInRow = Math.min(bestColumns, count - rowStart)
    const totalRowWidth = tilesInRow * tileWidth + gap * (tilesInRow - 1)
    const left = Math.round((width - totalRowWidth) / 2)
    rects.push({
      x: left + (index - rowStart) * (tileWidth + gap),
      y: top + row * (tileHeight + gap),
      width: tileWidth,
      height: tileHeight,
    })
  }

  return rects
}

function rightSpotlight(count: number, width: number, height: number, gap: number, aspect: number, columns: number): SpotlightCandidate | null {
  const sideCount = count - 1
  const rows = Math.ceil(sideCount / columns)
  const sideHeight = Math.max(0, (height - gap * (rows - 1)) / rows)
  const sideWidth = sideHeight * aspect
  const sideRegionWidth = columns * sideWidth + gap * (columns - 1)
  const mainRegionWidth = width - sideRegionWidth - gap

  if (sideWidth < MIN_SIDE_WIDTH || mainRegionWidth <= 0) return null

  const main = fitTile(0, 0, mainRegionWidth, height, aspect)
  const sideArea = sideWidth * sideHeight
  const mainArea = main.width * main.height
  if (mainArea < sideArea || mainArea <= 0) return null

  const contentWidth = main.width + gap + sideRegionWidth
  const contentLeft = (width - contentWidth) / 2
  const sideLeft = contentLeft + main.width + gap
  const rects: FloatRect[] = [{ ...main, x: contentLeft, y: (height - main.height) / 2 }]

  for (let column = 0; column < columns; column += 1) {
    const firstIndex = column * rows
    const tilesInColumn = Math.min(rows, sideCount - firstIndex)
    if (tilesInColumn <= 0) continue
    const columnHeight = tilesInColumn * sideHeight + gap * (tilesInColumn - 1)
    const top = (height - columnHeight) / 2

    for (let row = 0; row < tilesInColumn; row += 1) {
      rects.push({
        x: sideLeft + column * (sideWidth + gap),
        y: top + row * (sideHeight + gap),
        width: sideWidth,
        height: sideHeight,
      })
    }
  }

  return { rects, mainArea }
}

function bottomSpotlight(count: number, width: number, height: number, gap: number, aspect: number, rows: number): SpotlightCandidate | null {
  const sideCount = count - 1
  const columns = Math.ceil(sideCount / rows)
  const sideWidth = Math.max(0, (width - gap * (columns - 1)) / columns)
  const sideHeight = sideWidth / aspect
  const sideRegionHeight = rows * sideHeight + gap * (rows - 1)
  const mainRegionHeight = height - sideRegionHeight - gap

  if (sideWidth < MIN_SIDE_WIDTH || mainRegionHeight <= 0) return null

  const main = fitTile(0, 0, width, mainRegionHeight, aspect)
  const sideArea = sideWidth * sideHeight
  const mainArea = main.width * main.height
  if (mainArea < sideArea || mainArea <= 0) return null

  const sideTop = mainRegionHeight + gap
  const rects: FloatRect[] = [main]

  for (let row = 0; row < rows; row += 1) {
    const firstIndex = row * columns
    const tilesInRow = Math.min(columns, sideCount - firstIndex)
    if (tilesInRow <= 0) continue
    const rowWidth = tilesInRow * sideWidth + gap * (tilesInRow - 1)
    const left = (width - rowWidth) / 2

    for (let column = 0; column < tilesInRow; column += 1) {
      rects.push({
        x: left + column * (sideWidth + gap),
        y: sideTop + row * (sideHeight + gap),
        width: sideWidth,
        height: sideHeight,
      })
    }
  }

  return { rects, mainArea }
}

function spotlightLayout(count: number, width: number, height: number, gap: number, aspect: number): FloatRect[] | null {
  if (count <= 1) return null

  const candidates = [
    rightSpotlight(count, width, height, gap, aspect, 1),
    rightSpotlight(count, width, height, gap, aspect, 2),
    bottomSpotlight(count, width, height, gap, aspect, 1),
    bottomSpotlight(count, width, height, gap, aspect, 2),
  ].filter((candidate): candidate is SpotlightCandidate => candidate !== null)

  return candidates.reduce<SpotlightCandidate | null>((best, candidate) =>
    best === null || candidate.mainArea > best.mainArea ? candidate : best, null)?.rects ?? null
}

/** 一大多小 can end up with equal slots, including two rooms side by side.
 * Only a tile that is already laid out and smaller than the main picture qualifies. */
export function isSmallWallTile(kind: WallLayoutKind, rects: readonly WallRect[], index: number): boolean {
  const main = rects[0], tile = rects[index]
  return kind === 'spotlight' && index > 0 && !!main && !!tile && tile.width > 0 && tile.height > 0 &&
    tile.width < main.width && tile.height < main.height
}

/** Returns integer, non-overlapping 16:9 rectangles in display order. */
export function wallLayout(input: WallLayoutInput): WallRect[] {
  if (!Number.isSafeInteger(input.count) || input.count <= 0) return []

  const width = Number.isFinite(input.width) ? Math.max(0, Math.floor(input.width)) : 0
  const height = Number.isFinite(input.height) ? Math.max(0, Math.floor(input.height)) : 0
  const aspect = Number.isFinite(input.aspect) && (input.aspect ?? 0) > 0 ? input.aspect! : DEFAULT_ASPECT
  const requestedGap = Number.isFinite(input.gap) ? Math.max(0, input.gap!) : DEFAULT_GAP
  const dimensionGapLimit = Math.min(width, height) / Math.max(1, input.count - 1)
  const gap = Math.floor(Math.min(requestedGap, dimensionGapLimit))

  const spotlight = input.kind === 'spotlight' ? spotlightLayout(input.count, width, height, gap, aspect) : null
  const rects = spotlight ?? gridLayout(input.count, width, height, gap, aspect)
  return rects.map(rect => roundRect(rect, width, height, aspect))
}

/**
 * The wall's own order for 等分宫格 and 一大多小. Rooms in `order` come first in that order; any other room follows in
 * the order it was given (the room columns' order), so a new room joins at the end and a closed one simply drops out.
 */
export function orderWallRooms(roomIds: readonly number[], order: readonly number[] | undefined): number[] {
  if (!order?.length) return [...roomIds]
  const open = new Set(roomIds), placed = new Set<number>()
  const result = order.filter(id => open.has(id) && !placed.has(id) && placed.add(id))
  for (const id of roomIds) if (!placed.has(id)) result.push(id)
  return result
}

/** Two rooms trade places; everything else keeps its position. */
export function swapWallOrder(ordered: readonly number[], a: number, b: number): number[] {
  const from = ordered.indexOf(a), to = ordered.indexOf(b)
  if (from < 0 || to < 0 || from === to) return [...ordered]
  const next = [...ordered]
  next[from] = b
  next[to] = a
  return next
}

/** At most 64 distinct positive room ids; anything else reads as no saved order. */
export function parseWallOrder(value: unknown): number[] | undefined {
  if (!Array.isArray(value) || value.length > 64) return undefined
  const ids = value.filter((id): id is number => Number.isSafeInteger(id) && id > 0)
  return ids.length === value.length && new Set(ids).size === ids.length && ids.length ? ids : undefined
}
