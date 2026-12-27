/**
 * Followed favorites' dynamics (B 站动态). Everything here is shared by the main process (polling, storage) and the
 * renderer (the 动态 tab, its toast), so both word a notice the same way.
 */
export type DynamicKind = 'video' | 'draw' | 'word' | 'article' | 'forward' | 'live' | 'other'
export type DynamicFilter = 'all' | 'video' | 'draw' | 'forward'
/** The pager stops on exactly the cards the drawer can display. */
export function matchesDynamic(item: DynamicItem, filter: DynamicFilter, author: number | undefined, muted: boolean): boolean {
  if (author === undefined ? muted : item.uid !== author) return false
  return filter === 'all' || item.kind === filter || (filter === 'draw' && (item.kind === 'word' || item.kind === 'article'))
}
/** Kinds whose reminders can be switched off one by one. 'live' never reminds (开播提醒 does that), 'other' always does. */
export const REMINDABLE_KINDS = ['video', 'draw', 'word', 'article', 'forward'] as const
export type RemindableKind = typeof REMINDABLE_KINDS[number]

export const DYNAMIC_KIND_LABELS: Record<DynamicKind, string> = {
  video: '视频', draw: '图文', word: '动态', article: '专栏', forward: '转发', live: '直播', other: '动态',
}
/** The per-kind reminder switches in Settings. */
export const REMINDABLE_LABELS: Record<RemindableKind, string> = { video: '视频', draw: '图文', word: '纯文字', article: '专栏', forward: '转发' }

export interface DynamicImage { url: string; width?: number; height?: number }
/** An emote in a dynamic's text: the code stays in `text`, this is its picture. `large`: `emoji.size === 2`. */
export interface DynamicEmote { url: string; large?: true }
export const MAX_DYNAMIC_EMOTES = 30
/** `module_stat` when the item was read. `liked` is this account's own like (`like.status`). */
export interface DynamicStat { like: number; liked: boolean; comment: number; forward: number }
/** Where the item's comments live: `basic.comment_id_str` and `basic.comment_type` (11 图文, 17 动态/转发, 1 视频, 12 专栏). */
export interface ReplyTarget { oid: string; type: number }
export interface DynamicContent {
  /** `id_str`: a 64-bit integer, always kept as a string. */
  id: string
  kind: DynamicKind
  uid: number
  name: string
  face?: string
  /** Milliseconds. */
  publishedAt: number
  /** Plain text, at most {@link MAX_DYNAMIC_TEXT} characters. */
  text: string
  /** Video, article and 图文 titles. */
  title?: string
  /** At most {@link MAX_DYNAMIC_IMAGES}. */
  images: DynamicImage[]
  video?: { bvid: string; cover?: string; duration?: string }
  /** A 直播推荐 card: the room it pointed at when it was posted. */
  live?: { roomId: number; title?: string; cover?: string }
  pinned?: boolean
  /** Built from the validated id, never taken from the response. */
  url: string
  stat?: DynamicStat
  reply?: ReplyTarget
  /** Emote code → picture, for codes that appear in `text`. */
  emotes?: Record<string, DynamicEmote>
  /**
   * Read from the space feed's old `major.draw` shape, which carries pictures but no title or text. A full copy
   * replaces it whenever one is read.
   */
  partial?: true
}
export interface DynamicItem extends DynamicContent {
  /** The forwarded dynamic; null when it has been deleted. */
  origin?: DynamicContent | null
}

export const MAX_DYNAMIC_TEXT = 2000
export const MAX_DYNAMIC_IMAGES = 9
/** Cached items, newest first. */
export const MAX_DYNAMIC_ITEMS = 300
export const DYNAMIC_ID = /^\d{1,20}$/

/** Numeric strings: by length first, then lexically, so 64-bit ids never go through a float. */
export function compareDynamicIds(a: string, b: string): number {
  const x = a.replace(/^0+(?=\d)/, ''), y = b.replace(/^0+(?=\d)/, '')
  if (x.length !== y.length) return x.length < y.length ? -1 : 1
  return x < y ? -1 : x > y ? 1 : 0
}
export const newerId = (a: string | undefined, b: string | undefined): string | undefined =>
  a === undefined ? b : b === undefined ? a : compareDynamicIds(a, b) >= 0 ? a : b

export interface DynamicReminderSettings {
  enabled: boolean
  system: boolean
  pollSeconds: number
  kinds: Record<RemindableKind, boolean>
}
export const DEFAULT_DYNAMIC_REMINDERS: DynamicReminderSettings = {
  enabled: false, system: false, pollSeconds: 120,
  // Forwards are usually the most numerous and the least worth an interruption.
  kinds: { video: true, draw: true, word: true, article: true, forward: false },
}
export const MIN_DYNAMIC_POLL_SECONDS = 60
export const MAX_DYNAMIC_POLL_SECONDS = 600
/** The check interval as said on the 动态 tab: whole minutes as minutes, anything else in seconds. */
export const pollInterval = (seconds: number): string => seconds % 60 === 0 ? `${seconds / 60} 分钟` : `${seconds} 秒`

const validPoll = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) &&
  value >= MIN_DYNAMIC_POLL_SECONDS && value <= MAX_DYNAMIC_POLL_SECONDS
const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

export function normalizeDynamicReminders(value: unknown): DynamicReminderSettings {
  const v = plain(value) ? value : {}, kinds = plain(v.kinds) ? v.kinds : {}
  return {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : DEFAULT_DYNAMIC_REMINDERS.enabled,
    system: typeof v.system === 'boolean' ? v.system : DEFAULT_DYNAMIC_REMINDERS.system,
    pollSeconds: validPoll(v.pollSeconds) ? v.pollSeconds : DEFAULT_DYNAMIC_REMINDERS.pollSeconds,
    kinds: Object.fromEntries(REMINDABLE_KINDS.map(kind => [kind, typeof kinds[kind] === 'boolean' ? kinds[kind] : DEFAULT_DYNAMIC_REMINDERS.kinds[kind]])) as DynamicReminderSettings['kinds'],
  }
}

export function validDynamicReminders(value: unknown): value is DynamicReminderSettings {
  if (!plain(value)) return false
  const keys = Object.keys(value), kinds = value.kinds
  return keys.length === 4 && ['enabled', 'system', 'pollSeconds', 'kinds'].every(key => keys.includes(key)) &&
    typeof value.enabled === 'boolean' && typeof value.system === 'boolean' && validPoll(value.pollSeconds) &&
    plain(kinds) && Object.keys(kinds).length === REMINDABLE_KINDS.length &&
    REMINDABLE_KINDS.every(kind => typeof kinds[kind] === 'boolean')
}

export const copyDynamicReminders = (value: DynamicReminderSettings): DynamicReminderSettings => ({ ...value, kinds: { ...value.kinds } })

export interface DynamicAuthor {
  /** This author's own list has a continuation, independent of the global feed. */
  hasMore?: boolean
  /** Last successful direct author check in this run, independent of the follow feed. */
  checkedAt?: number
  roomId: number
  uid: number
  name: string
  face?: string
  /**
   * true: seen in the follow feed, or the author's own dynamics say the account follows them. false: the author's
   * own dynamics say it does not. undefined: not known yet.
   */
  followed?: boolean
  /** The favorite's 动态提醒 is off: no reminders, no unread count, still listed. */
  muted: boolean
  unread: number
  /** 立即检查 for this author does nothing before this time (the ten seconds between two reads); absent once passed. */
  refreshAt?: number
}
export type DynamicsStatus = 'off' | 'login-required' | 'ok' | 'paused'
export interface DynamicsState {
  status: DynamicsStatus
  pausedUntil?: number
  /** The last successful check, kept across restarts. */
  checkedAt?: number
  /** The last check failed (not risk control, not an expired login) at this time, after `checkedAt`; cleared by the next success. */
  failedAt?: number
  /** Why it failed, with `failedAt`. */
  error?: string
  /** 立即检查 does nothing before this time (one manual check per ten seconds); absent once passed. */
  refreshAt?: number
  /** A check is running right now. */
  checking?: boolean
  /** Favorites whose uid is known, in the favorites' order. */
  authors: DynamicAuthor[]
  /** Favorites whose uid is still being looked up. */
  resolving: number
  /** Newest first, at most {@link MAX_DYNAMIC_ITEMS}. */
  items: DynamicItem[]
  /** This id and older ones are read. */
  readMark?: string
  /** Per author, when only that author was read. The larger of this and `readMark` applies. */
  authorRead: Record<number, string>
  unread: number
  /** Older follow-feed pages can still be loaded (and kept). */
  hasMore: boolean
  /** The cache holds {@link MAX_DYNAMIC_ITEMS}; loading older items would only trim them again. */
  full: boolean
}
export const EMPTY_DYNAMICS_STATE: DynamicsState = { status: 'off', authors: [], resolving: 0, items: [], authorRead: {}, unread: 0, hasMore: false, full: false }
export interface DynamicsMoreResult { added: number; hasMore: boolean; full?: boolean }

export interface DynamicNotice {
  /** The new items that remind, newest first; empty when only the count is worth saying. */
  items: DynamicItem[]
  count: number
  authors: number
  /** The first round after a restart: one summary of what arrived while the app was closed. */
  summary: boolean
}

/** Beyond this many, a notice only gives the numbers. */
export const NOTICE_DETAIL_LIMIT = 20

const excerpt = (text: string, limit: number): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line
}
const describe = (item: DynamicItem): string => {
  const kind = item.kind === 'forward' ? '转发了动态' : `发布了${DYNAMIC_KIND_LABELS[item.kind]}`
  const detail = item.title || excerpt(item.text, 40)
  return `${item.name} ${kind}${detail ? `：${excerpt(detail, 60)}` : ''}`
}

/** The toast and the system notification's title. */
export function noticeTitle(notice: DynamicNotice): string {
  if (notice.summary) return notice.count > NOTICE_DETAIL_LIMIT || !notice.authors
    ? `离线期间有 ${notice.count} 条新动态` : `离线期间，${notice.authors} 位主播发布了 ${notice.count} 条新动态`
  if (notice.count === 1 && notice.items[0]) return describe(notice.items[0])
  return `${notice.authors} 位主播发布了 ${notice.count} 条新动态`
}

/** The system notification's body. */
export function noticeBody(notice: DynamicNotice): string {
  if (!notice.items.length) return '点击查看动态'
  if (notice.count === 1 && !notice.summary) {
    const item = notice.items[0]
    const body = item.title ? item.text : item.origin ? item.origin.title || item.origin.text : item.text
    return excerpt(body, 80) || '点击查看动态'
  }
  const names = [...new Set(notice.items.map(item => item.name))]
  return `${names.slice(0, 3).join('、')}${names.length > 3 ? ' 等' : ''}，点击查看动态`
}

export const dynamicUrl = (id: string): string => `https://t.bilibili.com/${id}`

export const validReplyTarget = (value: unknown): value is ReplyTarget => !!value && typeof value === 'object' &&
  typeof (value as ReplyTarget).oid === 'string' && /^[1-9]\d{0,19}$/.test((value as ReplyTarget).oid) &&
  Number.isInteger((value as ReplyTarget).type) && (value as ReplyTarget).type > 0 && (value as ReplyTarget).type < 1000

/** Comments. The list and the replies under one comment are read-only GETs; liking and posting only follow a click. */
export type ReplySort = 'hot' | 'new'
export interface ReplyItem {
  /** `rpid_str`. */
  id: string
  uid: number
  name: string
  face?: string
  /** 0–6. */
  level?: number
  /** Plain text; emote codes such as `[doge]` stay in it. */
  text: string
  /** Emote code → picture, for the codes that appear in `text`. `large`: `meta.size === 2`, or a 充电表情. */
  emotes: Record<string, DynamicEmote>
  pictures: string[]
  likes: number
  /** `action === 1`: this account likes it. */
  liked: boolean
  /** Milliseconds. */
  at: number
  /** Replies under it (`rcount`); 0 for a reply. */
  replies: number
  /** `root_str` of a reply; absent on a top-level comment. */
  root?: string
  /** The first replies under a comment, as the list sends them. */
  preview: ReplyItem[]
  pinned?: boolean
}
export interface ReplyPage {
  items: ReplyItem[]
  /** Pinned comments, shown above the list on the first page only. */
  pinned: ReplyItem[]
  /** `page.count`: all comments, the list's own count. */
  total: number
  page: number
  hasMore: boolean
}
export interface ReplyChildPage { items: ReplyItem[]; total: number; page: number; hasMore: boolean }
/** One emote of the comment panel. Without `url` it is text inserted as is (颜文字). */
export interface ReplyEmote { code: string; url?: string; name?: string; locked?: true; /** How a locked emote is unlocked, when known. */ unlock?: string }
/** The code of a 充电表情: `[UPOWER_<UP 的 UID>_<名字>]`. It works under that UP's own posts. */
export const CHARGE_EMOTE_CODE = /^\[UPOWER_(\d{1,16})_[^[\]]+\]$/
/** `id` is Bilibili's package id; an UP's 充电表情, which has none, uses minus the UP's UID. */
export interface ReplyEmotePack { id: number; name: string; icon?: string; /** `meta.size === 2`: shown larger. */ large: boolean; emotes: ReplyEmote[] }
export interface ReplyEmoteCatalog {
  packs: ReplyEmotePack[]
  /** The account's own panel could not be read; these are the default packs. */
  fallback?: true
}
export const REPLY_PAGE_SIZE = 20
export const REPLY_CHILD_PAGE_SIZE = 10
export const MAX_REPLY_LENGTH = 1000
export interface DynamicLikeResult { liked: boolean; count?: number }

/**
 * Deep equality of plain data (what goes through IPC or into dynamics.json): the same keys with equal values. The main
 * process uses it to keep a cached item whose re-read brought nothing new, the window to keep the objects it already
 * rendered.
 */
export function samePlain(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let index = 0; index < a.length; index++) if (!samePlain(a[index], b[index])) return false
    return true
  }
  if (Array.isArray(b)) return false
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>
  const keys = Object.keys(x)
  if (keys.length !== Object.keys(y).length) return false
  for (const key of keys) if (!Object.hasOwn(y, key) || !samePlain(x[key], y[key])) return false
  return true
}

/** The read mark that applies to one author's items. */
export const readMarkFor = (state: Pick<DynamicsState, 'readMark' | 'authorRead'>, uid: number): string | undefined =>
  newerId(state.readMark, state.authorRead[uid])
