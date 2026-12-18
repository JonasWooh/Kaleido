import { readFile } from 'node:fs/promises'
import { atomicWrite } from './atomic-file'
import {
  DEFAULT_PAYMENT_CONFIRMATIONS, MAX_PAYMENT_ACCOUNTS, PAYMENTS_LOCKED, parsePaymentAccounts, parsePaymentConfirmations,
  serializePaymentAccounts, validPaymentUid, type PaymentConfirmations,
} from '../shared/payments'

/**
 * Which accounts have switched payments on (uid → when). Payments check `allowed` synchronously right before they
 * are sent, so the map in memory is the authority: switching off takes effect at once, before the file is written;
 * switching on only after the file is, so a failed save leaves the account locked.
 */
export class PaymentConsentStore {
  private accounts = new Map<number, number>()
  private preferences = new Map<number, PaymentConfirmations>()
  /** Bumped by every lock, including eviction, to invalidate earlier requests even while queued. */
  private revisions = new Map<number, number>()
  private enabling = new Set<number>()
  private writeQueue: Promise<unknown> = Promise.resolve()
  private unsavedLock = false

  constructor(private readonly file: string, private readonly now: () => number = Date.now,
    private readonly write: (file: string, text: string) => Promise<void> = atomicWrite) {}

  /** A missing or damaged file means no account has switched payments on. */
  async load(): Promise<void> {
    this.preferences.clear()
    try {
      const stored = JSON.parse(await readFile(this.file, 'utf8'))
      this.accounts = parsePaymentAccounts(stored)
      const settings = stored?.confirmations
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return
      for (const uid of this.accounts.keys()) {
        const value = parsePaymentConfirmations(settings[uid])
        if (value) this.preferences.set(uid, value)
      }
    } catch { this.accounts.clear() }
  }

  allowed(uid: number): boolean { return validPaymentUid(uid) && this.accounts.has(uid) }

  revision(uid: number): number { return this.revisions.get(uid) ?? 0 }

  async flush(): Promise<void> {
    let pending
    do {
      pending = this.writeQueue
      await pending.catch(() => {}) // failed opt-ins never took effect
    } while (pending !== this.writeQueue)
    // The renderer may already have gone away before it could show the failed lock warning.
    if (this.unsavedLock) await this.queue(() => this.saveLock())
  }

  private async persist(accounts = this.accounts, preferences = this.preferences): Promise<void> {
    await this.write(this.file, serializePaymentAccounts(accounts, preferences))
    this.unsavedLock = false // every successful write includes all accounts
  }

  private async saveLock(): Promise<void> {
    try { await this.persist() }
    catch (error) {
      this.unsavedLock = true
      throw new Error(`本次运行已关闭付款，但保存失败（重启可能恢复）：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  enabledAt(uid: unknown): number | null { return validPaymentUid(uid) ? this.accounts.get(uid) ?? null : null }

  confirmations(uid: unknown): PaymentConfirmations {
    const value = validPaymentUid(uid) ? this.preferences.get(uid) : undefined
    return { ...(value ?? DEFAULT_PAYMENT_CONFIRMATIONS) }
  }

  private forget(uid: number): boolean {
    this.revisions.set(uid, (this.revisions.get(uid) ?? 0) + 1)
    this.preferences.delete(uid)
    return this.accounts.delete(uid)
  }

  /** Share the consent queue so a lock or a failed write cannot apply a pending change to future orders. */
  async setConfirmations(uid: unknown, input: unknown): Promise<PaymentConfirmations> {
    const value = parsePaymentConfirmations(input)
    if (!validPaymentUid(uid) || !value) throw new Error('无效的付款确认设置')
    if (!this.allowed(uid)) throw new Error(PAYMENTS_LOCKED)
    const revision = this.revisions.get(uid)
    const current = () => this.allowed(uid) && this.revisions.get(uid) === revision
    return this.queue(async () => {
      if (!current()) throw new Error(PAYMENTS_LOCKED)
      const next = new Map(this.preferences).set(uid, value)
      await this.persist(this.accounts, next)
      if (!current()) throw new Error(PAYMENTS_LOCKED)
      this.preferences.set(uid, value)
      return { ...value }
    })
  }

  /** Returns when payments were switched on for the account, or null once they are off. */
  async set(uid: unknown, on: unknown): Promise<number | null> {
    if (!validPaymentUid(uid) || typeof on !== 'boolean') throw new Error('无效的付款设置')
    if (!on) {
      const had = this.forget(uid)
      if (!had && !this.enabling.has(uid) && !this.unsavedLock) return null
      await this.queue(() => this.saveLock())
      return null
    }
    const revision = this.revisions.get(uid) ?? 0
    const current = () => (this.revisions.get(uid) ?? 0) === revision
    return this.queue(async () => {
      if (!current()) return null
      const existing = this.accounts.get(uid)
      if (existing) return existing
      const at = Math.max(1, Math.floor(this.now()))
      const next = new Map(this.accounts).set(uid, at)
      while (next.size > MAX_PAYMENT_ACCOUNTS) next.delete(next.keys().next().value!)
      this.enabling.add(uid)
      try { await this.persist(next) }
      finally { this.enabling.delete(uid) }
      // Switched off while this was being written: the "off" is queued after this write and saves the map without it.
      if (!current()) return null
      this.accounts.set(uid, at)
      while (this.accounts.size > MAX_PAYMENT_ACCOUNTS) this.forget(this.accounts.keys().next().value!)
      return at
    })
  }

  /** One write at a time, in the order asked for; a failed one does not stop the next. */
  private queue<T>(run: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.catch(() => {}).then(run)
    this.writeQueue = next
    return next
  }
}
