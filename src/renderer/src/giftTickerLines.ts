import type { GiftEvent } from '@shared/types'

export type GiftPriceTier = 'neutral' | 'cyan' | 'purple' | 'gold' | 'rose'

/** Unit broadcast value, not combo spend: 1000 金瓜子 = ¥1. Unknown/free values stay neutral. */
export function giftPriceTier(gift: Pick<GiftEvent, 'coinType' | 'totalCoin' | 'num'>): GiftPriceTier {
  if (gift.coinType !== 'gold' || !Number.isFinite(gift.totalCoin) || gift.totalCoin <= 0 || !Number.isFinite(gift.num) || gift.num <= 0) return 'neutral'
  const unitGold = gift.totalCoin / gift.num
  return unitGold >= 1_000_000 ? 'rose' : unitGold >= 100_000 ? 'gold' : unitGold >= 10_000 ? 'purple' : 'cyan'
}

export interface TickerLine {
  key: string
  /** Sends of one combo update the same line. */
  combo: string
  name: string
  gift: string
  num: number
  priceTier: GiftPriceTier
  expiresAt: number
  leaving?: boolean
}

/** The hint may cover about 1.3 danmaku rows, so only this many lines ever exist; the third is cut by the mask. */
export const MAX_TICKER_LINES = 3
/** Lines arriving faster than this wait their turn, so a burst pushes visibly instead of flickering. */
export const TICKER_PUSH_MS = 350
/** Excess gifts in a burst are dropped: this is a glance, not a log. */
export const MAX_TICKER_WAITING = 4
export const TICKER_FADE_MS = 220

export const comboKey = (gift: GiftEvent): string =>
  gift.comboId || `${gift.uid > 0 ? `u${gift.uid}` : `n${gift.uname}`}:${gift.giftId ?? gift.giftName}`

export function tickerLine(gift: GiftEvent, now: number, seconds: number): TickerLine {
  return { key: gift.id, combo: comboKey(gift), name: gift.uname.trim() || '匿名观众', gift: gift.giftName, num: gift.num, priceTier: giftPriceTier(gift), expiresAt: now + seconds * 1000 }
}

/** Adds to a matching visible line, returning the same array when the gift belongs to no line. */
export function mergeIntoLines(lines: readonly TickerLine[], gift: GiftEvent, now: number, seconds: number): readonly TickerLine[] {
  const combo = comboKey(gift)
  if (!lines.some(line => line.combo === combo && !line.leaving)) return lines
  return lines.map(line => line.combo === combo && !line.leaving ? { ...line, num: line.num + gift.num, expiresAt: now + seconds * 1000 } : line)
}

/** Queues a gift for its turn: a repeat of a waiting combo adds up, and the newest gifts win when the queue is full. */
export function enqueue(waiting: readonly TickerLine[], line: TickerLine): TickerLine[] {
  const at = waiting.findIndex(item => item.combo === line.combo)
  if (at >= 0) return waiting.map((item, i) => i === at ? { ...item, num: item.num + line.num, expiresAt: line.expiresAt } : item)
  return [...waiting, line].slice(-MAX_TICKER_WAITING)
}

/** Newest first; the oldest line gives way when a new one arrives and all are in use. */
export const pushLine = (lines: readonly TickerLine[], line: TickerLine): TickerLine[] => [line, ...lines].slice(0, MAX_TICKER_LINES)

/** Marks expired lines as fading, then removes them after the fade. */
export function ageLines(lines: readonly TickerLine[], now: number): readonly TickerLine[] {
  let changed = false
  const next = lines.flatMap(line => {
    if (now >= line.expiresAt + TICKER_FADE_MS) { changed = true; return [] }
    if (now >= line.expiresAt && !line.leaving) { changed = true; return [{ ...line, leaving: true }] }
    return [line]
  })
  return changed ? next : lines
}

export function nextAgeAt(lines: readonly TickerLine[]): number | undefined {
  const times = lines.map(line => line.leaving ? line.expiresAt + TICKER_FADE_MS : line.expiresAt)
  return times.length ? Math.min(...times) : undefined
}
