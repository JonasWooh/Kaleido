import type { GiftEvent } from '@shared/types'
import { fields, nested, numeric, protoEntries, string } from './interactions'

// Field numbers follow the live page's generated bilibili.live.gift.v1.SendGiftBroadcast decoders.
const SENDER = { uid: 1, name: 2, face: 3, guardLevel: 5, blindGift: 9, gifts: 10, senderInfo: 15 }
const ITEM = { id: 1, name: 2, num: 3, totalCoin: 7, coinType: 8, tid: 9, timestamp: 10, comboId: 12, action: 18, bagGift: 31, material: 35 }
const BLIND = { originalPrice: 6 }
const MAX_ENCODED = 262_144
const MAX_GIFTS = 20

const https = (url: string): string | undefined => /^(https?:)?\/\//.test(url) ? url.replace(/^(https?:)?\/\//, 'https://') : undefined

/**
 * What the sender actually paid, in 金瓜子. Backpack gifts cost nothing when sent and free gifts are not money.
 * A blind box is charged at the box price; `total_coin` then carries the value of the prize.
 */
export function giftPaidGold(gift: { coinType: 'gold' | 'silver'; bag: boolean; totalCoin: number; num: number; blindPrice?: number }): number {
  if (gift.coinType !== 'gold' || gift.bag) return 0
  return gift.blindPrice ? gift.blindPrice * gift.num : gift.totalCoin
}

/** `SEND_GIFT_V2` carries a base64 protobuf. Sends from one broadcast may list several gifts. */
export function parseGiftV2(roomId: number, encoded: unknown, sendTime: unknown, makeId: () => string, now = Date.now()): GiftEvent[] {
  if (typeof encoded !== 'string' || !encoded || encoded.length > MAX_ENCODED || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return []
  try {
    const entries = protoEntries(Buffer.from(encoded, 'base64'))
    const top = new Map(entries)
    const info = nested(top.get(SENDER.senderInfo)), base = nested(info.get(2)), anon = nested(info.get(9))
    const mystery = base.get(4) === 1n || anon.get(5) === 1n
    const uid = mystery ? 0 : numeric(top.get(SENDER.uid)) || numeric(info.get(1))
    const uname = string(top.get(SENDER.name)) || string(base.get(1))
    const face = https(string(top.get(SENDER.face)))
    const guardLevel = numeric(top.get(SENDER.guardLevel))
    const blindPrice = numeric(nested(top.get(SENDER.blindGift)).get(BLIND.originalPrice)) || undefined
    const items = entries.filter(([number, value]) => number === SENDER.gifts && value instanceof Uint8Array).slice(0, MAX_GIFTS)
    return items.flatMap(([, value]) => {
      const item = fields(value as Uint8Array)
      const giftName = string(item.get(ITEM.name))
      if (!giftName) return []
      const tid = string(item.get(ITEM.tid)), comboId = string(item.get(ITEM.comboId)), material = nested(item.get(ITEM.material))
      const num = numeric(item.get(ITEM.num)) || 1, totalCoin = numeric(item.get(ITEM.totalCoin))
      const coinType = string(item.get(ITEM.coinType)) === 'gold' ? 'gold' as const : 'silver' as const
      const bag = item.has(ITEM.bagGift), giftId = numeric(item.get(ITEM.id))
      const image = https(string(material.get(2))) ?? https(string(material.get(1)))
      const paidGold = giftPaidGold({ coinType, bag, totalCoin, num, blindPrice })
      const event: GiftEvent = {
        kind: 'gift', id: tid && tid.length <= 64 ? `gift-${tid}` : makeId(), roomId,
        ts: Number(sendTime) || numeric(item.get(ITEM.timestamp)) * 1000 || now,
        uid, uname, action: string(item.get(ITEM.action)) || '投喂', giftName, num, coinType, totalCoin, paidGold,
        ...(giftId ? { giftId } : {}),
        ...(tid && tid.length <= 64 ? { tid } : {}),
        ...(comboId && comboId.length <= 128 ? { comboId } : {}),
        ...(bag ? { bag: true } : {}),
        ...(image ? { giftImage: image } : {}),
        ...(face ? { face } : {}),
        ...(guardLevel >= 1 && guardLevel <= 3 ? { guardLevel } : {}),
      }
      return [event]
    })
  } catch { return [] }
}
