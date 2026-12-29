import { byLiveStatus, type FavoriteRoom } from './community'

/** Shared by IPC and settings transfer, before either monitor changes any subscriptions. */
export function validFavorites(value: unknown): value is FavoriteRoom[] {
  return Array.isArray(value) && value.length <= 100 && value.every(v => v && Number.isSafeInteger(v.roomId) &&
    v.roomId > 0 && typeof v.name === 'string' && v.name.length <= 80 &&
    (v.position === undefined || (Number.isInteger(v.position) && v.position >= 0 && v.position < 100)) &&
    ['live', 'dynamics', 'appOnly', 'pinned'].every(key => v[key] === undefined || typeof v[key] === 'boolean'))
}

/** Write only exceptions. Old favorites keep their shape and follow both application settings. */
export function normalizeFavorites(value: unknown): FavoriteRoom[] {
  if (!Array.isArray(value)) return []
  const unique = [...new Map(value.filter(v => v && Number.isSafeInteger(v.roomId) && v.roomId > 0)
    .map(v => [v.roomId, { roomId: v.roomId as number, name: typeof v.name === 'string' ? v.name.trim().slice(0, 80) : '',
      ...(v.pinned === true ? { pinned: true } : {}),
      ...(Number.isInteger(v.position) && v.position >= 0 && v.position < 100 ? { position: Number(v.position) } : {}),
      ...(v.dynamics === false ? { dynamics: false } : {}),
      ...(v.live === false ? { live: false } : {}),
      ...(v.appOnly === true ? { appOnly: true } : {}) }])).values()].slice(0, 100)
  const manual = unique.some(f => f.position !== undefined)
  if (manual) unique.sort((a, b) => (a.position ?? 100) - (b.position ?? 100))
  return saveOrder(unique, manual)
}

/** Incoming ranks refer to a single list. Write fresh consecutive ones after a merge, removal or move. */
export function saveOrder(rooms: readonly FavoriteRoom[], manual: boolean): FavoriteRoom[] {
  const ordered = [...rooms.filter(f => f.pinned), ...rooms.filter(f => !f.pinned)]
  return ordered.map(({ position: _old, ...item }, position) => manual ? { ...item, position } : item)
}

/** Stored order is stable within each group. Only unpinned favorites in the default order follow live changes. */
export function showFavorites<T extends { roomId: number; liveStatus?: number }>(rows: readonly T[], favorites: readonly FavoriteRoom[]): T[] {
  if (favorites.some(f => f.position !== undefined)) return [...rows]
  const pins = new Set(favorites.filter(f => f.pinned).map(f => f.roomId))
  return [...rows.filter(r => pins.has(r.roomId)), ...byLiveStatus(rows.filter(r => !pins.has(r.roomId)))]
}

/** Moving never changes a pin. Use the order on screen, even on the first move out of live-first mode. */
export function moveFavorite<T extends FavoriteRoom>(rows: T[], from: number, to: number): T[] {
  if (!rows[from] || !Number.isInteger(to)) return rows
  const pins = rows.filter(row => row.pinned).length
  const target = rows[from].pinned ? Math.max(0, Math.min(pins - 1, to)) : Math.min(rows.length - 1, Math.max(pins, to))
  if (from === target) return rows
  const order = rows.slice()
  order.splice(target, 0, ...order.splice(from, 1))
  return order
}
