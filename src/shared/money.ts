/** Gold seeds are integer thousandths of a yuan. Do not round a charge when displaying it. */
export function yuan(gold: number): string {
  return (gold / 1000).toLocaleString('zh-CN', { useGrouping: false, maximumFractionDigits: 3 })
}

export function amountMatches(text: string, gold: number): boolean {
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(text.trim())
  if (!match) return false
  const amount = Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'))
  return Number.isSafeInteger(amount) && amount === gold
}

export const HIGH_VALUE_GOLD = 100_000 // ¥100 per manually confirmed transaction.
