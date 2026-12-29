import type { ChatEvent, DanmakuBubble, InlineEmot, LiveStatus, Medal, MedalColors, RoomStatus, SuperChatEvent } from '@shared/types'
import type { InteractionNotice } from '@shared/community'
import type { LotteryUpdate } from '@shared/lottery'
import { fields, parseInteraction } from './interactions'
import { giftPaidGold, parseGiftV2 } from './gifts'
import { parseLotteryCommand } from './lottery'
import { clockSkew } from './serverClock'
import { danmakuId } from '../../shared/danmaku'
import { biliImage } from '../../shared/biliImage'

export interface ParsedCommand {
  event?: ChatEvent
  /** A broadcast that expands to several events (one `SEND_GIFT_V2` may list several gifts). */
  events?: ChatEvent[]
  lottery?: LotteryUpdate
  status?: Partial<RoomStatus>
  interaction?: InteractionNotice
}

// Raw payloads are loosely typed on purpose: Bilibili changes fields without notice, so every access is defensive.
type Raw = any

let seq = 0
const nextId = (roomId: number): string => `${roomId}-${Date.now().toString(36)}-${(seq++).toString(36)}`

const system = (roomId: number, text: string): ChatEvent => ({
  kind: 'system',
  id: nextId(roomId),
  roomId,
  ts: Date.now(),
  text,
})

/** Only well-formed hex colors reach CSS. */
export function cssColor(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const text = value.trim()
    return /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(text) ? text : undefined
  }
  if (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 0xffffff) {
    return `#${value.toString(16).padStart(6, '0')}`
  }
  return undefined
}

const guardLevel = (value: unknown): number => {
  const level = Number(value)
  return level >= 1 && level <= 3 ? level : 0
}

const privateIdentity = (user: Raw): boolean => Boolean(user?.is_mystery || user?.base?.is_mystery || user?.anon?.masked)

/** UINFO medal (DANMU_MSG `info[0][15].user.medal`) with the v2 color set the web uses. */
function uinfoMedal(raw: Raw): Medal | undefined {
  if (!raw || typeof raw !== 'object' || !raw.name || !Number(raw.level)) return undefined
  const start = cssColor(raw.v2_medal_color_start) ?? cssColor(raw.color_start)
  const colors: MedalColors | undefined = start ? {
    start,
    end: cssColor(raw.v2_medal_color_end) ?? cssColor(raw.color_end) ?? start,
    border: cssColor(raw.v2_medal_color_border) ?? cssColor(raw.color_border) ?? start,
    level: cssColor(raw.v2_medal_color_level) ?? start,
    text: cssColor(raw.v2_medal_color_text) ?? '#FFFFFF',
  } : undefined
  return { name: String(raw.name), level: Number(raw.level), lighted: Number(raw.is_light) === 1,
    guardLevel: guardLevel(raw.guard_level), guardIcon: biliImage(raw.guard_icon), colors }
}

/** Legacy medal arrays (DANMU_MSG `info[3]`) and FansMedalItem objects only carry integer colors. */
function legacyMedal(name: unknown, level: unknown, start: unknown, border: unknown, end: unknown,
  guard: unknown, lighted: unknown): Medal | undefined {
  if (!name || !Number(level)) return undefined
  const from = cssColor(start)
  return { name: String(name), level: Number(level), lighted: Number(lighted) === 1, guardLevel: guardLevel(guard),
    colors: from ? { start: from, end: cssColor(end) ?? from, border: cssColor(border) ?? from, level: from, text: '#FFFFFF' } : undefined }
}

const fansMedalItem = (raw: Raw): Medal | undefined => raw && typeof raw === 'object'
  ? legacyMedal(raw.medal_name, raw.medal_level, raw.medal_color_start, raw.medal_color_border, raw.medal_color_end,
    raw.guard_level, raw.is_lighted)
  : undefined

// One parse for the server id, inline emoticons and explicit permissions. A malformed extra never supplies an id.
function danmakuExtra(value: unknown): Raw {
  if (typeof value !== 'string') return
  try { return JSON.parse(value) } catch { return }
}

function publicReply(reply: Raw): { uid: number; name: string } | undefined {
  if (!reply?.reply_mid || reply.reply_is_mystery || typeof reply.reply_uname !== 'string') return
  const uid = Number(reply.reply_mid), name = reply.reply_uname.trim()
  if (Number.isSafeInteger(uid) && uid > 0 && name && name.length <= 128) return { uid, name }
}

function localSpeaker(uid: number, name: string, data: Raw, source: unknown, origin: unknown): boolean {
  return Number.isSafeInteger(uid) && uid > 0 && Boolean(name) && !data?.is_mirror && !data?.is_team_member &&
    !data?.origin_room_info && !data?.origin_anchor_name && !origin && (source == null || Number(source) === 0)
}

function pickEmots(emots: Raw, text: string): Record<string, InlineEmot> | undefined {
  if (!emots || typeof emots !== 'object') return undefined
  const result: Record<string, InlineEmot> = {}
  for (const [token, raw] of Object.entries(emots as Record<string, Raw>)) {
    const url = biliImage(raw?.url)
    // Only tokens that actually occur in the text; caps keep a hostile payload from bloating the UI.
    if (!url || token.length > 32 || !text.includes(token) || Object.keys(result).length >= 20) continue
    result[token] = { url, width: Number(raw?.width) || 20, height: Number(raw?.height) || 20 }
  }
  return Object.keys(result).length ? result : undefined
}

// Use the same lossless server id for a recent message and its live echo.
export { danmakuId }

const MAX_ENCODED_DANMAKU = 65_536
const DANMAKU_BIZ_SCENE = 11

// The live site's lottery switch blocks BizSceneLottery (1) and BizSceneSurvive (2).
function isLotteryDanmaku(info: unknown, dmV2: unknown): boolean {
  if (dmV2 == null || dmV2 === '') {
    const scene = Array.isArray(info) && Array.isArray(info[0]) ? info[0][9] : undefined
    return scene === 1 || scene === 2
  }
  if (typeof dmV2 !== 'string' || dmV2.length > MAX_ENCODED_DANMAKU ||
    dmV2.length % 4 === 1 || (dmV2.endsWith('=') && dmV2.length % 4 !== 0) ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(dmV2)) return false
  try {
    const scene = fields(Buffer.from(dmV2, 'base64')).get(DANMAKU_BIZ_SCENE)
    return scene === 1n || scene === 2n
  } catch { return false }
}

function parseDanmaku(roomId: number, info: Raw[]): ChatEvent | undefined {
  if (!Array.isArray(info)) return undefined
  const meta = Array.isArray(info[0]) ? info[0] : []
  const user = Array.isArray(info[2]) ? info[2] : []
  const medalRaw = Array.isArray(info[3]) ? info[3] : []
  const emote = typeof meta[13] === 'object' && meta[13] ? meta[13] : undefined
  const medal = uinfoMedal(meta[15]?.user?.medal) ??
    legacyMedal(medalRaw[1], medalRaw[0], medalRaw[7], medalRaw[8], medalRaw[9], medalRaw[10], medalRaw[11])
  // info[4][3] is the online rank: 1–3 for 榜1–3, otherwise a string such as ">50000".
  const rank = Array.isArray(info[4]) ? info[4][3] : undefined
  const bubbleId = Number(meta[17]) || 0
  const bubbleColor = typeof meta[11] === 'string' ? cssColor(meta[11].split(',')[0]) : undefined
  const bubble: DanmakuBubble | undefined = bubbleId || bubbleColor
    ? { ...(bubbleId ? { id: bubbleId } : {}), ...(bubbleColor ? { color: bubbleColor } : {}) } : undefined
  const text = String(info[1] ?? '')
  const extra = danmakuExtra(meta[15]?.extra)
  const hidden = privateIdentity(meta[15]?.user) || extra?.is_mystery
  const publicName = typeof meta[15]?.user?.base?.name === 'string' ? meta[15].user.base.name.trim() : ''
  const legacyName = !hidden && typeof user[1] === 'string' ? user[1].trim() : ''
  const emots = emote ? undefined : pickEmots(extra?.emots, text)
  const uid = hidden ? 0 : Number(user[0]) || 0
  const uname = publicName || legacyName
  const id = danmakuId(extra?.id_str)
  const canReply = id && extra?.show_reply === true && localSpeaker(uid, uname, extra, user[11], user[10])
  const replyTo = publicReply(extra)

  return {
    kind: 'danmaku',
    id: id ?? nextId(roomId),
    roomId,
    ts: typeof meta[4] === 'number' ? meta[4] : Date.now(),
    uid, uname,
    ...(canReply ? { canReply: true } : {}),
    ...(replyTo ? { replyTo } : {}),
    text,
    ...(emots ? { emots } : {}),
    medal,
    guardLevel: guardLevel(info[7]),
    isAdmin: user[2] === 1,
    emoteUrl: biliImage(emote?.url),
    ...(typeof emote?.emoticon_unique === 'string' && emote.emoticon_unique && emote.emoticon_unique.length <= 256
      ? { emoteId: emote.emoticon_unique } : {}),
    wealthLevel: Array.isArray(info[16]) ? Number(info[16][0]) || 0 : 0,
    ...(rank === 1 || rank === 2 || rank === 3 ? { onlineRank: rank } : {}),
    ...(cssColor(user[7]) ? { nameColor: cssColor(user[7]) } : {}),
    ...(bubble ? { bubble } : {}),
  }
}

/** Recent danmaku older than this are not shown: the list of a room nobody talks in can reach back a long way. */
export const RECENT_MAX_AGE_MS = 10 * 60_000

/**
 * The room's last few danmaku as `…/dM/gethistory` lists them (`data.room`), oldest first. Each has the fields of a
 * pushed danmaku under other names; `user` is the same object as a push's `info[0][15].user`. One without an id is
 * left out: it could not be told from the same danmaku arriving as a push.
 */
export function parseRecentDanmaku(roomId: number, list: unknown, now = Date.now()): ChatEvent[] {
  if (!Array.isArray(list)) return []
  const events: ChatEvent[] = []
  for (const item of list.slice(-20) as Raw[]) {
    const id = danmakuId(item?.id_str)
    const seconds = Number(item?.check_info?.ts)
    if (!id || !Number.isFinite(seconds) || seconds <= 0) continue
    const ts = seconds * 1000
    if (now - ts > RECENT_MAX_AGE_MS) continue
    const text = String(item.text ?? '')
    const hidden = privateIdentity(item.user) || item.is_mystery
    const medalRaw = Array.isArray(item.medal) ? item.medal : []
    const medal = uinfoMedal(item.user?.medal) ?? legacyMedal(medalRaw[1], medalRaw[0], medalRaw[7], medalRaw[8], medalRaw[9], medalRaw[10], medalRaw[11])
    const emote = item.emoticon && typeof item.emoticon === 'object' && biliImage(item.emoticon.url) ? item.emoticon : undefined
    const emots = emote ? undefined : pickEmots(item.emots, text)
    const publicName = typeof item.user?.base?.name === 'string' ? item.user.base.name.trim() : ''
    const uid = hidden ? 0 : Number(item.uid) || 0
    const uname = publicName || (!hidden && typeof item.nickname === 'string' ? item.nickname.trim() : '')
    const canReply = item.reply?.show_reply === true && localSpeaker(uid, uname, item, item.source_room_id, undefined)
    const replyTo = publicReply(item.reply)
    const bubbleId = Number(item.bubble_id_v2) || Number(item.bubble) || 0
    const bubbleColor = typeof item.bubble_color === 'string' ? cssColor(item.bubble_color.split(',')[0]) : undefined
    const bubble: DanmakuBubble | undefined = bubbleId || bubbleColor ? { ...(bubbleId ? { id: bubbleId } : {}), ...(bubbleColor ? { color: bubbleColor } : {}) } : undefined
    events.push({
      kind: 'danmaku', id, roomId, ts, recent: true,
      uid, uname,
      ...(canReply ? { canReply: true } : {}),
      ...(replyTo ? { replyTo } : {}),
      text,
      ...(emots ? { emots } : {}),
      medal,
      guardLevel: guardLevel(item.guard_level),
      isAdmin: item.isadmin === 1,
      emoteUrl: biliImage(emote?.url),
      ...(typeof emote?.emoticon_unique === 'string' && emote.emoticon_unique && emote.emoticon_unique.length <= 256 ? { emoteId: emote.emoticon_unique } : {}),
      wealthLevel: Number(item.wealth_level) || 0,
      ...(cssColor(item.uname_color) ? { nameColor: cssColor(item.uname_color) } : {}),
      ...(bubble ? { bubble } : {}),
    })
  }
  return events.sort((a, b) => a.ts - b.ts)
}

/**
 * One SC, from the live `SUPER_CHAT_MESSAGE` data or from `super_chat_info.message_list` in the room info (same
 * shape). `start_time` / `end_time` are in seconds and span the whole pinned duration. `time` is the seconds left at
 * the server's `ts`: about the whole duration in a push, but only what remains in the room info's list. A ¥500 SC
 * opened partway through came back with end − start 1800 and time 482, in getInfoByRoom and getMessageList alike
 * (anonymous probe 2026-12-04, tests/research/sc-time-probe.ts).
 *
 * `endsAt` is on this computer's clock, which the countdown compares it with: Bilibili's times are moved by `skew`
 * (see serverClock.ts). `ts`, the time shown on the card, stays Bilibili's like every other message's.
 */
export function parseSuperChat(roomId: number, data: Raw, sendTime?: number, skew = clockSkew()): SuperChatEvent {
  const startedAt = Number(data?.start_time) > 0 ? Number(data.start_time) * 1000 : undefined
  const endedAt = Number(data?.end_time) > 0 ? Number(data.end_time) * 1000 : undefined
  const ts = sendTime ?? startedAt ?? Date.now()
  const left = Number(data?.time) > 0 ? Number(data.time) : undefined
  // The bars show the share of the whole duration still left: taking `time` for it drew an SC that was two thirds
  // through as nearly full.
  const seconds = startedAt && endedAt && endedAt > startedAt ? (endedAt - startedAt) / 1000 : left
  // Without end_time, `time` counts from `ts`, when Bilibili answered; with no Bilibili time at all, from now.
  const base = Number(data?.ts) > 0 ? Number(data.ts) * 1000 : startedAt ?? sendTime
  const endsAt = endedAt ? endedAt + skew : left ? (base ? base + skew : Date.now()) + left * 1000 : undefined
  return {
    kind: 'superchat',
    // The SC id lets the room connection drop the duplicate copy logged-in users receive.
    id: `sc-${data?.id ?? nextId(roomId)}`,
    roomId,
    ts,
    uid: privateIdentity(data?.uinfo ?? data?.user_info) || data?.is_mystery ? 0 : Number(data?.uid) || 0,
    uname: String(data?.user_info?.uname ?? ''),
    text: String(data?.message ?? ''),
    price: Number(data?.price) || 0,
    face: biliImage(data?.user_info?.face),
    medal: fansMedalItem(data?.medal_info),
    guardLevel: guardLevel(data?.user_info?.guard_level),
    seconds,
    ...(endsAt ? { endsAt } : {}),
    colors: cssColor(data?.background_color) && cssColor(data?.background_bottom_color) ? {
      header: cssColor(data.background_color)!,
      body: cssColor(data.background_bottom_color)!,
      price: cssColor(data?.background_price_color) ?? cssColor(data.background_bottom_color)!,
      text: cssColor(data?.message_font_color) ?? '#FFFFFF',
    } : undefined,
  }
}

export function parseCommand(roomId: number, raw: Raw, blockLotteryDanmaku = false): ParsedCommand {
  const cmd: string = typeof raw?.cmd === 'string' ? raw.cmd : ''
  const data = raw?.data

  // Variants like "DANMU_MSG:4:0:2:2:2:0" carry the same payload. DANMU_MSG_MIRROR comes from other rooms.
  if (cmd === 'DANMU_MSG' || cmd.startsWith('DANMU_MSG:')) {
    if (blockLotteryDanmaku && isLotteryDanmaku(raw.info, raw.dm_v2)) return {}
    return { event: parseDanmaku(roomId, raw.info) }
  }

  switch (cmd) {
    case 'SEND_GIFT_V2':
      return { events: parseGiftV2(roomId, data?.pb, raw.send_time, () => nextId(roomId)) }

    // Older broadcast format. Both paths share `tid`, so the connection drops a gift delivered in both.
    case 'SEND_GIFT': {
      const tid = typeof data?.tid === 'string' && data.tid && data.tid.length <= 64 ? data.tid : undefined
      const coinType = data?.coin_type === 'gold' ? 'gold' as const : 'silver' as const
      const num = Number(data?.num) || 1, totalCoin = Number(data?.total_coin) || 0, bag = Boolean(data?.bag_gift)
      const basicImage = biliImage(data?.gift_info?.img_basic)
      const giftImage = biliImage(data?.gift_info?.webp) ?? basicImage
      return {
        event: {
          kind: 'gift',
          id: tid ? `gift-${tid}` : nextId(roomId),
          ...(tid ? { tid } : {}),
          ...(bag ? { bag: true } : {}),
          paidGold: giftPaidGold({ coinType, bag, totalCoin, num, blindPrice: Number(data?.blind_gift?.original_gift_price) || undefined }),
          roomId,
          ts: Number(raw.send_time) || Date.now(),
          uid: privateIdentity(data?.sender_uinfo ?? data?.uinfo) || data?.is_mystery ? 0 : Number(data?.uid) || 0,
          uname: String(data?.uname ?? ''),
          action: String(data?.action ?? '投喂'),
          giftName: String(data?.giftName ?? ''),
          ...(Number(data?.giftId) > 0 ? { giftId: Number(data.giftId) } : {}),
          ...(typeof data?.batch_combo_id === 'string' && data.batch_combo_id && data.batch_combo_id.length <= 128
            ? { comboId: data.batch_combo_id } : {}),
          num,
          coinType,
          totalCoin,
          giftImage,
          ...(giftImage && giftImage === basicImage ? { giftImageStill: true } : {}),
          face: biliImage(data?.face),
          medal: fansMedalItem(data?.medal_info),
          guardLevel: guardLevel(data?.guard_level),
        },
      }
    }

    case 'ANCHOR_LOT_START':
    case 'ANCHOR_LOT_CHECKSTATUS':
    case 'ANCHOR_LOT_END':
    case 'ANCHOR_LOT_AWARD':
    case 'POPULARITY_RED_POCKET_V2_START':
    case 'POPULARITY_RED_POCKET_V2_NEW':
    case 'POPULARITY_RED_POCKET_V2_WINNER_LIST':
      return { lottery: parseLotteryCommand(roomId, cmd, data) }

    case 'SUPER_CHAT_MESSAGE':
      return { event: parseSuperChat(roomId, data, Number(raw.send_time) || undefined) }

    case 'SUPER_CHAT_MESSAGE_DELETE': {
      const ids = Array.isArray(data?.ids) ? data.ids.filter((id: unknown) => Number(id) > 0).map((id: unknown) => `sc-${id}`) : []
      return ids.length ? { event: { kind: 'superchat-delete', id: nextId(roomId), roomId, ts: Date.now(), ids } } : {}
    }

    case 'USER_TOAST_MSG_V2':
      return {
        event: {
          kind: 'guard',
          id: nextId(roomId),
          roomId,
          ts: Date.now(),
          uid: privateIdentity(data?.sender_uinfo) ? 0 : Number(data?.sender_uinfo?.uid) || 0,
          uname: String(data?.sender_uinfo?.base?.name ?? ''),
          guardLevel: Number(data?.guard_info?.guard_level) || 3,
          num: Number(data?.pay_info?.num) || 1,
          unit: String(data?.pay_info?.unit ?? '月'),
          price: Number(data?.pay_info?.price) || 0,
        },
      }

    case 'INTERACT_WORD':
    case 'INTERACT_WORD_V2':
    case 'ENTRY_EFFECT':
    case 'ENTRY_EFFECT_MUST_RECEIVE':
      return { interaction: parseInteraction(roomId, cmd, data) }

    case 'LIVE':
      return { status: { liveStatus: 1 }, event: system(roomId, '直播开始了') }

    case 'PREPARING':
      return { status: { liveStatus: 0 as LiveStatus }, event: system(roomId, '直播结束了') }

    case 'ROOM_CHANGE':
      return typeof data?.title === 'string' ? { status: { title: data.title } } : {}

    // About every three seconds while anyone is in the room; RoomConnection passes on only some of them.
    case 'ONLINE_RANK_COUNT': {
      const audience = Number(data?.online_count)
      return Number.isSafeInteger(audience) && audience >= 0 ? { status: { audience } } : {}
    }

    case 'WARNING':
      return { event: system(roomId, `直播间被警告：${raw.msg ?? ''}`) }

    case 'CUT_OFF':
      return { status: { liveStatus: 0 as LiveStatus }, event: system(roomId, `直播被切断：${raw.msg ?? ''}`) }

    case 'ROOM_SILENT_ON':
      return { event: system(roomId, '主播开启了房间禁言') }

    case 'ROOM_SILENT_OFF':
      return { event: system(roomId, '主播取消了房间禁言') }

    default:
      return {}
  }
}
