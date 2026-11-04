import type { SuperChatTier } from './types'

export const isDailySuperChatTier = (tier: SuperChatTier): boolean => tier.price === 2 || /每天|每日|daily/i.test(`${tier.eligibility?.badge ?? ''} ${tier.eligibility?.description ?? ''}`)

/** An absent daily-tier permission is unknown, never proof that today's quota is available. */
export function superChatBlockedReason(tier: SuperChatTier): string | undefined {
  if (tier.eligibility?.status === 'unavailable') return tier.eligibility.reason || '该 SC 档位当前不可购买'
  if (tier.eligibility?.status === 'unknown' || (isDailySuperChatTier(tier) && tier.eligibility?.status !== 'available')) {
    return '暂无法确认该 SC 档位的购买资格，请刷新后再试'
  }
}

export function superChatEligibilityLabel(tier: SuperChatTier): string {
  if (tier.eligibility?.status === 'available') return '当前可用'
  if (tier.eligibility?.status === 'unavailable') return '当前不可用'
  return '资格待确认'
}
