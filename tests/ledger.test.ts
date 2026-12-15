import { describe, expect, test } from 'bun:test'
import type { GiftOption, RevenueQuote, RoomInfo } from '../src/shared/types'
import {
  anchorTotals, dayKey, filterLedger, ledgerCsv, ledgerStatus, ledgerTotals, monthKey, monthSpentGold, normalizeLedgerFilter, paidGoldByDay,
  normalizeLedgerPreferences, validLedgerPreferencesPatch, type LedgerEntry, type LedgerPreferences, type LedgerSnapshot, type LedgerUpdate,
} from '../src/shared/ledger'
import { parseYuan } from '../src/shared/money'
import { INTERRUPTED_MESSAGE, LedgerService, type LedgerDb } from '../src/main/ledger'
import { RevenueService } from '../src/main/bili/revenue'
import type { RevenueGateway } from '../src/main/bili/revenue-api'

const NOW = new Date(2026, 9, 30, 20, 0).getTime()
const LAST_MONTH = new Date(2026, 8, 28, 12, 0).getTime()

function entry(patch: Partial<LedgerEntry> = {}): LedgerEntry {
  return { id: 'e1', at: NOW, uid: 1, roomId: 10, anchorUid: 100, anchorName: '主播甲', source: 'gold', item: '小花花',
    quantity: 1, totalGold: 1000, state: 'accepted', origin: 'manual', ...patch }
}

class MemoryDb implements LedgerDb {
  rows = new Map<string, LedgerEntry>()
  prefs: unknown
  failPut = false
  closed = false
  all() { return [...this.rows.values()].map((e) => ({ ...e })) }
  put(e: LedgerEntry) { if (this.failPut) throw new Error('disk full'); this.rows.set(e.id, { ...e }) }
  clear(uid: number) { for (const [id, row] of this.rows) if (row.uid === uid) this.rows.delete(id) }
  preferences() { return this.prefs }
  savePreferences(value: LedgerPreferences) { this.prefs = { ...value } }
  close() { this.closed = true }
}

function service(db = new MemoryDb()) {
  let n = 0
  const published: LedgerSnapshot[] = []
  const errors: unknown[] = []
  const ledger = new LedgerService({ db, getUid: () => 1, now: () => NOW, id: () => `id${++n}`, publish: (s) => published.push(s), onError: (e) => errors.push(e) })
  return { ledger, db, published, errors }
}

const room: RoomInfo = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: '', liveStatus: 1 }
const quote = (patch: Partial<RevenueQuote> = {}): RevenueQuote => ({ id: 'q', expiresAt: NOW + 60_000, uid: 1, room, source: 'superchat',
  description: '醒目留言 SC · ¥30', quantity: 1, totalGold: 30_000, unitGold: 30_000, requiresAmountInput: false, sessionSpentGold: 0,
  unsettledGold: 0, wallet: { gold: 50_000 }, text: '你好', ...patch })

describe('ledger arithmetic', () => {
  test('day subtotals use all filtered entries and the same paid-status rules as the total', () => {
    const records = [
      ...Array.from({ length: 110 }, (_, i) => entry({ id: String(i) })),
      entry({ state: 'unknown', totalGold: 10_000 }),
      entry({ state: 'failed', verdict: 'charged', totalGold: 1200 }),
      entry({ at: LAST_MONTH, totalGold: 900 }),
      entry({ roomId: 11, anchorUid: 999, totalGold: 998 }),
    ]
    const days = paidGoldByDay(filterLedger(records, { anchorUid: 100 }))
    expect(days.get(dayKey(NOW))).toBe(111_200)
    expect(days.get(dayKey(LAST_MONTH))).toBe(900)
  })

  test('status: accepted/pending count, failed does not, unknown waits; a verdict overrides', () => {
    expect(ledgerStatus({ state: 'accepted' })).toBe('paid')
    expect(ledgerStatus({ state: 'pending' })).toBe('paid')
    expect(ledgerStatus({ state: 'failed' })).toBe('none')
    expect(ledgerStatus({ state: 'unknown' })).toBe('unknown')
    expect(ledgerStatus({ state: 'submitting' })).toBe('unknown')
    expect(ledgerStatus({ state: 'unknown', verdict: 'charged' })).toBe('paid')
    expect(ledgerStatus({ state: 'unknown', verdict: 'not-charged' })).toBe('none')
  })

  test('totals keep unknown apart and bag value out of spending', () => {
    const totals = ledgerTotals([
      entry({ id: 'a', totalGold: 30_000 }),
      entry({ id: 'b', state: 'unknown', totalGold: 50_000 }),
      entry({ id: 'c', state: 'failed', totalGold: 99_000 }),
      entry({ id: 'd', source: 'bag', totalGold: 0, bagValueGold: 5_200 }),
      entry({ id: 'e', state: 'unknown', verdict: 'charged', totalGold: 1_000 }),
    ])
    expect(totals).toEqual({ paidGold: 31_000, paidCount: 3, unknownGold: 50_000, unknownCount: 1, bagValueGold: 5_200 })
  })

  test('month spending is per account and per local month', () => {
    const list = [entry({ id: 'a', totalGold: 2_000 }), entry({ id: 'b', uid: 2, totalGold: 7_000 }),
      entry({ id: 'c', at: LAST_MONTH, totalGold: 9_000 })]
    expect(monthSpentGold(list, 1, NOW)).toBe(2_000)
    expect(monthKey(NOW)).toBe('2026-10')
    expect(filterLedger(list, { month: '2026-09' }).map((e) => e.id)).toEqual(['c'])
  })

  test('anchor ranking sums paid entries only, highest first', () => {
    const ranking = anchorTotals([entry({ id: 'a', anchorUid: 1, anchorName: 'A', totalGold: 1_000 }),
      entry({ id: 'b', anchorUid: 2, anchorName: 'B', totalGold: 30_000 }), entry({ id: 'c', anchorUid: 1, totalGold: 500 }),
      entry({ id: 'd', anchorUid: 1, state: 'failed', totalGold: 99_000 })])
    expect(ranking).toEqual([{ anchorUid: 2, anchorName: 'B', paidGold: 30_000, count: 1 }, { anchorUid: 1, anchorName: 'A', paidGold: 1_500, count: 2 }])
  })

  test('filters from IPC are sanitised', () => {
    expect(normalizeLedgerFilter({ uid: 1, month: '2026-10', status: 'paid', source: 'superchat', anchorUid: 7 }))
      .toEqual({ uid: 1, month: '2026-10', status: 'paid', source: 'superchat', anchorUid: 7 })
    expect(normalizeLedgerFilter({ uid: '1', month: '2026-1', status: 'x', source: 'guard', extra: 1 })).toEqual({})
    expect(normalizeLedgerFilter(null)).toEqual({})
  })

  test('CSV has a BOM, quotes commas and newlines, and defuses formulas', () => {
    const csv = ledgerCsv([entry({ text: '=HYPERLINK("x")', note: '第一行\n第二行', item: 'A,B', source: 'superchat', totalGold: 30_000, orderId: '12' })])
    expect(csv.startsWith('﻿时间,')).toBe(true)
    expect(csv).toContain('"A,B"')
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`)
    expect(csv).toContain('"第一行\n第二行"')
    expect(csv).toContain(',30,')
    expect(csv.split('\r\n')).toHaveLength(3)
  })

  test('preferences and yuan parsing', () => {
    expect(normalizeLedgerPreferences(undefined)).toEqual({ enabled: true, monthlyReminderGold: 0 })
    expect(normalizeLedgerPreferences({ enabled: false, monthlyReminderGold: -1 })).toEqual({ enabled: false, monthlyReminderGold: 0 })
    expect(validLedgerPreferencesPatch({ monthlyReminderGold: 500_000 })).toBe(true)
    expect(validLedgerPreferencesPatch({ monthlyReminderGold: 1.5 })).toBe(false)
    expect(validLedgerPreferencesPatch({ enabled: 'yes' })).toBe(false)
    expect(validLedgerPreferencesPatch({ enabled: undefined })).toBe(false)
    expect(validLedgerPreferencesPatch({ monthlyReminderGold: undefined })).toBe(false)
    expect(validLedgerPreferencesPatch({ toString: '' })).toBe(false)
    expect(validLedgerPreferencesPatch({ other: 1 })).toBe(false)
    expect(parseYuan('500')).toBe(500_000)
    expect(parseYuan('0.5')).toBe(500)
    expect(parseYuan('1.2345')).toBeUndefined()
    expect(parseYuan('-1')).toBeUndefined()
  })
})

describe('LedgerService', () => {
  test('begin writes a submitting row first; settle and balance complete it', () => {
    const { ledger, db } = service()
    const id = ledger.begin(quote(), 'reservation')!
    expect(db.rows.get(id)).toMatchObject({ state: 'submitting', totalGold: 30_000, balanceBefore: 50_000, text: '你好', origin: 'reservation', anchorUid: 789 })
    ledger.settle(id, { state: 'accepted', message: '已派发', orderId: 'o-1' })
    ledger.balance(id, 20_000)
    expect(db.rows.get(id)).toMatchObject({ state: 'accepted', orderId: 'o-1', balanceAfter: 20_000, settledAt: NOW })
    expect(ledger.month(1)).toEqual({ spentGold: 30_000, reminderGold: 0 })
  })

  test('rows left submitting by a crash become 待核实 on the next start', () => {
    const db = new MemoryDb()
    db.rows.set('x', entry({ id: 'x', state: 'submitting' }))
    const { ledger } = service(db)
    expect(ledger.snapshot().entries[0]).toMatchObject({ state: 'unknown', message: INTERRUPTED_MESSAGE })
    expect(db.rows.get('x')!.state).toBe('unknown')
  })

  test('turned off: nothing is recorded and no month total is offered', () => {
    const { ledger, db } = service()
    ledger.setPreferences({ enabled: false })
    expect(ledger.begin(quote(), 'manual')).toBeUndefined()
    expect(ledger.month(1)).toBeUndefined()
    expect(db.rows.size).toBe(0)
    expect(() => ledger.setPreferences({ enabled: 1 })).toThrow('提醒线须为')
  })

  test('a failing disk never throws into the payment', () => {
    const { ledger, db, errors } = service()
    db.failPut = true
    expect(() => ledger.begin(quote(), 'manual')).not.toThrow()
    expect(errors.length).toBeGreaterThan(0)
  })

  test('failure reading preferences alone suppresses all deltas and leaves nothing to save on recovery', () => {
    const { ledger, db, published } = service()
    let offline = true
    db.preferences = () => {
      if (offline) throw Error('offline')
      return { enabled: false, monthlyReminderGold: 50000 }
    }
    expect(ledger.begin(quote(), 'manual')).toBeUndefined()
    expect(ledger.month(1)).toBeUndefined()
    offline = false
    expect(ledger.snapshot().preferences).toEqual({ enabled: false, monthlyReminderGold: 50000 })
    expect(ledger.snapshot().entries).toEqual([])
    expect(db.rows.size).toBe(0)
    expect(published).toEqual([])
  })

  test('corrupt preferences never opt a user into recording, including after a reminder change', () => {
    for (const damaged of [null, 'enabled', 1, [], {}, { enabled: 'false' }, { enabled: 1 }, { monthlyReminderGold: 1000 }]) {
      const { ledger, db, published } = service()
      db.prefs = damaged
      expect(ledger.begin(quote(), 'manual')).toBeUndefined()
      expect(ledger.month(1)).toBeUndefined()
      expect(published).toHaveLength(0)
      expect(ledger.setPreferences({ monthlyReminderGold: 9000 }).preferences.enabled).toBe(false)
      expect(ledger.begin(quote(), 'reservation')).toBeUndefined()
      expect(db.rows.size).toBe(0)
      ledger.setPreferences({ enabled: true })
      expect(ledger.begin(quote(), 'manual')).toBeDefined()
    }
  })

  test('account changes scope snapshots, monthly totals, late updates, marking and deletion', () => {
    const db = new MemoryDb()
    let uid: number | undefined = 1
    const updates: LedgerUpdate[] = []
    const ledger = new LedgerService({ db, getUid: () => uid, now: () => NOW, publish: () => {}, publishUpdate: update => updates.push(update) })
    const a = ledger.begin(quote({ text: '甲的留言' }), 'manual')!
    expect(ledger.snapshot().entries[0].text).toBe('甲的留言')
    uid = 2
    expect(ledger.snapshot().entries).toEqual([])
    expect(ledger.month(1)).toBeUndefined()
    expect(ledger.begin(quote(), 'manual')).toBeUndefined()
    const b = ledger.begin(quote({ uid, totalGold: 9000, text: '乙的留言' }), 'manual')!
    ledger.settle(a, { state: 'unknown', message: '超时' })
    ledger.balance(a, 8000)
    expect(updates.map(u => u.uid)).toEqual([1, 2])
    expect(ledger.snapshot().entries.map(e => e.id)).toEqual([b])
    expect(() => ledger.mark(a, 'charged', undefined)).toThrow('找不到')
    expect(() => ledger.clear(1)).toThrow('账号')
    uid = undefined
    expect(ledger.snapshot()).toMatchObject({ uid: 0, entries: [] })
    expect(ledger.month(2)).toBeUndefined()
    expect(() => ledger.clear(0)).toThrow('账号')
    uid = 1
    expect(ledger.mark(a, 'charged', undefined).entries[0]).toMatchObject({ balanceAfter: 8000, text: '甲的留言' })
    expect(ledger.month(1)?.spentGold).toBe(30000)
    expect(ledger.clear(1).entries).toEqual([])
    expect(updates.at(-1)).toMatchObject({ uid: 1, clear: true })
    expect([...db.rows.keys()]).toEqual([b])
    uid = 2
    ledger.settle(b, { state: 'accepted', message: '已派发' })
    expect(ledger.snapshot().entries[0].text).toBe('乙的留言')
    expect(ledger.month(2)?.spentGold).toBe(9000)
  })

  test('verdict listeners only see persisted changes, including undo', () => {
    const { ledger, db } = service()
    const changed: unknown[] = []
    ledger.onVerdict((id, verdict) => changed.push([id, verdict]))
    db.rows.set('u', entry({ id: 'u', state: 'unknown' }))
    db.failPut = true
    expect(() => ledger.mark('u', 'charged', undefined)).toThrow('disk full')
    db.failPut = false
    ledger.mark('u', 'not-charged', undefined)
    ledger.mark('u', 'not-charged', '备注')
    ledger.mark('u', undefined, '改备注')
    ledger.mark('u', null, undefined)
    ledger.mark('u', 'charged', undefined)
    expect(changed).toEqual([['u', 'not-charged'], ['u', undefined], ['u', 'charged']])
  })

  test('only unknown results take a verdict; notes are limited', () => {
    const db = new MemoryDb()
    db.rows.set('ok', entry({ id: 'ok' }))
    db.rows.set('u', entry({ id: 'u', state: 'unknown' }))
    const { ledger } = service(db)
    expect(() => ledger.mark('ok', 'charged', undefined)).toThrow('只有待核实')
    ledger.mark('u', 'not-charged', '  查过了  ')
    expect(db.rows.get('u')).toMatchObject({ verdict: 'not-charged', note: '查过了' })
    ledger.mark('u', null, '')
    expect(db.rows.get('u')!.verdict).toBeUndefined()
    expect(db.rows.get('u')!.note).toBeUndefined()
    expect(() => ledger.mark('ok', undefined, 'x'.repeat(201))).toThrow('备注最多')
    expect(() => ledger.mark('missing', undefined, 'x')).toThrow('找不到')
    expect(() => ledger.mark('u', 'maybe', undefined)).toThrow('无效的核实结果')
  })

  test('clear waits for a submitting payment', () => {
    const { ledger, db } = service()
    const id = ledger.begin(quote(), 'manual')!
    expect(() => ledger.clear(1)).toThrow('有付款正在提交')
    ledger.settle(id, { state: 'failed', message: '失败' })
    expect(ledger.clear(1).entries).toHaveLength(0)
    expect(db.rows.size).toBe(0)
  })
})

describe('RevenueService records payments', () => {
  function setup(review = true) {
    const { ledger, db, published } = service()
    let balance = 100_000
    let postError = false
    let response = { code: 0, message: 'OK', data: { status: 5, order_id: 'order-9' } }
    const seenAtSend: (LedgerEntry | undefined)[] = []
    const gifts: GiftOption[] = [{ id: 10, name: '测试礼物', unitGold: 100, maxQuantity: 99, coinType: 'gold' }]
    const bags: GiftOption[] = [{ id: 20, name: '背包礼物', unitGold: 0, sendPrice: 1_000, maxQuantity: 3, bagId: 30, coinType: 'gold' }]
    const api: RevenueGateway = {
      room: async () => ({ ...room }), wallet: async () => ({ gold: balance }),
      gifts: async () => ({ gifts, tabs: [] }), bag: async () => bags,
      tiers: async () => [{ id: 40, price: 30, level: 1, maxLength: 20, seconds: 60 }],
      post: async (_room, _path, _form, beforeSend) => {
        beforeSend()
        seenAtSend.push([...db.rows.values()].at(-1))
        if (postError) throw new Error('timeout')
        balance -= 30_000
        return response
      },
    }
    const revenue = new RevenueService(api, async () => ({ uid: 1, csrf: 'c' }), () => NOW, ledger, () => true,
      () => ({ review, highValue: true }))
    return { revenue, db, ledger, published, seenAtSend, failPost: () => { postError = true }, respond: (r: typeof response) => { response = r } }
  }

  for (const enabled of [true, false]) test(`a failed initial read never buffers private payments (saved enabled=${enabled})`, async () => {
    const f = setup()
    f.db.rows.set('old', entry({ id: 'old' }))
    f.db.prefs = { enabled, monthlyReminderGold: 8000 }
    let unavailable = true
    Object.assign(f.db, { loadSnapshot: async () => {
      if (unavailable) throw new Error('offline')
      return { entries: f.db.all(), preferences: f.db.prefs }
    } })
    await expect(f.ledger.requireReady()).rejects.toThrow('无法读取')
    expect(() => f.ledger.snapshot()).toThrow('尚未读取')
    const q = await f.revenue.prepare({ source: 'superchat', roomId: 456, tierId: 40, text: '留言' })
    expect(q.ledger).toBeUndefined()
    const receipt = await f.revenue.confirm(q.id)
    expect(receipt.ledger).toBeUndefined()
    expect(f.seenAtSend).toHaveLength(1)
    expect(f.published).toHaveLength(0)
    expect([...f.db.rows.keys()]).toEqual(['old'])
    unavailable = false
    await f.ledger.ready()
    expect(f.ledger.month(1)).toEqual(enabled ? { spentGold: 1000, reminderGold: 8000 } : undefined)
    expect(f.ledger.snapshot().entries).toEqual([entry({ id: 'old' })])
    expect([...f.db.rows.keys()]).toEqual(['old'])
    expect(f.published).toHaveLength(0)
    expect(!!f.ledger.begin(quote(), 'manual')).toBe(enabled)
  })

  test('the record exists before the POST and is settled with order and balance', async () => {
    const f = setup()
    const q = await f.revenue.prepare({ source: 'superchat', roomId: 456, tierId: 40, text: '留言' })
    expect(q.ledger).toEqual({ spentGold: 0, reminderGold: 0 })
    const receipt = await f.revenue.confirm(q.id)
    expect(f.seenAtSend[0]).toMatchObject({ state: 'submitting', totalGold: 30_000, origin: 'manual' })
    expect([...f.db.rows.values()][0]).toMatchObject({ state: 'accepted', orderId: 'order-9', balanceBefore: 100_000, balanceAfter: 70_000, text: '留言' })
    expect(receipt.ledger).toEqual({ spentGold: 30_000, reminderGold: 0 })
  })

  test('a direct payment is still a single manual ledger entry, including on timeout', async () => {
    const f = setup(false)
    f.failPost()
    const q = await f.revenue.prepare({ source: 'superchat', roomId: 456, tierId: 40, text: '留言' })
    expect((await f.revenue.confirm(q.id, '', undefined, 'direct')).state).toBe('unknown')
    expect(f.seenAtSend).toHaveLength(1)
    expect([...f.db.rows.values()][0]).toMatchObject({ state: 'unknown', origin: 'manual', totalGold: 30_000 })
  })

  test('manually resolving a timeout updates both the month and session, invalidating a stale quote', async () => {
    const f = setup()
    const prepare = () => f.revenue.prepare({ source: 'superchat', roomId: 456, tierId: 40, text: '留言' })
    f.failPost()
    expect((await f.revenue.confirm((await prepare()).id)).state).toBe('unknown')
    const id = f.ledger.snapshot().entries[0].id
    const stale = await prepare()
    expect(stale).toMatchObject({ sessionSpentGold: 0, unsettledGold: 30000, ledger: { spentGold: 0 } })
    f.ledger.mark(id, 'charged', undefined)
    await expect(f.revenue.confirm(stale.id)).rejects.toThrow('重新核对')
    expect(f.seenAtSend).toHaveLength(1)
    expect(await prepare()).toMatchObject({ sessionSpentGold: 30000, unsettledGold: 0, ledger: { spentGold: 30000 } })
    f.ledger.mark(id, null, undefined)
    expect(await prepare()).toMatchObject({ sessionSpentGold: 0, unsettledGold: 30000, ledger: { spentGold: 0 } })
    f.ledger.mark(id, 'not-charged', undefined)
    expect(await prepare()).toMatchObject({ sessionSpentGold: 0, unsettledGold: 0, ledger: { spentGold: 0 } })
  })

  test('a transport failure after sending is kept as 待核实; a rejection before sending leaves no row', async () => {
    const f = setup()
    f.failPost()
    const q = await f.revenue.prepare({ source: 'superchat', roomId: 456, tierId: 40, text: '留言' })
    expect((await f.revenue.confirm(q.id, '30', undefined, 'reservation')).state).toBe('unknown')
    expect([...f.db.rows.values()][0]).toMatchObject({ state: 'unknown', origin: 'reservation' })
    const blocked = await f.revenue.prepare({ source: 'superchat', roomId: 456, tierId: 40, text: '留言' })
    await expect(f.revenue.confirm(blocked.id, '', () => { throw new Error('付款前主播未在直播') })).rejects.toThrow('未在直播')
    expect(f.db.rows.size).toBe(1)
  })

  test('bag gifts record their original gold value without spending', async () => {
    const f = setup()
    const q = await f.revenue.prepare({ source: 'bag', roomId: 456, giftId: 20, quantity: 2, bagId: 30 })
    expect(q.bagValueGold).toBe(2_000)
    await f.revenue.confirm(q.id)
    expect([...f.db.rows.values()][0]).toMatchObject({ source: 'bag', totalGold: 0, bagValueGold: 2_000, quantity: 2 })
    expect(f.ledger.month(1)!.spentGold).toBe(0)
  })
})

test('ledger deltas preserve untouched records and ignore old revisions', async () => {
  const {applyLedgerUpdate}=await import('../src/shared/ledger')
  const snapshot={uid:1,revision:1,preferences:normalizeLedgerPreferences(undefined),entries:[entry({id:'a'}),entry({id:'b'})]}
  const update={uid:1,revision:2,preferences:snapshot.preferences,entries:[entry({id:'a',state:'unknown'})]}
  const next=applyLedgerUpdate(snapshot,update)
  expect(next.entries.find(e=>e.id==='a')?.state).toBe('unknown');expect(next.entries.find(e=>e.id==='b')).toBe(snapshot.entries[1])
  expect(applyLedgerUpdate(next,{...update,revision:1})).toBe(next)
  expect(applyLedgerUpdate(next,{...update,uid:2,revision:4,entries:[],clear:true})).toBe(next)
  expect(applyLedgerUpdate(next,{...update,revision:3,entries:[],clear:true}).entries).toEqual([])
})
