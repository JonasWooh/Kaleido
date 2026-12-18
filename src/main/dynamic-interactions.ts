import type { ReplyGateway } from './bili/replies'
import { validReplyText } from './bili/replies'
import {
  DYNAMIC_ID, MAX_REPLY_LENGTH, validReplyTarget,
  type DynamicItem, type DynamicLikeResult, type ReplyChildPage, type ReplyEmoteCatalog, type ReplyEmotePack, type ReplyItem, type ReplyPage, type ReplySort, type ReplyTarget,
} from '../shared/dynamics'

/** After a comment is posted, the next one waits this long, so a double press never posts twice. */
const POST_GAP_MS = 3000
/** The emote panel changes rarely (a bought pack); it is read once per account per half hour. */
const EMOTE_TTL_MS = 30 * 60_000
/** What an account has unlocked changes when it charges: kept for a few minutes only. */
const CHARGE_TTL_MS = 5 * 60_000
const RPID =/^[1-9]\d{0,19}$/

export interface DynamicInteractionDeps {
  uid: () => number
  csrf: () => string | undefined
  ensureChecked: () => Promise<void>
  gateway: ReplyGateway
  detail: (id: string) => Promise<DynamicItem>
  /** The cached card follows a like or a fresh read. */
  liked: (id: string, liked: boolean) => void
  refreshed: (item: DynamicItem) => void
  now?: () => number
}

const page = (value: unknown): number => {
  if (value === undefined) return 1
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 500) throw new Error('无效的页码')
  return value as number
}
const target = (value: unknown): ReplyTarget => {
  if (!validReplyTarget(value)) throw new Error('这条动态不能在这里查看评论')
  return { oid: value.oid, type: value.type }
}
const rpid = (value: unknown, what = '评论'): string => {
  if (typeof value !== 'string' || !RPID.test(value)) throw new Error(`无效的${what}`)
  return value
}
/** The panel's 刷新: true reads past the cache. Left out means false; anything else is refused. */
const fresh = (value: unknown): boolean => {
  if (value !== undefined && typeof value !== 'boolean') throw new Error('无效的刷新请求')
  return value === true
}

/**
 * Likes and comments for the 动态 tab. Reading comments works logged out (Bilibili then sends only the first three);
 * every write needs the login and runs only because the user clicked: nothing here is called on a timer.
 */
export class DynamicInteractions {
  private generation = 0
  private likes = new Set<string>()
  private posting = false
  private postedAt = -Infinity
  private emoteCache?: { uid: number; at: number; value: ReplyEmoteCatalog }
  private emotePending?: Promise<ReplyEmoteCatalog>
  private chargeCache = new Map<string, { at: number; value: ReplyEmotePack | null }>()
  private chargePending = new Map<string, Promise<ReplyEmotePack | null>>()

  constructor(private readonly deps: DynamicInteractionDeps) {}

  private now(): number { return this.deps.now?.() ?? Date.now() }

  /** Login, logout or another account: anything in flight is discarded when it returns. */
  accountChanged(): void {
    this.generation++; this.emoteCache = undefined; this.emotePending = undefined
    this.chargeCache.clear(); this.chargePending.clear()
  }

  /**
   * The comment emote panel; read-only. One request at a time, cached per account. `refresh` (the panel's 刷新) skips
   * the cache, but joins a read already on its way rather than sending a second.
   */
  async emotes(refresh?: unknown): Promise<ReplyEmoteCatalog> {
    const again = fresh(refresh)
    const { check } = await this.session(false)
    const uid = this.deps.uid(), cached = this.emoteCache
    if (!again && cached && cached.uid === uid && this.now() - cached.at < EMOTE_TTL_MS) return cached.value
    const pending = this.emotePending ??= this.deps.gateway.emotes().finally(() => { if (this.emotePending === pending) this.emotePending = undefined })
    const value = await pending
    check()
    this.emoteCache = { uid, at: this.now(), value }
    return value
  }

  /**
   * The 充电表情 of the UP whose post is being commented on, or null when there are none; read-only. A failed read is
   * not kept, so the next opening asks again. `refresh` skips the cache like the panel's; one read per account and UP
   * is still the most on its way.
   */
  async chargeEmotes(up: unknown, refresh?: unknown): Promise<ReplyEmotePack | null> {
    if (typeof up !== 'number' || !Number.isSafeInteger(up) || up < 1) throw new Error('无效的 UP')
    const again = fresh(refresh)
    const { check } = await this.session(false)
    const uid = this.deps.uid(), key = `${uid}:${up}`, cached = this.chargeCache.get(key)
    if (!again && cached && this.now() - cached.at < CHARGE_TTL_MS) return cached.value
    let pending = this.chargePending.get(key)
    if (!pending) {
      pending = this.deps.gateway.chargeEmotes(up).then(pack => pack ?? null).finally(() => this.chargePending.delete(key))
      this.chargePending.set(key, pending)
    }
    const value = await pending
    check()
    if (this.chargeCache.size >= 50) this.chargeCache.delete(this.chargeCache.keys().next().value!)
    this.chargeCache.set(key, { at: this.now(), value })
    return value
  }

  /**
   * `check` throws once the account changed: before a write, so it is never sent with the wrong account, and after a
   * read, whose answer belongs to the old one. `same` only tells: after a write that went through, the result is
   * still a success (it was made with the original account), only this account's caches are left alone.
   */
  private async session(login: boolean): Promise<{ csrf: string; check: () => void; same: () => boolean }> {
    const generation = this.generation, originalUid = this.deps.uid(), originalCsrf = this.deps.csrf()
    await this.deps.ensureChecked()
    if (generation !== this.generation || (login && (originalUid !== this.deps.uid() || originalCsrf !== this.deps.csrf())))
      throw new Error('登录账号已变化，请重新打开')
    const uid = this.deps.uid(), csrf = this.deps.csrf()
    if (login && (!uid || !csrf)) throw new Error('请先登录')
    const same = (): boolean => generation === this.generation && uid === this.deps.uid() && csrf === this.deps.csrf()
    const check = (): void => { if (!same()) throw new Error('登录账号已变化，请重新打开') }
    return { csrf: csrf ?? '', check, same }
  }

  async detail(id: unknown): Promise<DynamicItem> {
    if (typeof id !== 'string' || !DYNAMIC_ID.test(id)) throw new Error('无效的动态')
    const { check } = await this.session(false)
    const item = await this.deps.detail(id)
    check()
    this.deps.refreshed(item)
    return item
  }

  async like(id: unknown, liked: unknown): Promise<DynamicLikeResult> {
    if (typeof id !== 'string' || !DYNAMIC_ID.test(id) || typeof liked !== 'boolean') throw new Error('无效的动态')
    if (this.likes.has(id)) throw new Error('正在处理上一次点赞')
    this.likes.add(id)
    try {
      const { csrf, check, same } = await this.session(true)
      check()
      await this.deps.gateway.likeDynamic(id, liked, csrf)
      // Sent and accepted: a success even if the account changed meanwhile, but the cache now belongs to another one.
      if (same()) this.deps.liked(id, liked)
      return { liked }
    } finally { this.likes.delete(id) }
  }

  async replies(where: unknown, sort: unknown, at?: unknown): Promise<ReplyPage> {
    const t = target(where), n = page(at)
    if (sort !== 'hot' && sort !== 'new') throw new Error('无效的排序')
    const { check } = await this.session(false)
    const result = await this.deps.gateway.list(t, sort as ReplySort, n)
    check()
    return result
  }

  async children(where: unknown, root: unknown, at?: unknown): Promise<ReplyChildPage> {
    const t = target(where), r = rpid(root), n = page(at)
    const { check } = await this.session(false)
    const result = await this.deps.gateway.children(t, r, n)
    check()
    return result
  }

  async likeReply(where: unknown, id: unknown, liked: unknown): Promise<void> {
    const t = target(where), r = rpid(id)
    if (typeof liked !== 'boolean') throw new Error('无效的操作')
    const key = `${t.type}:${t.oid}:${r}`
    if (this.likes.has(key)) throw new Error('正在处理上一次点赞')
    this.likes.add(key)
    try {
      const { csrf, check } = await this.session(true)
      check()
      await this.deps.gateway.likeReply(t, r, liked, csrf)
    } finally { this.likes.delete(key) }
  }

  /** `reply` answers a comment: `root` is the top-level comment, `parent` the one being answered. */
  async post(where: unknown, message: unknown, reply?: unknown): Promise<ReplyItem | null> {
    const t = target(where)
    if (!validReplyText(message)) throw new Error(typeof message === 'string' && message.length > MAX_REPLY_LENGTH ? `评论最多 ${MAX_REPLY_LENGTH} 字` : '评论不能为空')
    let answer: { root: string; parent: string } | undefined
    if (reply !== undefined && reply !== null) {
      const r = reply as { root?: unknown; parent?: unknown }
      answer = { root: rpid(r.root, '回复对象'), parent: rpid(r.parent, '回复对象') }
    }
    if (this.posting) throw new Error('正在发布上一条评论')
    if (this.now() - this.postedAt < POST_GAP_MS) throw new Error('发得太快了，请稍等几秒')
    this.posting = true
    try {
      const { csrf, check } = await this.session(true)
      check()
      const posted = await this.deps.gateway.post(t, message.trim(), csrf, answer)
      this.postedAt = this.now()
      // Published, with the account it was sent with: saying it failed would invite posting it a second time.
      return posted ?? null
    } finally { this.posting = false }
  }
}
