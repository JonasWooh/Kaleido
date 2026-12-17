import type { CommunityUser, FollowingList, FollowingPage, MedalPage, RankEntry, RankKind, RoomRank, RoomState, RoomStates } from '@shared/community'
import type { RoomInfo } from '@shared/types'
import { RISK_CODES } from '../reconnect'
import { BiliApiError, biliData } from './http'
import { biliImage } from '../../shared/biliImage'
import { signWbi } from './wbi'
import { parseRoomInput, resolveRoom, roomsBaseInfo, type RoomBase } from './room'
import { ROOM_BATCH } from './room-base'

/** How long a room's batch-read state is answered from memory. */
const ROOM_STATE_TTL_MS = 30_000
const ROOM_STATE_CACHE = 300

const API = 'https://api.live.bilibili.com'
const obj = (v: unknown): Record<string, any> => v && typeof v === 'object' && !Array.isArray(v) ? v : {}
const id = (v: unknown): number => Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0
const text = (v: unknown, limit = 200): string => typeof v === 'string' ? v.slice(0, limit) : ''
const count = (v: unknown): number | undefined => v !== undefined && v !== null && Number.isSafeInteger(Number(v)) && Number(v) >= 0 ? Number(v) : undefined
const image = biliImage
const color = (v: unknown): string | undefined => {
  if (typeof v === 'string' && /^#[a-f0-9]{6}$/i.test(v)) return v
  const n = Number(v)
  return Number.isInteger(n) && n > 0 && n <= 0xffffff ? `#${n.toString(16).padStart(6, '0')}` : undefined
}

export function parseFollowing(raw: unknown, now = Date.now()): FollowingList {
  const data = obj(raw)
  if (!Array.isArray(data.rooms)) throw new Error('关注列表格式变化，请刷新重试')
  const unique = new Set<number>()
  const rooms = data.rooms.slice(0, 500).flatMap((value: unknown) => {
    const item = obj(value), roomId = id(item.room_id), uid = id(item.uid)
    if (!roomId || !uid || unique.has(roomId)) return []
    unique.add(roomId)
    const status = Number(item.live_status)
    return [{ roomId, uid, name: text(item.uname) || `主播 ${uid}`, title: text(item.title), face: image(item.face),
      liveStatus: (status === 1 ? 1 : status === 2 ? 2 : 0) as 0 | 1 | 2, area: text(item.area_v2_name ?? item.area_name) }]
  })
  return { rooms, notLiveCount: count(data.not_living_num) ?? 0, fetchedAt: now }
}

/** `user/following`: the page behind 直播中心 → 我的关注. Its items name the room `roomid` and the area `area_name_v2`. */
export function parseFollowingPage(raw: unknown, page: number): FollowingPage {
  const data = obj(raw)
  if (!Array.isArray(data.list)) throw new Error('关注列表格式变化，请刷新重试')
  const unique = new Set<number>()
  const rooms = data.list.slice(0, 100).flatMap((value: unknown) => {
    const item = obj(value), roomId = id(item.roomid ?? item.room_id), uid = id(item.uid)
    if (!roomId || !uid || unique.has(roomId)) return []
    unique.add(roomId)
    const status = Number(item.live_status)
    return [{ roomId, uid, name: text(item.uname) || `主播 ${uid}`, title: text(item.title), face: image(item.face),
      liveStatus: (status === 1 ? 1 : status === 2 ? 2 : 0) as 0 | 1 | 2, area: text(item.area_name_v2 ?? item.area_v2_name ?? item.area_name) }]
  })
  return { rooms, page, hasMore: data.list.length > 0 && page < (count(data.totalPage) ?? 0) }
}

export function parseMedals(raw: unknown, page: number): MedalPage {
  const data = obj(raw)
  if (!Array.isArray(data.list)) throw new Error('粉丝牌列表格式变化，请刷新重试')
  const all = [...(page === 1 && Array.isArray(data.special_list) ? data.special_list : []), ...data.list]
  const seen = new Set<number>()
  const items = all.slice(0, 100).flatMap((raw: unknown) => {
    const row = obj(raw), medal = obj(row.medal), anchor = obj(row.anchor_info), room = obj(row.room_info)
    const medalId = id(medal.medal_id), anchorUid = id(medal.target_id ?? anchor.uid)
    if (!medalId || !anchorUid || seen.has(medalId)) return []
    seen.add(medalId)
    return [{ id: medalId, name: text(medal.medal_name, 40), level: count(medal.level ?? medal.medal_level) ?? 0,
      anchorUid, anchorName: text(anchor.nick_name ?? anchor.uname) || `主播 ${anchorUid}`,
      roomId: id(room.room_id) || undefined, wearing: Number(medal.wearing_status) === 1, color: color(medal.medal_color_start ?? medal.medal_color) }]
  })
  const total = count(data.total_number) ?? items.length
  return { items, total, page, hasMore: data.list.length > 0 && page * 10 < total }
}

export function parseCommunityUser(raw: unknown, uid: number): CommunityUser {
  const data = obj(raw)
  if (!id(data.uid) || id(data.uid) !== uid) throw new Error('用户信息已变化，请重新打开')
  if (data.is_mystery || obj(data.anon).masked) return { uid: 0, name: '神秘观众', description: '该用户隐藏了身份', mystery: true }
  const medal = obj(data.uinfo_medal ?? data.fans_medal), name = text(medal.name ?? medal.medal_name, 40)
  return { uid, name: text(data.uname) || `用户 ${uid}`, face: image(data.face), description: text(data.desc, 1000), mystery: false,
    followers: count(data.follow_num), following: count(data.attention_num), wealthLevel: count(obj(data.wealth_info).level),
    guardLevel: count(data.privilege_type), medal: name ? { name, level: count(medal.level ?? medal.medal_level) ?? 0 } : undefined }
}

const RANK_QUERY: Record<RankKind, { type: string; switch: string }> = {
  online: { type: 'online_rank', switch: 'contribution_rank' },
  today: { type: 'daily_rank', switch: 'today_rank' },
}
const RANK_PAGE_SIZE = 100

export function parseRank(raw: unknown, kind: RankKind, now = Date.now()): RoomRank {
  const data = obj(raw)
  const items = Array.isArray(data.item) ? data.item : []
  const entries = items.slice(0, RANK_PAGE_SIZE).flatMap((value: unknown): RankEntry[] => {
    const item = obj(value), info = obj(item.uinfo), base = obj(info.base)
    const hidden = Boolean(item.is_mystery || base.is_mystery || obj(info.anon).masked)
    const score = count(item.score), name = text(base.name) || text(item.name)
    if (score === undefined || !name) return []
    return [{ uid: hidden ? 0 : id(item.uid), name, face: image(item.face ?? base.face), rank: count(item.rank) ?? 0, score,
      ...(count(item.guard_level) ? { guardLevel: count(item.guard_level) } : {}) }]
  })
  const own = obj(data.own_info), ownRank = Number(own.rank), ownScore = count(own.score)
  // Observed daily responses contain a real ranking but only zero placeholders, including count=0.
  // Keep the official order without presenting those placeholders as actual contribution values.
  const scoresUnavailable = kind === 'today' && count(data.count) === 0 && entries.length > 0 && entries.every(entry => entry.score === 0)
  return { kind, count: count(data.count) ?? entries.length, entries, fetchedAt: now,
    ...(scoresUnavailable ? { scoresUnavailable: true } : {}),
    ...(ownRank > 0 && ownScore !== undefined ? { own: { rank: ownRank, score: ownScore, name: text(obj(obj(own.uinfo).base).name) || text(own.name) } } : {}) }
}

export interface CommunityGateway {
  get(path: string, params: Record<string, number | string>): Promise<unknown>
  post(path: string, form: Record<string, number | string>, check: () => void): Promise<unknown>
}
export const communityGateway: CommunityGateway = {
  async get(path, params) {
    const query = await signWbi({ ...params, web_location: '444.8' })
    return biliData(`${API}${path}?${query}`)
  },
  async post(path, form, check) {
    check()
    return biliData(`${API}${path}`, { method: 'POST', form })
  },
}

export class CommunityService {
  private generation = 0
  private medalRevision = 0
  private cache = new Map<string, { until: number; value: unknown }>()
  private pending = new Map<string, Promise<unknown>>()
  private owned = new Map<string, number>()
  private busy = false
  /** Batch-read room states by room, in the order they were read (the oldest goes first when it is full). */
  private states = new Map<number, RoomState>()
  constructor(private readonly deps: {
    uid: () => number; csrf: () => string | undefined; ensureChecked: () => Promise<void>
    room: (roomId: number) => RoomInfo | undefined; gateway: CommunityGateway; now?: () => number
    /** Up to twenty rooms' states in one request; `roomsBaseInfo` when not given. */
    roomsBase?: (roomIds: number[]) => Promise<Map<number, RoomBase>>
  }) {}
  reset(): void { this.generation++; this.cache.clear(); this.pending.clear(); this.owned.clear(); this.states.clear() }
  private now = (): number => this.deps.now?.() ?? Date.now()
  private async session(login: boolean) {
    const generation = this.generation
    await this.deps.ensureChecked()
    const uid = this.deps.uid(), csrf = this.deps.csrf()
    if (login && (!uid || !csrf)) throw new Error('请先登录后再使用此功能')
    const check = (): void => {
      if (generation !== this.generation || uid !== this.deps.uid() || csrf !== this.deps.csrf()) throw new Error('登录账号已变化，请重新打开面板')
    }
    check()
    return { uid, csrf, check }
  }
  private room(roomId: number): RoomInfo {
    if (!id(roomId)) throw new Error('无效的直播间号')
    const info = this.deps.room(roomId)
    if (!info) throw new Error('直播间已关闭，请重新打开')
    return info
  }
  private async cached<T>(key: string, ttl: number, refresh: boolean, work: () => Promise<T>): Promise<T> {
    const found = this.cache.get(key)
    if (!refresh && found && found.until > this.now()) return found.value as T
    const running = this.pending.get(key)
    if (running) return running as Promise<T>
    const generation = this.generation
    const promise = work().then((value) => {
      if (generation === this.generation) {
        if (this.cache.size >= 200) this.cache.delete(this.cache.keys().next().value!)
        this.cache.set(key, { value, until: this.now() + ttl })
      }
      return value
    }).finally(() => { if (this.pending.get(key) === promise) this.pending.delete(key) })
    this.pending.set(key, promise)
    return promise
  }
  async roomInfo(input: string, refresh=false, background=false): Promise<RoomInfo> {
    if (typeof input!=='string' || input.length>2048) throw new Error('请输入有效的直播间号或链接')
    const roomId=parseRoomInput(input), session=await this.session(false)
    return this.cached(`room:${session.uid}:${roomId}`,30_000,refresh,async()=>{
      const room=await resolveRoom(String(roomId), background);session.check()
      if(!id(room.roomId) || !id(room.anchorUid)) throw new Error('未找到这个直播间')
      return room
    })
  }
  /**
   * The live states of many rooms, twenty to an unsigned request (the 直播列表's favorites page, every minute while it
   * is shown). One request per room, signed, was a hundred a minute for a hundred favorites; this is five. A room read
   * in the last 30 seconds is answered from memory unless `refresh`. A refusal for asking too often (-352, 412, 429)
   * ends the read: the rooms not read yet are reported failed, not asked for one by one.
   */
  async roomStates(value: unknown, refresh = false): Promise<RoomStates> {
    if (!Array.isArray(value) || value.length > 100 || value.some(roomId => !Number.isSafeInteger(roomId) || roomId <= 0)) throw new Error('无效的直播间列表')
    const generation = this.generation, now = this.now(), rooms: RoomState[] = [], failed: number[] = [], wanted: number[] = []
    for (const roomId of new Set(value as number[])) {
      const known = this.states.get(roomId)
      if (!refresh && known && now - known.fetchedAt < ROOM_STATE_TTL_MS) rooms.push(known)
      else wanted.push(roomId)
    }
    for (let start = 0; start < wanted.length; start += ROOM_BATCH) {
      const chunk = wanted.slice(start, start + ROOM_BATCH)
      let found: Map<number, RoomBase>
      try { found = await (this.deps.roomsBase ?? roomsBaseInfo)(chunk) } catch (error) {
        if (error instanceof BiliApiError && RISK_CODES.has(error.code)) { failed.push(...wanted.slice(start)); break }
        failed.push(...chunk); continue
      }
      const fetchedAt = this.now()
      for (const roomId of chunk) {
        const base = found.get(roomId)
        if (!base) continue
        const state: RoomState = { roomId, anchorName: base.anchorName, title: base.title, ...(base.titleUnavailable ? { titleUnavailable: true } : {}),
          liveStatus: base.liveStatus, fetchedAt }
        rooms.push(state)
        // An account change meanwhile cleared the memory; its answer is still this caller's.
        if (generation !== this.generation) continue
        this.states.delete(roomId)
        if (this.states.size >= ROOM_STATE_CACHE) this.states.delete(this.states.keys().next().value!)
        this.states.set(roomId, state)
      }
    }
    return { rooms, failed }
  }
  async following(refresh = false): Promise<FollowingList> {
    const session = await this.session(true)
    return this.cached(`following:${session.uid}`, 30_000, refresh, async () => {
      const data = await this.deps.gateway.get('/xlive/web-ucenter/v1/xfetter/GetWebList', { hit_ab: 'true', _: this.now() })
      session.check()
      return parseFollowing(data, this.now())
    })
  }
  /** Read only when the user asks for the rooms that are not live. Nine a page is what the site itself asks for. */
  async followingPage(page = 1): Promise<FollowingPage> {
    if (!Number.isInteger(page) || page < 1 || page > 200) throw new Error('无效的关注列表页码')
    const session = await this.session(true)
    return this.cached(`following-page:${session.uid}:${page}`, 30_000, false, async () => {
      const data = await this.deps.gateway.get('/xlive/web-ucenter/user/following', { page, page_size: 9, ignoreRecord: 1, hit_ab: 'true' })
      session.check()
      return parseFollowingPage(data, page)
    })
  }
  async user(roomId: number, uid: number): Promise<CommunityUser> {
    if (!id(uid)) throw new Error('该观众暂无可查看的用户信息')
    const session = await this.session(false), room = this.room(roomId)
    return this.cached(`user:${session.uid}:${roomId}:${uid}`, 60_000, false, async () => {
      const data = await this.deps.gateway.get('/xlive/app-ucenter/v2/card/user', { uid, ruid: room.anchorUid, ignore_card_switch: 'true' })
      session.check(); this.room(roomId)
      return parseCommunityUser(data, uid)
    })
  }
  /** Read only when the panel is open; the score lives on Bilibili's side, so it survives restarts here. */
  async rank(roomId: number, kind: RankKind, refresh = false): Promise<RoomRank> {
    const query = RANK_QUERY[kind]
    if (!query) throw new Error('无效的榜单类型')
    const session = await this.session(false), room = this.room(roomId)
    return this.cached(`rank:${session.uid}:${roomId}:${kind}`, 30_000, refresh, async () => {
      const raw = await this.deps.gateway.get('/xlive/general-interface/v1/rank/queryContributionRank',
        { ruid: room.anchorUid, room_id: roomId, page: 1, page_size: RANK_PAGE_SIZE, type: query.type, switch: query.switch, platform: 'web' })
      session.check(); this.room(roomId)
      return parseRank(raw, kind, this.now())
    })
  }
  async medals(roomId: number, page = 1, refresh = false): Promise<MedalPage> {
    if (!Number.isInteger(page) || page < 1 || page > 1000) throw new Error('无效的粉丝牌页码')
    const session = await this.session(true), room = this.room(roomId)
    const revision = this.medalRevision
    return this.cached(`medals:${session.uid}:${revision}:${roomId}:${page}`, 60_000, refresh, async () => {
      const raw = await this.deps.gateway.get('/xlive/app-ucenter/v1/fansMedal/panel', { page, page_size: 10, room_id: roomId, target_id: room.anchorUid })
      session.check(); this.room(roomId)
      if (revision !== this.medalRevision) throw new Error('粉丝牌已更新，请重新读取')
      const result = parseMedals(raw, page)
      for (const medal of result.items) this.owned.set(`${roomId}:${medal.id}`, page)
      return result
    })
  }
  async wear(roomId: number, medalId: number | null): Promise<MedalPage> {
    if (medalId !== null && !id(medalId)) throw new Error('无效的粉丝牌')
    if (this.busy) throw new Error('粉丝牌正在切换，请稍后再试')
    this.busy = true
    try {
      const session = await this.session(true), room = this.room(roomId)
      const page = medalId === null ? 1 : this.owned.get(`${roomId}:${medalId}`)
      if (!page) throw new Error('请先从粉丝牌列表选择一枚牌子')
      const latest = await this.medals(roomId, page, true)
      if (medalId !== null && !latest.items.some((item) => item.id === medalId)) throw new Error('这枚粉丝牌已不在列表中，请刷新后重试')
      session.check(); this.room(roomId)
      await this.deps.gateway.post(`/xlive/app-ucenter/v1/fansMedal/${medalId === null ? 'take_off' : 'wear'}`,
        { ...(medalId === null ? {} : { medal_id: medalId }), target_id: room.anchorUid, csrf: session.csrf!, csrf_token: session.csrf! }, () => { session.check(); this.room(roomId) })
      session.check()
      // Reads started before this write must not restore an old wearing state.
      this.medalRevision++
      for (const key of this.cache.keys()) if (key.startsWith('medals:')) this.cache.delete(key)
      // A successful mutation remains a success if refreshing its view fails.
      try {
        const refreshed = await this.medals(roomId, 1, true)
        session.check()
        return refreshed
      } catch {
        session.check()
        return { ...latest, items: latest.items.map((m) => ({ ...m, wearing: m.id === medalId })) }
      }
    } finally { this.busy = false }
  }
}
