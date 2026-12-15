import type { SuperChatTier } from './types'

export function sameSuperChatTier(a?: SuperChatTier, b?: SuperChatTier): boolean {
  return !!a && !!b && a.id === b.id && a.price === b.price && a.level === b.level &&
    a.seconds === b.seconds && a.maxLength === b.maxLength
}

export const isDailySuperChatTier = (tier: SuperChatTier): boolean => tier.price === 2 || /每天|每日|daily/i.test(`${tier.eligibility?.badge ?? ''} ${tier.eligibility?.description ?? ''}`)

/** An absent daily-tier permission is unknown, never proof that today's quota is available. */
export function superChatBlockedReason(tier: SuperChatTier): string | undefined {
  if (tier.eligibility?.status === 'unavailable') return tier.eligibility.reason || '该 SC 档位当前不可购买'
  if (tier.eligibility?.status === 'unknown' || (isDailySuperChatTier(tier) && tier.eligibility?.status !== 'available')) {
    return '暂无法确认该档位资格，请刷新后再试'
  }
}

export function superChatEligibilityLabel(tier: SuperChatTier): string {
  if (tier.eligibility?.status === 'available') return '当前可用'
  if (tier.eligibility?.status === 'unavailable') return '当前不可用'
  return '资格待确认'
}

/**
 * What the SC page says, and what a payment or a reservation is refused with, in a room that has not opened 醒目留言.
 * A plain answer about the room: the page shows it without red, and IPC does not print it as a failed request.
 */
export const SUPER_CHAT_CLOSED = '这个直播间没有开通醒目留言 SC'
/** The official SC page's own ceiling for an amount typed in by hand: 1,000,000 电池 (¥100,000). */
export const SC_CUSTOM_MAX_BATTERIES = 1_000_000

/**
 * An SC amount typed in by hand, in 电池, the way the official page sends one: the price is what was typed (100 gold a
 * 电池), and the tier it is sent as (its id, level, length limit and display time) is the dearest one that costs no more.
 * Only multiples of ten batteries are supported.
 */
export function customSuperChat(tiers: readonly SuperChatTier[], batteries: unknown): { tier: SuperChatTier; totalGold: number } | { error: string } {
  if (typeof batteries !== 'number' || !Number.isSafeInteger(batteries) || batteries <= 0) return { error: '请输入电池数量（整数）' }
  if (!tiers.length) return { error: '当前没有可用的 SC 档位' }
  const lowest = tiers.reduce((low, tier) => tier.price < low.price ? tier : low)
  if (batteries < lowest.price * 10) return { error: `最少 ${lowest.price * 10} 电池` }
  if (batteries > SC_CUSTOM_MAX_BATTERIES) return { error: `单次最多 ${SC_CUSTOM_MAX_BATTERIES / 10_000} 万电池` }
  if (batteries % 10 !== 0) return { error: '请输入整十的电池数量' }
  const tier = tiers.filter(item => item.price * 10 <= batteries).reduce((high, item) => item.price > high.price ? item : high, lowest)
  const blocked = superChatBlockedReason(tier)
  if (blocked) return { error: `该金额对应 ¥${tier.price} 档位（${blocked}）` }
  return { tier, totalGold: batteries * 100 }
}
