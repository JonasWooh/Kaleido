import {
  DYNAMIC_ID, MAX_DYNAMIC_EMOTES, MAX_DYNAMIC_IMAGES, MAX_DYNAMIC_TEXT, dynamicUrl, validReplyTarget,
  type DynamicContent, type DynamicEmote, type DynamicImage, type DynamicItem, type DynamicKind, type DynamicStat, type ReplyTarget,
} from '../../shared/dynamics'
import { biliData } from './http'
import { readRoomBatch } from './room-base'
import { biliImage } from '../../shared/biliImage'
import { signWbi } from './wbi'

/**
 * The web dynamics feed. The structure follows the sanitized B0 samples in tests/fixtures/dynamics (2026-11-26):
 * 图文 and 专栏 both arrive as `major.opus`, a forward has no `major` of its own and carries the original in `orig`,
 * and `module_dynamic.desc` is either null, a string or a rich-text object. Anything else is handled defensively:
 * one malformed item is dropped, an unknown kind still becomes a card with a link.
 */
const API = 'https://api.bilibili.com/x/polymer/web-dynamic/v1'
const obj = (v: unknown): Record<string, any> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, any> : {}
const positive = (v: unknown): number => {
  const n = typeof v === 'string' && /^\d{1,16}$/.test(v) ? Number(v) : v
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0
}
const text = (v: unknown, limit: number): string => typeof v === 'string' ? v.slice(0, limit) : ''
/** The space feed's `major.draw` gives sizes as strings ("1080"); the follow feed's opus pictures as numbers. */
const dimension = (v: unknown): number | undefined => {
  const n = typeof v === 'string' && /^\d{1,6}$/.test(v) ? Number(v) : v
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 100_000 ? n : undefined
}
const BVID = /^BV[0-9A-Za-z]{10}$/
const OFFSET = /^[0-9A-Za-z_-]{1,64}$/

const KINDS: Record<string, DynamicKind> = {
  DYNAMIC_TYPE_AV: 'video', DYNAMIC_TYPE_DRAW: 'draw', DYNAMIC_TYPE_WORD: 'word', DYNAMIC_TYPE_ARTICLE: 'article',
  DYNAMIC_TYPE_FORWARD: 'forward', DYNAMIC_TYPE_LIVE_RCMD: 'live',
}
export const dynamicKind = (type: unknown): DynamicKind => typeof type === 'string' && Object.hasOwn(KINDS, type) ? KINDS[type] : 'other'

/** `desc` and opus summaries: plain text only. Rich-text nodes are joined as text, never kept as markup. */
function plainText(value: unknown): string {
  if (typeof value === 'string') return value
  const v = obj(value)
  if (typeof v.text === 'string') return v.text
  return Array.isArray(v.rich_text_nodes) ? v.rich_text_nodes.map(node => text(obj(node).text ?? obj(node).orig_text, MAX_DYNAMIC_TEXT)).join('') : ''
}

function images(list: unknown, field: 'url' | 'src'): DynamicImage[] {
  if (!Array.isArray(list)) return []
  return list.slice(0, 50).flatMap((raw): DynamicImage[] => {
    const pic = obj(raw), url = biliImage(pic[field])
    if (!url) return []
    const width = dimension(pic.width), height = dimension(pic.height)
    return [{ url, ...(width ? { width } : {}), ...(height ? { height } : {}) }]
  }).slice(0, MAX_DYNAMIC_IMAGES)
}

/** `live_rcmd.content` is a JSON string; only the room, title and cover are read from it. */
function liveCard(raw: unknown): DynamicContent['live'] | undefined {
  if (typeof raw !== 'string' || raw.length > 100_000) return undefined
  try {
    const info = obj(obj(JSON.parse(raw)).live_play_info), roomId = positive(info.room_id)
    if (!roomId) return undefined
    const title = text(info.title, 200), cover = biliImage(info.cover)
    return { roomId, ...(title ? { title } : {}), ...(cover ? { cover } : {}) }
  } catch { return undefined }
}

type Parsed = DynamicContent & { following?: boolean }

const count = (v: unknown): number | undefined => {
  const n = obj(v).count
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined
}

/** `module_stat` (all five B0 samples and the 2026-11-26 anonymous probe have it on the item itself, not on `orig`). */
function stat(raw: unknown): DynamicStat | undefined {
  const v = obj(raw), like = count(v.like), comment = count(v.comment), forward = count(v.forward)
  if (like === undefined && comment === undefined) return undefined
  return { like: like ?? 0, liked: obj(v.like).status === true, comment: comment ?? 0, forward: forward ?? 0 }
}

/**
 * Emote nodes of a rich text (`desc`, `opus.summary`): `type: 'RICH_TEXT_NODE_TYPE_EMOJI'`, `text` is the code and
 * equals `emoji.text`, `emoji.icon_url` the picture and `emoji.size` 1 or 2 (anonymous probe 2026-11-26).
 */
function emoteNodes(value: unknown, into: Record<string, DynamicEmote>): void {
  const nodes = obj(value).rich_text_nodes
  if (!Array.isArray(nodes)) return
  for (const raw of nodes.slice(0, 300)) {
    const node = obj(raw), emoji = obj(node.emoji)
    if (node.type !== 'RICH_TEXT_NODE_TYPE_EMOJI' || Object.keys(into).length >= MAX_DYNAMIC_EMOTES) continue
    const code = typeof node.text === 'string' ? node.text : '', url = biliImage(emoji.icon_url) ?? biliImage(emoji.webp_url)
    if (code && code.length <= 60 && url && !into[code]) into[code] = { url, ...(emoji.size === 2 ? { large: true as const } : {}) }
  }
}

/** `basic.comment_id_str` + `basic.comment_type`; a forwarded original reports type 0, which has no comments here. */
function replyTarget(basic: unknown): ReplyTarget | undefined {
  const v = obj(basic), target = { oid: v.comment_id_str, type: v.comment_type }
  return validReplyTarget(target) ? target : undefined
}

/** Throws for an item that cannot be shown; callers drop just that item. */
function content(raw: unknown): Parsed {
  const item = obj(raw), id = item.id_str
  if (typeof id !== 'string' || !DYNAMIC_ID.test(id)) throw new Error('动态 id 无效')
  const modules = obj(item.modules), author = obj(modules.module_author), dynamic = obj(modules.module_dynamic)
  const uid = positive(author.mid)
  if (!uid) throw new Error('动态作者无效')
  const seconds = positive(author.pub_ts)
  const kind = dynamicKind(item.type), major = obj(dynamic.major)
  const face = biliImage(author.face)
  let body = plainText(dynamic.desc), title = '', pics: DynamicImage[] = [], partial = false
  let video: DynamicContent['video'], live: DynamicContent['live']
  const archive = obj(major.archive), opus = obj(major.opus)
  if (major.archive) {
    if (typeof archive.bvid !== 'string' || !BVID.test(archive.bvid)) throw new Error('视频 bvid 无效')
    const cover = biliImage(archive.cover), duration = text(archive.duration_text, 20)
    video = { bvid: archive.bvid, ...(cover ? { cover } : {}), ...(duration ? { duration } : {}) }
    title = text(archive.title, 200)
  } else if (major.opus) {
    title = text(opus.title, 200)
    if (!body.trim()) body = plainText(opus.summary)
    pics = images(opus.pics, 'url')
  } else if (major.draw) {
    // The space feed requested without itemOpusStyle uses this for 图文 and carries no title or text with it.
    pics = images(obj(major.draw).items, 'src')
    partial = !body.trim()
  } else if (major.article) {
    const article = obj(major.article)
    title = text(article.title, 200)
    if (!body.trim()) body = text(article.desc, MAX_DYNAMIC_TEXT)
    pics = Array.isArray(article.covers) ? images(article.covers.map((url: unknown) => ({ url })), 'url') : []
  } else if (major.live_rcmd) {
    live = liveCard(obj(major.live_rcmd).content)
    if (live?.title) title = live.title
  }
  const tag = obj(modules.module_tag), counts = stat(modules.module_stat), reply = replyTarget(item.basic)
  const found: Record<string, DynamicEmote> = {}
  emoteNodes(dynamic.desc, found); emoteNodes(opus.summary, found)
  const shown = body.slice(0, MAX_DYNAMIC_TEXT), emotes = Object.fromEntries(Object.entries(found).filter(([code]) => shown.includes(code)))
  return {
    id, kind, uid, name: text(author.name, 80).trim() || `用户 ${uid}`, ...(face ? { face } : {}),
    publishedAt: seconds * 1000, text: shown, ...(title ? { title } : {}), images: pics,
    ...(video ? { video } : {}), ...(live ? { live } : {}),
    ...(tag.text === '置顶' || author.is_top === true ? { pinned: true } : {}),
    url: dynamicUrl(id),
    ...(counts ? { stat: counts } : {}), ...(reply ? { reply } : {}), ...(partial ? { partial: true } : {}),
    ...(Object.keys(emotes).length ? { emotes } : {}),
    ...(typeof author.following === 'boolean' ? { following: author.following } : {}),
  }
}

const strip = ({ following: _following, ...rest }: Parsed): DynamicContent => rest

/** One item of a feed page, or undefined when it cannot be shown. */
export function parseDynamicItem(raw: unknown): DynamicItem | undefined {
  return parseEntry(raw)?.item
}

function parseEntry(raw: unknown): { item: DynamicItem; following?: boolean } | undefined {
  try {
    const parsed = content(raw), { following } = parsed, item: DynamicItem = strip(parsed)
    if (item.kind === 'forward') {
      const orig = obj(obj(raw).orig)
      // A deleted original is reported as DYNAMIC_TYPE_NONE; an original that cannot be read is left out instead.
      if (!obj(raw).orig || orig.type === 'DYNAMIC_TYPE_NONE') item.origin = null
      else try { item.origin = strip(content(orig)) } catch { /* Shown as "open on Bilibili". */ }
    }
    return { item, ...(following === undefined ? {} : { following }) }
  } catch { return undefined }
}

export interface DynamicFeedPage {
  items: DynamicItem[]
  offset?: string
  hasMore: boolean
  /** `update_baseline` of the follow feed. */
  baseline?: string
  /** `module_author.following` of each page item's own author (originals of forwards excluded). */
  following: Map<number, boolean>
}

export function parseFeed(raw: unknown): DynamicFeedPage {
  const data = obj(raw)
  if (!Array.isArray(data.items)) throw new Error('动态列表格式变化')
  const seen = new Set<string>(), following = new Map<number, boolean>(), items: DynamicItem[] = []
  for (const value of data.items.slice(0, 100)) {
    const entry = parseEntry(value)
    if (!entry || seen.has(entry.item.id)) continue
    seen.add(entry.item.id); items.push(entry.item)
    if (entry.following !== undefined) following.set(entry.item.uid, entry.following)
  }
  const offset = typeof data.offset === 'number' ? String(data.offset) : data.offset
  const baseline = typeof data.update_baseline === 'number' ? String(data.update_baseline) : data.update_baseline
  return {
    items, hasMore: data.has_more === true, following,
    ...(typeof offset === 'string' && OFFSET.test(offset) ? { offset } : {}),
    ...(typeof baseline === 'string' && DYNAMIC_ID.test(baseline) ? { baseline } : {}),
  }
}

export function parseUpdateCount(raw: unknown): number {
  const count = obj(raw).update_num
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw new Error('动态更新数格式变化')
  return count
}

/**
 * `getRoomBaseInfo` with several `room_ids`: `data.by_room_ids` is keyed by room id, each entry with `room_id` and
 * `uid` (anonymous probe 2026-11-26, 4 of 4 rooms). Entries whose `room_id` is not the key are ignored, so a short id
 * or an unknown room falls back to the one-by-one lookup.
 */
export function parseRoomUids(raw: unknown, requested: readonly number[]): Map<number, number> {
  const rooms = obj(obj(raw).by_room_ids), wanted = new Set(requested), found = new Map<number, number>()
  for (const [key, entry] of Object.entries(rooms)) {
    const roomId = positive(key), e = obj(entry), uid = positive(e.uid)
    if (roomId && wanted.has(roomId) && positive(e.room_id) === roomId && uid) found.set(roomId, uid)
  }
  return found
}
export { ROOM_BATCH } from './room-base'

export interface DynamicsGateway {
  updateCount(baseline: string): Promise<number>
  /** The follow feed, from its newest page or from `offset`. */
  feed(offset?: string): Promise<DynamicFeedPage>
  /** The follow feed filtered to one followed author: same full structure (text included) as `feed`. */
  followedAuthor(uid: number, offset?: string): Promise<DynamicFeedPage>
  /**
   * One person's own dynamics (their space), followed or not. Its `module_author.following` tells whether the account
   * follows them. Asked for in the full shape first; if that fails, the plain shape has 图文 without text (`partial`).
   */
  author(uid: number, offset?: string): Promise<DynamicFeedPage>
}

/**
 * Read-only GETs. Nothing here posts, likes, comments or forwards. The follow feed is shaped exactly like the
 * requests B0 verified (no WBI signature, the client's default referer).
 */
export const dynamicsGateway: DynamicsGateway = {
  async updateCount(baseline) {
    if (!DYNAMIC_ID.test(baseline)) throw new Error('无效的动态基线')
    return parseUpdateCount(await biliData(`${API}/feed/all/update?${new URLSearchParams({ type: 'all', update_baseline: baseline })}`))
  },
  async feed(offset = '') {
    if (offset && !OFFSET.test(offset)) throw new Error('无效的动态分页')
    return parseFeed(await biliData(`${API}/feed/all?${new URLSearchParams({ type: 'all', offset, timezone_offset: '-480', features: 'itemOpusStyle' })}`))
  },
  async followedAuthor(uid, offset) {
    if (!Number.isSafeInteger(uid) || uid <= 0) throw new Error('无效的用户')
    if (offset !== undefined && !OFFSET.test(offset)) throw new Error('无效的动态分页')
    const params = new URLSearchParams({ host_mid: String(uid), type: 'all', timezone_offset: '-480', features: 'itemOpusStyle' })
    if (offset) params.set('offset', offset)
    return parseFeed(await biliData(`${API}/feed/all?${params}`))
  },
  async author(uid, offset) {
    if (!Number.isSafeInteger(uid) || uid <= 0) throw new Error('无效的用户')
    if (offset !== undefined && !OFFSET.test(offset)) throw new Error('无效的动态分页')
    try {
      // itemOpusStyle gives 图文 their text and pictures (major.opus), but the space feed only answers it with a WBI
      // signature: unsigned it is -352 (anonymous probe 2026-11-26), signed it returned full items.
      const query = await signWbi({ host_mid: String(uid), features: 'itemOpusStyle', ...(offset ? { offset } : {}) })
      return parseFeed(await biliData(`${API}/feed/space?${query}`, { referer: `https://space.bilibili.com/${uid}/dynamic` }))
    } catch (error) {
      if (offset) throw error
      return parseFeed(await biliData(`${API}/feed/space?${new URLSearchParams({ host_mid: String(uid) })}`))
    }
  },
}

/** One dynamic in full, with its current counts and this account's like (anonymous probe 2026-11-26: code 0). */
export async function dynamicDetail(id: string): Promise<DynamicItem> {
  if (!DYNAMIC_ID.test(id)) throw new Error('无效的动态')
  const data = await biliData<Record<string, unknown>>(`${API}/detail?${new URLSearchParams({ id, features: 'itemOpusStyle' })}`, { referer: dynamicUrl(id) })
  const item = parseDynamicItem(obj(data).item)
  if (!item || item.id !== id) throw new Error('这条动态无法显示，可在 B 站查看')
  return item
}

/** Favorite rooms → streamer uids, up to {@link ROOM_BATCH} rooms per request. */
export async function roomUids(roomIds: readonly number[]): Promise<Map<number, number>> {
  return readRoomBatch(roomIds, parseRoomUids)
}
