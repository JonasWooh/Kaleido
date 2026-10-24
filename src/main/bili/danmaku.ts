import type { RoomSendConfig, SendDanmakuResult } from '@shared/types'
import type { AuthService } from './auth'
import type { CookieJar } from './cookies'
import { biliRequest } from './http'
import { signWbi } from './wbi'

const LIVE_API = 'https://api.live.bilibili.com'
const DEFAULT_MAX_LENGTH = 20
/** Manual sends only; this just stops double-submits and keeps us clear of the server's rate limit. */
const MIN_SEND_INTERVAL_MS = 1500

interface InfoByUser {
  property?: { danmu?: { length?: number; color?: number; mode?: number } }
}

interface DanmuSettings {
  maxLength: number
  color: number
  mode: number
}

export class DanmakuSender {
  private readonly settings = new Map<number, DanmuSettings>()
  private readonly lastSent = new Map<number, number>()
  /** Mirrors the web client's per-page-load `rnd` value. */
  private readonly rnd = Math.floor(Date.now() / 1000)

  constructor(
    private readonly auth: AuthService,
    private readonly jar: CookieJar,
  ) {}

  /** Login status changed: per-user limits no longer apply. */
  reset(): void {
    this.settings.clear()
  }

  async getConfig(roomId: number): Promise<RoomSendConfig> {
    await this.auth.ensureChecked()
    if (!this.auth.uid || !this.jar.get('bili_jct')) return { canSend: false, maxLength: DEFAULT_MAX_LENGTH, reason: '登录后才能发送弹幕' }
    const settings = await this.loadSettings(roomId)
    return { canSend: true, maxLength: settings.maxLength }
  }

  async send(roomId: number, rawText: string): Promise<SendDanmakuResult> {
    const csrf = this.jar.get('bili_jct')
    if (!this.auth.uid || !csrf) throw new Error('登录后才能发送弹幕')

    const text = rawText.trim()
    if (!text) throw new Error('弹幕内容不能为空')
    const settings = await this.loadSettings(roomId)
    const length = [...text].length
    if (length > settings.maxLength) throw new Error(`弹幕太长了（${length}/${settings.maxLength}）`)

    const wait = (this.lastSent.get(roomId) ?? 0) + MIN_SEND_INTERVAL_MS - Date.now()
    if (wait > 0) throw new Error(`发送太快了，请 ${Math.ceil(wait / 1000)} 秒后再试`)
    this.lastSent.set(roomId, Date.now())

    let res: Awaited<ReturnType<typeof biliRequest>>
    try {
      res = await this.post(roomId, text, settings, csrf)
    } catch (err) {
      this.lastSent.delete(roomId)
      throw err
    }

    if (res.code !== 0) {
      // Failed sends don't count towards the local cooldown.
      this.lastSent.delete(roomId)
      throw new Error(`${res.message || '发送失败'} [${res.code}]`)
    }
    // code 0 with message "f"/"k" means the server accepted it but filtered it for everyone else.
    if (res.message === 'f' || res.message === 'k') {
      return { warning: '弹幕可能含屏蔽词，只有你自己能看到' }
    }
    return {}
  }

  private async post(roomId: number, text: string, settings: DanmuSettings, csrf: string) {
    const query = await signWbi({ web_location: '444.8' })
    return biliRequest<unknown>(`${LIVE_API}/msg/send?${query}`, {
      referer: `https://live.bilibili.com/${roomId}`,
      form: {
        bubble: 0,
        msg: text,
        color: settings.color,
        mode: settings.mode,
        room_type: 0,
        jumpfrom: 0,
        reply_mid: 0,
        reply_attr: 0,
        replay_dmid: '',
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
      console.warn(`[danmaku] getInfoByUser failed for room ${roomId}, using defaults`, err)
    }
    this.settings.set(roomId, settings)
    return settings
  }
}
