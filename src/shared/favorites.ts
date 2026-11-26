import type { FavoriteRoom } from './community'

/** `dynamics` is written only when it is `false`, so favorites saved before it existed keep the same shape. */
export function normalizeFavorites(value: unknown): FavoriteRoom[] {
  if (!Array.isArray(value)) return []
  return [...new Map(value.filter(v => v && Number.isSafeInteger(v.roomId) && v.roomId > 0)
    .map(v => [v.roomId, { roomId: v.roomId as number, name: typeof v.name === 'string' ? v.name.trim().slice(0, 80) : '',
      ...(v.dynamics === false ? { dynamics: false as const } : {}) }])).values()].slice(0, 100)
}
