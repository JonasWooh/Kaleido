import { MAX_CUSTOM_DANMAKU_LENGTH } from '../../shared/danmaku'

/**
 * How long one danmaku may be is the user's to say. The number the API reports for an account was 80 in every room
 * checked on 2026-12-02 for an account whose real limit is far lower, and the real one depends on the account's level,
 * so nothing here is detected. The basic limit every account has is the starting value; the last one typed in 独轮车
 * (每条字数) is kept, for the next room and for 预约弹幕.
 */
export const BASIC_DANMAKU_LENGTH = 20
const LENGTH_KEY = 'autoSendLength.v1'

export const validDanmakuLength = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= MAX_CUSTOM_DANMAKU_LENGTH

export function rememberedDanmakuLength(read: () => string | null = () => localStorage.getItem(LENGTH_KEY)): number {
  try {
    const saved = Number(read())
    return validDanmakuLength(saved) ? saved : BASIC_DANMAKU_LENGTH
  } catch { return BASIC_DANMAKU_LENGTH }
}

export function rememberDanmakuLength(value: number): void {
  if (validDanmakuLength(value)) try { localStorage.setItem(LENGTH_KEY, String(value)) } catch { /* optional */ }
}
