import type { Medal } from './types'

export interface FollowedRoom {
  roomId: number; uid: number; name: string; face?: string; title: string
  liveStatus: 0 | 1 | 2; area?: string
}
export interface FollowingList { rooms: FollowedRoom[]; notLiveCount: number; fetchedAt: number }
/** A room's state as the batch read gives it (`getRoomBaseInfo`): no avatar. `fetchedAt`: when it was read. */
export interface RoomState {
  roomId: number; anchorName: string; title: string; titleUnavailable?: boolean
  liveStatus: 0 | 1 | 2; fetchedAt: number
}
/** `failed`: rooms whose request failed. A room in neither list was not in the answer: only its own lookup can tell. */
export interface RoomStates { rooms: RoomState[]; failed: number[] }
/** One page of every followed anchor with a room, live or not; Bilibili lists the live ones first. */
export interface FollowingPage { rooms: FollowedRoom[]; page: number; hasMore: boolean }
/** 直播中, then 轮播中, then the rest. A status not read yet counts as 未开播, so rows only ever move up as answers arrive. */
const liveRank = (liveStatus?: number): number => liveStatus === 1 ? 0 : liveStatus === 2 ? 1 : 2
/** A copy in directory order: by live status, each group keeping the order it came in. */
export function byLiveStatus<T extends { liveStatus?: number }>(rooms: readonly T[]): T[] {
  return rooms.map((room, index) => ({ room, index }))
    .sort((a, b) => liveRank(a.room.liveStatus) - liveRank(b.room.liveStatus) || a.index - b.index)
    .map(entry => entry.room)
}
export interface FanMedal {
  id: number; name: string; level: number; anchorUid: number; anchorName: string
  roomId?: number; wearing: boolean; color?: string
}
export interface MedalPage { items: FanMedal[]; page: number; hasMore: boolean; total: number }
export interface CommunityUser {
  uid: number; name: string; face?: string; description: string; mystery: boolean
  followers?: number; following?: number; wealthLevel?: number; guardLevel?: number; medal?: Medal
}
export type GiftDisplayMode = 'threshold' | 'compact'

export interface DisplayPreferences {
  /** Local background of the current account's messages; null keeps the theme default. */
  selfBubbleColor: string | null
  blockedKeywords: string[]
  blockedUsers: { uid: number; name: string }[]
  entryHints: boolean
  mergeRepeated: boolean
  mergeWindowSeconds: number
  mergeMinCount: number
  /** Maximum intervening visible messages between identical occurrences; zero requires adjacency. */
  mergeMaxGap: number
  /** Other viewers' gifts float briefly above the chat instead of becoming rows. */
  giftDisplayMode: GiftDisplayMode
  /** A gift from another viewer enters the timeline at or above this value in 金瓜子. */
  giftInlineMinGold: number
  giftTicker: boolean
  /** Rooms where other viewers' gifts are shown nowhere, neither as a row nor at the corner. The account's own still are. */
  giftHiddenRooms: number[]
  giftTickerFree: boolean
  /** Seconds a gift line stays before fading. */
  giftTickerSeconds: number
  /** Lottery icon and countdown at the corner of the picture. */
  lotteryIcon: boolean
  /** A short text next to the icon when a new lottery appears. */
  lotteryPopup: boolean
  /** Literal, case-insensitive; only tints the row and marks the words. */
  highlightKeywords: string[]
  highlightUsers: { uid: number; name: string }[]
  /** Danmaku text size in px. */
  chatFontSize: number
  /** Tighter rows and a shorter column header, for more messages on screen. */
  chatCompact: boolean
  showMessageTime: boolean
  /** Per-room sent text recall, kept in memory for this run. */
  sentHistoryLimit: number
  /** How the expanded SC history is ordered: largest amount first, or latest first. */
  scHistorySort: 'price' | 'time'
  /** Reopen pictures that were open when the app last closed. Off by default: each one pulls a stream at startup. */
  restorePlayers: boolean
  /** Tint messages that contain the signed-in account's name. */
  highlightMentions: boolean
  /** Say so in a notice when a highlighted message arrives in a room that is not in view. Off unless switched on. */
  highlightAlerts: boolean
}
export const CHAT_FONT_SIZE = { min: 12, max: 18, fallback: 14 } as const
export const GIFT_TICKER_SECONDS = { min: 2, max: 30, fallback: 5 } as const
export const SENT_HISTORY_LIMIT = { min: 1, max: 1000, fallback: 100 } as const
/** One of Bilibili's official contribution lists. The score also grows from danmaku, so it is not money. */
export interface RankEntry { uid: number; name: string; face?: string; rank: number; score: number; guardLevel?: number }
export type RankKind = 'online' | 'today'
export interface RoomRank {
  kind: RankKind
  /** People on the list; the server may return only part of it. */
  count: number
  entries: RankEntry[]
  /** Some daily responses return ranked names with count=0 and score=0 for every entry. */
  scoresUnavailable?: boolean
  /** The logged-in account's own place, when the server reports it. */
  own?: { rank: number; score: number; name: string }
  fetchedAt: number
}
export interface SessionRankEntry { key: string; uid: number; name: string; paidGold: number; giftGold: number; superChatGold: number; guardGold: number }
/** Counted locally from what this connection received; a rough view, the official list is authoritative. */
export interface SessionRank { roomId: number; startedAt: number; interrupted: boolean; totalGold: number; entries: SessionRankEntry[] }
export interface FavoriteRoom {
  roomId: number; name: string
  /** false: this favorite's dynamics are not reminded or counted as unread. Absent means watched. */
  dynamics?: boolean
  /** false also silences the opened-room scope for this streamer. */
  live?: boolean
  /** Keep both kinds of reminders inside the app, even when background notifications are enabled. */
  appOnly?: boolean
  /** The pinned group stays above the live list, even while offline. */
  pinned?: boolean
  /** Explicit manual order, independent of live state. Older files use live-first order. */
  position?: number
}
export interface InteractionNotice {
  id: string; roomId: number; ts: number; uid: number; name: string
  action: 'enter' | 'follow'; guardLevel: number
}
