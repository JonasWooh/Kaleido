import type { PaymentConfirmations } from './payments'

/** Gold seeds are integer thousandths of a yuan. Do not round a charge when displaying it. */
export function yuan(gold: number): string {
  return (gold / 1000).toLocaleString('zh-CN', { useGrouping: false, maximumFractionDigits: 3 })
}

export const formatGold = (gold: number): string => `${gold / 100} 电池（¥${yuan(gold)}）`

/** Parses a typed yuan amount (up to 3 decimals) into gold; undefined when it is not a plain amount. */
export function parseYuan(text: string): number | undefined {
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(text.trim())
  if (!match) return undefined
  const amount = Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'))
  return Number.isSafeInteger(amount) ? amount : undefined
}

export function amountMatches(text: string, gold: number): boolean {
  return parseYuan(text) === gold
}

export const HIGH_VALUE_GOLD = 100_000 // ¥100 per manually confirmed transaction.

/** Only an explicit opt-out permits a direct payment. An amount check always needs the review page. */
export function paymentChecks(settings: PaymentConfirmations | undefined, totalGold: number) {
  const requiresAmountInput = totalGold >= HIGH_VALUE_GOLD && settings?.highValue !== false
  return { requiresAmountInput, canPayDirectly: settings?.review === false && !requiresAmountInput }
}
