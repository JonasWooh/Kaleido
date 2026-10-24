export interface UserInfo {
  uid: number
  uname: string
  face: string
}

export type AuthStatus = { loggedIn: false } | { loggedIn: true; user: UserInfo }

export interface QrCodeTicket {
  /** Content to encode into the QR code (opened by the Bilibili mobile app). */
  url: string
  key: string
}

export type QrPollState = 'waiting' | 'scanned' | 'expired' | 'success'

export interface QrPollResult {
  state: QrPollState
  user?: UserInfo
}

/** 0: offline, 1: live, 2: rotating replay */
export type LiveStatus = 0 | 1 | 2

export interface RoomInfo {
  roomId: number
  shortId: number
  anchorUid: number
  anchorName: string
  title: string
  liveStatus: LiveStatus
}

export type ConnState = 'connecting' | 'connected' | 'reconnecting' | 'closed'

export interface RoomStatus {
  roomId: number
  state: ConnState
  /** Popularity value from heartbeat replies. */
  online?: number
  /** "N 人看过" counter from WATCHED_CHANGE. */
  watched?: number
  liveStatus?: LiveStatus
  title?: string
  message?: string
}

interface EventBase {
  id: string
  roomId: number
  ts: number
}

export interface Medal {
  name: string
  level: number
}

export interface DanmakuEvent extends EventBase {
  kind: 'danmaku'
  uid: number
  uname: string
  text: string
  medal?: Medal
  /** 0: none, 1: 总督, 2: 提督, 3: 舰长 */
  guardLevel: number
  isAdmin: boolean
  /** Set when the danmaku is a single sticker/emote. */
  emoteUrl?: string
}

export interface GiftEvent extends EventBase {
  kind: 'gift'
  uid: number
  uname: string
  action: string
  giftName: string
  num: number
  /** Paid gifts are 'gold' (金瓜子, 1000 = 1 CNY); free gifts are 'silver'. */
  coinType: 'gold' | 'silver'
  totalCoin: number
}

export interface SuperChatEvent extends EventBase {
  kind: 'superchat'
  uid: number
  uname: string
  text: string
  /** CNY */
  price: number
}

export interface GuardEvent extends EventBase {
  kind: 'guard'
  uid: number
  uname: string
  guardLevel: number
  num: number
  unit: string
  /** 金瓜子 */
  price: number
}

export interface SystemEvent extends EventBase {
  kind: 'system'
  text: string
}

export type ChatEvent = DanmakuEvent | GiftEvent | SuperChatEvent | GuardEvent | SystemEvent

export interface RoomEventBatch {
  roomId: number
  events: ChatEvent[]
}

export interface RoomSendConfig {
  canSend: boolean
  /** Per-user danmaku length limit for this room (characters). */
  maxLength: number
  reason?: string
}

export interface SendDanmakuResult {
  /** Set when the server accepted the danmaku but it is likely hidden from others. */
  warning?: string
}

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string }

/** The API the preload script exposes on `window.api`. */
export interface BiliApi {
  auth: {
    status(): Promise<AuthStatus>
    startQr(): Promise<QrCodeTicket>
    pollQr(key: string): Promise<QrPollResult>
    logout(): Promise<void>
  }
  rooms: {
    join(input: string): Promise<RoomInfo>
    leave(roomId: number): Promise<void>
    sendConfig(roomId: number): Promise<RoomSendConfig>
    sendDanmaku(roomId: number, text: string): Promise<SendDanmakuResult>
    onEvents(listener: (batches: RoomEventBatch[]) => void): () => void
    onStatus(listener: (status: RoomStatus) => void): () => void
  }
}
