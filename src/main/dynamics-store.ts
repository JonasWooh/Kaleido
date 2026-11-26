import { readFile } from 'node:fs/promises'
import { atomicWrite } from './atomic-file'
import { biliImage } from './bili/image'
import {
  DYNAMIC_ID, MAX_DYNAMIC_IMAGES, MAX_DYNAMIC_ITEMS, MAX_DYNAMIC_TEXT, compareDynamicIds, dynamicUrl,
  type DynamicContent, type DynamicImage, type DynamicItem, type DynamicKind,
} from '../shared/dynamics'

/**
 * `userData/dynamics.json`. `uids` (favorite room → streamer uid) does not depend on the account and is always kept;
 * everything else belongs to `account` and is dropped when another account logs in.
 */
export interface DynamicsData {
  uids: Record<string, number>
  account?: number
  baseline?: string
  /** Where "load earlier" continues in the follow feed. */
  cursor?: string
  hasMore?: boolean
  readMark?: string
  authorRead: Record<string, string>
  followed: Record<string, { value: boolean; at: number }>
  items: DynamicItem[]
}
export interface DynamicsPersistence {
  get(): DynamicsData
  save(data: DynamicsData): void
}
export const emptyDynamicsData = (uids: Record<string, number> = {}): DynamicsData => ({ uids: { ...uids }, authorRead: {}, followed: {}, items: [] })

const KINDS: DynamicKind[] = ['video', 'draw', 'word', 'article', 'forward', 'live', 'other']
const obj = (v: unknown): Record<string, any> | undefined => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, any> : undefined
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
const key = (v: string): boolean => /^[1-9]\d{0,15}$/.test(v) && Number.isSafeInteger(Number(v))
const id = (v: unknown): v is string => typeof v === 'string' && DYNAMIC_ID.test(v)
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

/** Rebuilt field by field from what was written, so a damaged or hand-edited entry cannot carry anything else. */
function content(raw: unknown): DynamicContent | undefined {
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
  return { id: v.id, kind: v.kind, uid: v.uid, name: v.name, ...(face ? { face } : {}), publishedAt: v.publishedAt, text: v.text,
    ...(v.title ? { title: v.title } : {}), images: pics, ...(video ? { video } : {}), ...(live ? { live } : {}),
    ...(v.pinned ? { pinned: true } : {}), url: v.url }
}

export function storedDynamicItem(raw: unknown): DynamicItem | undefined {
  const item: DynamicItem | undefined = content(raw)
  if (!item) return undefined
  const origin = obj(raw)!.origin
  if (origin === null) item.origin = null
  else if (origin !== undefined) {
    const parsed = content(origin)
    if (!parsed) return undefined
    item.origin = parsed
  }
  return item
}

/** Every entry is checked on its own; a bad one is dropped and the rest kept. A damaged file reads as empty. */
export function parseDynamicsData(raw: unknown): DynamicsData {
  const v = obj(raw)
  if (!v || v.version !== 1) return emptyDynamicsData()
  const data = emptyDynamicsData()
  for (const [room, uid] of Object.entries(obj(v.uids) ?? {})) if (key(room) && positive(uid)) data.uids[room] = uid
  if (positive(v.account)) data.account = v.account
  if (id(v.baseline)) data.baseline = v.baseline
  if (typeof v.cursor === 'string' && /^[0-9A-Za-z_-]{1,64}$/.test(v.cursor)) data.cursor = v.cursor
  if (typeof v.hasMore === 'boolean') data.hasMore = v.hasMore
  if (id(v.readMark)) data.readMark = v.readMark
  for (const [uid, mark] of Object.entries(obj(v.authorRead) ?? {})) if (key(uid) && id(mark)) data.authorRead[uid] = mark
  for (const [uid, entry] of Object.entries(obj(v.followed) ?? {})) {
    const e = obj(entry)
    if (key(uid) && e && typeof e.value === 'boolean' && typeof e.at === 'number' && Number.isFinite(e.at) && e.at >= 0) data.followed[uid] = { value: e.value, at: e.at }
  }
  const seen = new Set<string>()
  for (const raw of Array.isArray(v.items) ? v.items.slice(0, MAX_DYNAMIC_ITEMS * 2) : []) {
    const item = storedDynamicItem(raw)
    if (item && !seen.has(item.id)) { seen.add(item.id); data.items.push(item) }
  }
  data.items.sort((a, b) => compareDynamicIds(b.id, a.id)).splice(MAX_DYNAMIC_ITEMS)
  return data
}

/** Writes are coalesced for two seconds and run one at a time, like settings.json. */
export class DynamicsStore implements DynamicsPersistence {
  private data = emptyDynamicsData()
  private dirty?: DynamicsData
  private timer?: ReturnType<typeof setTimeout>
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly file: string, private readonly delayMs = 2000, private readonly onError: (error: unknown) => void = error => console.error('[dynamics] save failed', error)) {}

  async load(): Promise<void> {
    try { this.data = parseDynamicsData(JSON.parse(await readFile(this.file, 'utf8'))) }
    catch { this.data = emptyDynamicsData() }
  }

  get(): DynamicsData { return structuredClone(this.data) }

  save(data: DynamicsData): void {
    this.data = data
    this.dirty = data
    if (this.timer) return
    this.timer = setTimeout(() => { this.timer = undefined; void this.write() }, this.delayMs)
  }

  private write(): Promise<void> {
    const data = this.dirty
    this.dirty = undefined
    if (!data) return this.queue
    // Serialized when the write starts, so a burst of changes is one write of the latest state.
    this.queue = this.queue.catch(() => {}).then(() => atomicWrite(this.file, JSON.stringify({ version: 1, ...data })))
      .catch(error => { this.onError(error) })
    return this.queue
  }

  /** Before quitting: whatever is waiting for the coalescing delay is written now. */
  async flush(): Promise<void> {
    clearTimeout(this.timer); this.timer = undefined
    await this.write()
  }
}
