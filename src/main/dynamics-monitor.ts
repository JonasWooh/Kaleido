import { validFavorites } from '../shared/favorites'
import type { DynamicFeedPage, DynamicsGateway } from './bili/dynamics'
import { BiliApiError } from './bili/http'
import { RISK_CODES } from './reconnect'
import { ROOM_BATCH as RESOLVE_BATCH } from './bili/room-base'
import { emptyDynamicsData, type DynamicsData, type DynamicsPersistence } from './dynamics-store'
import {
  DEFAULT_DYNAMIC_REMINDERS, DYNAMIC_ID, MAX_DYNAMIC_ITEMS, NOTICE_DETAIL_LIMIT, compareDynamicIds, copyDynamicReminders, matchesDynamic, newerId, samePlain, type DynamicFilter,
  type DynamicAuthor, type DynamicItem, type DynamicNotice, type DynamicReminderSettings, type DynamicsMoreResult, type DynamicsState,
} from '../shared/dynamics'

/** Risk control: the follow feed is paused, 10 → 20 → 40 → 60 minutes while it keeps happening. */
const PAUSE_MINUTES = [10, 20, 40, 60]
/** Shared page budget for new arrivals and unfinished scans. */
const ROUND_PAGES = 3
/** "Load earlier" pages per click. */
const MORE_PAGES = 5
/** Between consecutive pages or lookups of one action. */
const STEP_MS = 1500
const RESOLVE_STEP_MS = 2000
/** After the favorites' uids arrive, the first round follows almost at once. */
const BASELINE_SOON_MS = 300
/** And after the window sends the favorites, if no round has succeeded yet in this run. */
const FAVORITES_SOON_MS = 500
/** Authors whose cached 图文 lack text are read again once per run, at most this many. */
const REPAIR_AUTHORS = 8
/** Counts of a card on screen are read again at most this often (also after a feed read brought them). */
const STAT_TTL_MS = 10 * 60_000
/** Between two of those reads: slower than a feed scan's pages, since they only refresh numbers. */
const STAT_STEP_MS = 1500
/** At most this many cards per request from the renderer. */
const STAT_BATCH = 30
const RESOLVE_RETRY_MS = 10 * 60_000
/**
 * After a "not logged in" that the login check did not confirm, the next round waits at least this long: a feed that
 * keeps saying it costs a round and a login check every five minutes, not every interval.
 */
const LOGIN_DOUBT_MS = 5 * 60_000
const REFRESH_MS = 10_000
const AUTHOR_MS = 5 * 60_000
/** A follow-state sighting older than this no longer counts. */
const FOLLOW_TTL_MS = 30 * 24 * 60 * 60_000
class FeedCursorError extends Error {}

interface Favorite { token: symbol; roomId: number; name: string; muted: boolean; appOnly: boolean }
/** An offset belongs to the endpoint that returned it, even if the page revealed a new follow status. */
interface AuthorPages { followFeed: boolean; first?: string; offset?: string }

export interface DynamicsMonitorDeps {
  gateway: DynamicsGateway
  /** The logged-in account; 0 when nobody is. */
  uid: () => number
  /** Resolves once the login state at startup is known. */
  ensureChecked?: () => Promise<void>
  /**
   * Bilibili answered "not logged in" (-101): the session may have expired, so the login is checked again. Settles once
   * that check has answered; an expired login has reached {@link DynamicsMonitor.accountChanged} by then.
   */
  loginRejected?: () => Promise<void> | void
  /** Favorite room → streamer uid, one room at a time: for whatever the batch lookup did not answer. */
  resolveUid: (roomId: number) => Promise<number>
  /** Many favorite rooms → uids in one request (at most 20 rooms); rooms it leaves out go to `resolveUid`. */
  resolveUids?: (roomIds: number[]) => Promise<Map<number, number>>
  /** One dynamic in full (`detail`), for fresh counts of the cards on screen. */
  detail?: (id: string) => Promise<DynamicItem>
  store: DynamicsPersistence
  publish: (state: DynamicsState) => void
  notify: (notice: DynamicNotice, system: DynamicNotice | undefined, all: readonly DynamicItem[]) => void
  now?: () => number
  /** For the ±10% jitter; fixed in tests. */
  random?: () => number
  autoPoll?: boolean
  /** Waits between steps of one action; tests resolve it at once. */
  pause?: (ms: number) => Promise<void>
  /** `publish` runs at most once per this many ms (default 1000; 0 publishes synchronously). */
  publishMs?: number
  /** One line per round and per failure; the main process's console by default. */
  log?: (message: string) => void
}

const wait = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))
const maxId = (items: readonly { id: string }[]): string | undefined => items.reduce<string | undefined>((max, item) => newerId(max, item.id), undefined)
const clock = (at: number): string => new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
/** What the tab's status line says after 检查失败: the message without advice to retry (the next round does), kept short. */
const failureText = (error: unknown): string => {
  const text = (error instanceof BiliApiError ? error.brief : error instanceof Error ? error.message : String(error)).trim() || '未知错误'
  return text.length > 60 ? `${text.slice(0, 59)}…` : text
}

/**
 * Polls the follow feed for favorites' dynamics. One round at a time; a request whose account changed while it was
 * in flight is discarded. Read-only: it never posts, likes, comments or forwards (a like the user clicks goes through
 * dynamic-interactions.ts and only lands here as {@link DynamicsMonitor.patchLike}).
 */
export class DynamicsMonitor {
  private settings = copyDynamicReminders(DEFAULT_DYNAMIC_REMINDERS)
  private configured = false
  private data: DynamicsData = emptyDynamicsData()
  private favorites: Favorite[] = []
  private generation = 0
  private disposed = false
  private loginRequired = false
  private checked = false
  private pausedUntil?: number
  private pauseLevel = 0
  private backoffRevision = 0
  /** The stored baseline came from an earlier run: its first round sums up what arrived meanwhile. */
  private summaryPending = false
  private timer?: ReturnType<typeof setTimeout>
  private soon?: number
  private pending?: Promise<void>
  private morePending?: { uid?: number; filter: DynamicFilter; task: Promise<DynamicsMoreResult> }
  private authorPages = new Map<number, AuthorPages>()
  private refreshedAt = -Infinity
  private authorReads = new Map<number, number>()
  private authorPending = new Map<number, Promise<void>>()
  private authorAttempts = new Map<number, number>()
  private queue: number[] = []
  private resolving = false
  private resolveFailures = new Map<number, number>()
  private publishedAt = -Infinity
  private publishTimer?: ReturnType<typeof setTimeout>
  private repairing = false
  private repaired = new Set<number>()
  /** A round succeeded since this run (or this account) began. */
  private checkedThisRun = false
  /** When each cached card last got its counts from Bilibili (this run only). */
  private statAt = new Map<string, number>()
  private statQueue: string[] = []
  private statRunning = false
  /** Rounds started in this run; `failure.round` says which one failed. */
  private rounds = 0
  /** The last round failed for a reason other than risk control or an expired login. Cleared by the next success. */
  private failure?: { at: number; message: string; round: number }

  constructor(private readonly deps: DynamicsMonitorDeps) {}

  private now(): number { return this.deps.now?.() ?? Date.now() }
  private log(message: string): void { (this.deps.log ?? console.log)(`[dynamics] ${message}`) }
  private pause(ms: number): Promise<void> { return (this.deps.pause ?? wait)(ms) }
  private paused(): boolean { return this.pausedUntil !== undefined && this.pausedUntil > this.now() }
  private save(lazy = false): void { this.deps.store.save(this.data, lazy) }

  configure(next: DynamicReminderSettings): void {
    const previous = this.settings
    this.settings = copyDynamicReminders(next)
    if (!this.configured) {
      this.configured = true
      this.data = this.deps.store.get()
      this.summaryPending = !!this.data.baseline
      if (!this.deps.ensureChecked) this.checked = true
      else void this.deps.ensureChecked().then(() => { this.checked = true; this.publish() }, () => this.publish())
    }
    if (previous.enabled !== next.enabled) {
      if (next.enabled) {
        this.loginRequired = false
        this.resolveMissing()
        this.schedule(1500)
      } else {
        // Re-enabling starts from a fresh baseline instead of a flood from the time it was off.
        this.generation++
        delete this.data.baseline; delete this.data.cursor; delete this.data.hasMore
        delete this.data.catchUp; delete this.data.repairRecent
        this.clearAuthorReads()
        this.summaryPending = false
        this.failure = undefined
        clearTimeout(this.timer); this.timer = undefined
        this.save()
      }
    } else if (previous.pollSeconds !== next.pollSeconds) this.schedule()
    this.publish()
  }

  /** Same list as the live monitor's; `dynamics: false` mutes a favorite here only. */
  setFavorites(value: unknown): void {
    if (!validFavorites(value)) throw new Error('无效的收藏列表')
    const seen = new Set<number>()
    const before = new Map(this.favorites.map(f => [f.roomId, f]))
    this.favorites = value.filter(v => !seen.has(v.roomId) && seen.add(v.roomId)).map(v => {
      const previous = before.get(v.roomId), muted = v.dynamics === false
      const token = previous && previous.muted === muted ? previous.token : Symbol()
      return { token, roomId: v.roomId, name: v.name, muted, appOnly: !!v.appOnly }
    })
    this.queue = this.queue.filter(roomId => seen.has(roomId))
    const active = new Set(this.authorList().map(a => a.uid))
    for (const uid of this.authorAttempts.keys()) if (!active.has(uid)) {
      this.authorReads.delete(uid); this.authorAttempts.delete(uid); this.authorPending.delete(uid); this.authorPages.delete(uid)
    }
    this.resolveMissing()
    this.publish()
    // The first round of a run starts before the window has sent its favorites, finds none and would otherwise wait a
    // whole interval (two minutes by default) while the tab says it is still reading.
    if (!this.checkedThisRun && this.favorites.length) this.schedule(FAVORITES_SOON_MS)
  }

  /** Login, logout or another account: everything but the room → uid map is dropped. */
  accountChanged(): void {
    this.generation++
    this.reset()
    this.loginRequired = false; this.pausedUntil = undefined; this.pauseLevel = 0
    this.refreshedAt = -Infinity; this.checkedThisRun = false
    this.publish()
    this.schedule(1500)
  }

  private reset(account?: number): void {
    this.clearAuthorReads()
    this.statAt.clear(); this.statQueue = []
    this.data = { ...emptyDynamicsData(this.data.uids), ...(account ? { account } : {}) }
    this.summaryPending = false
    this.failure = undefined
    this.save()
  }

  private clearAuthorReads(): void {
    this.authorPages.clear(); this.morePending = undefined
    this.authorReads.clear(); this.authorAttempts.clear(); this.authorPending.clear(); this.repaired.clear()
  }

  /** Favorites with a known uid, one entry per uid, in the favorites' order. */
  private authorList(): (Favorite & { uid: number })[] {
    const seen = new Set<number>()
    return this.favorites.flatMap(f => {
      const uid = this.data.uids[f.roomId]
      if (!uid || seen.has(uid)) return []
      seen.add(uid)
      return [{ ...f, uid }]
    })
  }

  private followed(uid: number): boolean | undefined {
    const entry = this.data.followed[uid]
    return entry && this.now() - entry.at < FOLLOW_TTL_MS ? entry.value : undefined
  }

  state(): DynamicsState {
    const list = this.authorList(), uids = new Set(list.map(a => a.uid))
    const verified = this.checked && !this.loginRequired && !!this.data.account && this.data.account === this.deps.uid()
    const items = verified ? this.data.items.filter(item => uids.has(item.uid)) : []
    const latest = new Map<number, DynamicItem>()
    const unread = new Map<number, number>()
    for (const item of items) {
      if (!latest.has(item.uid)) latest.set(item.uid, item)
      const mark = newerId(this.data.readMark, this.data.authorRead[item.uid])
      if (!mark || compareDynamicIds(item.id, mark) > 0) unread.set(item.uid, (unread.get(item.uid) ?? 0) + 1)
    }
    const now = this.now()
    const authors: DynamicAuthor[] = list.map(a => {
      const face = latest.get(a.uid)?.face, followed = verified ? this.followed(a.uid) : undefined
      const refreshAt = (this.authorAttempts.get(a.uid) ?? -Infinity) + REFRESH_MS
      return { roomId: a.roomId, uid: a.uid, name: a.name || latest.get(a.uid)?.name || `直播间 ${a.roomId}`, ...(face ? { face } : {}),
        ...(followed === undefined ? {} : { followed }), checkedAt: verified ? this.authorReads.get(a.uid) : undefined,
        hasMore: verified && !this.full() && !!this.authorPages.get(a.uid)?.offset,
        muted: a.muted, unread: a.muted ? 0 : (unread.get(a.uid) ?? 0), ...(verified && refreshAt > now ? { refreshAt } : {}) }
    })
    const status = !this.settings.enabled ? 'off' : this.checked && (this.loginRequired || !this.deps.uid()) ? 'login-required' : this.paused() ? 'paused' : 'ok'
    const refreshAt = this.refreshedAt + REFRESH_MS
    return {
      status, ...(status === 'paused' ? { pausedUntil: this.pausedUntil } : {}), ...(verified && this.data.checkedAt ? { checkedAt: this.data.checkedAt } : {}), ...(this.pending ? { checking: true } : {}),
      ...(status === 'ok' && this.failure ? { failedAt: this.failure.at, error: this.failure.message } : {}), ...(refreshAt > now ? { refreshAt } : {}),
      authors, resolving: this.favorites.filter(f => !this.data.uids[f.roomId]).length, items,
      ...(verified && this.data.readMark ? { readMark: this.data.readMark } : {}), authorRead: verified ? { ...this.data.authorRead } : {},
      unread: authors.reduce((sum, a) => sum + a.unread, 0), hasMore: verified && this.moreAvailable(), full: verified && this.full(),
    }
  }

  private publish(): void {
    const interval = this.deps.publishMs ?? 1000
    if (this.disposed) return
    if (interval <= 0) { this.deps.publish(this.state()); return }
    if (this.publishTimer) return
    const due = this.publishedAt + interval - this.now()
    const run = (): void => { this.publishTimer = undefined; if (this.disposed) return; this.publishedAt = this.now(); this.deps.publish(this.state()) }
    if (due <= 0) run()
    else this.publishTimer = setTimeout(run, due)
  }

  // ---- favorite → uid -------------------------------------------------------------------------------------------

  private resolveMissing(): void {
    if (!this.settings.enabled || this.disposed || this.paused()) return
    const now = this.now()
    for (const f of this.favorites) {
      const failed = this.resolveFailures.get(f.roomId)
      if (!this.data.uids[f.roomId] && !this.queue.includes(f.roomId) && (failed === undefined || now - failed >= RESOLVE_RETRY_MS)) this.queue.push(f.roomId)
    }
    void this.resolveQueue()
  }

  private resolutionLimited(error: unknown): boolean {
    if (!(error instanceof BiliApiError) || !RISK_CODES.has(error.code)) return false
    this.failed(error, () => !this.disposed && !this.paused())
    return true
  }

  private async resolveQueue(): Promise<void> {
    if (this.resolving) return
    this.resolving = true
    let resolved = false
    try {
      // One request answers up to 20 favorites; looking them up one by one, two seconds apart, took half a minute.
      const batch = this.deps.resolveUids
      if (batch) {
        const wanted = this.queue.filter(roomId => !this.data.uids[roomId] && this.favorites.some(f => f.roomId === roomId))
        for (let index = 0; index < wanted.length && !this.disposed && this.settings.enabled && !this.paused(); index += RESOLVE_BATCH) {
          if (index) await this.pause(RESOLVE_STEP_MS)
          if (this.disposed || !this.settings.enabled || this.paused()) break
          const chunk = wanted.slice(index, index + RESOLVE_BATCH).filter(id => this.queue.includes(id))
          if (!chunk.length) continue
          try {
            const found = await batch(chunk)
            for (const roomId of chunk) {
              const uid = found.get(roomId)
              if (uid === undefined || !Number.isSafeInteger(uid) || uid <= 0) continue
              this.data.uids[roomId] = uid
              this.resolveFailures.delete(roomId)
              resolved = true
            }
          } catch (error) {
            if (this.resolutionLimited(error)) break
            this.log(`批量识别主播失败，改为逐个识别：${error instanceof Error ? error.message : String(error)}`)
          }
        }
        this.queue = this.queue.filter(roomId => !this.data.uids[roomId])
        if (resolved) { this.save(); this.publish() }
      }
      while (this.queue.length && !this.disposed && this.settings.enabled && !this.paused()) {
        const roomId = this.queue.shift()!
        if (this.data.uids[roomId] || !this.favorites.some(f => f.roomId === roomId)) continue
        try {
          const uid = await this.deps.resolveUid(roomId)
          if (!Number.isSafeInteger(uid) || uid <= 0) throw new Error('没有主播 uid')
          this.data.uids[roomId] = uid
          this.resolveFailures.delete(roomId)
          resolved = true
          this.save(); this.publish()
        } catch (error) {
          if (this.resolutionLimited(error)) break
          this.resolveFailures.set(roomId, this.now())
        }
        if (this.queue.length) await this.pause(RESOLVE_STEP_MS)
      }
    } finally { this.resolving = false }
    // The first baseline (and the first round of a run) waited for the favorites' uids.
    if (resolved && (!this.data.baseline || !this.checkedThisRun)) this.schedule(BASELINE_SOON_MS)
  }

  // ---- rounds ----------------------------------------------------------------------------------------------------

  /** Bounded to one round at a time; failures keep the last known state. */
  poll(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    if (this.pending) return this.pending
    clearTimeout(this.timer); this.timer = undefined
    this.pending = this.round(++this.rounds).finally(() => {
      const soon = this.soon
      this.pending = undefined; this.soon = undefined
      this.publish()
      this.schedule(soon)
    })
    // The tab shows that a check is running (and its refresh button spins) until it ends.
    this.publish()
    return this.pending
  }

  /**
   * Asked for by the user: at most once per 10 seconds (the state's `refreshAt` says until when). Joins a round already
   * running. Rejects when the round it waited for failed, with what the status line says.
   */
  async refresh(uid?: unknown): Promise<void> {
    if (uid !== undefined) return this.author(uid, true)
    if (!this.pending) {
      if (this.paused() || this.now() - this.refreshedAt < REFRESH_MS) return
      this.refreshedAt = this.now()
    }
    const round = this.pending ? this.rounds : this.rounds + 1
    await this.poll()
    const failure = this.failure
    // The round printed it already; the IPC layer need not print it again.
    if (failure?.round === round) throw Object.assign(new Error(failure.message), { logged: true })
  }

  /** `failed`: the login state could not be checked (no network), for a round to show. */
  private async session(failed?: (error: unknown) => void): Promise<{ uid: number; check: () => boolean } | undefined> {
    if (!this.configured || !this.settings.enabled || this.disposed) return undefined
    const generation = this.generation
    try { await this.deps.ensureChecked?.() } catch (error) {
      if (generation === this.generation && this.settings.enabled && !this.disposed) failed?.(error)
      return undefined
    }
    this.checked = true
    const uid = this.deps.uid()
    if (generation !== this.generation || !this.settings.enabled || this.disposed) return undefined
    if (!uid) { this.publish(); return undefined }
    if (this.loginRequired || this.paused()) return undefined
    if (this.data.account !== uid) this.reset(uid)
    const backoffRevision = this.backoffRevision
    const check = (): boolean => generation === this.generation && uid === this.deps.uid() && this.settings.enabled &&
      !this.disposed && !this.loginRequired && this.backoffRevision === backoffRevision
    return { uid, check }
  }

  /** `round`: the feed round that failed, if it was one (see `confirmLogin`). */
  private failed(error: unknown, check: () => boolean, round?: number): void {
    if (!check()) return
    const code = error instanceof BiliApiError ? error.code : undefined
    // The pause and the login prompt say what happened instead.
    if (code !== undefined && (RISK_CODES.has(code) || code === -101)) this.failure = undefined
    if (code !== undefined && RISK_CODES.has(code)) {
      const minutes = PAUSE_MINUTES[Math.min(this.pauseLevel, PAUSE_MINUTES.length - 1)]
      this.pauseLevel++
      this.pausedUntil = this.now() + minutes * 60_000
      this.backoffRevision++
      this.log(`B 站限制了查询 [${code}]，${minutes} 分钟后重试`)
    } else if (code === -101) {
      this.loginRequired = true
      this.log('查询回复未登录，暂停动态查询并确认登录状态')
      this.confirmLogin(error, round)
    } else this.log(`查询失败，下一轮重试：${error instanceof Error ? error.message : String(error)}`)
    this.publish()
    if (this.paused() || this.loginRequired) this.schedule()
  }

  /**
   * A "not logged in" here is only a hint: the login check (`loginRejected`) decides. An expired login reaches
   * `accountChanged` before the check settles, which clears `loginRequired`. When the same account is still logged in
   * after it (nav said so, now or within the last half minute, or could not be asked), the refusal counts as a failed
   * round instead: the tab lists again and says the check failed, and the next round comes after `LOGIN_DOUBT_MS` at
   * the earliest. Before, the tab asked for a login the top bar did not, and nothing polled again until a restart.
   */
  private confirmLogin(error: unknown, round?: number): void {
    const rejected = this.deps.loginRejected
    if (!rejected) return
    const generation = this.generation, uid = this.deps.uid()
    void (async () => {
      try { await rejected() } catch { /* not answered: the login stands as far as is known */ }
      if (generation !== this.generation || !this.loginRequired || this.disposed || !this.settings.enabled || !uid || this.deps.uid() !== uid) return
      this.loginRequired = false
      if (round !== undefined) this.failure = { at: this.now(), message: failureText(error), round }
      this.log('登录状态未失效，稍后再查动态')
      this.publish()
      this.schedule(Math.max(LOGIN_DOUBT_MS, this.settings.pollSeconds * 1000))
    })()
  }

  private succeeded(): void { this.pauseLevel = 0; this.pausedUntil = undefined }

  private favoriteUids(): { all: Set<number>; watched: Set<number> } {
    const list = this.authorList()
    return { all: new Set(list.map(a => a.uid)), watched: new Set(list.filter(a => !a.muted).map(a => a.uid)) }
  }

  /** Adds items not cached yet, newest first, trimmed to the cache size. Returns what was actually kept. */
  private merge(items: DynamicItem[]): DynamicItem[] {
    const known = new Set(this.data.items.map(item => item.id)), added = items.filter(item => !known.has(item.id) && known.add(item.id))
    if (!added.length) return []
    const now = this.now()
    for (const item of added) if (!item.partial && item.stat) this.statAt.set(item.id, now)
    const next = [...this.data.items, ...added].sort((a, b) => compareDynamicIds(b.id, a.id)).slice(0, MAX_DYNAMIC_ITEMS)
    const kept = new Set(next.map(item => item.id))
    this.data.items = next
    for (const id of this.statAt.keys()) if (!kept.has(id)) this.statAt.delete(id)
    return added.filter(item => kept.has(item.id))
  }

  /**
   * A newer read of a cached id replaces it (newer counts, and a full copy for one that lacked text). Only a partial
   * copy, from the space feed's old shape, never replaces a full one. A read that brought nothing new keeps the cached
   * object. Returns whether any cached item changed.
   */
  private replaceKnown(items: DynamicItem[]): boolean {
    if (!items.length) return false
    const now = this.now()
    const fresh = new Map(items.map(item => [item.id, item]))
    let changed = false
    const next = this.data.items.map(item => {
      const read = fresh.get(item.id)
      if (!read) return item
      if (read.stat && !read.partial) this.statAt.set(item.id, now)
      if ((read.partial && !item.partial) || samePlain(item, read)) return item
      changed = true
      return read
    })
    if (changed) this.data.items = next
    return changed
  }

  /** Once per run: authors whose cached 图文 lack text (read before the space feed asked for the full shape). */
  private async repairPartial(): Promise<void> {
    if (this.repairing || this.paused()) return
    const generation = this.generation
    const uids = [...new Set(this.state().items.filter(item => item.partial || item.origin?.partial).map(item => item.uid))]
      .filter(uid => !this.repaired.has(uid)).slice(0, REPAIR_AUTHORS)
    if (!uids.length) return
    this.repairing = true
    try {
      for (const uid of uids) {
        if (this.disposed || !this.settings.enabled || this.paused()) break
        this.repaired.add(uid)
        await this.pause(STEP_MS)
        if (generation !== this.generation) break
        await this.author(uid).catch(() => {})
      }
    } finally { this.repairing = false }
  }

  /** A like the user just made: the cached card shows it at once, and keeps it across restarts. */
  patchLike(id: string, liked: boolean, count?: number): void {
    let changed = false
    const patch = <T extends DynamicItem>(item: T): T => {
      if (item.id !== id || !item.stat || (item.stat.liked === liked && (count === undefined || item.stat.like === count))) return item
      changed = true
      const like = count ?? Math.max(0, item.stat.like + (liked ? 1 : -1))
      return { ...item, stat: { ...item.stat, liked, like } }
    }
    this.data.items = this.data.items.map(patch)
    if (changed) { this.save(); this.publish() }
  }

  /**
   * The cards on screen want current counts (cards cached before counts were kept have none at all). Each is read
   * once with `detail`, 1.5 s apart, at most every 10 minutes; a feed read that brought counts counts too. A newer call
   * replaces what is still waiting, so scrolling past cards does not leave a backlog. Stops while paused; risk control
   * met here pauses everything like any other request, and a read that succeeds does not reset that pause's escalation
   * (only a feed round or an author read does). New counts are saved lazily.
   */
  refreshStats(ids: unknown): void {
    if (!Array.isArray(ids) || ids.length > 200) throw new Error('无效的动态列表')
    if (!this.deps.detail) return
    const now = this.now(), cached = new Set(this.data.items.map(item => item.id))
    this.statQueue = [...new Set(ids.filter((id): id is string => typeof id === 'string' && DYNAMIC_ID.test(id) && cached.has(id)))]
      .filter(id => now - (this.statAt.get(id) ?? -Infinity) >= STAT_TTL_MS).slice(0, STAT_BATCH)
    void this.runStats()
  }

  private async runStats(): Promise<void> {
    if (this.statRunning) return
    this.statRunning = true
    try {
      while (this.statQueue.length && !this.disposed && this.settings.enabled && !this.paused()) {
        const session = await this.session()
        if (!session || !session.check()) break
        const id = this.statQueue.shift()
        if (id === undefined) break
        if (!this.data.items.some(item => item.id === id)) continue
        this.statAt.set(id, this.now())
        try {
          const item = await this.deps.detail!(id)
          if (!session.check()) break
          // Counts that did not move are neither written nor pushed: the window re-renders nothing for them. Those
          // that did wait for the next ordinary save (or up to half a minute) instead of a whole-file write each.
          if (this.replaceKnown([item])) { this.save(true); this.publish() }
        } catch (error) {
          // A deleted dynamic or a network error waits out the 10 minutes; risk control pauses everything.
          this.failed(error, session.check)
        }
        if (this.statQueue.length) await this.pause(STAT_STEP_MS)
      }
    } finally { this.statRunning = false }
  }

  /** A fresh read of one item (opening its comments): newer counts and text replace the cached copy. */
  refreshItem(item: DynamicItem): void {
    if (this.replaceKnown([item])) { this.save(); this.publish() }
  }

  private sighted(page: DynamicFeedPage, uids: Set<number>, fromFollowFeed: boolean): void {
    const at = this.now()
    if (fromFollowFeed) for (const item of page.items) if (uids.has(item.uid)) this.data.followed[item.uid] = { value: true, at }
    for (const [uid, value] of page.following) if (uids.has(uid) && (!fromFollowFeed || value)) this.data.followed[uid] = { value, at }
  }

  /**
   * Follow pages interleave older live cards with newer posts. Only the tail of the ordinary
   * timeline can end a scan. Stage the pages and both cursors together so a failed request
   * cannot move the checkpoint past data we didn't save.
   */
  private async scan(baseline: string, count: number, check: () => boolean) {
    const pages: DynamicFeedPage[] = [], visited = new Set<string>()
    // Once full, older cards would be trimmed immediately, even if the original gap went further back.
    const oldest = this.full() ? this.data.items.at(-1)?.id : undefined
    let next = baseline, gap = this.data.catchUp
    const scanFrom = async (start: string, until: string, repair = false): Promise<string | undefined> => {
      let offset = start, reached = false
      while (pages.length < ROUND_PAGES) {
        if (pages.length) await this.pause(STEP_MS)
        if (!check()) return
        if (visited.has(offset)) throw new FeedCursorError('动态分页重复')
        visited.add(offset)
        const page = await this.deps.gateway.feed(offset)
        if (!check()) return
        pages.push(page)
        if (!offset) next = newerId(baseline, page.baseline ?? maxId(page.items)) ?? baseline
        if (!page.hasMore) return
        const tail = page.items.findLast(item => item.kind !== 'live' && !item.pinned)
        if (tail && oldest && compareDynamicIds(tail.id, oldest) <= 0) return
        if (tail && compareDynamicIds(tail.id, until) <= 0) reached = true
        if (reached && !repair) return
        if (!page.offset || visited.has(page.offset)) throw new FeedCursorError('动态分页没有前进')
        offset = page.offset
      }
      return reached ? undefined : offset
    }

    if (gap?.offset === '') {
      // A rejected continuation is retried from the head without rolling back the update baseline.
      const offset = await scanFrom('', gap.until)
      if (!check()) return
      gap = offset ? { offset, until: gap.until } : undefined
    } else if (count || this.data.repairRecent) {
      const offset = await scanFrom('', baseline, this.data.repairRecent)
      if (!check()) return
      // A second burst can exceed the budget before we resume the first. Keep the older
      // lower bound: rereading the overlap is safe, dropping either interval is not.
      if (offset) gap = { offset, until: gap?.until ?? baseline }
    }
    if (gap && pages.length < ROUND_PAGES) {
      const headPages = pages.length, { until } = gap
      try {
        const offset = await scanFrom(gap.offset, until)
        if (!check()) return
        gap = offset ? { offset, until } : undefined
      } catch (error) {
        if (!check()) return
        const code = error instanceof BiliApiError ? error.code : undefined
        if (code !== undefined && (RISK_CODES.has(code) || code === -101)) throw error
        if (error instanceof FeedCursorError || code === -400 || code === 400) {
          gap = { offset: '', until }
          if (!headPages) { this.data.catchUp = gap; this.save() }
        }
        if (!headPages) throw error
        // A slow or broken older page must not hold back successfully fetched new posts.
        pages.length = headPages
        this.log('补读动态失败，下轮继续')
      }
    }
    return { pages, next, gap }
  }

  /** Kept for the status line (and a manual check waiting for this round), unless the error pauses or asks for a login. */
  private roundFailed(round: number, error: unknown): void {
    const code = error instanceof BiliApiError ? error.code : undefined
    if (code !== undefined && (RISK_CODES.has(code) || code === -101)) return
    this.failure = { at: this.now(), message: failureText(error), round }
  }

  private async round(id: number): Promise<void> {
    const session = await this.session(error => {
      this.roundFailed(id, error)
      this.log(`确认登录状态失败，下一轮重试：${failureText(error)}`)
    })
    if (!session || !session.check()) return
    const { check } = session
    const watched = new Set(this.authorList().filter(a => !a.muted).map(a => a.token))
    this.resolveMissing()
    // Nothing to check (every favorite muted): an earlier failure no longer says anything.
    if (!watched.size) { this.failure = undefined; return }
    try {
      if (!this.data.baseline) {
        // The first baseline waits until every favorite has a uid, so their items on this page are kept.
        if (this.queue.length || this.resolving) { this.failure = undefined; return }
        const page = await this.deps.gateway.feed()
        if (!check()) return
        const baseline = page.baseline ?? maxId(page.items)
        if (!baseline) return
        const { all } = this.favoriteUids()
        this.sighted(page, all, true)
        const favorites = page.items.filter(item => all.has(item.uid))
        this.replaceKnown(favorites)
        this.merge(favorites)
        this.data.baseline = baseline
        this.data.cursor = page.offset; this.data.hasMore = page.hasMore && !!page.offset
        // What was there before the feature was turned on is not new.
        this.data.readMark ??= newerId(baseline, maxId(this.data.items))
        this.log(`已建立动态基线，缓存 ${this.data.items.length} 条收藏动态`)
        this.finish()
        return
      }
      const baseline = this.data.baseline
      const count = await this.deps.gateway.updateCount(baseline)
      if (!check()) return
      if (!count && !this.data.catchUp && !this.data.repairRecent) { this.log('关注动态没有更新'); this.finish(); return }
      const result = await this.scan(baseline, count, check)
      if (!result || !check()) return
      const { pages, next, gap } = result
      const { all } = this.favoriteUids()
      const seen = pages.flatMap(page => page.items).filter(item => all.has(item.uid))
      const since = this.data.catchUp?.until ?? baseline
      for (const page of pages) this.sighted(page, all, true)
      this.replaceKnown(seen)
      // Late arrivals and previously missed cards belong in the list even below the baseline.
      const added = this.merge(seen)
      this.data.baseline = next
      if (gap) this.data.catchUp = gap
      else delete this.data.catchUp
      delete this.data.repairRecent
      const summary = this.summaryPending
      const eligible = new Map(this.authorList().filter(a => !a.muted && watched.has(a.token)).map(a => [a.uid, a]))
      const remind = added.filter(item => compareDynamicIds(item.id, since) > 0 && eligible.has(item.uid) &&
        item.kind !== 'live' && (item.kind === 'other' || this.settings.kinds[item.kind]))
      this.log(`关注动态更新 ${count} 条，读取 ${pages.length} 页，收藏新动态 ${added.length} 条，提醒 ${remind.length} 条`)
      this.finish()
      if (remind.length) {
        // Filter the full batch *before* reducing a summary. Neither its count nor its text may
        // disclose a favorite marked as in-app only, even when more than 20 updates arrive together.
        const notice = (items: DynamicItem[]): DynamicNotice => ({
          items: summary && items.length > NOTICE_DETAIL_LIMIT ? [] : items.slice(0, NOTICE_DETAIL_LIMIT),
          count: items.length, authors: new Set(items.map(item => item.uid)).size, summary,
        })
        const app = notice(remind)
        const system = this.settings.system ? remind.filter(item => !eligible.get(item.uid)?.appOnly) : []
        this.deps.notify(app, !system.length ? undefined : system.length === remind.length ? app : notice(system), remind)
      }
    } catch (error) {
      if (check()) this.roundFailed(id, error)
      this.failed(error, check, id)
    }
  }

  private finish(): void {
    this.succeeded()
    this.failure = undefined
    this.summaryPending = false
    this.data.checkedAt = this.now()
    this.checkedThisRun = true
    this.save(); this.publish()
    void this.repairPartial()
  }

  /** The cache keeps the newest items; once full, anything older would be trimmed again right away. */
  private full(): boolean { return this.data.items.length >= MAX_DYNAMIC_ITEMS }
  private moreAvailable(): boolean { return !this.full() && this.data.hasMore !== false && !!this.data.cursor }

  /** Only identical requests may share a result: the count is specific to the current selection. */
  async more(uid?: unknown, filter: unknown = 'all'): Promise<DynamicsMoreResult> {
    if (uid !== undefined && (typeof uid !== 'number' || !Number.isSafeInteger(uid) || uid <= 0)) throw new Error('无效的用户')
    if (filter !== 'all' && filter !== 'draw' && filter !== 'video' && filter !== 'forward') throw new Error('无效的动态类型')
    const pending = this.morePending
    if (pending) {
      if (pending.uid === uid && pending.filter === filter) return pending.task
      throw new Error('正在加载动态，请稍后重试')
    }
    const task = this.readMore(uid, filter).finally(() => {
      if (this.morePending?.task === task) this.morePending = undefined
    })
    this.morePending = { uid, filter, task }
    return task
  }

  private authorPage(uid: number, followFeed: boolean, offset?: string): Promise<DynamicFeedPage> {
    return followFeed ? this.deps.gateway.followedAuthor(uid, offset) : this.deps.gateway.author(uid, offset)
  }

  /** A kind filter shares the cursor: skipped kinds are cached and immediately available when switching tabs. */
  private async readMore(uid: number | undefined, filter: DynamicFilter): Promise<DynamicsMoreResult> {
    if (this.paused()) throw new Error(`B 站暂时限制了查询，${clock(this.pausedUntil!)} 后重试`)
    const favorite = uid === undefined ? undefined : this.authorList().find(a => a.uid === uid)
    if (uid !== undefined && !favorite) throw new Error('该账号不在收藏里')
    const session = await this.session()
    if (!session || !session.check()) throw new Error('请先开启动态提醒并登录')
    if (uid !== undefined) await this.authorPending.get(uid)
    const pages = uid === undefined ? undefined : this.authorPages.get(uid)
    const check = () => session.check() && (!favorite || (this.authorPages.get(favorite.uid) === pages &&
      this.authorList().some(a => a.uid === favorite.uid && a.token === favorite.token)))
    if (!check()) throw new Error('动态列表已变化，请重新加载')
    if (this.full()) return { added: 0, hasMore: false, full: true }
    if (uid === undefined ? !this.data.baseline : !pages) throw new Error('还在第一次读取，请稍后重试')
    const cursor = () => pages ? pages.offset : this.data.hasMore !== false ? this.data.cursor : undefined
    const visited = new Set<string>()
    let added = 0
    try {
      for (let index = 0; index < MORE_PAGES && cursor() && !this.full(); index++) {
        if (index) await this.pause(STEP_MS)
        if (!check()) throw new Error('动态列表已变化，请重新加载')
        const offset = cursor()
        if (!offset || this.full()) break
        visited.add(offset)
        const page = favorite && pages ? await this.authorPage(favorite.uid, pages.followFeed, offset) : await this.deps.gateway.feed(offset)
        if (!check()) throw new Error('动态列表已变化，请重新加载')
        if (page.hasMore && (!page.offset || visited.has(page.offset))) throw new FeedCursorError('动态分页没有前进')
        const { all, watched } = this.favoriteUids()
        const scope = favorite ? new Set([favorite.uid]) : all
        this.sighted(page, scope, pages?.followFeed ?? true)
        const favorites = page.items.filter(item => scope.has(item.uid))
        this.replaceKnown(favorites)
        added = this.merge(favorites).filter(item => matchesDynamic(item, filter, uid, !watched.has(item.uid))).length
        if (pages) pages.offset = page.hasMore ? page.offset : undefined
        else { this.data.cursor = page.offset; this.data.hasMore = page.hasMore }
        this.succeeded()
        this.save(); this.publish()
        if (added) break
      }
    } catch (error) { this.failed(error, check); throw error }
    return { added, hasMore: !this.full() && !!cursor(), ...(this.full() ? { full: true } : {}) }
  }

  /** Selection uses a five-minute cache. Explicit refresh can retry after ten seconds. */
  async author(uid: unknown, manual = false): Promise<void> {
    if (typeof uid !== 'number' || !Number.isSafeInteger(uid) || uid <= 0) throw new Error('无效的用户')
    const favorite = this.authorList().find(a => a.uid === uid)
    if (!favorite) throw new Error('该账号不在收藏里')
    const session = await this.session()
    if (!session || !session.check() || !this.favorites.some(a => a.token === favorite.token)) return
    const pending = this.authorPending.get(uid)
    if (pending) return pending
    const now = this.now()
    if (now - (this.authorAttempts.get(uid) ?? -Infinity) < REFRESH_MS ||
        (!manual && now - (this.authorReads.get(uid) ?? -Infinity) < AUTHOR_MS)) return
    this.authorAttempts.set(uid, now)
    const task = this.readAuthor(uid, favorite.token, session.check).finally(() => {
      if (this.authorPending.get(uid) === task) this.authorPending.delete(uid)
    })
    this.authorPending.set(uid, task)
    return task
  }

  private async readAuthor(uid: number, token: symbol, check: () => boolean): Promise<void> {
    try {
      const followFeed = this.followed(uid) === true
      const page = await this.authorPage(uid, followFeed)
      if (!check() || !this.authorList().some(a => a.uid === uid && a.token === token)) return
      this.succeeded()
      this.authorReads.set(uid, this.now())
      const first = page.hasMore ? page.offset : undefined
      const previous = this.authorPages.get(uid)
      if (!previous || previous.followFeed !== followFeed || previous.first !== first) {
        this.authorPages.set(uid, { followFeed, first, offset: first })
      }
      this.sighted(page, new Set([uid]), followFeed)
      const own = page.items.filter(item => item.uid === uid)
      this.replaceKnown(own)
      this.merge(own)
      this.save(); this.publish()
    } catch (error) {
      if (!check()) return
      this.failed(error, check)
      if (!this.paused() && !this.loginRequired) throw error
    }
  }

  /** Without a uid everything cached is read; with one, only that author is (the global mark stays). */
  read(uid?: unknown): void {
    if (uid !== undefined && (typeof uid !== 'number' || !Number.isSafeInteger(uid) || uid <= 0)) throw new Error('无效的用户')
    const items = this.state().items.filter(item => uid === undefined || item.uid === uid), latest = maxId(items)
    if (!latest) return
    if (uid === undefined) {
      if (this.data.readMark && compareDynamicIds(latest, this.data.readMark) <= 0) return
      this.data.readMark = latest
    } else {
      const current = newerId(this.data.readMark, this.data.authorRead[uid])
      if (current && compareDynamicIds(latest, current) <= 0) return
      this.data.authorRead[uid] = latest
    }
    this.save(); this.publish()
  }

  private schedule(delay?: number): void {
    // A round in flight schedules the next one when it ends; an earlier time asked for meanwhile still applies then.
    if (this.pending) { if (delay !== undefined) this.soon = Math.min(this.soon ?? delay, delay); return }
    clearTimeout(this.timer); this.timer = undefined
    if (this.disposed || this.deps.autoPoll === false || !this.configured || !this.settings.enabled || this.loginRequired) return
    let ms = delay ?? this.settings.pollSeconds * 1000 * (0.9 + 0.2 * (this.deps.random ?? Math.random)())
    if (this.paused()) ms = Math.max(ms, this.pausedUntil! - this.now())
    this.timer = setTimeout(() => { this.timer = undefined; void this.poll() }, ms)
  }

  dispose(): void {
    this.disposed = true; this.generation++
    clearTimeout(this.timer); clearTimeout(this.publishTimer)
    this.timer = undefined; this.publishTimer = undefined; this.queue = []
  }
}
