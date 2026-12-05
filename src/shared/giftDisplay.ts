import type { DisplayPreferences } from './community'
import type { ChatEvent, GiftEvent } from './types'

export const DEFAULT_GIFT_INLINE_GOLD = 1000
export type GiftInlineRules = Pick<DisplayPreferences, 'giftDisplayMode' | 'giftInlineMinGold'> & {
  /** This room shows no gifts from other viewers. Left out where gifts are stored, so that turning it off brings back the rows. */
  hideOthers?: boolean
}
type GiftDisplayRules = GiftInlineRules & Pick<DisplayPreferences, 'giftTicker' | 'giftTickerFree'>

export const isOwnGift = (gift: GiftEvent, selfUid: number): boolean => selfUid > 0 && gift.uid === selfUid

/** Use the value of this broadcast, including its quantity, just as the gift row does. */
function goesInline(gift: GiftEvent, selfUid: number, rules: GiftInlineRules): boolean {
  if (isOwnGift(gift, selfUid)) return true
  if (rules.hideOthers) return false
  const value = gift.coinType === 'gold' && Number.isFinite(gift.totalCoin) ? Math.max(0, gift.totalCoin) : 0
  return rules.giftDisplayMode === 'threshold' && value >= rules.giftInlineMinGold
}

export function giftPlacement(gift: GiftEvent, selfUid: number, rules: GiftDisplayRules): 'inline' | 'ticker' | 'hidden' {
  if (goesInline(gift, selfUid, rules)) return 'inline'
  return !rules.hideOthers && rules.giftTicker && (gift.coinType === 'gold' || rules.giftTickerFree) ? 'ticker' : 'hidden'
}

export function isGiftTimelineEvent(event: ChatEvent, selfUid: number, rules: GiftInlineRules): boolean {
  return event.kind !== 'superchat-delete' && (event.kind !== 'gift' || goesInline(event, selfUid, rules))
}

export function parseGiftThresholdYuan(input: string): number | undefined {
  const match = /^(\d*)(?:\.(\d{1,3}))?$/.exec(input.trim())
  if (!match || (!match[1] && !match[2])) return undefined
  const gold = Number((match[1] || '0') + (match[2] ?? '').padEnd(3, '0'))
  return Number.isSafeInteger(gold) ? gold : undefined
}

export function giftThresholdYuan(gold: number): string {
  const text = String(gold).padStart(4, '0')
  const fraction = text.slice(-3).replace(/0+$/, '')
  return fraction ? text.slice(0, -3) + '.' + fraction : text.slice(0, -3)
}
