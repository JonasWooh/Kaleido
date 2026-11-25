import type { RevenueCatalog, RevenueReceipt, RevenueSource } from '@shared/types'
import { isDailySuperChatTier } from '../../shared/superChatEligibility'

export interface CachedCatalog { value: RevenueCatalog; at: number; stale?: boolean }
export type Catalogs = Partial<Record<RevenueSource, CachedCatalog>>

/** One room/account's in-memory display cache; never used to authorize or price a payment. */
export class RevenueCatalogCache {
  private entries: Catalogs = {}
  private pending = new Map<RevenueSource, Promise<CachedCatalog | undefined>>()
  private epoch = 0
  constructor(private readonly fetch: (source: RevenueSource, fresh: boolean) => Promise<RevenueCatalog>, private readonly now = Date.now) {}
  snapshot(): Catalogs { return { ...this.entries } }
  fresh(source: RevenueSource): boolean {
    const entry = this.entries[source]
    return !!entry && !entry.stale && this.now() - entry.at < 30_000
  }
  read(source: RevenueSource, force = false): Promise<CachedCatalog | undefined> {
    const pending = this.pending.get(source)
    if (pending && !force) return pending
    const epoch = this.epoch
    const promise = this.fetch(source, force).then(value => {
      if (epoch !== this.epoch || this.pending.get(source) !== promise) return undefined
      const entry = { value, at: this.now() }
      this.entries[source] = entry
      return entry
    }).finally(() => { if (this.pending.get(source) === promise) this.pending.delete(source) })
    this.pending.set(source, promise)
    return promise
  }
  invalidate(): void {
    this.epoch++; this.pending.clear()
    for (const source of Object.keys(this.entries) as RevenueSource[]) this.entries[source] = { ...this.entries[source]!, stale: true }
  }
  paid(receipt: RevenueReceipt): void {
    this.invalidate()
    for (const entry of Object.values(this.entries)) {
      entry.value = { ...entry.value, wallet: receipt.wallet ?? entry.value.wallet }
      if (entry.value.source === 'superchat') entry.value = { ...entry.value, tiers: receipt.superChatTiers ?? entry.value.tiers.map(tier =>
        isDailySuperChatTier(tier) ? { ...tier, eligibility: { status: 'unknown', reason: '赠送后资格待刷新' } } : tier) }
    }
  }
}
