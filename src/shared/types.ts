import type { DisplayPreferences } from './community'
import type { RiskDictionary, TextPlan } from './textPlan'
import type { CommunityUser, FollowingList, FollowingPage, InteractionNotice, MedalPage, RankKind, RoomRank, RoomStates, SessionRank } from './community'
import type { LotteryState } from './lottery'
import type { RecordingDetails, RecordingPage, RecordingQuery, RecordingScan } from './recordingLibrary'
import type { RecordOptions, RecordPreview, RecorderSnapshot, ReplaySeconds, SavedClip, ShiftTimeline } from './recorder'
import type { HistoryContext, HistoryExportOptions, HistoryExportState, HistorySearchQuery, HistorySearchResult, HistorySession } from './history'
import type { FavoriteRoom } from './community'
import type { LiveReminderSettings, LiveRoomSnapshot, LiveStartedNotice, RecentNotice } from './live'
import type {
  DynamicFilter, DynamicItem, DynamicLikeResult, DynamicNotice, DynamicReminderSettings, DynamicsMoreResult, DynamicsState,
  ReplyChildPage, ReplyEmoteCatalog, ReplyEmotePack, ReplyItem, ReplyPage, ReplySort, ReplyTarget,
} from './dynamics'
import type { AutoSendAction, AutoSendRequest, AutoSendState } from './autoSend'
import type { ScReservation, ScReservationRequest } from './scReservation'
import type { LedgerFilter, LedgerPreferences, LedgerSnapshot, LedgerUpdate, LedgerVerdict } from './ledger'
import type { PlaybackMode, PlaybackState, PlayerHostState, PlayerUiState, PlayerCommand, PlayerSurfaceResult, PlayerSurfaceSpec, PlayerViewState, PopoutState, StreamInfoResult, VideoDecoders } from './player'
import type { OverlayPreferences, OverlayState } from './overlay'
import type { PaymentConfirmations } from './payments'

/** For the About page. */
export interface AppInfo { version: string; electron: string; chrome: string; node: string; system: string; dataPath: string }
export type UpdateSource = 'auto' | 'github' | 'cnb'
/** latest and url are set only when a newer version than current is published. */
export interface UpdateInfo {
  current: string; latest?: string; url?: string; checkedAt: number
  attemptedAt?: number
  partial?: boolean
  /** `latest` can be installed from inside the app: only the app's own code changed. Its download size and release tag. */
  code?: { size: number; tag: string; source?: 'github' | 'cnb' }
  /** A version that is downloaded and takes over at the next start. */
  staged?: string
  /** A downloaded version that could not start; the app went back to `current`. */
  failed?: string
}
export interface UpdateProgress { received: number; total: number }

export interface StorageInfo {
  cacheBytes: number; recordsBytes: number; otherBytes: number
  recordsFolder: string; recordsCustom: boolean; recordsPending?: string; recordsProblem?: string
}

export interface UserInfo {
  uid: number
  uname: string
  face: string
}

export interface SessionStorageStatus { mode: 'unknown' | 'encrypted' | 'memory' | 'error'; message?: string }
/**
 * `unconfirmed`: a login is stored but its check has not succeeded yet (offline, timeout); the app runs anonymously
 * and checks again on its own. `problem`: why the check asked for just now failed (only on `auth.status()`).
 */
export type AuthStatus = ({ loggedIn: false; unconfirmed?: boolean } | { loggedIn: true; user: UserInfo }) & { storage?: SessionStorageStatus; problem?: string }

export interface QrCodeTicket {
  /** Content to encode into the QR code (opened by the Bilibili mobile app). */
  url: string
  key: string
}

/** `unreachable`: this one poll got no answer (network, timeout, a busy server); the code is still good to poll again. */
export type QrPollState = 'waiting' | 'scanned' | 'expired' | 'success' | 'unreachable'

export interface QrPollResult {
  state: QrPollState
  user?: UserInfo
  /** With `unreachable`: what went wrong, for when the page stops trying. */
  message?: string
}

/** 0: offline, 1: live, 2: rotating replay */
export type LiveStatus = 0 | 1 | 2

export interface RoomInfo {
  /** No trustworthy title was returned. Never use a fallback as a reservation baseline. */
  titleUnavailable?: boolean
  /** An already-connected reservation socket may be reused while opening a column. */
  connectionState?: ConnState
  /** This page reclaimed a connected column. Its details and pinned messages still need a fresh read. */
  resumed?: true
  /** Explanatory room switches; account tiers and the payment endpoint remain authoritative. */
  superChatCapability?: 'enabled' | 'disabled' | 'unknown'
  roomId: number
  shortId: number
  anchorUid: number
  /** Explicit room permission for live replies (dm_reply.show_reply). */
  danmakuReply?: boolean
  anchorName: string
  anchorFace?: string
  title: string
  liveStatus: LiveStatus
  /** SCs already pinned in the room when it was opened. Absent after the fallback lookup (`room_init`), which has none. */
  superChats?: SuperChatEvent[]
  areaId?: number
  parentAreaId?: number
  /** Exclusive archive boundary captured before connecting this room. */
  historyBefore?: number
}

export interface AppSettings {
  /** Save every room's messages, unless `recordRooms` says otherwise for that room. */
  saveDanmaku: boolean
  blockLotteryDanmaku: boolean
  /** Rooms that differ from `saveDanmaku` (room id → saved or not); changing `saveDanmaku` clears them. */
  recordRooms?: Record<string, boolean>
  saveIntervalSeconds: number; liveReminders: LiveReminderSettings; dynamicReminders: DynamicReminderSettings; liveMessageLimit: number; playbackMode?: PlaybackMode; playbackLimit?: number | null
  /**
   * Windows only: keep the app at full speed while it has neither the foreground window nor sound (src/main/full-speed.ts).
   * Off unless switched on (the slowdown did not show in the 2026-12-01 measurements, docs/low-frames-2026-12-01.md); a
   * property of this computer, so settings transfer leaves it alone.
   */
  backgroundFullSpeed?: boolean
  /** A local global shortcut, unassigned until the viewer chooses one. */
  muteShortcut?: string | null
  /** Saved messages older than this many days are removed; absent or 0 keeps everything. */
  historyKeepDays?: number
  /** Rooms with a limit of their own, in days; 0 keeps that room's records for good. Only the exceptions are stored. */
  historyKeepRooms?: Record<string, number>
  /** Check periodically unless explicitly switched off. */
  checkUpdates?: boolean
  /** Absent on older installs: use both official sources. */
  updateSource?: UpdateSource
}
export interface HistoryQuery {
  before?: number
  beforeId?: string
  /**
   * Ids of the contiguous in-memory window, oldest first. The page starts before the oldest stored one,
   * or at the newest record when none of them were stored (for example while recording was paused).
   */
  windowIds?: string[]
  /**
   * The other direction: the records saved after this one, oldest first (a column reading on from a saved record).
   * By id and not by sequence number, so it stays right when the window it belongs to has dropped rows at either end.
   * An id that is no longer saved (cleared, past the keep-for limit) gives an empty page with nothing more.
   */
  afterId?: string
}
export interface HistoryPage { events: ChatEvent[]; before: number; hasMore: boolean }
export interface ArchivedRoom { temporary?: boolean; roomId: number; name: string; count: number; contentBytes: number; lastTs: number }

export type ConnState = 'connecting' | 'connected' | 'reconnecting' | 'closed'

export interface RoomStatus {
  roomId: number
  state: ConnState
  /** Popularity value from heartbeat replies. */
  online?: number
  /** 房间观众, the number on the web's audience tab (ONLINE_RANK_COUNT.online_count). */
  audience?: number
  liveStatus?: LiveStatus
  title?: string
  message?: string
}

interface EventBase {
  id: string
  roomId: number
  ts: number
}

/** CSS colors (`#RRGGBB` / `#RRGGBBAA`) straight from Bilibili's medal data. */
export interface MedalColors {
  start: string
  end: string
  border: string
  /** Background of the level number. */
  level: string
  text: string
}

export interface Medal {
  name: string
  level: number
  /** Unlit medals are rendered greyed out, like the web. */
  lighted?: boolean
  /** 0: none, 1: 总督, 2: 提督, 3: 舰长 — of the medal's streamer, not necessarily this room. */
  guardLevel?: number
  guardIcon?: string
  colors?: MedalColors
}

export interface InlineEmot {
  url: string
  width: number
  height: number
}

/** Background bubble Bilibili draws behind some danmaku (大航海 / 荣耀等级 rewards). */
export interface DanmakuBubble {
  /** Asset id in the wealth config's `danmu_bubble_bg`. */
  id?: number
  /** Solid fallback color, first value of `info[0][11]`. */
  color?: string
}

/** Manual live reply to one public DANMU_MSG. */
export interface DanmakuReply {
  roomId: number
  accountUid: number
  uid: number
  id: string
}

export interface DanmakuEvent extends EventBase {
  canReply?: true
  replyTo?: { uid: number; name: string }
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
  /** The sticker's `emoticon_unique`, used to repeat it as a sticker. */
  emoteId?: string
  /** Inline emoticons by token, e.g. `[大哭]` → image; the text keeps the tokens. */
  emots?: Record<string, InlineEmot>
  /** 荣耀等级 (wealth level), 0 when absent. */
  wealthLevel?: number
  /** 榜1 / 榜2 / 榜3 in the room's online rank. */
  onlineRank?: 1 | 2 | 3
  nameColor?: string
  bubble?: DanmakuBubble
  /** Read from the server's list of recent danmaku when the room was joined or reconnected, not pushed as it was sent. */
  recent?: true
}

export interface GiftEvent extends EventBase {
  kind: 'gift'
  uid: number
  uname: string
  action: string
  giftName: string
  giftId?: number
  /** `batch_combo_id`: sends of one combo share it. */
  comboId?: string
  num: number
  /** Paid gifts are 'gold' (金瓜子, 1000 = 1 CNY); free gifts are 'silver'. */
  coinType: 'gold' | 'silver'
  totalCoin: number
  /** The broadcast's unique id; the same gift may arrive in both the old and the new format. */
  tid?: string
  /** Sent from a backpack: it has a face value but costs nothing when sent. */
  bag?: boolean
  /** 金瓜子 actually paid for this send (0 for free and backpack gifts). Absent on records saved by older versions. */
  paidGold?: number
  giftImage?: string
  /** The provider supplied this URL as the still artwork. */
  giftImageStill?: boolean
  face?: string
  medal?: Medal
  guardLevel?: number
}

export interface SuperChatEvent extends EventBase {
  kind: 'superchat'
  uid: number
  uname: string
  text: string
  /** CNY */
  price: number
  face?: string
  medal?: Medal
  guardLevel?: number
  /** Official card colors from the SC payload. */
  colors?: { header: string; body: string; price: string; text: string }
  /** The whole pinned duration in seconds, from its start; not the time left. */
  seconds?: number
  /** When Bilibili stops pinning it (ms), on this computer's clock: corrected by how far it is from Bilibili's. */
  endsAt?: number
}

/** The streamer or an admin removed these SCs (ids as in `SuperChatEvent.id`). */
export interface SuperChatDeleteEvent extends EventBase {
  kind: 'superchat-delete'
  ids: string[]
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

export type ChatEvent = DanmakuEvent | GiftEvent | SuperChatEvent | GuardEvent | SystemEvent | SuperChatDeleteEvent

export interface RoomEventBatch {
  roomId: number
  events: ChatEvent[]
  interactions?: InteractionNotice[]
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
  /**
   * Manual sends over IPC only: the request reached B 站 but no answer came back, so it may or may not have gone out.
   * The room's interval still runs; the page checks the echo before offering the text again.
   */
  unconfirmed?: true
}

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string }

export interface LiveEmoticon {
  id: string
  name: string
  image: string
  kind: 'inline' | 'standalone'
  text?: string
  allowed: boolean
  unlockText?: string
  width: number
  height: number
}
export interface EmoticonPack {
  id: string
  name: string
  cover?: string
  emoticons: LiveEmoticon[]
  recentIds: string[]
}
export interface EmoticonCatalog { roomId: number; uid: number; packs: EmoticonPack[] }

export type RevenueSource = 'gold' | 'bag' | 'superchat'

/** All money stays in integer gold seeds: 100 = 1 battery, 1000 = 1 CNY. */
export interface WalletInfo {
  gold: number
}

export interface GiftOption {
  id: number
  name: string
  image?: string
  unitGold: number
  /** Server gift price for bag requests; consuming a bag still costs zero gold. */
  sendPrice?: number
  maxQuantity: number
  coinType: 'gold' | 'silver'
  bagId?: number
  expiresAt?: number
  availableQuantity?: number
  presets?: number[]
  disabledReason?: string
  officialAction?: 'guard' | 'special'
  guardDescription?: string
  /** Corner badge from the web panel, e.g. 秋日 / 舰长 / Lv.10. */
  corner?: string
  /** Sendable, but Bilibili shows it locked (special.is_use=0); the server decides, like on the web. */
  warning?: string
  /** Side effect worth knowing before paying, e.g. 粉丝团灯牌 joins the fan club. */
  notice?: string
  /** Other gifts the web offers under this card (the entry's `upgrade_gift`), in server order. */
  variants?: GiftVariant[]
}

/** A sub-option of a gift card. It is a gift of its own (own ID, price and limits) that sits on no page. */
export interface GiftVariant {
  giftId: number
  /** The short name the web shows for it, e.g. 贴贴. */
  label: string
}

/** One page of the web gift panel (礼物 / 粉丝团 / 航海 …), in server order. */
export interface GiftTab {
  id: string
  name: string
  giftIds: number[]
}

export interface GiftPanel {
  /** Deduplicated by gift ID; a gift restricted on any page is restricted everywhere. Sub-options are in here too. */
  gifts: GiftOption[]
  tabs: GiftTab[]
}

export interface SuperChatTier {
  id: number
  price: number
  /** Passed through to biz_extra like the official page; may be 0 or missing. */
  level?: number
  maxLength: number
  seconds: number
  eligibility?: {
    status: 'available' | 'unavailable' | 'unknown'
    reason?: string
    badge?: string
    description?: string
  }
}

export interface RevenueCatalog {
  room: RoomInfo
  source: RevenueSource
  wallet: WalletInfo
  gifts: GiftOption[]
  /** Only for source 'gold'; empty otherwise. */
  tabs: GiftTab[]
  tiers: SuperChatTier[]
  /** Source 'superchat': whether the room takes an amount typed in by hand (the official page's `custom_gold`). */
  customAmount?: boolean
  /** Source 'superchat': B 站 says this room has not opened 醒目留言. Not an error: there is nothing to send, and no tiers. */
  superChatClosed?: boolean
}

export type RevenueRequest =
  | { source: 'gold' | 'bag'; roomId: number; giftId: number; quantity: number; bagId?: number }
  | { source: 'superchat'; roomId: number; tierId: number; text: string }
  /** An amount typed in by hand, in 电池; the tier it is sent as follows from it (shared/superChatEligibility.ts). */
  | { source: 'superchat'; roomId: number; customBatteries: number; text: string }

export interface RevenueQuote {
  /** Actual SC tier, including the tier chosen for a custom amount. */
  tier?: SuperChatTier
  id: string
  expiresAt: number
  uid: number
  room: RoomInfo
  source: RevenueSource
  description: string
  quantity: number
  totalGold: number
  unitGold: number
  bagRemaining?: number
  requiresAmountInput: boolean
  /** Only a fresh quote for an account that opted out of review can permit this. */
  canPayDirectly?: boolean
  sessionSpentGold: number
  unsettledGold: number
  wallet: WalletInfo
  text?: string
  /** Gift warnings/notices to show on the confirmation page. */
  notices?: string[]
  /** Original gold value of the bag gifts used (gold bag gifts only); nothing is charged for it. */
  bagValueGold?: number
  /** This account's paid total this month in the local ledger; absent when the ledger is off. */
  ledger?: RevenueLedgerInfo
}

export interface RevenueLedgerInfo {
  spentGold: number
  /** 0 when no reminder is set. */
  reminderGold: number
}

export interface RevenueReceipt {
  /**
   * `failed`: nothing was charged. Stopped before the POST (the main process turns every such refusal into one) or
   * refused by B 站; the order may be edited and confirmed again. A POST whose outcome is not known is `unknown`.
   */
  state: 'accepted' | 'pending' | 'failed' | 'unknown'
  message: string
  orderId?: string
  wallet?: WalletInfo
  bagRemaining?: number
  refreshWarning?: string
  sessionSpentGold?: number
  unsettledGold?: number
  /** Refreshed after SC submission without changing the payment result. */
  superChatTiers?: SuperChatTier[]
  superChatEligibilityError?: string
  /** Month total after this payment, from the local ledger. */
  ledger?: RevenueLedgerInfo
}

export interface BubbleImage {
  url: string
  width: number
  height: number
}

/** Official decoration assets shared by every room; any part may be empty if Bilibili's config is unavailable. */
export interface StyleAssets {
  /** 荣耀等级 level → 36×16 badge image. */
  wealthMedals: Record<number, string>
  /** Bubble id → images for light and dark backgrounds. `business_type` 8 bubbles are omitted. */
  bubbles: Record<number, { light: BubbleImage; dark: BubbleImage; title: string }>
  /** Guard level (1 总督, 2 提督, 3 舰长) → icon. */
  guardIcons: Record<number, string>
  /** Online rank (1–3) → icon. */
  rankIcons: Record<number, string>
}

/** The API the preload script exposes on `window.api`. */
export interface BiliApi {
  readonly platform: string
  startup(stage: 'shell' | 'paint' | 'ready'): void
  riskDictionary: { get(): Promise<RiskDictionary>; preview(text: string, limit: number, mode: 'repeat' | 'split'): Promise<TextPlan>; update(value: RiskDictionary): Promise<RiskDictionary>; onChanged(listener: (value: RiskDictionary) => void): () => void }
  autoSend: {
    state(roomId: number): Promise<AutoSendState | null>
    list(): Promise<AutoSendState[]>
    start(request: AutoSendRequest): Promise<AutoSendState>
    control(roomId: number, action: AutoSendAction): Promise<AutoSendState>
    onChanged(listener: (state: AutoSendState) => void): () => void
  }
  live: {
    recent(uid: number): Promise<RecentNotice[]>
    watch(favorites: FavoriteRoom[]): Promise<LiveRoomSnapshot[]>
    onRooms(listener: (rooms: LiveRoomSnapshot[]) => void): () => void
    onStarted(listener: (notice: LiveStartedNotice) => void): () => void
    onOpen(listener: (roomId: number) => void): () => void
  }
  /** Favorites' dynamics. Polling is read-only; `like` only runs from a click. */
  dynamics: {
    state(): Promise<DynamicsState>
    watch(open: boolean): Promise<DynamicsState | number>
    onChanged(listener: (state: DynamicsState | number) => void): () => void
    onNotice(listener: (notice: DynamicNotice) => void): () => void
    /** A system notification was clicked: show the 动态 tab. */
    onOpen(listener: () => void): () => void
    /** Without a uid everything cached is read; with one, only that author. */
    read(uid?: number): Promise<void>
    /** With a uid refresh that author alone, independent of the global update count. */
    refresh(uid?: number): Promise<void>
    more(uid: number | undefined, filter: DynamicFilter): Promise<DynamicsMoreResult>
    /** One favorite's own dynamics; at most once per five minutes each. */
    author(uid: number): Promise<void>
    /** One dynamic in full with its current counts; the cached card is updated too. */
    detail(id: string): Promise<DynamicItem>
    /** Likes (or un-likes) a dynamic. Needs the login. */
    like(id: string, liked: boolean): Promise<DynamicLikeResult>
    /** The cards on screen: their counts are read again (each at most every 10 minutes); newer calls replace older. */
    stats(ids: string[]): Promise<void>
  }
  /** Comments under a dynamic. Reading works logged out (first three only); liking and posting need the login. */
  replies: {
    list(target: ReplyTarget, sort: ReplySort, page?: number): Promise<ReplyPage>
    children(target: ReplyTarget, root: string, page?: number): Promise<ReplyChildPage>
    like(target: ReplyTarget, rpid: string, liked: boolean): Promise<void>
    /** `reply` answers a comment. Resolves with the new comment when Bilibili sends it back, otherwise null. */
    post(target: ReplyTarget, message: string, reply?: { root: string; parent: string }): Promise<ReplyItem | null>
    /** The account's comment emote panel (the default packs when it cannot be read). `refresh` reads past the cache. */
    emotes(refresh?: boolean): Promise<ReplyEmoteCatalog>
    /** The 充电表情 of the UP being commented on; null when the UP has none. `refresh` reads past the cache. */
    chargeEmotes(up: number, refresh?: boolean): Promise<ReplyEmotePack | null>
  }
  community: {
    discover(scope: string, intent: number, query: import('./liveDiscovery').LiveDiscoveryQuery): Promise<import('./liveDiscovery').LiveDiscoveryResult>
    cancelDiscovery(scope: string, intent: number): Promise<void>
    /** `background` (with `refresh`): a risk refusal fails at once, without the room_init fallback. */
    room(input: string, refresh?: boolean, background?: boolean | 'resume'): Promise<RoomInfo>
    /** Up to 100 rooms' live states, twenty to a request, without avatars. */
    roomStates(roomIds: number[], refresh?: boolean): Promise<RoomStates>
    following(refresh?: boolean): Promise<FollowingList>
    followingPage(page: number): Promise<FollowingPage>
    user(roomId: number, uid: number): Promise<CommunityUser>
    medals(roomId: number, page?: number, refresh?: boolean): Promise<MedalPage>
    wear(roomId: number, medalId: number | null): Promise<MedalPage>
    rank(roomId: number, kind: RankKind, refresh?: boolean): Promise<RoomRank>
    sessionRank(roomId: number): Promise<SessionRank>
  }
  lottery: {
    state(roomId: number): Promise<LotteryState>
    onChanged(listener: (state: LotteryState) => void): () => void
  }
  /** 录像: saving a room's live stream to files on this computer. */
  recorder: {
    get(): Promise<RecorderSnapshot>
    /**
     * `options`: what this one recording uses in place of the settings. A room with no broadcast to record is not
     * refused: it is left `waiting`, and its next broadcast is recorded once with these options.
     */
    start(roomId: number, options?: RecordOptions): Promise<RecorderSnapshot>
    recordings(query: RecordingQuery): Promise<RecordingPage>
    recordingFiles(id: string, after: number): Promise<RecordingDetails>
    recordingReveal(id: string): Promise<void>
    findRecordings(): Promise<RecordingScan>
    saveClip(roomId: number, tape: string): Promise<SavedClip>
    replay(roomId: number, seconds: ReplaySeconds | 0, expected?: string): Promise<RecorderSnapshot>
    /** Stops a recording, ends a room's wait for its next broadcast, or dismisses the note about one that failed. */
    stop(roomId: number): Promise<RecorderSnapshot>
    /**
     * Puts the room on the automatic list or takes it off. `fromNext`: switched on beside the room's own start button,
     * so a broadcast that is on now is left to that button and the list takes the room from its next one.
     */
    auto(roomId: number, on: boolean, fromNext?: boolean): Promise<RecorderSnapshot>
    configure(patch: { qn?: number; splitMinutes?: number }): Promise<RecorderSnapshot>
    /** `null` when the dialog was cancelled. */
    chooseFolder(): Promise<RecorderSnapshot | null>
    resetFolder(): Promise<RecorderSnapshot>
    /** Shows the room's current file in its folder, or opens the recordings folder. */
    reveal(roomId?: number, clipId?: string): Promise<void>
    /** Whether the room is live and how much room the save location has: read before a recording is started. */
    preview(roomId: number): Promise<RecordPreview>
    onChanged(listener: (snapshot: RecorderSnapshot) => void): () => void
  }
  settings: {
    get(): Promise<AppSettings & { muteShortcutUnavailable?: true }>
    update(patch: Partial<AppSettings>): Promise<AppSettings>
    /** Save (or stop saving) one room's messages; the other rooms are untouched. */
    recordRoom(roomId: number, on: boolean): Promise<AppSettings>
    /** One room's keep-for limit in days (0: for good); `null` follows the limit for every room again. */
    keepRoom(roomId: number, days: number | null): Promise<AppSettings>
  }
  preferences: {
    exportFile(file: import('./preferences').PreferenceFile): Promise<string | null>
    importFile(): Promise<import('./preferences').PreferenceFile | null>
    backup(file: import('./preferences').PreferenceFile): Promise<void>
    readBackup(): Promise<import('./preferences').PreferenceFile>
  }
  history: {
    rooms(): Promise<ArchivedRoom[]>
    onCleared(callback: (roomId: number) => void): () => void
    page(roomId: number, query: HistoryQuery): Promise<HistoryPage>
    clear(roomId: number): Promise<void>
    search(query: HistorySearchQuery): Promise<HistorySearchResult>
    /** The records around one saved record; round on each side (8 by default, 60 at most). */
    context(roomId: number, seq: number, around?: number): Promise<HistoryContext>
    sessions(roomId: number): Promise<HistorySession[]>
    /** Asks where to save; resolves with the saved path and row count, or null if cancelled. */
    exportFile(options: HistoryExportOptions): Promise<{ path: string; count: number } | null>
    exportState(): Promise<HistoryExportState | null>
    onExportChanged(listener: (state: HistoryExportState | null) => void): () => void
    cancelExport(id: number): Promise<boolean>
    /**
     * Records a limit of `days` for every room would remove now, of the rooms that follow it (not those with a limit of
     * their own). null while the records' folder is not reachable: the limit reaches them later, and they cannot be
     * counted now.
     */
    expiredCount(days: number): Promise<number | null>
    onError(listener: (message: string) => void): () => void
  }
  clipboard: { copy(text: string): Promise<void>; read(): Promise<string> }
  auth: {
    onStorageChanged(listener: (status: SessionStorageStatus) => void): () => void
    /** The login changed or was confirmed without this window asking (expired, a background check, another window). */
    onChanged(listener: (status: AuthStatus) => void): () => void
    /** Never rejects for a failed check: answers `unconfirmed` with `problem` instead. */
    status(): Promise<AuthStatus>
    startQr(): Promise<QrCodeTicket>
    pollQr(key: string): Promise<QrPollResult>
    cancelQr(key: string): Promise<void>
    logout(): Promise<string | undefined>
  }
  rooms: {
    /** `wallOnly`: opened from the monitor wall, with no column; nothing of it is saved locally until it gets one. */
    join(input: string, wallOnly?: boolean): Promise<RoomInfo>
    /** A wall-only room that gets a column (or the reverse). */
    setWallOnly(roomId: number, on: boolean): Promise<void>
    leave(roomId: number): Promise<void>
    /**
     * After a reload, once the page has restored its rooms: the rooms the old page left open that this page neither
     * asked for nor keeps (`keep`) are closed. Resolves with the ones closed.
     */
    reconcile(keep: number[]): Promise<number[]>
    /** Reconnects with a fresh token; resolves with re-read room info, or null if that lookup failed. */
    refresh(roomId: number): Promise<RoomInfo | null>
    sendConfig(roomId: number): Promise<RoomSendConfig>
    sendDanmaku(roomId: number, text: string, reply?: DanmakuReply): Promise<SendDanmakuResult>
    emoticons(roomId: number, refresh?: boolean): Promise<EmoticonCatalog>
    sendEmoticon(roomId: number, unique: string): Promise<SendDanmakuResult>
    onEvents(listener: (batches: RoomEventBatch[]) => void): () => void
    onStatus(listener: (status: RoomStatus) => void): () => void
  }
  assets: {
    /** `retry`: ask again now if the last answer was missing a part. */
    get(retry?: boolean): Promise<StyleAssets>
  }
  revenue: {
    catalog(roomId: number, source: RevenueSource, fresh?: boolean): Promise<RevenueCatalog>
    prepare(request: RevenueRequest): Promise<RevenueQuote>
    confirm(quoteId: string, amountText?: string, direct?: boolean): Promise<RevenueReceipt>
    cancel(quoteId: string): Promise<void>
  }
  /** The payment lock, per account: when payments were switched on, or null while they are locked. */
  payments: {
    get(uid: number): Promise<number | null>
    /** Only for the account signed in now. Switching off also cancels that account's reserved SCs. */
    set(uid: number, on: boolean): Promise<number | null>
    confirmations(uid: number): Promise<PaymentConfirmations>
    setConfirmations(uid: number, value: PaymentConfirmations): Promise<PaymentConfirmations>
  }
  scReservations: {
    visible(ids: string[]): Promise<void>
    list(): Promise<ScReservation[]>
    create(request: ScReservationRequest): Promise<ScReservation>
    cancel(id: string): Promise<ScReservation[]>
    dismiss(id: string): Promise<ScReservation[]>
    onChanged(listener: (list: ScReservation[]) => void): () => void
  }
  ledger: {
    onUpdate(listener: (update: LedgerUpdate) => void): () => void
    get(): Promise<LedgerSnapshot>
    preferences(patch: Partial<LedgerPreferences>): Promise<LedgerSnapshot>
    /** `verdict` undefined keeps it, null removes it; `note` undefined keeps it. */
    mark(id: string, verdict?: LedgerVerdict | null, note?: string): Promise<LedgerSnapshot>
    clear(uid: number): Promise<LedgerSnapshot>
    /** Asks where to save; resolves with the saved path, or null if cancelled. */
    exportCsv(filter: LedgerFilter): Promise<string | null>
    /** A failed ledger write; payments are never affected by it. */
    onError(listener: (message: string) => void): () => void
  }
  player: {
    reportUi(state: PlayerUiState): Promise<void>
    uiState(roomId?: number): Promise<PlayerUiState | undefined>
    onUiChanged(listener: (state: PlayerUiState | undefined) => void): () => void
    command(command: PlayerCommand): Promise<void>
    onCommand(listener: (command: PlayerCommand) => void): () => void
    attach(specs: PlayerSurfaceSpec[]): Promise<PlayerSurfaceResult[]>
    detach(id: string): Promise<void>
    viewState(roomId?: number): Promise<PlayerViewState>
    onViewChanged(listener: (state: PlayerViewState) => void): () => void
    claim(owner: string, roomId: number): Promise<void>
    release(owner: string): Promise<void>
    onChanged(listener: (owners: string[]) => void): () => void
    playbackState(): Promise<PlaybackState>
    setMode(mode: PlaybackMode): Promise<PlaybackState>
    setLimit(limit: number | null): Promise<PlaybackState>
    recording(id: string, status: 'sound' | 'quiet' | 'paused'): Promise<void>
    muteAll(restore?: boolean): Promise<void>
    sleep(request: import('./sleep').SleepRequest | null, current: number | null): Promise<PlaybackState>
    onPlaybackChanged(listener: (state: PlaybackState) => void): () => void
    /**
     * Live status and qualities for the room; the stream itself is read from `streamUrl()`. `decoders` says which codecs
     * beyond H.264 this computer can play, so the main process can pick a stream it decodes.
     */
    info(roomId: number, qn: number, decoders?: VideoDecoders, options?: import('./player').StreamAttemptOptions): Promise<StreamInfoResult>
    /** null means the last received revision is still current. */
    diagnostics(roomId: number, knownRevision?: number): Promise<import('./player').StreamDiagnostics | null | undefined>
    signal(roomId: number, owner: string, kind: 'first-frame' | 'media-error'): Promise<void>
    /**
     * 回看 (prototype): where the room's recording can be played from for a picture wanted at `at` (ms on the
     * recording's clock): the keyframe at or before it, to be read from `shiftUrl()`, or with `hls` (that part was
     * saved from an HLS stream) from `shiftListUrl()`. Fails when nothing is recorded.
     */
    shift(roomId: number, owner: string, at: number, tape: string): Promise<{ startMs: number; hls?: boolean }>
    /** The exact first playable frame after the bytes already delivered, if any. */
    shiftNext(roomId: number, owner: string, tape: string, startMs: number): Promise<number | undefined>
    /** Recorder metadata for standalone player windows. Never includes file paths. */
    timelines(): Promise<ShiftTimeline[]>
    onTimelinesChanged(listener: (timelines: ShiftTimeline[]) => void): () => void
    /**
     * 回看: the keyframe of the room's recording at or before `at`, as a video decoder takes it (`ms`: where it is on
     * the recording's clock), for a small picture of that place. Nothing when there is none, or none that can be read.
     */
    shiftFrame(roomId: number, at: number, tape: string): Promise<{ ms: number; until: number; codec: string; description?: Uint8Array; data: Uint8Array } | undefined>
    /** The main page, once per load and before it plays anything: it hosts the pictures itself. */
    declareHost(): Promise<PlayerHostState>
  }
  appWindow: {
    /** Whether the main window is minimized or hidden. The main page itself always reads as visible, as it is never throttled. */
    onVisibility(listener: (hidden: boolean) => void): () => void
    /**
     * Puts the main window in (or out of) full screen and resolves with its state then; with no argument, only reads it.
     * `onFullscreen` is the source of truth: it also hears of changes nobody here asked for (a picture's own full screen).
     */
    fullscreen(on?: boolean): Promise<boolean>
    onFullscreen(listener: (on: boolean) => void): () => void
    /** Bilibili's own page for the room, in the system browser. */
    openRoomPage(roomId: number): Promise<void>
    openLiveSearch(keyword: string): Promise<void>
    info(): Promise<AppInfo>
    openDataFolder(): Promise<void>
    storage(): Promise<StorageInfo>
    /** Something about where the records are that the user should hear at startup, if anything. */
    storageProblem(): Promise<string | undefined>
    /** Empties what can be fetched or built again. Records, settings and the login stay. */
    clearCache(): Promise<StorageInfo>
    /** Rewrites the records file without the space removed records left; may take seconds on a large file. */
    compactRecords(): Promise<StorageInfo>
    /** Asks for a folder; resolves with null when the dialog was cancelled. The move happens at the next start. */
    chooseRecordsFolder(): Promise<StorageInfo | null>
    resetRecordsFolder(): Promise<StorageInfo>
    relaunch(): Promise<void>
    /** The About page reads the cache only. A manual check (true) always asks and reports errors. */
    checkUpdate(repository: string, force?: boolean | 'cached'): Promise<UpdateInfo>
    notifyUpdate(version: string): Promise<void>
    onUpdateOpen(listener: () => void): () => void
    /**
     * Downloads the code of release `tag` and checks it; resolves once it is ready for the next start. Only on the
     * user's request, and only for a release whose check said `code`. Nothing is installed while the app runs.
     */
    downloadUpdate(repository: string, tag: string): Promise<Pick<UpdateInfo, 'staged' | 'failed'>>
    cancelUpdate(): Promise<void>
    onUpdateProgress(listener: (progress: UpdateProgress) => void): () => void
    /** The Mac menu bar asked for a page of the settings (关于 Kaleido, 检查更新…). */
    onOpenSettings(listener: (section: 'about') => void): () => void
  }
  popout: {
    state(): Promise<PopoutState>
    /** Plays an open room in the always-on-top picture window (or switches it to that room). */
    open(roomId: number): Promise<PopoutState>
    drag(roomId: number, dx: number, dy: number, first: boolean): Promise<void>
    close(): Promise<PopoutState>
    onChanged(listener: (state: PopoutState) => void): () => void
  }
  overlay: {
    setDisplay(value: DisplayPreferences): Promise<void>
    state(): Promise<OverlayState>
    /** Opens the always-on-top danmaku window for an open room (or switches it to that room). */
    open(roomId: number): Promise<OverlayState>
    close(): Promise<OverlayState>
    setLocked(locked: boolean): Promise<OverlayState>
    update(patch: Partial<OverlayPreferences>): Promise<OverlayState>
    previewVideoPosition(position: OverlayPreferences['videoPosition'] | null): Promise<OverlayState>
    /** Only from the overlay window's own resize grip. */
    resize(width: number, height: number): Promise<void>
    onChanged(listener: (state: OverlayState) => void): () => void
    /** In the overlay window: already filtered messages of its room. */
    onEvents(listener: (events: ChatEvent[]) => void): () => void
    /** In the overlay window: it switched to another room. */
    onReset(listener: () => void): () => void
  }
}
