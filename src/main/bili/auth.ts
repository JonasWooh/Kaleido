import { randomUUID } from 'node:crypto'
import type { AuthStatus, QrCodeTicket, QrPollResult, UserInfo } from '@shared/types'
import type { CookieJar } from './cookies'
import { biliData, biliRequest } from './http'
import { invalidateWbiKey } from './wbi'

interface NavData {
  isLogin: boolean
  mid?: number
  uname?: string
  face?: string
}

interface QrPollData {
  url: string
  refresh_token: string
  code: number
  message: string
}

const PASSPORT = 'https://passport.bilibili.com'
const LOGIN_REFERER = 'https://www.bilibili.com/'

const httpsUrl = (url = ''): string => url.replace(/^http:/, 'https:')

export class AuthService {
  private user: UserInfo | undefined
  private userCookie: string | undefined
  private generation = 0
  private qr?: { id: string; key?: string; abort: AbortController; session: CookieJar; polling?: boolean }
  private buvidCheck?: { generation: number; promise: Promise<void> }
  private checking?: { cookie: string; promise: Promise<AuthStatus> }
  private recent?: { cookie: string; at: number; status: AuthStatus }
  private initialCheck: Promise<void> | undefined

  constructor(private readonly jar: CookieJar) {}

  /** Logged-in uid, or 0 when anonymous. */
  get uid(): number {
    return this.userCookie === this.jar.get('SESSDATA') ? this.user?.uid ?? 0 : 0
  }

  /**
   * Resolve the login state once before the first danmaku connection: the danmaku token is issued for the
   * session's cookies, so authenticating with uid 0 before `status()` ran would mismatch it.
   */
  ensureChecked(): Promise<void> {
    this.initialCheck ??= this.status().then(
      () => undefined,
      (err) => console.warn('[auth] initial login check failed, connecting anonymously', err),
    )
    return this.initialCheck
  }

  /** buvid3 is required by the danmaku server for risk control, logged in or not. */
  ensureBuvid(): Promise<void> {
    if (this.jar.get('buvid3')) return Promise.resolve()
    const generation = this.generation
    if (this.buvidCheck?.generation === generation) return this.buvidCheck.promise
    const promise = this.readBuvid(generation).finally(() => { if (this.buvidCheck?.promise === promise) this.buvidCheck = undefined })
    this.buvidCheck = { generation, promise }
    return promise
  }

  private async readBuvid(generation: number): Promise<void> {
    const data = await biliData<{ b_3: string; b_4: string }>('https://api.bilibili.com/x/frontend/finger/spi', {
      referer: LOGIN_REFERER,
    })
    if (generation !== this.generation) throw new Error('会话已变化，请重新连接')
    this.jar.set('buvid3', data.b_3)
    this.jar.set('buvid4', data.b_4)
    // The socket needs the device cookies in memory. A Keychain authorization dialog may stay open indefinitely.
    void this.jar.save()
  }

  status(fresh = false): Promise<AuthStatus> {
    const cookie = this.jar.get('SESSDATA') || ''
    if (this.checking?.cookie === cookie) return this.checking.promise
    if (!fresh && this.recent?.cookie === cookie && Date.now() - this.recent.at < 1000) return Promise.resolve(this.recent.status)
    const generation = this.generation
    const promise = this.readStatus(generation, cookie).then(status => {
      if (generation === this.generation && cookie === (this.jar.get('SESSDATA') || '')) this.recent = { cookie, at: Date.now(), status }
      return status
    }).finally(() => { if (this.checking?.promise === promise) this.checking = undefined })
    this.checking = { cookie, promise }
    return promise
  }

  private async readStatus(generation: number, cookie: string): Promise<AuthStatus> {
    if (!this.jar.get('SESSDATA')) {
      this.user = undefined
      return { loggedIn: false }
    }
    const res = await biliRequest<NavData>('https://api.bilibili.com/x/web-interface/nav', { referer: LOGIN_REFERER })
    if (generation !== this.generation || cookie !== (this.jar.get('SESSDATA') || '')) return this.uid ? { loggedIn: true, user: this.user! } : { loggedIn: false }
    if (res.code === 0 && res.data.isLogin && res.data.mid) {
      this.user = { uid: res.data.mid, uname: res.data.uname ?? '', face: httpsUrl(res.data.face) }
      this.userCookie = cookie
      return { loggedIn: true, user: this.user }
    }
    if (res.code === -101) {
      // Session expired or revoked elsewhere.
      this.user = undefined
      await this.jar.clearLogin()
      return { loggedIn: false }
    }
    throw new Error(`获取登录状态失败：${res.message} [${res.code}]`)
  }

  cancelQr(id?: string): void {
    if (!this.qr || (id !== undefined && id !== this.qr.id)) return
    this.qr.abort.abort()
    this.qr = undefined
  }

  async startQr(): Promise<QrCodeTicket> {
    this.cancelQr()
    const attempt = this.qr = { id: randomUUID(), abort: new AbortController(), session: this.jar.pendingLogin() }
    const data = await biliData<{ url: string; qrcode_key: string }>(
      `${PASSPORT}/x/passport-login/web/qrcode/generate`,
      { referer: LOGIN_REFERER, session: attempt.session, signal: attempt.abort.signal },
    )
    if (this.qr !== attempt || !data.qrcode_key) throw new Error('登录请求已取消')
    this.qr.key = data.qrcode_key
    return { url: data.url, key: attempt.id }
  }

  async pollQr(id: string): Promise<QrPollResult> {
    const attempt = this.qr
    if (!attempt?.key || attempt.id !== id || attempt.polling) throw new Error('登录请求已取消')
    attempt.polling = true
    const { session, abort, key } = attempt
    const options = { referer: LOGIN_REFERER, session, signal: abort.signal }
    try {
      const data = await biliData<QrPollData>(
        `${PASSPORT}/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(key)}`, options)
      abort.signal.throwIfAborted()
      switch (data.code) {
        case 86101: return { state: 'waiting' }
        case 86090: return { state: 'scanned' }
        case 86038: this.cancelQr(id); return { state: 'expired' }
        case 0: break
        default: throw new Error(`扫码登录失败：${data.message} [${data.code}]`)
      }
      // Both sources belong to this attempt. Never complete a new identity with cookies from the old one.
      if (data.url) {
        const params = new URL(data.url).searchParams
        for (const name of ['DedeUserID', 'DedeUserID__ckMd5', 'SESSDATA', 'bili_jct']) {
          const value = params.get(name)
          if (value && !session.get(name)) session.set(name, value)
        }
      }
      const cookie = session.get('SESSDATA')
      if (!cookie || !session.get('bili_jct')) throw new Error('登录信息不完整，请重新扫码')
      const nav = await biliData<NavData>('https://api.bilibili.com/x/web-interface/nav', options)
      abort.signal.throwIfAborted()
      if (!nav.isLogin || !nav.mid || session.get('SESSDATA') !== cookie || !session.get('bili_jct') ||
        (session.get('DedeUserID') && Number(session.get('DedeUserID')) !== nav.mid)) throw new Error('登录信息不一致，请重新扫码')
      // Commit in a single turn after the last cancellable read. The write queue is drained on quit.
      this.qr = undefined
      this.generation++; this.checking = undefined; this.recent = undefined; this.initialCheck = undefined
      session.refreshToken = data.refresh_token
      this.jar.acceptLogin(session)
      this.userCookie = cookie
      this.user = { uid: nav.mid, uname: nav.uname ?? '', face: httpsUrl(nav.face) }
      invalidateWbiKey()
      return { state: 'success', user: this.user }
    } catch (error) {
      this.cancelQr(id)
      throw error
    } finally { attempt.polling = false }
  }

  async logout(): Promise<string | undefined> {
    this.cancelQr()
    this.generation++; this.checking = undefined; this.recent = undefined; this.initialCheck = undefined; this.user = undefined
    const csrf = this.jar.get('bili_jct')
    const revoke = csrf ? biliRequest(`${PASSPORT}/login/exit/v2`, { form: { biliCSRF: csrf }, referer: LOGIN_REFERER })
      .then(result => result.code === 0 || result.code === -101, () => false) : Promise.resolve(!this.jar.get('SESSDATA'))
    const local = this.jar.clearLogin()
    invalidateWbiKey()
    try { await local } catch { return '本机旧登录未能移除，重启后可能恢复' }
    return await revoke ? undefined : '本机已退出，未能确认服务器已退出'
  }
}
