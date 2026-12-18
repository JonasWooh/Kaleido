import type { ChatEvent, SuperChatEvent } from '@shared/types'
import type { CSSProperties } from 'react'

export interface PinnedSuperChat {
  event: SuperChatEvent
  /** Removed by the streamer/admins; kept in history with a label. */
  deleted?: boolean
}

/** Session history is kept in memory only; this cap just bounds a very long run. */
export const MAX_SESSION_SUPER_CHATS = 500

// Bilibili's pinned duration per price tier (CNY → seconds), used only when a payload lacks `time`/`end_time`.
const TIER_SECONDS: [number, number][] = [[2000, 7200], [1000, 3600], [500, 1800], [100, 300], [50, 120], [0, 60]]

// Bilibili's standard SC colors per price tier, for payloads without their own colors (matches styles.css tiers).
const TIER_COLORS: [number, { header: string; body: string }][] = [
  [2000, { header: '#FFD8D8', body: '#AB1A32' }], [1000, { header: '#FFE7E4', body: '#E54D4D' }],
  [500, { header: '#FFEAD2', body: '#E09443' }], [100, { header: '#FFF1C5', body: '#E2B52B' }],
  [50, { header: '#DBFFFD', body: '#427D9E' }], [0, { header: '#EDF5FF', body: '#2A60B2' }],
]

export function superChatTierColors(price: number): { header: string; body: string } {
  return TIER_COLORS.find(([min]) => price >= min)![1]
}

/** CSS variables for previews (composer, confirmation, reservations), so they look like the SC that will be sent. */
export function superChatTierStyle(price: number): CSSProperties {
  const colors = superChatTierColors(price)
  return { '--sc-head': colors.header, '--sc-body': colors.body } as CSSProperties
}

export function superChatColors(event: SuperChatEvent): { header: string; body: string } {
  return event.colors ?? superChatTierColors(event.price)
}

/** Share of the pinned duration still left, 0–1. */
export function superChatRemaining(event: SuperChatEvent, now: number): number {
  const endsAt = superChatEndsAt(event)
  const startsAt = superChatStartsAt(event)
  return endsAt > startsAt ? Math.max(0, Math.min(1, (endsAt - now) / (endsAt - startsAt))) : 0
}

/** When the pinned duration began (the send time unless the payload states the duration). */
export function superChatStartsAt(event: SuperChatEvent): number {
  return event.seconds ? superChatEndsAt(event) - event.seconds * 1000 : event.ts
}

export function superChatEndsAt(event: SuperChatEvent): number {
  if (event.endsAt) return event.endsAt
  const seconds = event.seconds ?? TIER_SECONDS.find(([price]) => event.price >= price)![1]
  return event.ts + seconds * 1000
}

/** Larger amounts first; for the same amount, newer first. */
export function compareSuperChats(a: PinnedSuperChat, b: PinnedSuperChat): number {
  return b.event.price - a.event.price || b.event.ts - a.event.ts
}

/** The expanded history's order: by amount like the strip, or latest sent first. */
export function sortSuperChatHistory(history: readonly PinnedSuperChat[], order: 'price' | 'time'): PinnedSuperChat[] {
  return [...history].sort(order === 'time' ? (a, b) => b.event.ts - a.event.ts || b.event.price - a.event.price : compareSuperChats)
}

/** Adds new SCs (deduplicated by id) and applies deletions from a batch of room events. */
export function mergeSuperChats(list: PinnedSuperChat[], events: readonly ChatEvent[]): PinnedSuperChat[] {
  let next = list
  for (const event of events) {
    if (event.kind === 'superchat') {
      if (next.some((item) => item.event.id === event.id)) continue
      next = [...next, { event }]
    } else if (event.kind === 'superchat-delete') {
      const ids = new Set(event.ids)
      if (next.some((item) => ids.has(item.event.id) && !item.deleted)) {
        next = next.map((item) => (ids.has(item.event.id) ? { ...item, deleted: true } : item))
      }
    }
  }
  return next.length > MAX_SESSION_SUPER_CHATS ? next.slice(-MAX_SESSION_SUPER_CHATS) : next
}

const NONE_DELETED: ReadonlySet<string> = new Set()
/** Ids of the SCs removed by the streamer or admins in this run, for the message list to mark its cards. */
export function deletedSuperChatIds(list: readonly PinnedSuperChat[]): ReadonlySet<string> {
  let ids: Set<string> | undefined
  for (const item of list) if (item.deleted) (ids ??= new Set()).add(item.event.id)
  return ids ?? NONE_DELETED
}

/** Active = still within its pinned duration and not deleted; everything else is session history. */
export function splitSuperChats(list: readonly PinnedSuperChat[], now: number, { sortHistory = true }: { sortHistory?: boolean } = {}) {
  const active: PinnedSuperChat[] = []
  const history: PinnedSuperChat[] = []
  for (const item of list) (!item.deleted && superChatEndsAt(item.event) > now ? active : history).push(item)
  return { active: active.sort(compareSuperChats), history: sortHistory ? history.sort(compareSuperChats) : history }
}
