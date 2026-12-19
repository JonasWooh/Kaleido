import { randomUUID } from 'node:crypto'
import type { AuthStatus, QrCodeTicket, QrPollResult, UserInfo } from '@shared/types'
import type { CookieJar } from './cookies'
import { BiliApiError, BiliNetworkError, biliData, biliRequest } from './http'
import { invalidateWbiKey } from './wbi'
import { biliImage } from '../../shared/biliImage'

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

/** A picture the window cannot load is none: the account area shows its placeholder. */
const httpsUrl = (url: unknown): string => biliImage(url) ?? ''
/** No answer, or a server that is busy or down for now (HTTP 412, 429, 5xx); not a refusal of this login. */
const transientPollError = (error: unknown): boolean => error instanceof BiliNetworkError ||
  (error instanceof BiliApiError && (error.code === 412 || error.code === 429 || (error.code >= 500 && error.code < 600)))

/** Waits before checking a stored login again after a check failed (offline, timeout, an odd answer); the last repeats. */
export const AUTH_RETRY_MS: readonly number[] = [5_000, 15_000, 60_000, 300_000]

/** A "not logged in" answer seen elsewhere asks nav again at most this often while the last answer stands. */
export const AUTH_RECHECK_MS = 30_000

/**
 * `status` is what the windows show. `accountChanged`: the account the services act for is another one (or none) now,
 * so whatever belongs to the previous one has to be reset. The first answer of a run is not a change. `requested`: the
 * user did it (a QR login or a logout); otherwise a check found it (a login confirmed late, a session that expired).
 */
export type AuthListener = (status: AuthStatus, accountChanged: boolean, requested: boolean) => void

/** Why a login check failed, said once: nav's own refusal already names the check; a network error is put in words. */
export function loginProblem(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (message.startsWith('获取登录状态失败')) return message
  const offline = error instanceof BiliNetworkError ? error.kind !== 'unreadable'
    : error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError' || message === 'fetch failed')
  return `获取登录状态失败：${offline ? '网络不通或超时' : message}`
}

export interface AuthOptions {
  retryMs?: readonly number[]
}

export class AuthService {
  private user: UserInfo | undefined
  private userCookie: string | undefined
  private generation = 0
  private qr?: { id: string; key?: string; abort: AbortController; session: CookieJar; polling?: boolean }
  private buvidCheck?: { generation: number; promise: Promise<void> }
  private checking?: { cookie: string; promise: Promise<AuthStatus> }
  private recent?: { cookie: string; at: number; status: AuthStatus }
  private initialCheck: Promise<void> | undefined
  /** The account the services last acted for; undefined until the first check of the run has an outcome. */
  private actedUid: number | undefined
  private shownKey: string | undefined
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private retries = 0
  private disposed = false
  private readonly retryMs: readonly number[]
  private onChanged?: AuthListener

  constructor(private readonly jar: CookieJar, options: AuthOptions = {}) {
    this.retryMs = options.retryMs?.length ? options.retryMs : AUTH_RETRY_MS
  }

  /** One listener; set once everything it resets exists. Nothing asks for the login state before that. */
  listen(listener: AuthListener): void { this.onChanged = listener }

  /** Logged-in uid, or 0 when anonymous. */
  get uid(): number {
    return this.userCookie === this.jar.get('SESSDATA') ? this.user?.uid ?? 0 : 0
  }

  /**
   * What is known now, without asking: a stored login whose check has not succeeded yet is `unconfirmed`, not logged
   * out. The services treat it as anonymous until a check succeeds.
   */
  current(): AuthStatus {
    const uid = this.uid
    if (uid && this.user) return { loggedIn: true, user: this.user }
    return this.jar.get('SESSDATA') ? { loggedIn: false, unconfirmed: true } : { loggedIn: false }
  }

  /**
   * Resolve the login state once before the first danmaku connection: the danmaku token is issued for the
   * session's cookies, so authenticating with uid 0 before `status()` ran would mismatch it. A failed check still
   * resolves (the rooms connect anonymously) and is retried in the background; a later success is announced.
   */
  ensureChecked(): Promise<void> {
    this.initialCheck ??= this.status().then(
      () => undefined,
      (err) => console.warn('[auth] initial login check failed, connecting anonymously', err),
    )
    return this.initialCheck
  }

  /** The app is quitting: no more background checks, and the services being shut down hear of no change. */
  dispose(): void { this.disposed = true; this.stopRetry(); this.onChanged = undefined }

  /**
   * Tells the listener when what the windows should show changed. A uid that differs from the one the services acted
   * for is an account change; `force` makes it one anyway (a QR login or a logout, even to the same account).
   */
  private announce(force = false): void {
    const status = this.current()
    if (!('unconfirmed' in status && status.unconfirmed)) this.stopRetry()
    const key = JSON.stringify(status)
    const uid = status.loggedIn ? status.user.uid : 0
    const previous = this.actedUid
    if (!force && key === this.shownKey && previous === uid) return
    this.shownKey = key
    this.actedUid = uid
    const accountChanged = force || (previous !== undefined && previous !== uid)
    try { this.onChanged?.(status, accountChanged, force) } catch (error) { console.error('[auth] change listener failed', error) }
  }

  private stopRetry(): void {
    clearTimeout(this.retryTimer)
    this.retryTimer = undefined
    this.retries = 0
  }

  /** One timer at a time; every failure while still unconfirmed waits the next step. */
  private scheduleRetry(): void {
    if (this.retryTimer || this.disposed) return
    const delay = this.retryMs[Math.min(this.retries, this.retryMs.length - 1)]
    this.retries++
    const generation = this.generation
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined
      if (generation !== this.generation) return
      this.status(true).catch(() => {})
    }, delay)
    this.retryTimer.unref?.()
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
    const still = (): boolean => generation === this.generation && cookie === (this.jar.get('SESSDATA') || '')
    const promise = this.readStatus(generation, cookie).then(status => {
      if (still()) this.recent = { cookie, at: Date.now(), status }
      return status
    }, error => {
      // A stored login that could not be checked stays unconfirmed (not logged out) and is checked again later.
      if (still()) {
        this.announce()
        if (!this.uid && this.jar.get('SESSDATA')) this.scheduleRetry()
      }
      throw error
    }).finally(() => { if (this.checking?.promise === promise) this.checking = undefined })
    this.checking = { cookie, promise }
    return promise
  }

  /**
   * Something was refused as "not logged in" (-101): the session may have expired elsewhere, so nav is asked again and
   * its answer reaches every window and service. Once per {@link AUTH_RECHECK_MS} while the last answer stands, so a
   * fast 独轮车 refused on every send does not add a nav request per send. Resolves once that answer is in (an expiry has
   * been announced by then) or at once when nav is not asked; never rejects.
   */
  recheck(): Promise<void> {
    const cookie = this.jar.get('SESSDATA') || ''
    if (this.disposed || !cookie) return Promise.resolve()
    if (this.recent?.cookie === cookie && Date.now() - this.recent.at < AUTH_RECHECK_MS) return Promise.resolve()
    return this.status(true).then(() => {}, () => {})
  }

  private async readStatus(generation: number, cookie: string): Promise<AuthStatus> {
    if (!this.jar.get('SESSDATA')) {
      this.user = undefined
      this.announce()
      return { loggedIn: false }
    }
    const res = await biliRequest<NavData>('https://api.bilibili.com/x/web-interface/nav', { referer: LOGIN_REFERER })
    if (generation !== this.generation || cookie !== (this.jar.get('SESSDATA') || '')) return this.uid ? { loggedIn: true, user: this.user! } : { loggedIn: false }
    if (res.code === 0 && res.data.isLogin && res.data.mid) {
      this.user = { uid: res.data.mid, uname: res.data.uname ?? '', face: httpsUrl(res.data.face) }
      this.userCookie = cookie
      this.announce()
      return { loggedIn: true, user: this.user }
    }
    if (res.code === -101) {
      // Session expired or revoked elsewhere. The cookies leave memory at once; the services hear of it in the same turn.
      this.user = undefined
      const cleared = this.jar.clearLogin()
      this.announce()
      await cleared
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

  /**
   * `beforeCommit` runs in the same turn as the switch, after the last read; throwing there keeps the current account
   * and ends this attempt.
   */
  async pollQr(id: string, beforeCommit?: () => void): Promise<QrPollResult> {
    const attempt = this.qr
    if (!attempt?.key || attempt.id !== id || attempt.polling) throw new Error('登录请求已取消')
    attempt.polling = true
    const { session, abort, key } = attempt
    const options = { referer: LOGIN_REFERER, session, signal: abort.signal }
    try {
      let data: QrPollData
      try {
        data = await biliData<QrPollData>(`${PASSPORT}/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(key)}`, options)
      } catch (error) {
        // One poll that got no answer leaves the code as it was (a phone that scanned it is still asked to confirm): the
        // page polls again. Only the poll itself: nothing is committed before the reads after it.
        if (!abort.signal.aborted && transientPollError(error)) return { state: 'unreachable', message: (error as Error).message }
        throw error
      }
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
      beforeCommit?.()
      // Commit in a single turn after the last cancellable read. The write queue is drained on quit.
      this.qr = undefined
      // The identity was just read: the rooms reconnect without a second check.
      this.generation++; this.checking = undefined; this.recent = undefined; this.initialCheck = Promise.resolve()
      session.refreshToken = data.refresh_token
      this.jar.acceptLogin(session)
      this.userCookie = cookie
      this.user = { uid: nav.mid, uname: nav.uname ?? '', face: httpsUrl(nav.face) }
      invalidateWbiKey()
      this.announce(true)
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
    // The cookies left memory above: the services reset now and restart anonymously.
    this.announce(true)
    try { await local } catch { return '本机旧登录未能移除，重启后可能恢复' }
    return await revoke ? undefined : '本机已退出，未能确认服务器已退出'
  }
}
