/** Minimum gap between two sends in the same room (text, +1 and stickers share it). */
export const DANMAKU_SEND_INTERVAL_MS = 1500

/**
 * The request reached B 站 but its answer was lost: the danmaku may or may not have gone out. Callers branch on the
 * class, never on the words. Over IPC a manual send reports it as `SendDanmakuResult.unconfirmed` instead
 * (`unconfirmedAsResult` in main/bili/danmaku.ts).
 */
export class UnconfirmedSendError extends Error {
  constructor() { super('弹幕可能已送达，请先核对再重试') }
}

/** Bounds for an explicit local text-length override; the server still decides whether to accept a send. */
export const MAX_CUSTOM_DANMAKU_LENGTH = 100
export function customDanmakuLength(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_CUSTOM_DANMAKU_LENGTH) {
    throw new Error(`每条字数须为 1–${MAX_CUSTOM_DANMAKU_LENGTH} 的整数`)
  }
  return value
}

// Keep the server id lossless, even when its decimal representation exceeds Number.MAX_SAFE_INTEGER.
export const danmakuId = (id: unknown): string | undefined =>
  typeof id === 'string' && /^[0-9a-zA-Z_-]{8,64}$/.test(id) ? `dm-${id}` : undefined
