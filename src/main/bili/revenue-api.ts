import type { GiftOption, GiftPanel, GiftTab, RevenueReceipt, RoomInfo, SuperChatTier, WalletInfo } from '@shared/types'
import { biliData, biliRequest, type BiliApiError, type BiliResponse } from './http'
import { resolveRoom } from './room'
import { signWbi } from './wbi'
import { isDailySuperChatTier } from '../../shared/superChatEligibility'

const API = 'https://api.live.bilibili.com'
type ObjectData = Record<string, unknown>

function object(value: unknown): ObjectData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('B 站接口数据格式变化，请稍后重试')
  return value as ObjectData
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('B 站列表格式变化，请稍后重试')
  return value
}

export function integer(value: unknown, label: string, minimum = 0): number {
  if ((typeof value !== 'number' && typeof value !== 'string') || (typeof value === 'string' && !value.trim())) throw new Error(`${label}无效`)
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < minimum) throw new Error(`${label}无效`)
  return number
}

export function parseWallet(value: unknown): WalletInfo {
  return { gold: integer(object(value).gold, '余额') }
}

function image(value: unknown): string | undefined {
  return typeof value === 'string' && /^(https?:)?\/\//.test(value)
    ? value.replace(/^http:/, 'https:').replace(/^\/\//, 'https://') : undefined
}

/**
 * Mirrors the web gift panel: `gold_list` is the 礼物 page and `tab_list` holds the other pages (粉丝团, 航海 …).
 * Gifts that can't be sent through sendGoldMultiUser stay visible but carry a `disabledReason`.
 * `has_imaged_gift` only affects display effects on the web, so it is not a reason to hide a gift.
 *
 * Lock rules follow the web click handler: a lock icon (`special.is_use=0`) alone does not stop sending — the
 * server decides — except for 亲密之旅 (gift_tag 2004). The web send path diverts only special_type 4 (红包) and
 * 10 (dedicated page); special_type 3 (粉丝团灯牌) is sent as a normal gift, which joins the fan club.
 *
 * Sub-options: any entry may carry `upgrade_gift`, a list of other gift IDs (送花花 → 真好听 / 贴贴 / 摸摸头). Each is a
 * gift of its own in `gift_config`. Choosing one on the web only swaps the gift's ID, price, counts and limit for
 * that gift's own; the send request is the same and names no parent. They join `gifts` but no page.
 */
export function parseGiftCatalog(value: unknown): GiftPanel {
  const data = object(value)
  const config = object(data.gift_config)
  const giftData = object(data.gift_data)
  const configs = [...list(object(config.base_config).list), ...list(config.room_config)]
  const byId = new Map(configs.map((item) => { const gift = object(item); return [Number(gift.id), gift] }))
  const sections = [
    { id: 'gift', name: '礼物', entries: list(object(giftData.room_gift_list).gold_list) },
    ...(Array.isArray(giftData.tab_list) ? giftData.tab_list : []).map((item) => {
      const tab = object(item)
      return { id: `tab-${tab.tab_id}`, name: String(tab.tab_name || '其他'), entries: Array.isArray(tab.list) ? tab.list : [] }
    }),
  ]
  const gifts = new Map<number, GiftOption>()
  const upgrades: { parentId: number; variant: ObjectData }[] = []
  const tabs = sections.map<GiftTab>((section) => {
    const giftIds: number[] = []
    for (const item of section.entries) {
      const entry = object(item)
      const gift = byId.get(Number(entry.gift_id))
      if (!gift) continue
      const option = panelGift(entry, gift)
      const existing = gifts.get(option.id)
      // The same gift can sit on several pages with different restrictions; the strictest one wins everywhere.
      gifts.set(option.id, existing ? stricter(existing, option) : option)
      if (!giftIds.includes(option.id)) giftIds.push(option.id)
      // An extra on top of the card: a sub-option that cannot be read is left out, the card itself stays.
      for (const variant of Array.isArray(entry.upgrade_gift) ? entry.upgrade_gift : []) {
        if (variant && typeof variant === 'object' && !Array.isArray(variant)) upgrades.push({ parentId: option.id, variant: variant as ObjectData })
      }
    }
    return { id: section.id, name: section.name, giftIds }
  }).filter((tab) => tab.giftIds.length > 0)
  // Sub-options come last, so each one sees its card as it ended up after every page was merged.
  for (const { parentId, variant } of upgrades) {
    const parent = gifts.get(parentId)!
    const id = Number(variant.gift_id)
    const gift = byId.get(id)
    // A card that cannot be sent here offers nothing under it either.
    if (!gift || id === parentId || parent.disabledReason) continue
    let option: GiftOption
    try { option = panelGift({}, gift) } catch { continue }
    // The web keeps showing the card's own lock and side effects while a sub-option is chosen.
    option = { ...option, ...(parent.warning ? { warning: parent.warning } : {}), ...(parent.notice ? { notice: parent.notice } : {}) }
    if (lockedFlag(variant.locked) && !option.disabledReason) {
      const tip = typeof variant.lock_tip === 'string' && variant.lock_tip.trim() ? variant.lock_tip.trim() : 'B 站显示此选项尚未解锁'
      option = { ...option, maxQuantity: 1, presets: undefined, disabledReason: tip }
    }
    const existing = gifts.get(id)
    gifts.set(id, existing ? stricter(existing, option) : option)
    // A later tab may lock a previously listed variant. Deduplicate only its label.
    if (parent.variants?.some((item) => item.giftId === id)) continue
    const label = typeof variant.alias === 'string' && variant.alias.trim() ? variant.alias.trim() : option.name
    parent.variants = [...(parent.variants ?? []), { giftId: id, label }]
  }
  return { gifts: [...gifts.values()], tabs }
}

/**
 * A sub-option's `locked`, read so that a lock is never missed: only seen as true/false, but 1, '1', 'true' or any other
 * word counts as locked too, even bare spaces. Only nothing, 0, false, '' and '0' / 'false' leave it open.
 */
function lockedFlag(value: unknown): boolean {
  if (typeof value === 'string') { const word = value.trim().toLowerCase(); return value !== '' && word !== '0' && word !== 'false' }
  return !!value
}

function panelGift(entry: ObjectData, gift: ObjectData): GiftOption {
  const special = entry.special ? object(entry.special) : undefined
  const scene = entry.gift_scene ? object(entry.gift_scene) : undefined
  const corner = cornerMark(gift)
  const common = { id: integer(gift.id, '礼物 ID', 1), name: String(gift.name), image: image(gift.img_basic),
    coinType: 'gold' as const, ...(corner ? { corner } : {}) }
  const unitGold = integer(gift.price, '礼物价格')
  const locked = (disabledReason: string): GiftOption =>
    ({ ...common, unitGold, maxQuantity: 1, disabledReason })

  const showsLock = !!special && Number(special.is_use) !== 1
  const tips = special && typeof special.tips === 'string' && special.tips.trim() ? special.tips.trim() : undefined
  const specialType = special ? Number(special.special_type) : 0

  if (showsLock && tagList(entry.gift_tag).includes(GIFT_TAG_INTIMACY_JOURNEY)) return locked(tips ?? '收集亲密度后才能赠送')
  if (scene?.scene === 'guard_gift' || [5, 6, 7].includes(Number(gift.goods_id))) {
    return { ...locked('开通大航海请到 B 站操作'), officialAction: 'guard', guardDescription: String(gift.desc || '此礼物会开通大航海') }
  }
  if (specialType === 4) return { ...locked('红包请在 B 站直播间发送'), officialAction: 'special' }
  if (specialType === 10) return { ...locked('请到 B 站专属页面操作此礼物'), officialAction: 'special' }
  if (scene?.pay_type === 'interactive_pay') return {
    ...locked(showsLock && tips ? `${tips}（需在 B 站购买）` : '请到 B 站单独购买此礼物'), officialAction: 'special',
  }
  if (scene && scene.pay_type !== 'send_gift') return locked('此礼物的赠送方式暂不支持')
  if (gift.coin_type !== 'gold') return locked('暂不支持此类礼物')
  if (Number(gift.draw) !== 0) return locked('抽奖类礼物暂不支持')
  if (unitGold <= 0) return locked('此礼物无法直接赠送')
  return { ...common, unitGold, maxQuantity: integer(gift.max_send_limit, '礼物数量上限', 1), presets: presets(gift.count_map),
    ...(showsLock ? { warning: tips ?? '当前不可赠送此礼物' } : {}),
    ...(specialType === 3 ? { notice: '送出后会加入该主播的粉丝团' } : {}) }
}

/** `GiftTagIntimacyJourney` in the web bundle; the only lock the web click handler enforces itself. */
const GIFT_TAG_INTIMACY_JOURNEY = 2004

function tagList(value: unknown): number[] {
  return Array.isArray(value) ? value.map(Number).filter(Number.isFinite) : []
}

function stricter(a: GiftOption, b: GiftOption): GiftOption {
  if (a.disabledReason && b.disabledReason) {
    const rank = (gift: GiftOption): number => gift.officialAction === 'guard' ? 1 : gift.officialAction === 'special' ? 0 : 2
    const priority = rank(a) - rank(b)
    return priority ? (priority > 0 ? a : b) : a.disabledReason <= b.disabledReason ? a : b
  }
  if (a.disabledReason) return a
  if (b.disabledReason) return b
  return { ...a, warning: a.warning ?? b.warning, notice: a.notice ?? b.notice }
}

function cornerMark(gift: ObjectData): string | undefined {
  const light = gift.web_light && typeof gift.web_light === 'object' ? (gift.web_light as ObjectData).corner_mark : undefined
  const text = typeof light === 'string' && light.trim() ? light : gift.corner_mark
  return typeof text === 'string' && text.trim() ? text.trim() : undefined
}

export function parseBag(value: unknown, roomId: number, now = Date.now()): GiftOption[] {
  const data = object(value)
  const configs = new Map(list(data.gift_config).map((item) => { const gift = object(item); return [Number(gift.id), gift] }))
  return list(data.list).flatMap((item) => {
    const gift = object(item)
    if (Number(gift.type) !== 1) return []
    const config = configs.get(Number(gift.gift_id))
    if (!config || (config.coin_type !== 'gold' && config.coin_type !== 'silver')) return []
    const quantity = integer(gift.gift_num, '背包数量')
    const expires = integer(gift.expire_at ?? 0, '礼物过期时间') * 1000
    if (!quantity || (expires > 0 && expires <= now) || Number(gift.is_locked) === 1 ||
      (Number(gift.bind_roomid) > 0 && Number(gift.bind_roomid) !== roomId)) return []
    const limit = integer(gift.max_send_limit ?? 0, '背包赠送上限') || quantity
    return [{ id: integer(gift.gift_id, '礼物 ID', 1), name: String(gift.gift_name),
      image: image(config.img_basic), unitGold: 0, sendPrice: integer(config.price, '背包礼物原价'), maxQuantity: Math.min(quantity, limit),
      coinType: config.coin_type,
      bagId: integer(gift.bag_id, '背包 ID', 1), expiresAt: expires || undefined, availableQuantity: quantity, presets: presets(gift.count_map) }]
  })
}

/** The tiers, and on the list itself whether the room takes an amount typed in by hand (absent: it does, as on the official page). */
export type SuperChatTiers = SuperChatTier[] & { customAmount?: boolean }

export function parseSuperChatConfig(value: unknown): SuperChatTiers {
  const data = object(value)
  if (data.user_ban_info && object(data.user_ban_info).limited) {
    throw new Error(String(object(data.user_ban_info).limited_tip || '账号暂时无法发送醒目留言'))
  }
  if (integer(data.rate, 'SC 兑换比例', 1) !== 1000) throw new Error('SC 兑换比例变化，暂不支持发送')
  const tiers: SuperChatTiers = list(data.price_configs).map((item) => {
    const tier = object(item)
    const price = integer(tier.price, 'SC 价格', 1)
    // The official SC page forwards `level` into biz_extra verbatim; it can be 0 or absent, so only reject
    // malformed values. It never affects the charged amount (pay_gold comes from `price`).
    let level: number | undefined
    if (tier.level != null) {
      try { level = integer(tier.level, 'SC 等级') }
      catch { throw new Error(`¥${price} 档位的 SC 等级字段异常：${JSON.stringify(tier.level)}`) }
    }
    const result: SuperChatTier = { id: integer(tier.id, 'SC 档位 ID', 1), price, level,
      maxLength: integer(tier.limit, 'SC 字数限制', 1), seconds: integer(tier.second, 'SC 展示时长', 1) }
    // The official page uses type_detail.can_buy, not a client-side daily counter.
    if (tier.type_detail != null || isDailySuperChatTier(result)) {
      const detail = tier.type_detail && typeof tier.type_detail === 'object' && !Array.isArray(tier.type_detail)
        ? tier.type_detail as ObjectData : {}
      const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim().slice(0, 1000) : undefined
      const status = detail.can_buy === true ? 'available' : detail.can_buy === false ? 'unavailable' : 'unknown'
      result.eligibility = { status, badge: text(detail.button_text), description: text(detail.desc),
        reason: status === 'unavailable' ? text(detail.not_buy_desc) || '该 SC 档位当前不可购买' : undefined }
    }
    return result
  }).sort((a, b) => a.price - b.price)
  // The official page: `!data || data.custom_gold !== false`.
  tiers.customAmount = data.custom_gold !== false
  return tiers
}

export function parseReceipt(source: 'gold' | 'bag' | 'superchat', response: BiliResponse<unknown>): RevenueReceipt {
  const data = response?.data as ObjectData | null | undefined
  const id = data?.order_id
  const orderId = typeof id === 'string' ? id.trim() || undefined : Number.isSafeInteger(id) ? String(id) : undefined
  const unknown: RevenueReceipt = { state: 'unknown', orderId, message: '订单状态待核实，请先到 B 站查账，勿重复付款' }
  // The POST has left. A malformed JSON envelope cannot establish either success or rejection.
  if (!Number.isSafeInteger(response?.code)) return unknown
  const success = [5, '5', 'DISPATCH_SUCCESS'].includes(data?.status as string | number)
  const pending = [2, 4, '2', '4', 'WAITING_DISPATCH', 'DISPATCH_PENDING'].includes(data?.status as string | number)
  if (response.code !== 0 && (success || pending)) return unknown
  if (response.code !== 0) return { state: 'failed', orderId, message: response.code === 1300012
    ? `电池余额不足：${response.message || response.msg || '未完成支付'} [${response.code}]`
    : `${response.message || response.msg || '发送被拒绝'} [${response.code}]` }
  if (source !== 'superchat') return { state: 'accepted', orderId, message: '礼物已受理，请以直播间记录为准' }
  if (success) return { state: 'accepted', orderId, message: 'SC 已发送，请以直播间记录为准' }
  if (pending) return { state: 'pending', orderId, message: 'SC 订单已受理，等待派发或审核，请勿重复付款' }
  if (data?.status === 12 || data?.status === '12') return { state: 'failed', orderId, message: 'SC 支付失败' }
  return unknown
}

export interface RevenueGateway {
  room(roomId: number): Promise<RoomInfo>
  wallet(room: RoomInfo): Promise<WalletInfo>
  gifts(room: RoomInfo): Promise<GiftPanel>
  bag(room: RoomInfo): Promise<GiftOption[]>
  tiers(room: RoomInfo): Promise<SuperChatTiers>
  post(room: RoomInfo, path: string, form: Record<string, string | number>, beforeSend: () => void): Promise<BiliResponse<unknown>>
}

export const revenueGateway: RevenueGateway = {
  room: (roomId) => resolveRoom(String(roomId)),
  wallet: async (room) => parseWallet(await get('/xlive/revenue/v1/wallet/myWallet', room, {
    need_bp: 1, need_metal: 1, bp_with_decimal: 0, ios_bp_afford_party: 0, platform: 'pc',
  })),
  gifts: async (room) => parseGiftCatalog(await get('/xlive/web-room/v1/giftPanel/roomGiftList', room, {
    room_id: room.roomId, ruid: room.anchorUid, area_id: room.areaId ?? 0,
    area_parent_id: room.parentAreaId ?? 0, platform: 'pc', source: 'live', build: 0,
  })),
  bag: async (room) => parseBag(await get('/xlive/web-room/v1/gift/bag_list', room, {
    room_id: room.roomId, mobi_app: 'web', t: Date.now(),
  }), room.roomId),
  tiers: async (room) => parseSuperChatConfig(await get('/av/v1/SuperChat/config', room, {
    room_id: room.roomId, ruid: room.anchorUid, parent_area_id: room.parentAreaId ?? 0, area_id: room.areaId ?? 0,
  })),
  post: async (room, path, form, beforeSend) => {
    const { csrf, csrf_token, ...params } = form
    const isGift = path.endsWith('/sendGoldMultiUser') || path.endsWith('/sendBagMultiUser')
    const query = await signWbi({ ...(isGift ? params : {}), web_location: '444.8' })
    beforeSend()
    return biliRequest<unknown>(`${API}${path}?${query}`, {
      redirect: 'error', // a redirect must never replay the signed payment POST
      form: isGift ? { csrf, csrf_token, visit_id: '' } : { ...form, visit_id: '' },
      referer: `https://live.bilibili.com/${room.roomId}`, timeoutMs: 15_000,
    })
  },
}

/**
 * The answer of the tier list in a room that has not opened 醒目留言: 「该房间未开通留言功能!」, code 100001 (seen
 * 2026-12-06, room 21622811). The code alone is not taken as that, since only this one message has been seen with it.
 */
export function superChatNotOpened(error: unknown): boolean {
  return error instanceof Error && (error as BiliApiError).code === 100001 && error.message.includes('未开通')
}

function presets(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => Number(object(item).num)).filter((num) => Number.isSafeInteger(num) && num > 0)
}

async function get(path: string, room: RoomInfo, params: Record<string, string | number>): Promise<unknown> {
  const query = await signWbi({ ...params, web_location: '444.8' })
  return biliData<unknown>(`${API}${path}?${query}`, { referer: `https://live.bilibili.com/${room.roomId}`, timeoutMs: 15_000 })
}
