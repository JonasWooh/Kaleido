import type { FavoriteRoom } from './community'

/** Shared by IPC and settings transfer, before either monitor changes any subscriptions. */
export function validFavorites(value: unknown): value is FavoriteRoom[] {
  return Array.isArray(value) && value.length <= 100 && value.every(v => v && Number.isSafeInteger(v.roomId) &&
    v.roomId > 0 && typeof v.name === 'string' && v.name.length <= 80 &&
    ['live', 'dynamics', 'appOnly'].every(key => v[key] === undefined || typeof v[key] === 'boolean'))
}

/** Write only exceptions. Old favorites keep their shape and follow both application settings. */
export function normalizeFavorites(value: unknown): FavoriteRoom[] {
  if (!Array.isArray(value)) return []
  return [...new Map(value.filter(v => v && Number.isSafeInteger(v.roomId) && v.roomId > 0)
    .map(v => [v.roomId, { roomId: v.roomId as number, name: typeof v.name === 'string' ? v.name.trim().slice(0, 80) : '',
      ...(v.dynamics === false ? { dynamics: false } : {}),
      ...(v.live === false ? { live: false } : {}),
      ...(v.appOnly === true ? { appOnly: true } : {}) }])).values()].slice(0, 100)
}
