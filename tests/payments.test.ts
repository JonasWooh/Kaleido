import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PaymentConsentStore } from '../src/main/payment-consent'
import { MAX_PAYMENT_ACCOUNTS, PAYMENT_UNLOCK, parsePaymentAccounts } from '../src/shared/payments'
import { settingsPatch } from '../src/shared/preferences'
import { SettingsStore } from '../src/main/settings'

const file = () => join(mkdtempSync(join(tmpdir(), 'payments-')), 'payment-consent.json')
/** Lets queued writes start: each one waits for the previous one through a few promise steps. */
const until = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !check(); i++) await Promise.resolve()
  expect(check()).toBe(true)
}

describe('payment consent store', () => {
  test('a new install, a missing or a damaged file: every account is locked', async () => {
    const path = file()
    const store = new PaymentConsentStore(path)
    await store.load()
    expect(store.allowed(123)).toBe(false)
    writeFileSync(path, '{not json')
    await store.load()
    expect(store.allowed(123)).toBe(false)
    writeFileSync(path, JSON.stringify({ version: 2, accounts: { 123: 1 } }))
    await store.load()
    expect(store.allowed(123)).toBe(false)
  })

  test('switching on is remembered per account across restarts; switching off forgets it', async () => {
    const path = file()
    const store = new PaymentConsentStore(path, () => 5000)
    await store.load()
    expect(await store.set(123, true)).toBe(5000)
    expect(store.allowed(123)).toBe(true)
    expect(store.allowed(456)).toBe(false)
    const restarted = new PaymentConsentStore(path)
    await restarted.load()
    expect(restarted.enabledAt(123)).toBe(5000)
    expect(restarted.allowed(456)).toBe(false)
    expect(await restarted.set(123, false)).toBeNull()
    const again = new PaymentConsentStore(path)
    await again.load()
    expect(again.allowed(123)).toBe(false)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, accounts: {} })
  })

  test('switching off takes effect before the file is written; switching on only after', async () => {
    let release!: () => void
    const writes: string[] = []
    const store = new PaymentConsentStore('x', () => 1, async (_file, text) => { writes.push(text); await new Promise<void>(resolve => { release = resolve }) })
    const on = store.set(123, true)
    await until(() => writes.length === 1)
    expect(store.allowed(123)).toBe(false) // not yet saved
    release(); await on
    expect(store.allowed(123)).toBe(true)
    const off = store.set(123, false)
    expect(store.allowed(123)).toBe(false) // at once
    await until(() => writes.length === 2); release(); await off
    expect(store.allowed(123)).toBe(false)
  })

  test('an "on" still being written when the account is switched off does not land', async () => {
    let release!: () => void
    const writes: string[] = []
    const store = new PaymentConsentStore('x', () => 1, async (_file, text) => { writes.push(text); await new Promise<void>(resolve => { release = resolve }) })
    const on = store.set(123, true)
    await until(() => writes.length === 1)
    const off = store.set(123, false)
    release(); expect(await on).toBeNull()
    await until(() => writes.length === 2); release(); await off
    expect(store.allowed(123)).toBe(false)
    expect(JSON.parse(writes.at(-1)!).accounts).toEqual({})
  })

  test('switching off cancels a queued unlock and allows a later, fresh unlock', async () => {
    let release!: () => void
    const writes: string[] = []
    const gate = new Promise<void>(resolve => { release = resolve })
    const store = new PaymentConsentStore('x', () => 10, async (_file, text) => {
      writes.push(text)
      if (writes.length === 1) await gate
    })
    const first = store.set(1, true)
    await until(() => writes.length === 1)
    const queued = store.set(2, true)
    const off = store.set(2, false)
    expect(store.allowed(2)).toBe(false)
    release()
    expect(await queued).toBeNull()
    expect(await off).toBeNull()
    expect(await first).toBe(10)
    expect(store.allowed(2)).toBe(false)
    expect(parsePaymentAccounts(JSON.parse(writes.at(-1)!))).toEqual(new Map([[1, 10]]))
    expect(await store.set(2, true)).toBe(10)
    expect(parsePaymentAccounts(JSON.parse(writes.at(-1)!))).toEqual(new Map([[1, 10], [2, 10]]))
  })

  test('a failed save leaves "on" locked, and "off" locked for this run with a warning', async () => {
    let fail = true
    const store = new PaymentConsentStore('x', () => 1, async () => { if (fail) throw new Error('磁盘已满') })
    await expect(store.set(123, true)).rejects.toThrow('磁盘已满')
    expect(store.allowed(123)).toBe(false)
    fail = false; await store.set(123, true); fail = true
    await expect(store.set(123, false)).rejects.toThrow('本次运行中关闭')
    expect(store.allowed(123)).toBe(false)
  })

  test('only real accounts and switches are accepted; the oldest of too many accounts is locked again', async () => {
    let now = 1
    const store = new PaymentConsentStore('x', () => now++, async () => {})
    for (const [uid, on] of [[0, true], [-1, true], [1.5, true], ['123', true], [123, 'yes']] as const) await expect(store.set(uid, on)).rejects.toThrow('无效')
    for (let uid = 1; uid <= MAX_PAYMENT_ACCOUNTS + 1; uid++) await store.set(uid, true)
    expect(store.allowed(1)).toBe(false)
    expect(store.allowed(2)).toBe(true)
    expect(store.allowed(MAX_PAYMENT_ACCOUNTS + 1)).toBe(true)
    expect(parsePaymentAccounts({ version: 1, accounts: { '0': 1, '01': 1, abc: 1, 5: -1, 6: 1.5, 7: 'x', 8: 9 } })).toEqual(new Map([[8, 9]]))
  })
})

describe('nothing else can switch payments on', () => {
  test('settings saves and imports carry no payment field', async () => {
    const settings = new SettingsStore(join(mkdtempSync(join(tmpdir(), 'settings-')), 'settings.json'))
    await expect(settings.update({ payments: { 123: 1 } } as never)).rejects.toThrow('无效的设置')
    expect(Object.keys(settingsPatch({ saveDanmaku: true, payments: true, paymentAccounts: { 123: 1 } }))).toEqual(['saveDanmaku'])
  })

  test('the confirmation keeps the words agreed with the user', () => {
    expect(PAYMENT_UNLOCK).toEqual({
      title: '您确定要启用该功能吗？',
      intro: '启用后可以在本软件内赠送礼物、发送 SC 和预约 SC：',
      points: [
        '付款直接扣除 B 站账号的电池余额，B 站不会再要求输入密码。',
        '这不是 B 站官方客户端，用它付款可能不符合 B 站用户协议，由此带来的账号或资金影响需要自行承担。',
        '每笔付款仍会显示金额和余额并需要确认。网络中断时可能出现「待核实」，请以 B 站账单为准。',
        '随时可以在 设置 → 弹幕与礼物 中关闭。',
      ],
      agree: '我已了解上述风险，愿意自行承担',
      confirm: '启用付款功能',
    })
  })
})
