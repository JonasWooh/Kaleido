import { readFile } from 'node:fs/promises'
import { atomicWrite } from './atomic-file'
import { biliImage } from '../shared/biliImage'
import {
  DYNAMIC_ID, MAX_DYNAMIC_EMOTES, MAX_DYNAMIC_IMAGES, MAX_DYNAMIC_ITEMS, MAX_DYNAMIC_TEXT, compareDynamicIds, dynamicUrl, validReplyTarget,
  type DynamicContent, type DynamicEmote, type DynamicImage, type DynamicItem, type DynamicKind, type DynamicStat,
} from '../shared/dynamics'

/** 2 added full cards. 3 resumes interrupted feed scans and checks recent pages missed by older versions. */
const VERSION = 3

/**
 * `userData/dynamics.json`. `uids` (favorite room → streamer uid) does not depend on the account and is always kept;
 * everything else belongs to `account` and is dropped when another account logs in.
 */
export interface DynamicsData {
  uids: Record<string, number>
  account?: number
  baseline?: string
  /** Unfinished incremental scan, independent of "load earlier". Empty offset restarts at the head. */
  catchUp?: { offset: string; until: string }
  /** One bounded overlap on upgrade, never a reason to send old notifications. */
  repairRecent?: true
  /** Where "load earlier" continues in the follow feed. */
  cursor?: string
  hasMore?: boolean
  readMark?: string
  /** The last successful check, so a restart can say when that was instead of "reading". */
  checkedAt?: number
  authorRead: Record<string, string>
  followed: Record<string, { value: boolean; at: number }>
  items: DynamicItem[]
}
export interface DynamicsPersistence {
  get(): DynamicsData
  /** `lazy`: only counts changed; it may wait longer to be written, and is written at once with anything else. */
  save(data: DynamicsData, lazy?: boolean): void
}
export const emptyDynamicsData = (uids: Record<string, number> = {}): DynamicsData => ({ uids: { ...uids }, authorRead: {}, followed: {}, items: [] })

const KINDS: DynamicKind[] = ['video', 'draw', 'word', 'article', 'forward', 'live', 'other']
const obj = (v: unknown): Record<string, any> | undefined => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, any> : undefined
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
const key = (v: string): boolean => /^[1-9]\d{0,15}$/.test(v) && Number.isSafeInteger(Number(v))
const id = (v: unknown): v is string => typeof v === 'string' && DYNAMIC_ID.test(v)
const cursor = (v: unknown): v is string => typeof v === 'string' && /^[0-9A-Za-z_-]{1,64}$/.test(v)
const text = (v: unknown, limit: number): v is string => typeof v === 'string' && v.length <= limit
const size = (v: unknown): boolean => v === undefined || (typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 100_000)
const image = (v: unknown): string | undefined => typeof v === 'string' && v.startsWith('https://') ? biliImage(v) === v ? v : undefined : undefined

function images(value: unknown): DynamicImage[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_DYNAMIC_IMAGES) return undefined
  const out: DynamicImage[] = []
  for (const raw of value) {
    const v = obj(raw), url = image(v?.url)
    if (!v || !url || !size(v.width) || !size(v.height)) return undefined
    out.push({ url, ...(v.width ? { width: v.width } : {}), ...(v.height ? { height: v.height } : {}) })
  }
  return out
}

const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
function stat(value: unknown): DynamicStat | undefined | false {
  if (value === undefined) return undefined
  const v = obj(value)
  if (!v || !count(v.like) || typeof v.liked !== 'boolean' || !count(v.comment) || !count(v.forward)) return false
  return { like: v.like, liked: v.liked, comment: v.comment, forward: v.forward }
}

function emotes(value: unknown, text: string): Record<string, DynamicEmote> | undefined | false {
  if (value === undefined) return undefined
  const v = obj(value)
  if (!v || Object.keys(v).length > MAX_DYNAMIC_EMOTES) return false
  const out: Record<string, DynamicEmote> = {}
  for (const [code, raw] of Object.entries(v)) {
    const entry = obj(raw), url = image(entry?.url)
    if (!entry || !code || code.length > 60 || !text.includes(code) || !url || (entry.large !== undefined && entry.large !== true)) return false
    out[code] = { url, ...(entry.large ? { large: true } : {}) }
  }
  return out
}

/**
 * Version 1 had no `partial` flag. Its 图文 without title or text came from the space feed's old shape, so they are
 * marked for one full re-read.
 */
const looksPartial = (item: DynamicContent): boolean => item.kind === 'draw' && !item.text.trim() && !item.title

/** Rebuilt field by field from what was written, so a damaged or hand-edited entry cannot carry anything else. */
function content(raw: unknown, legacy = false): DynamicContent | undefined {
  const v = obj(raw)
  if (!v || !id(v.id) || !KINDS.includes(v.kind) || !positive(v.uid) || !text(v.name, 80) || !text(v.text, MAX_DYNAMIC_TEXT)) return undefined
  if (typeof v.publishedAt !== 'number' || !Number.isSafeInteger(v.publishedAt) || v.publishedAt < 0) return undefined
  if (v.url !== dynamicUrl(v.id) || (v.title !== undefined && !text(v.title, 200)) || (v.pinned !== undefined && v.pinned !== true)) return undefined
  const pics = images(v.images)
  if (!pics) return undefined
  const face = v.face === undefined ? undefined : image(v.face)
  if (v.face !== undefined && !face) return undefined
  let video: DynamicContent['video'], live: DynamicContent['live']
  if (v.video !== undefined) {
    const raw = obj(v.video), cover = raw?.cover === undefined ? undefined : image(raw.cover)
    if (!raw || typeof raw.bvid !== 'string' || !/^BV[0-9A-Za-z]{10}$/.test(raw.bvid) || (raw.cover !== undefined && !cover) || (raw.duration !== undefined && !text(raw.duration, 20))) return undefined
    video = { bvid: raw.bvid, ...(cover ? { cover } : {}), ...(raw.duration ? { duration: raw.duration } : {}) }
  }
  if (v.live !== undefined) {
    const raw = obj(v.live), cover = raw?.cover === undefined ? undefined : image(raw.cover)
    if (!raw || !positive(raw.roomId) || (raw.title !== undefined && !text(raw.title, 200)) || (raw.cover !== undefined && !cover)) return undefined
    live = { roomId: raw.roomId, ...(raw.title ? { title: raw.title } : {}), ...(cover ? { cover } : {}) }
  }
  const counts = stat(v.stat), pictures = emotes(v.emotes, v.text)
  if (counts === false || pictures === false || (v.reply !== undefined && !validReplyTarget(v.reply)) || (v.partial !== undefined && v.partial !== true)) return undefined
  const item: DynamicContent = { id: v.id, kind: v.kind, uid: v.uid, name: v.name, ...(face ? { face } : {}), publishedAt: v.publishedAt, text: v.text,
    ...(v.title ? { title: v.title } : {}), images: pics, ...(video ? { video } : {}), ...(live ? { live } : {}),
    ...(v.pinned ? { pinned: true } : {}), url: v.url, ...(counts ? { stat: counts } : {}),
    ...(v.reply ? { reply: { oid: v.reply.oid, type: v.reply.type } } : {}), ...(pictures ? { emotes: pictures } : {}) }
  if (v.partial || (legacy && looksPartial(item))) item.partial = true
  return item
}

export function storedDynamicItem(raw: unknown, legacy = false): DynamicItem | undefined {
  const item: DynamicItem | undefined = content(raw, legacy)
  if (!item) return undefined
  const origin = obj(raw)!.origin
  if (origin === null) item.origin = null
  else if (origin !== undefined) {
    const parsed = content(origin, legacy)
    if (!parsed) return undefined
    item.origin = parsed
  }
  return item
}

/** Every entry is checked on its own; a bad one is dropped and the rest kept. A damaged file reads as empty. */
export function parseDynamicsData(raw: unknown): DynamicsData {
  const v = obj(raw)
  if (!v || (v.version !== 1 && v.version !== 2 && v.version !== VERSION)) return emptyDynamicsData()
  const legacy = v.version === 1
  const data = emptyDynamicsData()
  for (const [room, uid] of Object.entries(obj(v.uids) ?? {})) if (key(room) && positive(uid)) data.uids[room] = uid
  if (positive(v.account)) data.account = v.account
  if (id(v.baseline)) data.baseline = v.baseline
  if (cursor(v.cursor)) data.cursor = v.cursor
  if (data.account && data.baseline) {
    const gap = obj(v.catchUp)
    if (v.version === VERSION && gap && (gap.offset === '' || cursor(gap.offset)) && id(gap.until) && compareDynamicIds(gap.until, data.baseline) <= 0) {
      data.catchUp = { offset: gap.offset, until: gap.until }
    } else if (v.version !== VERSION || v.repairRecent === true) data.repairRecent = true
  }
  if (typeof v.hasMore === 'boolean') data.hasMore = v.hasMore
  if (id(v.readMark)) data.readMark = v.readMark
  if (typeof v.checkedAt === 'number' && Number.isSafeInteger(v.checkedAt) && v.checkedAt > 0) data.checkedAt = v.checkedAt
  for (const [uid, mark] of Object.entries(obj(v.authorRead) ?? {})) if (key(uid) && id(mark)) data.authorRead[uid] = mark
  for (const [uid, entry] of Object.entries(obj(v.followed) ?? {})) {
    const e = obj(entry)
    if (key(uid) && e && typeof e.value === 'boolean' && typeof e.at === 'number' && Number.isFinite(e.at) && e.at >= 0) data.followed[uid] = { value: e.value, at: e.at }
  }
  const seen = new Set<string>()
  for (const raw of Array.isArray(v.items) ? v.items.slice(0, MAX_DYNAMIC_ITEMS * 2) : []) {
    const item = storedDynamicItem(raw, legacy)
    if (item && !seen.has(item.id)) { seen.add(item.id); data.items.push(item) }
  }
  data.items.sort((a, b) => compareDynamicIds(b.id, a.id)).splice(MAX_DYNAMIC_ITEMS)
  return data
}

/**
 * Writes are coalesced for two seconds and run one at a time, like settings.json. Fresh counts of the cards on screen
 * (read one by one while the list scrolls) wait up to 30 seconds instead: each write serializes the whole cache and
 * syncs it to disk. Quitting and the end of a Windows session flush whatever is waiting.
 */
export class DynamicsStore implements DynamicsPersistence {
  private data = emptyDynamicsData()
  private dirty?: DynamicsData
  private timer?: ReturnType<typeof setTimeout>
  /** When the waiting write is due. */
  private due = Infinity
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly file: string, private readonly delayMs = 2000, private readonly onError: (error: unknown) => void = error => console.error('[dynamics] save failed', error),
    private readonly lazyMs = 30_000) {}

  async load(): Promise<void> {
    try { this.data = parseDynamicsData(JSON.parse(await readFile(this.file, 'utf8'))) }
    catch { this.data = emptyDynamicsData() }
  }

  get(): DynamicsData { return structuredClone(this.data) }

  save(data: DynamicsData, lazy = false): void {
    this.data = data
    this.dirty = data
    const delay = lazy ? this.lazyMs : this.delayMs, due = Date.now() + delay
    // A write already due sooner takes this change along; a lazy one waiting is brought forward by an ordinary change.
    if (this.timer && this.due <= due) return
    clearTimeout(this.timer)
    this.due = due
    this.timer = setTimeout(() => { this.timer = undefined; this.due = Infinity; void this.write() }, delay)
  }

  private write(): Promise<void> {
    const data = this.dirty
    this.dirty = undefined
    if (!data) return this.queue
    // Serialized when the write starts, so a burst of changes is one write of the latest state.
    this.queue = this.queue.catch(() => {}).then(() => atomicWrite(this.file, JSON.stringify({ version: VERSION, ...data })))
      .catch(error => { this.onError(error) })
    return this.queue
  }

  /** Before quitting: whatever is waiting for the coalescing delay is written now. */
  async flush(): Promise<void> {
    clearTimeout(this.timer); this.timer = undefined; this.due = Infinity
    await this.write()
  }
}
