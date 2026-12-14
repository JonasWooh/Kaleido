/**
 * The payment lock: gifts, SC and reserved SC stay off for an account until its user switches them on in this app
 * and accepts the risk. Kept per Bilibili account in `payment-consent.json`, apart from the settings, so the settings
 * transfer, a settings import or an ordinary settings save can never switch payments on.
 */

/** Accounts remembered; enabling one more forgets the one enabled longest ago, which locks it again. */
export const MAX_PAYMENT_ACCOUNTS = 50

/** The words agreed with the user on 2026-11-29 and reworded by the user on 2026-12-12. Change them only together with the user. */
export const PAYMENT_UNLOCK = {
  title: '启用付款功能？',
  intro: '启用后可在客户端内赠送礼物、发送和预约 SC：',
  points: [
    '付款直接扣除 B 站电池余额，无需输入支付密码。',
    '本客户端非 B 站官方软件，用它付款可能违反 B 站用户协议，相关账号或资金风险需自行承担。',
    '每笔付款仍需二次确认；网络中断时可能显示「待核实」，请以 B 站账单为准。',
    '随时可在「设置 → 弹幕与礼物」中关闭。',
  ],
  agree: '我已了解上述风险，愿意自行承担',
  confirm: '启用付款功能',
} as const

/** What the main process says when a payment meets the lock. */
export const PAYMENTS_LOCKED = '当前账号未启用付款功能，请点送礼或 SC 按钮确认开启'
export const PAYMENTS_LOCKED_RESERVATION = '付款功能已关闭，预约 SC 已取消'

const UID = /^[1-9]\d{0,15}$/

export const validPaymentUid = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/** The stored file: `{ version: 1, accounts: { "<uid>": <enabled at, ms> } }`. Anything else counts as no account. */
export function parsePaymentAccounts(value: unknown): Map<number, number> {
  const accounts = new Map<number, number>()
  if (!value || typeof value !== 'object' || (value as { version?: unknown }).version !== 1) return accounts
  const stored = (value as { accounts?: unknown }).accounts
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return accounts
  for (const [key, at] of Object.entries(stored)) {
    if (!UID.test(key) || !Number.isSafeInteger(Number(key)) || typeof at !== 'number' || !Number.isSafeInteger(at) || at <= 0) continue
    accounts.set(Number(key), at)
  }
  // Newest last, so a file with too many entries keeps the most recent ones.
  return new Map([...accounts].sort((a, b) => a[1] - b[1]).slice(-MAX_PAYMENT_ACCOUNTS))
}

export const serializePaymentAccounts = (accounts: ReadonlyMap<number, number>): string =>
  JSON.stringify({ version: 1, accounts: Object.fromEntries([...accounts].map(([uid, at]) => [String(uid), at])) }, null, 2)
