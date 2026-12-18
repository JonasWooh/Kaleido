import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PaymentConsentStore } from '../src/main/payment-consent'
import { CountdownVisibility } from '../src/main/countdown-visibility'
import { MAX_PAYMENT_ACCOUNTS, PAYMENT_UNLOCK, PAYMENTS_LOCKED, parsePaymentAccounts } from '../src/shared/payments'
import { settingsPatch } from '../src/shared/preferences'
import { SettingsStore } from '../src/main/settings'

const file = () => join(mkdtempSync(join(tmpdir(), 'payments-')), 'payment-consent.json')
/** Lets queued writes start: each one waits for the previous one through a few promise steps. */
const until = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !check(); i++) await Promise.resolve()
  expect(check()).toBe(true)
}

test('only a continuous, current countdown can authorise its own reservation', () => {
  const view = new CountdownVisibility()
  const fire = 20_000
  expect(view.visible('A', fire, fire)).toBe(false)
  for (let t = 10_500; t <= fire; t += 500) view.report(t < 16_000 ? ['A', 'B'] : ['A', 'C'], t)
  expect(view.visible('A', fire, fire)).toBe(true)
  expect(view.visible('B', fire, fire)).toBe(false)
  expect(view.visible('C', fire, fire)).toBe(false)
  view.report([], fire)
  expect(view.visible('A', fire, fire)).toBe(false)
  view.report(['A'], fire + 100)
  expect(view.visible('A', fire, fire + 100)).toBe(true)
  expect(view.visible('A', fire, fire + 2000)).toBe(false)
  view.report(['A'], fire + 2000)
  expect(view.visible('A', fire, fire + 2000)).toBe(false)
})

test('a countdown starts when seen; a brief gap does not interrupt it, a longer one does', () => {
  const view = new CountdownVisibility()
  const fire = 20_000
  expect(view.interrupted('A', fire, 10_000)).toBe(true)
  expect(view.visible('A', 10_000 + 10_000, 10_000)).toBe(false)
  view.report(['A'], 10_000)
  // Asked about a countdown starting now: seen now is enough.
  expect(view.visible('A', 10_000 + 10_000, 10_000)).toBe(true)
  view.report([], 10_500)
  expect([view.visible('A', fire, 10_500), view.interrupted('A', fire, 10_500)]).toEqual([false, false])
  view.report(['A'], 11_000)
  expect([view.visible('A', fire, 11_000), view.interrupted('A', fire, 11_000)]).toEqual([true, false])
  view.report([], 12_000)
  expect(view.interrupted('A', fire, 12_400)).toBe(false)
  expect(view.interrupted('A', fire, 12_600)).toBe(true)
  // Seen again: a new run, which cannot vouch for the old countdown but can start a new one.
  view.report(['A'], 13_000)
  expect(view.interrupted('A', fire, 13_000)).toBe(true)
  expect(view.visible('A', 23_000, 13_000)).toBe(true)
})

describe('payment consent store', () => {
  test('a normal quit waits for queued locks and a fresh unlock never revives old orders', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let writes = 0
    const store = new PaymentConsentStore(file(), () => 1, async () => { if (++writes === 2) await gate })
    await store.set(123, true)
    const version = store.revision(123)
    const lock = store.set(123, false)
    let saved = false
    const done = store.flush().then(() => { saved = true })
    await until(() => writes === 2)
    expect(saved).toBe(false)
    expect(store.allowed(123)).toBe(false)
    release()
    await Promise.all([lock, done])
    await store.set(123, true)
    expect(store.allowed(123)).toBe(true)
    expect(store.revision(123)).toBeGreaterThan(version)
    expect(store.revision(456)).toBe(0)
  })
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

  test('quit retries a failed lock, warns if still unsaved and never retries a failed enable', async () => {
    let disk = '', writes = 0, fail = true
    const store = new PaymentConsentStore('x', () => 10, async (_file, text) => {
      writes++
      if (fail) throw Error('磁盘已满')
      disk = text
    })
    await expect(store.set(123, true)).rejects.toThrow('磁盘已满')
    await store.flush()
    expect(writes).toBe(1)
    fail = false
    await store.set(123, true)
    fail = true
    const [lock, quit] = await Promise.allSettled([store.set(123, false), store.flush()])
    expect(lock.status === 'rejected' && String(lock.reason)).toContain('保存失败')
    expect(quit.status === 'rejected' && String(quit.reason)).toContain('重启可能恢复')
    expect(writes).toBe(4)
    expect(store.allowed(123)).toBe(false)
    fail = false
    await store.flush()
    await store.flush()
    expect(writes).toBe(5)
    expect(JSON.parse(disk).accounts).toEqual({})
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
    await expect(store.set(123, false)).rejects.toThrow('本次运行已关闭付款')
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

describe('payment confirmations', () => {
  const defaults = { review: true, highValue: true }
  const direct = { review: false, highValue: false }

  test('an old consent file, malformed options or a locked account leave both checks on', async () => {
    const path = file()
    const store = new PaymentConsentStore(path)
    writeFileSync(path, JSON.stringify({ version: 1, accounts: { 1: 50 } }))
    await store.load()
    expect(store.enabledAt(1)).toBe(50)
    expect(store.confirmations(1)).toEqual(defaults)
    writeFileSync(path, JSON.stringify({ version: 1, accounts: { 1: 50, 2: 60 },
      confirmations: { 1: { review: false }, 2: { review: false, highValue: 0 }, 3: direct } }))
    await store.load()
    for (const uid of [1, 2, 3]) expect(store.confirmations(uid)).toEqual(defaults)
    expect(store.allowed(3)).toBe(false)
    await expect(store.setConfirmations(3, direct)).rejects.toThrow(PAYMENTS_LOCKED)
    await store.set(3, true)
    expect(store.confirmations(3)).toEqual(defaults)
    for (const value of [null, true, {}, { review: false }, { review: 'false', highValue: true }]) {
      await expect(store.setConfirmations(1, value)).rejects.toThrow('无效')
    }
    await expect(store.setConfirmations('1', direct)).rejects.toThrow('无效')
  })

  test('each switch persists per account, including across other approvals, until payments are disabled', async () => {
    const path = file()
    const store = new PaymentConsentStore(path)
    const noReview = { review: false, highValue: true }, noInput = { review: true, highValue: false }
    await store.set(1, true)
    await store.setConfirmations(1, noReview)
    await store.set(2, true)
    await store.setConfirmations(2, noInput)
    const after = new PaymentConsentStore(path)
    await after.load()
    expect(after.confirmations(1)).toEqual(noReview)
    expect(after.confirmations(2)).toEqual(noInput)
    await after.setConfirmations(1, direct)
    await after.set(1, false)
    await after.set(1, true)
    await store.load()
    expect(store.confirmations(1)).toEqual(defaults)
    expect(store.confirmations(2)).toEqual(noInput)
    await store.setConfirmations(2, defaults)
    expect(JSON.parse(readFileSync(path, 'utf8')).confirmations).toBeUndefined()
  })

  test('a payment preference waits for the write, survives failed changes and cannot be mutated by reference', async () => {
    let release!: () => void
    let writes = 0
    const store = new PaymentConsentStore('x', () => 1, async () => {
      if (++writes === 2) await new Promise<void>(resolve => { release = resolve })
      else if (writes === 3) throw new Error('磁盘已满')
    })
    await store.set(1, true)
    const input = { ...direct }
    const saved = store.setConfirmations(1, input)
    input.review = true
    await until(() => writes === 2)
    expect(store.confirmations(1)).toEqual(defaults)
    release()
    const result = await saved
    result.highValue = true
    store.confirmations(1).review = true
    expect(store.confirmations(1)).toEqual(direct)
    await expect(store.setConfirmations(1, defaults)).rejects.toThrow('磁盘已满')
    expect(store.confirmations(1)).toEqual(direct)
    expect(await store.setConfirmations(1, defaults)).toEqual(defaults)
  })

  test('locking during a pending write discards both pending and queued changes', async () => {
    const writes: string[] = []
    let release!: () => void
    const store = new PaymentConsentStore('x', () => 1, async (_file, text) => {
      writes.push(text)
      if (writes.length === 2) await new Promise<void>(resolve => { release = resolve })
    })
    await store.set(1, true)
    const pending = store.setConfirmations(1, direct)
    const queued = store.setConfirmations(1, { review: false, highValue: true })
    await until(() => writes.length === 2)
    const off = store.set(1, false)
    expect(store.allowed(1)).toBe(false)
    const results = Promise.allSettled([pending, queued])
    release()
    for (const result of await results) expect(result).toEqual({ status: 'rejected', reason: new Error(PAYMENTS_LOCKED) })
    await off
    expect(JSON.parse(writes.at(-1)!)).toEqual({ version: 1, accounts: {} })
    await store.set(1, true)
    expect(store.confirmations(1)).toEqual(defaults)
  })

  test('evicting the oldest account erases its preferences in memory and on disk', async () => {
    let raw = ''
    const store = new PaymentConsentStore('x', () => 1, async (_file, text) => { raw = text })
    await store.set(1, true)
    await store.setConfirmations(1, direct)
    for (let uid = 2; uid <= MAX_PAYMENT_ACCOUNTS + 1; uid++) await store.set(uid, true)
    expect(JSON.parse(raw).confirmations).toBeUndefined()
    await store.set(1, true)
    expect(store.confirmations(1)).toEqual(defaults)
  })
})

describe('nothing else can switch payments on', () => {
  test('settings saves and imports carry no payment field', async () => {
    const settings = new SettingsStore(join(mkdtempSync(join(tmpdir(), 'settings-')), 'settings.json'))
    await expect(settings.update({ payments: { 123: 1 } } as never)).rejects.toThrow('部分设置项数值超出范围')
    expect(Object.keys(settingsPatch({ saveDanmaku: true, payments: true, paymentAccounts: { 123: 1 },
      confirmations: { review: false, highValue: false } }))).toEqual(['saveDanmaku'])
  })

  test('the confirmation keeps the words agreed with the user', () => {
    expect(PAYMENT_UNLOCK).toEqual({
      title: '启用付款功能？',
      intro: '启用后可在客户端内赠送礼物、发送和预约 SC：',
      points: [
        '付款直接扣除 B 站电池余额，无需输入支付密码。',
        '本客户端非 B 站官方软件，用它付款可能违反 B 站用户协议，相关账号或资金风险需自行承担。',
        '付款默认需二次确认，可在设置中调整。网络中断时可能显示「待核实」，请以 B 站账单为准。',
        '随时可在「设置 → 弹幕与礼物」中关闭。',
      ],
      agree: '我已了解上述风险，愿意自行承担',
      confirm: '启用付款功能',
    })
  })
})
