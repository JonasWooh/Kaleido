import type { LiveStatus } from './types'

export type LiveSearchMode = 'all' | 'anchor' | 'room'
export type LiveDiscoveryQuery =
  | { kind: 'search'; keyword: string; mode: LiveSearchMode; page: number }
  | { kind: 'areas' }
  | { kind: 'area'; parentId: number; areaId: number; page: number }

export interface LiveDiscoveryCard {
  roomId: number
  shortId?: number
  name: string
  title: string
  area: string
  picture?: string
  liveStatus?: LiveStatus
}

export interface LiveDiscoveryArea {
  id: number
  name: string
  children: { id: number; name: string }[]
}

export interface LiveDiscoveryPage {
  cards: LiveDiscoveryCard[]
  page: number
  hasMore: boolean
}

export type LiveDiscoveryResult =
  | { kind: 'areas'; areas: LiveDiscoveryArea[] }
  | { kind: 'preview'; anchors: LiveDiscoveryCard[]; rooms: LiveDiscoveryCard[] }
  | { kind: 'page'; page: LiveDiscoveryPage }

export const LIVE_SEARCH_LIMIT = 80
export const validLiveSearch = (keyword: string): boolean => [...keyword.trim()].length <= LIVE_SEARCH_LIMIT && keyword.length <= LIVE_SEARCH_LIMIT * 2
