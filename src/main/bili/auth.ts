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
  private initialCheck: Promise<void> | undefined

  constructor(private readonly jar: CookieJar) {}

  /** Logged-in uid, or 0 when anonymous. */
  get uid(): number {
    return this.user?.uid ?? 0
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
  async ensureBuvid(): Promise<void> {
    if (this.jar.get('buvid3')) return
    const data = await biliData<{ b_3: string; b_4: string }>('https://api.bilibili.com/x/frontend/finger/spi', {
      referer: LOGIN_REFERER,
    })
    this.jar.set('buvid3', data.b_3)
    this.jar.set('buvid4', data.b_4)
    await this.jar.save()
  }

  async status(): Promise<AuthStatus> {
    if (!this.jar.get('SESSDATA')) {
      this.user = undefined
      return { loggedIn: false }
    }
    const res = await biliRequest<NavData>('https://api.bilibili.com/x/web-interface/nav', { referer: LOGIN_REFERER })
    if (res.code === 0 && res.data.isLogin && res.data.mid) {
      this.user = { uid: res.data.mid, uname: res.data.uname ?? '', face: httpsUrl(res.data.face) }
      return { loggedIn: true, user: this.user }
    }
    if (res.code === -101) {
      // Session expired or revoked elsewhere.
      await this.jar.clearLogin()
      this.user = undefined
      return { loggedIn: false }
    }
    throw new Error(`获取登录状态失败：${res.message} [${res.code}]`)
  }

  async startQr(): Promise<QrCodeTicket> {
    const data = await biliData<{ url: string; qrcode_key: string }>(
      `${PASSPORT}/x/passport-login/web/qrcode/generate`,
      { referer: LOGIN_REFERER },
    )
    return { url: data.url, key: data.qrcode_key }
  }

  async pollQr(key: string): Promise<QrPollResult> {
    const data = await biliData<QrPollData>(
      `${PASSPORT}/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(key)}`,
      { referer: LOGIN_REFERER },
    )
    switch (data.code) {
      case 86101:
        return { state: 'waiting' }
      case 86090:
        return { state: 'scanned' }
      case 86038:
        return { state: 'expired' }
      case 0:
        break
      default:
        throw new Error(`扫码登录失败：${data.message} [${data.code}]`)
    }

    // Cookies normally arrive via Set-Cookie; the redirect URL carries the same values as a fallback.
    if (!this.jar.get('SESSDATA') && data.url) {
      const params = new URL(data.url).searchParams
      for (const name of ['DedeUserID', 'DedeUserID__ckMd5', 'SESSDATA', 'bili_jct']) {
        const value = params.get(name)
        if (value) this.jar.set(name, value)
      }
    }
    this.jar.refreshToken = data.refresh_token
    await this.jar.save()
    invalidateWbiKey()

    const status = await this.status()
    if (!status.loggedIn) throw new Error('扫码成功但未能获取登录信息')
    return { state: 'success', user: status.user }
  }

  async logout(): Promise<void> {
    const csrf = this.jar.get('bili_jct')
    if (csrf) {
      // Revoke the session server-side too; local cleanup happens regardless.
      await biliRequest(`${PASSPORT}/login/exit/v2`, { form: { biliCSRF: csrf }, referer: LOGIN_REFERER }).catch(
        (err) => console.warn('[auth] server logout failed', err),
      )
    }
    await this.jar.clearLogin()
    this.user = undefined
    invalidateWbiKey()
  }
}
