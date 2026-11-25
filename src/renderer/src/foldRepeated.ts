import type { ChatEvent } from '@shared/types'
import type { DisplayPreferences } from '@shared/community'

/** One displayed row. Merged rows keep their first event (for the key and sender) and the last arrival's id. */
export interface MessageRow {
  event: ChatEvent
  /** Danmaku: how many identical messages this row stands for. */
  count: number
  endTs: number
  lastId: string
  /** Combo gifts: running totals over every send merged into this row. */
  gift?: { num: number; totalCoin: number; sends: number }
}

/** A later send of the same gift by the same sender within this gap continues the combo. */
export const GIFT_COMBO_GAP_MS = 5000

const singleRows = new WeakMap<ChatEvent, MessageRow>()
function single(event: ChatEvent): MessageRow {
  let row = singleRows.get(event)
  if (!row) {
    row = { event, count: 1, endTs: event.ts, lastId: event.id }
    singleRows.set(event, row)
  }
  return row
}

/**
 * Only the account's own gifts reach the list. They become one row that moves to the latest send, like the web's combo
 * counter: same gift, and either the same `batch_combo_id` or (without one) at most GIFT_COMBO_GAP_MS since the previous
 * send. Messages in between do not break a combo. Hidden senders (uid 0) are never merged.
 */
function mergeGiftCombos(events: ChatEvent[]): MessageRow[] {
  const rows: (MessageRow | null)[] = []
  let open: Map<string, number> | undefined
  for (const event of events) {
    if (event.kind !== 'gift' || event.uid <= 0) { rows.push(single(event)); continue }
    open ??= new Map()
    const key = `${event.uid}:${event.giftId ?? event.giftName}:${event.coinType}`
    const at = open.get(key)
    const previous = at === undefined ? null : rows[at]
    const prior = previous?.event.kind === 'gift' ? previous.event : undefined
    const continues = previous && prior && event.ts >= previous.endTs && (event.comboId && prior.comboId
      ? event.comboId === prior.comboId
      : event.ts - previous.endTs <= GIFT_COMBO_GAP_MS)
    const totals = previous?.gift
    if (continues && totals) {
      rows[at!] = null
      open.set(key, rows.push({ ...previous, endTs: event.ts, lastId: event.id,
        gift: { num: totals.num + event.num, totalCoin: totals.totalCoin + event.totalCoin, sends: totals.sends + 1 } }) - 1)
    } else {
      open.set(key, rows.push({ ...single(event), gift: { num: event.num, totalCoin: event.totalCoin, sends: 1 } }) - 1)
    }
  }
  return open ? rows.filter((row): row is MessageRow => row !== null) : rows as MessageRow[]
}

const repeatKeys = new WeakMap<ChatEvent, string>()
/** Stable sticker ids survive CDN URL changes; inline images keep distinct artwork apart. */
function repeatKey(event: Extract<ChatEvent, { kind: 'danmaku' }>): string {
  const known = repeatKeys.get(event)
  if (known !== undefined) return known
  const image = (url: string) => url.split(/[?#]/, 1)[0]
  const key = event.emoteId || event.emoteUrl
    ? JSON.stringify([event.roomId, 'sticker', event.emoteId || image(event.emoteUrl!)])
    : JSON.stringify([event.roomId, 'text', event.text, Object.entries(event.emots ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([token, emot]) => [token, image(emot.url)])])
  repeatKeys.set(event, key)
  return key
}

/**
 * Groups remain at their first occurrence; intervening messages retain their order and contents. The account's own
 * danmaku are never merged: each row is the proof that one message really went out.
 */
export function foldRepeated(events: ChatEvent[], preferences: DisplayPreferences, selfUid = 0): MessageRow[] {
  const source = mergeGiftCombos(events)
  if (!preferences.mergeRepeated) return source
  const positions = new Map(events.map((event, index) => [event.id, index]))
  type Group = { indices: number[]; firstTs: number; endTs: number; position: number }
  const open = new Map<string, Group>(), groups: Group[] = []
  for (let index = 0; index < source.length; index++) {
    const event = source[index].event
    if (event.kind !== 'danmaku' || (selfUid && event.uid === selfUid)) continue
    const key = repeatKey(event), position = positions.get(event.id)!
    let group = open.get(key)
    if (!group || position - group.position - 1 > preferences.mergeMaxGap || event.ts < group.endTs || event.ts - group.firstTs >= preferences.mergeWindowSeconds * 1000) {
      group = { indices: [], firstTs: event.ts, endTs: event.ts, position }
      open.set(key, group); groups.push(group)
    }
    group.indices.push(index); group.position = position; group.endTs = event.ts
  }
  const removed = new Set<number>()
  for (const group of groups) {
    if (group.indices.length < preferences.mergeMinCount) continue
    const [first, ...rest] = group.indices, last = source[group.indices.at(-1)!]
    source[first] = { ...source[first], count: group.indices.length, endTs: group.endTs, lastId: last.lastId }
    for (const index of rest) removed.add(index)
  }
  return source.filter((_row, index) => !removed.has(index))
}
