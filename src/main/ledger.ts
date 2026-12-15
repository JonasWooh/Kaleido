import { randomUUID } from 'node:crypto'
import type { RevenueQuote, RevenueReceipt } from '@shared/types'
import {
  type LedgerEntry, type LedgerOrigin, type LedgerPreferences, type LedgerSnapshot, type LedgerUpdate, type LedgerVerdict,
  MAX_LEDGER_NOTE, monthSpentGold, normalizeLedgerPreferences, validLedgerPreferencesPatch,
} from '../shared/ledger'

/** Storage for the ledger; `ledger-db.ts` implements it with SQLite. */
export interface LedgerDb {
  all(): LedgerEntry[]
  loadSnapshot?(): Promise<{ entries: LedgerEntry[]; preferences: unknown }>
  put(entry: LedgerEntry): void
  clear(uid: number): void
  preferences(): unknown
  savePreferences(value: LedgerPreferences): void
  close(): void
}

/** What RevenueService needs to keep a record of each payment it submits. None of these may throw. */
export interface PaymentRecorder {
  /** Called synchronously right before the payment POST; returns undefined when not recording. */
  begin(quote: Readonly<RevenueQuote>, origin: LedgerOrigin): string | undefined
  settle(id: string, receipt: Readonly<RevenueReceipt>): void
  balance(id: string, gold: number): void
  /** Undefined when the ledger is off or unavailable. */
  month(uid: number): { spentGold: number; reminderGold: number } | undefined
  onVerdict?(listener: (id: string, verdict: LedgerVerdict | undefined) => void): void
}

interface Deps {
  db: LedgerDb
  getUid: () => number | undefined
  publish: (snapshot: LedgerSnapshot) => void
  publishUpdate?: (update: LedgerUpdate) => void
  onError?: (error: unknown) => void
  now?: () => number
  id?: () => string
}

export const INTERRUPTED_MESSAGE = '提交付款时应用意外退出，结果未知，请到 B 站核对余额和订单，勿重复付款'

export class LedgerService implements PaymentRecorder {
  private entries = new Map<string, LedgerEntry>()
  private loaded = false
  private attempted = false
  private prefs: LedgerPreferences = { enabled: false, monthlyReminderGold: 0 }
  private verdictListener?: (id: string, verdict: LedgerVerdict | undefined) => void
  private readonly now: () => number
  private readonly id: () => string
  private loading?: Promise<void>
  private revision = 0
  private cached?: LedgerSnapshot

  ready(): Promise<void> {
    if (this.loaded) return Promise.resolve()
    if (!this.deps.db.loadSnapshot) { this.load(); return Promise.resolve() }
    this.attempted = true
    return this.loading ??= Promise.resolve().then(() => this.deps.db.loadSnapshot!()).then(data => {
      if (!this.loaded) this.install(data.entries, data.preferences)
    }).catch(error => { this.deps.onError?.(error) }).finally(() => { this.loading = undefined })
  }

  async requireReady(): Promise<void> {
    await this.ready()
    if (!this.loaded) throw new Error('消费账本暂时无法读取，请检查磁盘后重试')
  }

  constructor(private readonly deps: Deps) {
    this.now = deps.now ?? Date.now
    this.id = deps.id ?? randomUUID
  }

  private get uid(): number {
    const uid = this.deps.getUid()
    return uid && Number.isSafeInteger(uid) && uid > 0 ? uid : 0
  }

  onVerdict(listener: (id: string, verdict: LedgerVerdict | undefined) => void): void {
    this.verdictListener = listener
  }

  /** Reads the ledger once; records left `submitting` by a crash become `unknown`. */
  load(): void {
    if (this.loaded || (this.attempted && this.deps.db.loadSnapshot)) return
    try {
      this.install(this.deps.db.all(), this.deps.db.preferences())
      return
    } catch (error) { this.deps.onError?.(error) }
  }

  private install(values: LedgerEntry[], preferences: unknown): void {
    this.prefs = normalizeLedgerPreferences(preferences)
    const entries = new Map<string, LedgerEntry>()
    for (const entry of values) {
      if (entry.state === 'submitting') {
        Object.assign(entry, { state: 'unknown', message: INTERRUPTED_MESSAGE })
        this.write(entry)
      }
      entries.set(entry.id, entry)
    }
    this.entries = entries
    this.loaded = true
    this.cached = undefined
    this.revision++
  }

  snapshot(): LedgerSnapshot {
    this.load()
    if (!this.loaded) throw new Error('账本尚未读取，请稍后重试')
    const uid = this.uid
    if (this.cached?.uid === uid) return this.cached
    const entries = uid ? [...this.entries.values()].filter(e => e.uid === uid).sort((a, b) => b.at - a.at).map(e => ({ ...e })) : []
    return this.cached = { uid, revision: this.revision, preferences: { ...this.prefs }, entries }
  }

  begin(quote: Readonly<RevenueQuote>, origin: LedgerOrigin): string | undefined {
    try {
      this.load()
      // Never buffer unapproved text or balances for replay on recovery.
      if (!this.loaded || !this.prefs.enabled || !quote.uid || quote.uid !== this.uid) return undefined
      const entry: LedgerEntry = {
        id: this.id(), at: this.now(), uid: quote.uid, roomId: quote.room.roomId, anchorUid: quote.room.anchorUid,
        anchorName: quote.room.anchorName, source: quote.source, item: quote.description, quantity: quote.quantity,
        totalGold: quote.totalGold, ...(quote.bagValueGold ? { bagValueGold: quote.bagValueGold } : {}),
        ...(quote.text ? { text: quote.text } : {}), state: 'submitting', balanceBefore: quote.wallet.gold, origin,
      }
      this.entries.set(entry.id, entry)
      this.write(entry)
      this.publish([entry])
      return entry.id
    } catch (error) {
      // A ledger failure must never stop or change the payment itself.
      this.deps.onError?.(error)
      return undefined
    }
  }

  settle(id: string, receipt: Readonly<RevenueReceipt>): void {
    this.change(id, (entry) => Object.assign(entry, {
      state: receipt.state, message: receipt.message, settledAt: this.now(),
      ...(receipt.orderId ? { orderId: receipt.orderId } : {}),
    }))
  }

  balance(id: string, gold: number): void {
    this.change(id, (entry) => { entry.balanceAfter = gold })
  }

  month(uid: number): { spentGold: number; reminderGold: number } | undefined {
    try {
      this.load()
      if (!this.loaded || !this.prefs.enabled || !uid || uid !== this.uid) return undefined
      return { spentGold: monthSpentGold([...this.entries.values()], uid, this.now()), reminderGold: this.prefs.monthlyReminderGold }
    } catch (error) { this.deps.onError?.(error); return undefined }
  }

  /** Only results the app could not confirm take a verdict; `null` removes it. The note is local text only. */
  mark(id: unknown, verdict: unknown, note: unknown): LedgerSnapshot {
    this.load()
    const entry = typeof id === 'string' ? this.entries.get(id) : undefined
    if (!entry?.uid || entry.uid !== this.uid) throw new Error('找不到这条记录')
    if (verdict !== undefined && verdict !== null && verdict !== 'charged' && verdict !== 'not-charged') throw new Error('无效的核实结果')
    if (verdict !== undefined && entry.state !== 'unknown') throw new Error('只有待核实的记录可以标记核实结果')
    if (note !== undefined && (typeof note !== 'string' || note.length > MAX_LEDGER_NOTE)) throw new Error(`备注最多 ${MAX_LEDGER_NOTE} 字`)
    const next = { ...entry }
    if (verdict === null) delete next.verdict
    else if (verdict !== undefined) next.verdict = verdict as LedgerVerdict
    if (typeof note === 'string') {
      if (note.trim()) next.note = note.trim()
      else delete next.note
    }
    this.deps.db.put(next)
    this.entries.set(next.id, next)
    if (next.verdict !== entry.verdict) this.verdictListener?.(entry.id, next.verdict)
    this.publish([next])
    return this.snapshot()
  }

  setPreferences(patch: unknown): LedgerSnapshot {
    this.load()
    if (!this.loaded) throw new Error('账本尚未读取，请稍后重试')
    if (!validLedgerPreferencesPatch(patch)) throw new Error('提醒线须为 0–1,000,000 元')
    const next = { ...this.prefs, ...patch }
    this.deps.db.savePreferences(next)
    this.prefs = next
    this.publish()
    return this.snapshot()
  }

  clear(uid: number): LedgerSnapshot {
    this.load()
    if (!this.loaded) throw new Error('账本尚未读取，请稍后重试')
    if (!uid || uid !== this.uid) throw new Error('请登录对应账号后重试')
    const records = [...this.entries.values()].filter(entry => entry.uid === uid)
    if (records.some(e => e.state === 'submitting')) throw new Error('有付款正在提交，请等结果出来后再清空')
    this.deps.db.clear(uid)
    for (const entry of records) this.entries.delete(entry.id)
    this.publish([], true)
    return this.snapshot()
  }

  close(): void {
    try { this.deps.db.close() } catch (error) { this.deps.onError?.(error) }
  }

  private change(id: string, update: (entry: LedgerEntry) => void): void {
    try {
      const entry = this.entries.get(id)
      if (!entry) return
      update(entry)
      this.write(entry)
      this.publish([entry])
    } catch (error) { this.deps.onError?.(error) }
  }

  private write(entry: LedgerEntry): void {
    try { this.deps.db.put(entry) } catch (error) { this.deps.onError?.(error) }
  }

  private publish(entries: LedgerEntry[] = [], clear = false): void {
    this.cached = undefined; this.revision++
    try {
      const uid = this.uid
      // A payment can finish after sign-out or an account switch.
      if (entries.some(entry => !uid || entry.uid !== uid)) return
      if (this.deps.publishUpdate) this.deps.publishUpdate({ uid, revision: this.revision, preferences: { ...this.prefs }, entries: entries.map(e => ({ ...e })), ...(clear ? { clear: true } : {}) })
      else this.deps.publish(this.snapshot())
    } catch (error) { this.deps.onError?.(error) }
  }
}
