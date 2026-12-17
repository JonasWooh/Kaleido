/**
 * The monitor wall's own list of rooms, for this run of the app: the columns minus the ones taken off the wall, then the
 * rooms opened in the wall only. Taking a room off the wall or adding one there never touches the columns. Kept apart
 * from App so the rules can be tested on their own; App holds the state and calls these.
 */

interface Room { info: { roomId: number } }

/** What the wall shows, in order: the columns not taken off it (and not folding away), then the wall-only rooms. */
export function wallTiles<T extends Room>(columns: readonly T[], wallOnly: readonly T[], hidden: ReadonlySet<number>, leaving: ReadonlySet<number>): T[] {
  return [...columns.filter(room => !leaving.has(room.info.roomId) && !hidden.has(room.info.roomId)), ...wallOnly]
}

/** A column taken off the wall. The same set when it already was. */
export function hideOnWall(hidden: ReadonlySet<number>, roomId: number): ReadonlySet<number> {
  return hidden.has(roomId) ? hidden : new Set(hidden).add(roomId)
}

/** A column put back on the wall. The same set when it was not off it. */
export function showOnWall(hidden: ReadonlySet<number>, roomId: number): ReadonlySet<number> {
  if (!hidden.has(roomId)) return hidden
  const next = new Set(hidden)
  next.delete(roomId)
  return next
}

/** A closed column has no place on the wall to come back to. The same set when every one is still open. */
export function keepOpenHidden(hidden: ReadonlySet<number>, open: ReadonlySet<number>): ReadonlySet<number> {
  return [...hidden].every(id => open.has(id)) ? hidden : new Set([...hidden].filter(id => open.has(id)))
}

/**
 * Taking a room off the wall: a column stays as it is (only its tile goes); a room open in the wall only has nothing
 * else and is closed.
 */
export const wallRemoval = (roomId: number, wallOnly: ReadonlySet<number>): 'hide' | 'close' => wallOnly.has(roomId) ? 'close' : 'hide'

/**
 * Adding a room from the wall: a column (taken off it or not) only comes back; any other room is opened in the wall
 * only, and comes back under the number it really has.
 */
export const wallAddition = (roomId: number, columns: readonly number[]): 'show' | 'open' => columns.includes(roomId) ? 'show' : 'open'
