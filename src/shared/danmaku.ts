/** Minimum gap between two sends in the same room (text, +1 and stickers share it). */
export const DANMAKU_SEND_INTERVAL_MS = 1500

/** Bounds for an explicit local text-length override; the server still decides whether to accept a send. */
export const MAX_CUSTOM_DANMAKU_LENGTH = 100
export function customDanmakuLength(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_CUSTOM_DANMAKU_LENGTH) {
    throw new Error(`每条字数须为 1–${MAX_CUSTOM_DANMAKU_LENGTH} 的整数`)
  }
  return value
}
