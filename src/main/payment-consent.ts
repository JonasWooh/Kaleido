import { readFile } from 'node:fs/promises'
import { atomicWrite } from './atomic-file'
import { MAX_PAYMENT_ACCOUNTS, parsePaymentAccounts, serializePaymentAccounts, validPaymentUid } from '../shared/payments'

/**
 * Which accounts have switched payments on (uid → when). Payments check `allowed` synchronously right before they
 * are sent, so the map in memory is the authority: switching off takes effect at once, before the file is written;
 * switching on only after the file is, so a failed save leaves the account locked.
 */
export class PaymentConsentStore {
  private accounts = new Map<number, number>()
  /** Bumped by every "off", so an earlier "on" is invalidated whether queued or already writing. */
  private revisions = new Map<number, number>()
  private enabling = new Set<number>()
  private writeQueue: Promise<unknown> = Promise.resolve()

  constructor(private readonly file: string, private readonly now: () => number = Date.now,
    private readonly write: (file: string, text: string) => Promise<void> = atomicWrite) {}

  /** A missing or damaged file means no account has switched payments on. */
  async load(): Promise<void> {
    try { this.accounts = parsePaymentAccounts(JSON.parse(await readFile(this.file, 'utf8'))) }
    catch { this.accounts = new Map() }
  }

  allowed(uid: number): boolean { return validPaymentUid(uid) && this.accounts.has(uid) }

  enabledAt(uid: unknown): number | null { return validPaymentUid(uid) ? this.accounts.get(uid) ?? null : null }

  /** Returns when payments were switched on for the account, or null once they are off. */
  async set(uid: unknown, on: unknown): Promise<number | null> {
    if (!validPaymentUid(uid) || typeof on !== 'boolean') throw new Error('无效的付款设置')
    if (!on) {
      this.revisions.set(uid, (this.revisions.get(uid) ?? 0) + 1)
      const had = this.accounts.delete(uid)
      if (!had && !this.enabling.has(uid)) return null
      try { await this.queue(() => this.write(this.file, serializePaymentAccounts(this.accounts))) }
      catch (error) { throw new Error(`付款功能已在本次运行中关闭，但保存失败，下次启动可能恢复为启用：${error instanceof Error ? error.message : String(error)}`) }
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
      try { await this.write(this.file, serializePaymentAccounts(next)) }
      finally { this.enabling.delete(uid) }
      // Switched off while this was being written: the "off" is queued after this write and saves the map without it.
      if (!current()) return null
      this.accounts.set(uid, at)
      while (this.accounts.size > MAX_PAYMENT_ACCOUNTS) this.accounts.delete(this.accounts.keys().next().value!)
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
