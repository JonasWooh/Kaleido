import { DEFAULT_QN } from '../../shared/player'
import { STORAGE_KEYS } from '../../shared/storageKeys'

const SMALL_QN = 250 // 超清

/** Only an opening request. A move or sound change never reloads a playing room.
 * Importing playback settings can write the default to the legacy global key.
 * A per-room selection, even an explicit 原画, always wins over the suggestion. */
export function openingQuality(roomId: number, small: boolean, storage?: Pick<Storage, 'getItem'>): number {
  try {
    const store = storage ?? localStorage, key = STORAGE_KEYS.playerQuality
    const own = store.getItem(`${key}.${roomId}`)
    const qn = Number(own ?? store.getItem(key) ?? DEFAULT_QN)
    if (small && own === null && qn === DEFAULT_QN) return SMALL_QN
    return Number.isSafeInteger(qn) && qn > 0 ? qn : DEFAULT_QN
  } catch { return DEFAULT_QN }
}
