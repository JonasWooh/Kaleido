import type { LiveDiscoveryArea, LiveDiscoveryCard, LiveDiscoveryQuery, LiveDiscoveryResult } from '../../shared/liveDiscovery'
import { validLiveSearch } from '../../shared/liveDiscovery'
import { biliData } from './http'
import { signWbi } from './wbi'

const SEARCH_PAGE = 'https://search.bilibili.com/zh-Hans/live'
const LIVE_PAGE = 'https://live.bilibili.com/'
const SEARCH_API = 'https://api.bilibili.com/x/web-interface/wbi/search/type'
const LIVE_API_ORIGIN = 'https://api.live.bilibili.com'
const LIVE_API = LIVE_API_ORIGIN + '/xlive/web-interface/v1'
const AREA_PAGE_SIZE = 30
const MAX_PENDING = 2
const MAX_CACHE = 64
const TTL = { search: 60_000, areas: 3_600_000, area: 30_000 }
const MAX_PAGE = 200

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : {}
const positive = (value: unknown): number => {
  const id = typeof value === 'number' || typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : 0
  return Number.isSafeInteger(id) && id > 0 ? id : 0
}
const plain = (value: unknown, limit: number): string => typeof value !== 'string' ? '' : value
  .slice(0, limit * 8).replace(/<[^<>]*>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, token =>
    ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" })[token] ?? token).trim().slice(0, limit)

function image(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined
  try {
    const url = new URL(value, LIVE_PAGE)
    if (!/^https?:$/.test(url.protocol) || !url.hostname.endsWith('.hdslb.com') || url.username || url.password || url.port) return undefined
    url.protocol = 'https:'
    return url.href
  } catch { return undefined }
}

function cards(value: unknown, fromArea = false): LiveDiscoveryCard[] {
  if (!Array.isArray(value)) throw new Error('B 站直播列表格式变化')
  const found = new Map<number, LiveDiscoveryCard>()
  for (const item of value.slice(0, 50)) {
    const row = record(item), roomId = positive(row.roomid), name = plain(row.uname, 100)
    if (!roomId || !name || found.has(roomId)) continue
    const status = row.live_status === undefined ? (fromArea ? 1 : undefined) : String(row.live_status)
    const liveStatus = status === 1 || status === '1' ? 1 : status === '0' ? 0 : status === '2' ? 2 : undefined
    found.set(roomId, { roomId, shortId: positive(row.short_id) || undefined, name, title: plain(row.title, 240),
      area: plain(row.area_v2_name ?? row.area_name ?? row.cate_name ?? row.area, 80),
      picture: image(row.uface) ?? image(row.face) ?? image(row.show_cover) ?? image(row.cover) ?? image(row.user_cover), liveStatus })
  }
  return [...found.values()]
}

function areaList(data: unknown): LiveDiscoveryArea[] {
  const list = record(data).data
  if (!Array.isArray(list)) throw new Error('B 站分区目录格式变化')
  const categories = new Map<number, LiveDiscoveryArea>()
  for (const item of list.slice(0, 40)) {
    const row = record(item), id = positive(row.id), name = plain(row.name, 80)
    if (!id || !name || categories.has(id)) continue
    const children = new Map<number, { id: number; name: string }>()
    if (Array.isArray(row.list)) for (const child of row.list.slice(0, 600)) {
      const raw = record(child), childId = positive(raw.id), childName = plain(raw.name, 80)
      if (childId && childName && !children.has(childId)) children.set(childId, { id: childId, name: childName })
    }
    categories.set(id, { id, name, children: [...children.values()] })
  }
  return [...categories.values()]
}

export function parseLiveDiscovery(query: LiveDiscoveryQuery, raw: unknown): LiveDiscoveryResult {
  const data = record(raw)
  if (query.kind === 'areas') return { kind: 'areas', areas: areaList(raw) }
  if (query.kind === 'area') {
    const current = cards(data.list, true)
    const hasMore = current.length > 0 && query.page < MAX_PAGE && query.page * AREA_PAGE_SIZE < positive(data.count)
    return { kind: 'page', page: { cards: current, page: query.page, hasMore } }
  }
  if (query.mode === 'all') {
    const grouped = record(data.result)
    if (data.result == null && Number(data.numResults) === 0) return { kind: 'preview', anchors: [], rooms: [] }
    if (Array.isArray(data.result) || typeof data.result !== 'object' || !data.result) throw new Error('B 站搜索结果格式变化')
    return { kind: 'preview', anchors: cards(grouped.live_user ?? []), rooms: cards(grouped.live_room ?? []) }
  }
  const group = query.mode === 'anchor' ? 'live_user' : 'live_room'
  if ((!data.result || typeof data.result !== 'object') && Number(data.numResults) !== 0) throw new Error('B 站搜索分页格式变化')
  const grouped = !Array.isArray(data.result)
  const page = positive(data.page) || query.page
  const groupInfo = record(record(data.pageinfo)[group])
  const totalPages = grouped ? positive(groupInfo.numPages ?? groupInfo.pages) : positive(data.numPages)
  const list = grouped ? record(data.result)[group] : data.result
  if (grouped && query.mode === 'anchor' && Number(data.numResults) !== 0) throw new Error('B 站主播分页格式变化')
  const current = cards(list ?? [])
  return { kind: 'page', page: { cards: current, page, hasMore: page === query.page && page < MAX_PAGE && current.length > 0 && page < totalPages } }
}

export function liveSearchUrl(value: unknown): string {
  if (typeof value !== 'string' || !validLiveSearch(value)) throw new Error('搜索关键词过长')
  const url = new URL(SEARCH_PAGE)
  if (value.trim()) url.searchParams.set('keyword', value.trim())
  return url.href
}

function validate(raw: unknown): LiveDiscoveryQuery {
  const q = record(raw)
  if (q.kind === 'areas') return { kind: 'areas' }
  const page = typeof q.page === 'number' ? positive(q.page) : 0
  if (!page || page > MAX_PAGE) throw new Error('直播列表页码无效')
  if (q.kind === 'search') {
    const keyword = typeof q.keyword === 'string' ? q.keyword.trim() : ''
    if (!keyword || !validLiveSearch(keyword)) throw new Error('请输入有效的搜索关键词')
    if (q.mode !== 'all' && q.mode !== 'anchor' && q.mode !== 'room') throw new Error('搜索类别无效')
    return { kind: 'search', mode: q.mode, page: q.mode === 'all' ? 1 : page, keyword }
  }
  if (q.kind === 'area' && typeof q.parentId === 'number' && positive(q.parentId) &&
    typeof q.areaId === 'number' && (q.areaId === 0 || positive(q.areaId))) {
    return { kind: 'area', page, parentId: q.parentId, areaId: q.areaId }
  }
  throw new Error('直播分区无效')
}

async function request(query: LiveDiscoveryQuery, signal: AbortSignal): Promise<unknown> {
  if (query.kind === 'areas') return biliData(LIVE_API + '/index/getWebAreaList?source_id=2', { signal, timeoutMs: 8000 })
  if (query.kind === 'area') {
    const referer = new URL('/p/eden/area-tags', LIVE_PAGE)
    referer.searchParams.set('parentAreaId', String(query.parentId))
    referer.searchParams.set('areaId', String(query.areaId))
    const params = new URLSearchParams({ platform: 'web', parent_area_id: String(query.parentId), area_id: String(query.areaId),
      sort_type: 'online', page: String(query.page), page_size: String(AREA_PAGE_SIZE) })
    return biliData(LIVE_API_ORIGIN + '/room/v3/area/getRoomList?' + params, { referer: referer.href, signal, timeoutMs: 8000 })
  }
  const params = await signWbi({ search_type: query.mode === 'anchor' ? 'live_user' : 'live',
    keyword: query.keyword, page: query.page, page_size: 42, platform: 'pc', highlight: 0, order: '',
  })
  signal.throwIfAborted()
  return biliData(SEARCH_API + '?' + params, { referer: liveSearchUrl(query.keyword), signal, timeoutMs: 8000 })
}

interface Pending {
  control: AbortController
  promise: Promise<LiveDiscoveryResult>
  users: Set<string>
}

export class LiveDiscoveryService {
  private cache = new Map<string, { expires: number; result: LiveDiscoveryResult }>()
  private pending = new Map<string, Pending>()
  private subscriptions = new Map<string, { key: string; intent: number }>()

  constructor(private readonly get = request, private readonly now = Date.now) {}

  reset(): void {
    for (const work of this.pending.values()) work.control.abort()
    this.pending.clear()
    this.cache.clear()
    this.subscriptions.clear()
  }

  cancel(scope: string, intent?: number): void {
    const sub = this.subscriptions.get(scope)
    if (!sub || intent !== undefined && sub.intent !== intent) return
    this.subscriptions.delete(scope)
    const work = this.pending.get(sub.key)
    work?.users.delete(scope)
    if (work && !work.users.size) {
      this.pending.delete(sub.key)
      work.control.abort()
    }
  }

  async read(scope: string, intent: number, input: unknown): Promise<LiveDiscoveryResult> {
    const query = validate(input)
    const key = JSON.stringify(query)
    const existing = this.subscriptions.get(scope)
    if (existing?.key !== key) this.cancel(scope)
    const hit = this.cache.get(key)
    if (hit && hit.expires > this.now()) {
      this.cache.delete(key)
      this.cache.set(key, hit)
      return hit.result
    }
    let work = this.pending.get(key)
    if (!work) {
      if (this.pending.size >= MAX_PENDING) throw new Error('直播查询繁忙，请稍后重试')
      const control = new AbortController()
      const promise = this.get(query, control.signal).then(raw => {
        control.signal.throwIfAborted()
        const result = parseLiveDiscovery(query, raw)
        this.cache.delete(key)
        if (this.cache.size >= MAX_CACHE) this.cache.delete(this.cache.keys().next().value!)
        this.cache.set(key, { expires: this.now() + TTL[query.kind], result })
        return result
      }).finally(() => {
        if (this.pending.get(key)?.control === control) this.pending.delete(key)
      })
      work = { control, promise, users: new Set() }
      this.pending.set(key, work)
    }
    this.subscriptions.set(scope, { key, intent })
    work.users.add(scope)
    try { return await work.promise }
    finally { if (this.subscriptions.get(scope)?.intent === intent) this.subscriptions.delete(scope) }
  }
}
