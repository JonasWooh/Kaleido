/** Which of the monitor wall's live tiles get a picture under the playback limit (MonitorWall.tsx). */

export interface WallAdmissionTile {
  roomId: number
  /** Broadcasting now: only these start by themselves. */
  live: boolean
  /** Still connecting again (a wall-only room parked while the wall was not in use): it cannot play yet. */
  waiting?: boolean
}

export interface WallAdmissionInput {
  /** The wall's tiles in the order they are read on screen. */
  tiles: readonly WallAdmissionTile[]
  /** Every picture the main process has, wherever it is shown (a column, the picture window, the overlay). */
  sessions: readonly { roomId: number; playing: boolean }[]
  limit: number | null
}

/**
 * A tile whose room already has a picture keeps it, playing or paused: a paused one keeps its own 播放 button. Only
 * the pictures that play take a slot, so pausing one gives its slot to the first live tile still waiting, in the order
 * the tiles are read on screen. (Until 2026-12-17 a paused tile took its slot back on the next render, and the tile
 * that said 「请先暂停其他画面」 stayed empty however many were paused.)
 */
export function wallAdmission({ tiles, sessions, limit }: WallAdmissionInput): Set<number> {
  const admitted = new Set<number>()
  let playing = 0
  for (const session of sessions) {
    admitted.add(session.roomId)
    if (session.playing) playing++
  }
  let free = limit === null ? Number.POSITIVE_INFINITY : Math.max(0, limit - playing)
  for (const tile of tiles) {
    if (free <= 0) break
    if (!tile.live || tile.waiting || admitted.has(tile.roomId)) continue
    admitted.add(tile.roomId)
    free--
  }
  return admitted
}

/**
 * Tile ids in reading order: top to bottom, then left to right. A row is the tiles whose tops round to the same pixel,
 * so rounding in a free arrangement does not split it (and the comparison stays consistent, which a tolerance would
 * not). Tiles not laid out yet come last, in their given order.
 */
export function readingOrder(ids: readonly number[], rect: (roomId: number) => { x: number; y: number } | undefined): number[] {
  const at = ids.map((roomId, index) => {
    const place = rect(roomId)
    return { roomId, index, row: place ? Math.round(place.y) : Number.POSITIVE_INFINITY, x: place?.x ?? 0 }
  })
  return at.sort((a, b) => (a.row === b.row ? 0 : a.row - b.row) || a.x - b.x || a.index - b.index).map(item => item.roomId)
}
