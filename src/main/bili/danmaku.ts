import { customDanmakuLength, danmakuId, DANMAKU_SEND_INTERVAL_MS, UnconfirmedSendError } from '../../shared/danmaku'
import type { DanmakuReply, EmoticonCatalog, RoomSendConfig, SendDanmakuResult } from '@shared/types'
import type { AuthService } from './auth'
import type { CookieJar } from './cookies'
import { BiliApiError, biliData, biliRequest } from './http'
import { RISK_CODES } from '../reconnect'
import { signWbi } from './wbi'
import { parseChargeEmoticonPack, parseEmoticonPacks } from './emoticons'

const LIVE_API = 'https://api.live.bilibili.com'
const DEFAULT_MAX_LENGTH = 20
const EMOTICON_CATALOG_TTL_MS = 60_000
const MAX_EMOTICON_CATALOGS = 32
/** Shared by manual sends and explicitly started text schedules. */
const MIN_SEND_INTERVAL_MS = DANMAKU_SEND_INTERVAL_MS

interface InfoByUser {
  property?: { danmu?: { length?: number; color?: number; mode?: number } }
}

interface DanmuSettings {
  maxLength: number
  color: number
  mode: number
}

interface EmoticonRead {
  uid: number
  revision: number
  promise: Promise<EmoticonCatalog>
  result?: { catalog: EmoticonCatalog; expiresAt: number }
}

/** `data.mode_info.extra` of the send response is a JSON string describing the danmaku as it was accepted. */
function echoedType(data: unknown): number | undefined {
  try {
    const extra = (data as { mode_info?: { extra?: unknown } } | null)?.mode_info?.extra
    const type = typeof extra === 'string' ? (JSON.parse(extra) as { dm_type?: unknown } | null)?.dm_type : undefined
    return typeof type === 'number' ? type : undefined
  } catch { return undefined }
}

/**
 * For a send the page asked for: errors cross IPC as text only, so one that reached B 站 with no answer comes back as a
 * result the page can branch on. Main-process callers (独轮车, 预约) get the `UnconfirmedSendError` itself.
 */
export function unconfirmedAsResult(sending: Promise<SendDanmakuResult>): Promise<SendDanmakuResult> {
  return sending.catch((err: unknown) => {
    if (!(err instanceof UnconfirmedSendError)) throw err
    console.warn('[danmaku] submitted without an answer')
    return { unconfirmed: true }
  })
}

export class DanmakuSender {
  private readonly settings = new Map<number, DanmuSettings>()
  private readonly emoticonReads = new Map<number, EmoticonRead>()
  private readonly lastSent = new Map<number, number>()
  private readonly busyRooms = new Set<number>()
  private generation = 0
  /** Mirrors the web client's per-page-load `rnd` value. */
  private readonly rnd = Math.floor(Date.now() / 1000)

  constructor(
    private readonly auth: AuthService,
    private readonly jar: CookieJar,
    private readonly anchorUid?: (roomId: number) => number | undefined | Promise<number | undefined>,
  ) {}

  /** Login status changed: per-user limits no longer apply. */
  reset(): void {
    this.generation++
    this.settings.clear()
    this.emoticonReads.clear()
  }

  async getEmoticons(roomId: number, refresh = false): Promise<EmoticonCatalog> {
    this.checkRoom(roomId)
    const generation = this.generation
    await this.auth.ensureChecked()
    if (generation !== this.generation) throw new Error('登录账号已变化，请重新打开表情面板')
    const uid = this.auth.uid
    if (!uid || !this.jar.get('bili_jct')) throw new Error('登录后才能获取账号的直播表情')
    const revision = this.jar.loginRevision
    const prior = this.emoticonReads.get(roomId)
    if (prior?.uid === uid && prior.revision === revision &&
      (!prior.result || (!refresh && prior.result.expiresAt > Date.now()))) return prior.promise

    const promise = this.loadEmoticons(roomId, uid).then(catalog => {
      if (generation !== this.generation || uid !== this.auth.uid || revision !== this.jar.loginRevision) {
        throw new Error('登录账号已变化，请重新打开表情面板')
      }
      if (this.emoticonReads.get(roomId) === read) {
        read.result = { catalog, expiresAt: Date.now() + EMOTICON_CATALOG_TTL_MS }
        if (this.emoticonReads.size > MAX_EMOTICON_CATALOGS) {
          const oldest = [...this.emoticonReads].find(([, entry]) => entry.result)
          if (oldest) this.emoticonReads.delete(oldest[0])
        }
      }
      return catalog
    }).catch(error => {
      if (this.emoticonReads.get(roomId) === read) this.emoticonReads.delete(roomId)
      throw error
    })
    const read: EmoticonRead = { uid, revision, promise }
    this.emoticonReads.delete(roomId)
    this.emoticonReads.set(roomId, read)
    return promise
  }

  private async loadEmoticons(roomId: number, uid: number): Promise<EmoticonCatalog> {
    const query = await signWbi({ platform: 'pc', room_id: roomId, web_location: '444.8' })
    const referer = `https://live.bilibili.com/${roomId}`
    const [data, charge] = await Promise.all([
      biliData<unknown>(`${LIVE_API}/xlive/web-ucenter/v2/emoticon/GetEmoticons?${query}`, { referer }),
      this.loadChargePack(roomId, referer),
    ])
    const packs = parseEmoticonPacks(data)
    if (charge) {
      // If the server ever lists these itself, its entry and its permission win.
      const known = new Set(packs.flatMap(pack => pack.emoticons.map(emoticon => emoticon.id)))
      charge.emoticons = charge.emoticons.filter(emoticon => !known.has(emoticon.id))
      // After the room's own packs, before the account's decoration packs (pkg_type 5), which can be dozens.
      const decoration = packs.findIndex(pack => pack.id.endsWith(':5'))
      if (charge.emoticons.length) packs.splice(decoration < 0 ? packs.length : decoration, 0, { ...charge, cover: charge.emoticons[0].image })
    }
    return { roomId, uid, packs }
  }

  /** Optional: without it the panel still shows everything the web shows. The anchor comes from the room, never from the renderer. */
  private async loadChargePack(roomId: number, referer: string) {
    try {
      const anchorUid = await this.anchorUid?.(roomId)
      if (!anchorUid || !Number.isSafeInteger(anchorUid) || anchorUid < 1) return
      const data = await biliData<unknown>(`https://api.bilibili.com/x/upowerv2/gw/rights/guide?up_mid=${anchorUid}`, { referer })
      return parseChargeEmoticonPack(data, anchorUid)
    } catch (err) {
      console.warn(`[danmaku] charge emoticons unavailable for room ${roomId}`, err)
    }
  }

  private invalidateEmoticons(catalog: EmoticonCatalog): void {
    if (this.emoticonReads.get(catalog.roomId)?.result?.catalog === catalog) this.emoticonReads.delete(catalog.roomId)
  }

  sendEmoticon(roomId: number, unique: string, beforePost?: () => void): Promise<SendDanmakuResult> {
    if (typeof unique !== 'string' || !unique || unique.length > 256) return Promise.reject(new Error('无效的表情标识'))
    return this.sendMessage(roomId, '', unique, beforePost)
  }

  async getConfig(roomId: number): Promise<RoomSendConfig> {
    await this.auth.ensureChecked()
    if (!this.auth.uid || !this.jar.get('bili_jct')) return { canSend: false, maxLength: DEFAULT_MAX_LENGTH, reason: '登录后才能发送弹幕' }
    const settings = await this.loadSettings(roomId)
    return { canSend: true, maxLength: settings.maxLength }
  }

  availableIn(roomId: number): number {
    return Math.max(this.busyRooms.has(roomId) ? MIN_SEND_INTERVAL_MS : 0, (this.lastSent.get(roomId) ?? 0) + MIN_SEND_INTERVAL_MS - Date.now(), 0)
  }

  send(roomId: number, rawText: string, beforePost?: () => void, customMaxLength?: number): Promise<SendDanmakuResult> {
    return this.sendMessage(roomId, rawText, undefined, beforePost, customMaxLength)
  }

  reply(roomId: number, rawText: string, reply: DanmakuReply, check: () => void): Promise<SendDanmakuResult> {
    if (!reply || reply.roomId !== roomId || !Number.isSafeInteger(reply.uid) || reply.uid <= 0 ||
      reply.uid === reply.accountUid || reply.accountUid !== this.auth.uid || typeof reply.id !== 'string' ||
      danmakuId(reply.id.slice(3)) !== reply.id) return Promise.reject(new Error('回复对象或登录账号已变化，未发送弹幕'))
    check()
    return this.sendMessage(roomId, rawText, undefined, check, undefined, reply)
  }

  private async sendMessage(roomId: number, rawText: string, unique?: string, beforePost?: () => void, customMaxLength?: number, reply?: DanmakuReply): Promise<SendDanmakuResult> {
    this.checkRoom(roomId)
    const override = customMaxLength === undefined ? undefined : customDanmakuLength(customMaxLength)
    if (this.busyRooms.has(roomId)) throw new Error('该直播间有一条弹幕正在发送，请稍后重试')
    const generation = this.generation
    const uid = this.auth.uid
    const csrf = this.jar.get('bili_jct')
    if (!uid || !csrf) throw new Error('登录后才能发送弹幕')
    const checkSession = (): void => {
      if (generation !== this.generation || uid !== this.auth.uid || csrf !== this.jar.get('bili_jct')) throw new Error('登录账号已变化，未发送弹幕')
    }
    this.busyRooms.add(roomId)
    try {
      let text: string
      let catalog: EmoticonCatalog | undefined
      if (unique) {
        catalog = await this.getEmoticons(roomId)
        const emoticon = catalog.packs.flatMap((p) => p.emoticons).find((e) => e.id === unique && e.kind === 'standalone')
        if (!emoticon || !emoticon.allowed) {
          this.invalidateEmoticons(catalog)
          throw new Error(emoticon?.unlockText ?? '该表情未解锁或已不可用，请刷新表情列表')
        }
        text = emoticon.id
      } else {
        if (typeof rawText !== 'string') throw new Error('无效的弹幕内容')
        text = rawText.trim()
        if (!text) throw new Error('弹幕内容不能为空')
      }

      const settings = await this.loadSettings(roomId)
      const length = [...text].length
      // A length is enforced here only when the caller chose one (独轮车). The number the API reports is not the account's
      // real limit, so a hand-typed danmaku goes to B 站 as it is and the server's answer is shown.
      if (!unique && override !== undefined && length > override) throw new Error(`弹幕太长了（${length}/${override}）`)

      const wait = (this.lastSent.get(roomId) ?? 0) + MIN_SEND_INTERVAL_MS - Date.now()
      if (wait > 0) throw new Error(`发送太快了，请 ${Math.ceil(wait / 1000)} 秒后再试`)
      let submitted = false
      let res: Awaited<ReturnType<typeof biliRequest>>
      try {
        res = await this.post(roomId, text, settings, csrf, unique ? 1 : 0, checkSession, () => {
          beforePost?.()
          submitted = true
        }, reply)
      } catch (err) {
        if (!submitted) throw err
        if (this.generation === generation) this.lastSent.set(roomId, Date.now())
        // A risk-control refusal (HTTP 412/429) is a definite answer: nothing went out. The interval still runs, so the
        // next try does not add to it. A gateway error or a lost reply leaves it open.
        if (err instanceof BiliApiError && RISK_CODES.has(err.code)) throw err
        throw new UnconfirmedSendError()
      }

      if (res.code !== 0) {
        // Failed sends don't count towards the local cooldown.
        this.lastSent.delete(roomId)
        if (catalog) this.invalidateEmoticons(catalog)
        // Not logged in: the session may have expired elsewhere. A fresh check tells every window and service at once.
        if (res.code === -101) this.auth.recheck?.()
        throw new Error(`${res.message || '发送失败'} [${res.code}]`)
      }
      // An accepted sticker is echoed with dm_type 1 (seen 2026-12-01). 0 means it went out as its token text.
      if (unique && echoedType(res.data) === 0) {
        if (catalog) this.invalidateEmoticons(catalog)
        return { warning: '该表情被当作文字发出，可能已失效，请刷新表情列表' }
      }
      // code 0 with message "f"/"k" means the server accepted it but filtered it for everyone else.
      if (res.message === 'f' || res.message === 'k') {
        return { warning: '弹幕可能含屏蔽词，仅自己可见' }
      }
      return {}
    } finally { this.busyRooms.delete(roomId) }
  }

  private checkRoom(roomId: number): void {
    if (!Number.isSafeInteger(roomId) || roomId < 1) throw new Error('无效的直播间号')
  }

  private async post(roomId: number, text: string, settings: DanmuSettings, csrf: string, dmType: number, checkSession: () => void, beforePost?: () => void, reply?: DanmakuReply) {
    checkSession()
    const query = await signWbi({ web_location: '444.8' })
    checkSession()
    // This also marks a reservation submitted. Run it once, after signing and the last session check.
    beforePost?.()
    this.lastSent.set(roomId, Date.now())
    return biliRequest<unknown>(`${LIVE_API}/msg/send?${query}`, {
      referer: `https://live.bilibili.com/${roomId}`,
      form: {
        bubble: 0,
        msg: text,
        dm_type: dmType,
        color: settings.color,
        mode: settings.mode,
        room_type: 0,
        jumpfrom: 0,
        reply_mid: reply?.uid ?? 0,
        reply_attr: 0,
        replay_dmid: reply?.id.slice(3) ?? '', // B 站 spells this replay_dmid. Strip Kaleido’s dm- prefix.
        statistics: JSON.stringify({ appId: 100, platform: 5 }),
        reply_type: 0,
        reply_uname: '',
        data_extend: JSON.stringify({ trackid: '-99998' }),
        fontsize: 25,
        rnd: this.rnd,
        roomid: roomId,
        csrf,
        csrf_token: csrf,
      },
    })
  }

  private async loadSettings(roomId: number): Promise<DanmuSettings> {
    const generation = this.generation
    const cached = this.settings.get(roomId)
    if (cached) return cached
    let settings: DanmuSettings = { maxLength: DEFAULT_MAX_LENGTH, color: 16777215, mode: 1 }
    try {
      // not_mock_enter_effect keeps this lookup from announcing us as entering the room.
      const query = await signWbi({ room_id: roomId, from: 0, not_mock_enter_effect: 1, web_location: '444.8' })
      const res = await biliRequest<InfoByUser>(`${LIVE_API}/xlive/web-room/v1/index/getInfoByUser?${query}`, {
        referer: `https://live.bilibili.com/${roomId}`,
      })
      const danmu = res.code === 0 ? res.data?.property?.danmu : undefined
      settings = {
        maxLength: Number(danmu?.length) || DEFAULT_MAX_LENGTH,
        color: Number(danmu?.color) || settings.color,
        mode: Number(danmu?.mode) || settings.mode,
      }
    } catch (err) {
      // Not remembered: one failed read while the room opens must not pin it to the defaults until the next login.
      console.warn(`[danmaku] getInfoByUser failed for room ${roomId}, using defaults`, err)
      return settings
    }
    if (generation === this.generation) this.settings.set(roomId, settings)
    return settings
  }
}
