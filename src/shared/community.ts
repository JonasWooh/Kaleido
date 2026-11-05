import type { Medal } from './types'

export interface FollowedRoom {
  roomId: number; uid: number; name: string; face?: string; title: string
  liveStatus: 0 | 1 | 2; area?: string
}
export interface FollowingList { rooms: FollowedRoom[]; notLiveCount: number; fetchedAt: number }
export interface FanMedal {
  id: number; name: string; level: number; anchorUid: number; anchorName: string
  roomId?: number; wearing: boolean; color?: string
}
export interface MedalPage { items: FanMedal[]; page: number; hasMore: boolean; total: number }
export interface CommunityUser {
  uid: number; name: string; face?: string; description: string; mystery: boolean
  followers?: number; following?: number; wealthLevel?: number; guardLevel?: number; medal?: Medal
}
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
  /** Combo gifts (same sender and gift in quick succession) show as one row with a running total. */
  mergeGifts: boolean
}
export interface FavoriteRoom { roomId: number; name: string }
export interface InteractionNotice {
  id: string; roomId: number; ts: number; uid: number; name: string
  action: 'enter' | 'follow'; guardLevel: number
}
