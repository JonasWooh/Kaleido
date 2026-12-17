import {
  CHARGE_EMOTE_CODE, MAX_REPLY_LENGTH, REPLY_CHILD_PAGE_SIZE, REPLY_PAGE_SIZE, dynamicUrl,
  type DynamicEmote, type ReplyChildPage, type ReplyEmote, type ReplyEmoteCatalog, type ReplyEmotePack, type ReplyItem, type ReplyPage, type ReplySort, type ReplyTarget,
} from '../../shared/dynamics'
import { parseChargeEmoticonPack } from './emoticons'
import { biliData } from './http'
import { biliImage } from '../../shared/biliImage'

/**
 * Comments under a dynamic. The two lists are GETs whose fields come from the anonymous probe of 2026-11-26
 * (tests/research/dynamics-anon-probe.ts): `x/v2/reply` gives `page { num, size, count }` and `replies[]` with
 * `rpid_str`, `mid`, `member { uname, avatar, level_info }`, `content { message, emote, pictures }`, `like`, `action`,
 * `ctime`, `rcount`, `root_str` and a `replies` preview; `x/v2/reply/reply` gives the same entries under one comment.
 * Logged out, Bilibili sends only the first three comments.
 *
 * Liking a dynamic, liking a comment and posting are writes. They follow Bilibili's public web endpoints and only
 * ever run from a click in the 动态 tab; they could not be exercised against a real account while building this.
 */
const API = 'https://api.bilibili.com'
const obj = (v: unknown): Record<string, any> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, any> : {}
const positive = (v: unknown): number => {
  const n = typeof v === 'string' && /^\d{1,16}$/.test(v) ? Number(v) : v
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0
}
const nonNegative = (v: unknown): number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0
const RPID = /^[1-9]\d{0,19}$/
const MAX_TEXT = 5000

/** One comment, or undefined when it cannot be shown. `depth` stops a preview from nesting further. */
export function parseReply(raw: unknown, depth = 0): ReplyItem | undefined {
  const v = obj(raw), member = obj(v.member), content = obj(v.content)
  const id = typeof v.rpid_str === 'string' && RPID.test(v.rpid_str) ? v.rpid_str : positive(v.rpid) ? String(v.rpid) : ''
  const uid = positive(v.mid) || positive(member.mid)
  if (!id || !uid || typeof content.message !== 'string') return undefined
  const text = content.message.slice(0, MAX_TEXT)
  const emotes: Record<string, DynamicEmote> = {}
  for (const [code, entry] of Object.entries(obj(content.emote)).slice(0, 60)) {
    const url = biliImage(obj(entry).url)
    // The web draws `meta.size` 2 (a creator's own packs, 充电表情) about 2.5 times the size of a 小黄脸.
    const large = obj(obj(entry).meta).size === 2 || CHARGE_EMOTE_CODE.test(code)
    // A 充电表情 code carries the UP's UID and the emote's name: longer than any ordinary code.
    if (url && code.length <= 80 && text.includes(code)) emotes[code] = { url, ...(large ? { large: true as const } : {}) }
  }
  const pictures = (Array.isArray(content.pictures) ? content.pictures : []).slice(0, 9).flatMap((p: unknown) => {
    const url = biliImage(obj(p).img_src)
    return url ? [url] : []
  })
  const face = biliImage(member.avatar)
  const level = obj(member.level_info).current_level
  const root = typeof v.root_str === 'string' && RPID.test(v.root_str) ? v.root_str : positive(v.root) ? String(v.root) : undefined
  const preview = depth === 0 && Array.isArray(v.replies) ? v.replies.slice(0, 3).flatMap((child: unknown) => parseReply(child, 1) ?? []) : []
  return {
    id, uid, name: (typeof member.uname === 'string' ? member.uname.slice(0, 80).trim() : '') || `用户 ${uid}`, ...(face ? { face } : {}),
    ...(Number.isInteger(level) && level >= 0 && level <= 7 ? { level } : {}),
    text, emotes, pictures, likes: nonNegative(v.like), liked: v.action === 1, at: positive(v.ctime) * 1000,
    replies: nonNegative(v.rcount), ...(root ? { root } : {}), preview,
  }
}

function list(raw: unknown): ReplyItem[] {
  const seen = new Set<string>()
  return (Array.isArray(raw) ? raw : []).slice(0, 100).flatMap(entry => {
    const item = parseReply(entry)
    if (!item || seen.has(item.id)) return []
    seen.add(item.id)
    return [item]
  })
}

/**
 * Whether to ask for the next page: `total` says more remain and this page was not a short one. Counted on what
 * Bilibili sent, before entries that do not parse are dropped, and half a page is enough: a page short of a few
 * folded or deleted comments goes on, while logged out (three comments in all) stops at once.
 */
const pageContinues = (sent: number, page: number, size: number, total: number): boolean => sent * 2 >= size && page * size < total
const sentCount = (replies: unknown): number => Array.isArray(replies) ? replies.length : 0

/** Pinned: the legacy list's `upper.top`, or `top_replies` where a response carries them. */
export function parseReplyPage(raw: unknown, page: number, size = REPLY_PAGE_SIZE): ReplyPage {
  const data = obj(raw)
  if (!Array.isArray(data.replies) && data.replies !== null) throw new Error('评论格式变化')
  const pinned = page === 1 ? [obj(data.upper).top, ...(Array.isArray(data.top_replies) ? data.top_replies : [])].flatMap(entry => {
    const item = entry ? parseReply(entry) : undefined
    return item ? [{ ...item, pinned: true }] : []
  }).filter((item, index, all) => all.findIndex(other => other.id === item.id) === index) : []
  const pinnedIds = new Set(pinned.map(item => item.id))
  const items = list(data.replies).filter(item => !pinnedIds.has(item.id))
  const total = nonNegative(obj(data.page).count)
  return { items, pinned, total, page, hasMore: pageContinues(Math.max(sentCount(data.replies), items.length + pinned.length), page, size, total) }
}

export function parseChildPage(raw: unknown, page: number, size = REPLY_CHILD_PAGE_SIZE): ReplyChildPage {
  const data = obj(raw)
  if (!Array.isArray(data.replies) && data.replies !== null) throw new Error('回复格式变化')
  const items = list(data.replies), total = nonNegative(obj(data.page).count)
  return { items, total, page, hasMore: pageContinues(sentCount(data.replies), page, size, total) }
}

/**
 * Emote packages, shaped like `x/emote/package` (anonymous probe 2026-11-26): `packages[]` with `id`, `text` (name),
 * `url` (icon), `meta.size` (1 small, 2 large) and `emote[]` of `text` (the code, e.g. `[doge]`), `url`, `meta.alias`
 * and `flags.no_access`. 颜文字 entries have no picture and are inserted as text. Locked emotes are kept but marked.
 */
export function parseEmotePackages(raw: unknown): ReplyEmotePack[] {
  const list = obj(raw).packages
  if (!Array.isArray(list)) return []
  const seen = new Set<number>()
  return list.slice(0, 40).flatMap((entry): ReplyEmotePack[] => {
    const pack = obj(entry), id = positive(pack.id)
    if (!id || seen.has(id) || !Array.isArray(pack.emote)) return []
    const codes = new Set<string>()
    const emotes = pack.emote.slice(0, 500).flatMap((value: unknown): ReplyEmote[] => {
      const emote = obj(value), code = typeof emote.text === 'string' ? emote.text.trim() : ''
      if (!code || code.length > 60 || codes.has(code)) return []
      codes.add(code)
      const url = biliImage(emote.url), alias = obj(emote.meta).alias
      return [{ code, ...(url ? { url } : {}), ...(typeof alias === 'string' && alias && alias.length <= 40 ? { name: alias } : {}),
        ...(obj(emote.flags).no_access === true ? { locked: true as const } : {}) }]
    })
    if (!emotes.length) return []
    seen.add(id)
    const icon = biliImage(pack.url), name = typeof pack.text === 'string' && pack.text.trim() ? pack.text.trim().slice(0, 40) : `表情 ${id}`
    return [{ id, name, ...(icon ? { icon } : {}), large: obj(pack.meta).size === 2, emotes }]
  })
}
/**
 * An UP's 充电表情 as a comment pack. The web's comment panel leaves them out, like the live one does, so they come
 * from the same charge rights (`x/upowerv2/gw/rights/guide`); in a comment the emote is the code `[UPOWER_<uid>_<名字>]`
 * in the text. Locked ones are kept and say what unlocks them.
 */
export function parseChargeEmotePack(raw: unknown, upUid: number): ReplyEmotePack | undefined {
  const pack = parseChargeEmoticonPack(raw, upUid)
  if (!pack) return undefined
  const emotes = pack.emoticons.map((emote): ReplyEmote => ({
    code: emote.id.slice('upower_'.length), url: emote.image, name: emote.name,
    ...(emote.allowed ? {} : { locked: true as const, ...(emote.unlockText ? { unlock: emote.unlockText.replace('为主播', '为 UP ') } : {}) }),
  }))
  return { id: -upUid, name: '充电表情', icon: emotes[0].url, large: true, emotes }
}

/** 小黄脸 and 颜文字: what everyone has, for when the account's own panel cannot be read. */
const DEFAULT_PACKS = '1,4'

const SORT: Record<ReplySort, string> = { hot: '1', new: '0' }

export interface ReplyGateway {
  list(target: ReplyTarget, sort: ReplySort, page: number): Promise<ReplyPage>
  children(target: ReplyTarget, root: string, page: number): Promise<ReplyChildPage>
  likeDynamic(id: string, liked: boolean, csrf: string): Promise<void>
  likeReply(target: ReplyTarget, rpid: string, liked: boolean, csrf: string): Promise<void>
  /** The new comment as Bilibili sends it back, when it does. */
  post(target: ReplyTarget, message: string, csrf: string, reply?: { root: string; parent: string }): Promise<ReplyItem | undefined>
  /** The account's comment emote panel, or the default packs. */
  emotes(): Promise<ReplyEmoteCatalog>
  /** The 充电表情 of one UP, with what this account has unlocked; undefined when the UP has none. */
  chargeEmotes(upUid: number): Promise<ReplyEmotePack | undefined>
}

const REFERER = 'https://t.bilibili.com/'

export const replyGateway: ReplyGateway = {
  async list(target, sort, page) {
    const query = new URLSearchParams({ type: String(target.type), oid: target.oid, sort: SORT[sort], pn: String(page), ps: String(REPLY_PAGE_SIZE) })
    return parseReplyPage(await biliData(`${API}/x/v2/reply?${query}`, { referer: REFERER }), page)
  },
  async children(target, root, page) {
    const query = new URLSearchParams({ type: String(target.type), oid: target.oid, root, pn: String(page), ps: String(REPLY_CHILD_PAGE_SIZE) })
    return parseChildPage(await biliData(`${API}/x/v2/reply/reply?${query}`, { referer: REFERER }), page)
  },
  async likeDynamic(id, liked, csrf) {
    await biliData(`${API}/x/dynamic/feed/dyn/thumb?${new URLSearchParams({ csrf })}`, {
      method: 'POST', json: { dyn_id_str: id, up: liked ? 1 : 2, spmid: '333.1365.0.0' }, referer: dynamicUrl(id),
    })
  },
  async likeReply(target, rpid, liked, csrf) {
    await biliData(`${API}/x/v2/reply/action`, {
      method: 'POST', form: { type: target.type, oid: target.oid, rpid, action: liked ? 1 : 0, csrf }, referer: REFERER,
    })
  },
  async post(target, message, csrf, reply) {
    const data = await biliData<Record<string, unknown>>(`${API}/x/v2/reply/add`, {
      method: 'POST', referer: REFERER,
      form: { type: target.type, oid: target.oid, message, plat: 1, ...(reply ? { root: reply.root, parent: reply.parent } : {}), csrf },
    })
    return parseReply(obj(data).reply)
  },
  async emotes() {
    // The panel the web shows under comments: the account's own packs (defaults, bought, 装扮). Logged out it is empty
    // (anonymous probe: `packages: null`), and its logged-in shape is assumed to match `x/emote/package`.
    try {
      const packs = parseEmotePackages(await biliData(`${API}/x/emote/user/panel/web?business=reply`, { referer: REFERER }))
      if (packs.length) return { packs }
    } catch { /* Fall back to the default packs. */ }
    return { packs: parseEmotePackages(await biliData(`${API}/x/emote/package?business=reply&ids=${DEFAULT_PACKS}`, { referer: REFERER })), fallback: true }
  },
  async chargeEmotes(upUid) {
    return parseChargeEmotePack(await biliData(`${API}/x/upowerv2/gw/rights/guide?up_mid=${upUid}`, { referer: `https://space.bilibili.com/${upUid}` }), upUid)
  },
}

export const validReplyText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_REPLY_LENGTH
