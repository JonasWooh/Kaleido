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

const single = (event: ChatEvent): MessageRow => ({ event, count: 1, endTs: event.ts, lastId: event.id })

/**
 * Combo gifts become one row that moves to the latest send, like the web's combo counter: same sender and gift, and
 * either the same `batch_combo_id` or (without one) at most GIFT_COMBO_GAP_MS since the previous send. Messages in
 * between do not break a combo. Hidden senders (uid 0) are never merged, as they cannot be told apart.
 */
function mergeGiftCombos(events: ChatEvent[]): MessageRow[] {
  const rows: (MessageRow | null)[] = []
  const open = new Map<string, number>()
  for (const event of events) {
    if (event.kind !== 'gift' || event.uid <= 0) { rows.push(single(event)); continue }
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
  return rows.filter((row): row is MessageRow => row !== null)
}

/** Consecutive, exact danmaku matches only. Each segment is anchored to its first message, never extended by arrivals. */
export function foldRepeated(events: ChatEvent[], preferences: DisplayPreferences): MessageRow[] {
  const source = preferences.mergeGifts ? mergeGiftCombos(events) : events.map(single)
  const rows: MessageRow[]=[]
  let run: MessageRow[]=[]
  let runEmots=''
  const flush=() => {
    if(!run.length)return
    if(run.length>=preferences.mergeMinCount) rows.push({event:run[0].event,count:run.length,endTs:run.at(-1)!.endTs,lastId:run.at(-1)!.lastId})
    else rows.push(...run)
    run=[]
  }
  for(const row of source){
    const event=row.event
    if(!preferences.mergeRepeated || event.kind!=='danmaku'){flush();rows.push(row);continue}
    const first=run[0]?.event
    const emots=event.emots?JSON.stringify(Object.entries(event.emots).sort(([a],[b])=>a.localeCompare(b))):''
    if(first && (first.kind!=='danmaku' || event.text!==first.text || event.emoteUrl!==first.emoteUrl || emots!==runEmots || event.roomId!==first.roomId || event.ts<first.ts || event.ts-first.ts>=preferences.mergeWindowSeconds*1000))flush()
    if(!run.length)runEmots=emots
    run.push(row)
  }
  flush()
  return rows
}
