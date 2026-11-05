import type { FavoriteRoom } from './community'

export function normalizeFavorites(value: unknown): FavoriteRoom[] {
  if (!Array.isArray(value)) return []
  return [...new Map(value.filter(v => v && Number.isSafeInteger(v.roomId) && v.roomId > 0)
    .map(v => [v.roomId, { roomId: v.roomId as number, name: typeof v.name === 'string' ? v.name.trim().slice(0, 80) : '' }])).values()].slice(0, 100)
}
