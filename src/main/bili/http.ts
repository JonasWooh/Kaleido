import type { CookieJar } from './cookies'
import { noteServerDate } from './serverClock'

export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'

export interface BiliResponse<T> {
  code: number
  message: string
  data: T
  msg?: string
}

export class BiliApiError extends Error {
  /** The message without advice to try again, for a place that says itself when it will (a room's reconnect). */
  readonly brief: string
  constructor(
    readonly code: number,
    message: string,
    options?: { brief?: string; cause?: unknown },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause })
    this.brief = options?.brief ?? message
  }
}

/**
 * No answer that could be read: offline (`TypeError: fetch failed`), timed out, or a reply that is not JSON (an HTML
 * error page). The message is what a person reads; the original error is the `cause`, printed wherever it is logged.
 */
export class BiliNetworkError extends Error {
  override readonly name = 'BiliNetworkError'
  constructor(readonly kind: 'offline' | 'timeout' | 'unreadable', cause: unknown) {
    super(kind === 'offline' ? '网络连接失败' : kind === 'timeout' ? 'B 站接口超时' : 'B 站返回内容无法识别', { cause })
  }
}

/** Status refusals keep their code (412 and 429 are risk codes, see `RISK_CODES`); the path stays in the cause. */
function statusError(res: Response, url: string): BiliApiError {
  const cause = new Error(`HTTP ${res.status} ${res.statusText} (${new URL(url).pathname})`)
  return new BiliApiError(res.status, `${res.status === 412 || res.status === 429 ? '请求太频繁' : 'B 站接口出错'} [HTTP ${res.status}]`, { cause })
}

/**
 * A request the caller cancelled keeps its own error: the caller knows why, and checks for it. Of the TypeErrors only
 * the network's own are put in words (`fetch failed` with the socket error as its cause, `terminated` when the body is
 * cut off); one this code caused, a URL or a header fetch cannot take, stays as it is.
 */
function readable(error: unknown, signal: AbortSignal | undefined): unknown {
  if (signal?.aborted) return error
  const name = error instanceof Error ? error.name : ''
  if (name === 'TimeoutError') return new BiliNetworkError('timeout', error)
  if (name === 'SyntaxError') return new BiliNetworkError('unreadable', error)
  if (error instanceof TypeError && (error.message === 'fetch failed' || error.message === 'terminated')) return new BiliNetworkError('offline', error)
  return error
}

export interface RequestOptions {
  method?: 'GET' | 'POST'
  /** Sent as application/x-www-form-urlencoded. */
  form?: Record<string, string | number>
  /** Sent as application/json (instead of `form`). */
  json?: Record<string, unknown>
  referer?: string
  timeoutMs?: number
  redirect?: 'error'
  /** Isolated, memory-only jar for a pending QR sign-in. */
  session?: CookieJar
  signal?: AbortSignal
}

let jar: CookieJar | undefined

export function initHttp(cookieJar: CookieJar): void {
  jar = cookieJar
}

export async function biliRequest<T>(url: string, options: RequestOptions = {}): Promise<BiliResponse<T>> {
  if (!jar) throw new Error('HTTP client not initialised')
  const requestJar = options.session ?? jar, loginRevision = requestJar.loginRevision, sessionCookie = requestJar.get('SESSDATA')
  const referer = options.referer ?? 'https://live.bilibili.com/'
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Referer: referer,
    Origin: new URL(referer).origin,
    Accept: 'application/json, text/plain, */*',
  }
  const cookie = requestJar.header()
  if (cookie) headers.Cookie = cookie

  let body: string | undefined
  if (options.form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    body = new URLSearchParams(Object.entries(options.form).map(([k, v]) => [k, String(v)])).toString()
  } else if (options.json) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.json)
  }

  const timeout = AbortSignal.timeout(options.timeoutMs ?? 15_000)
  // Only what the network does is put in words: a fault of this code (a bad URL, say) stays as it is.
  let res: Response
  try {
    res = await fetch(url, {
      method: options.method ?? (body ? 'POST' : 'GET'), headers, body,
      redirect: body !== undefined || options.method === 'POST' ? 'error' : options.redirect,
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    })
  } catch (error) { throw readable(error, options.signal) }
  options.signal?.throwIfAborted()
  if (new URL(url).hostname.endsWith('.bilibili.com')) noteServerDate(res.headers.get('date'), res.headers.get('age'))
  if (requestJar.loginRevision === loginRevision && requestJar.get('SESSDATA') === sessionCookie && requestJar.applySetCookie(res.headers.getSetCookie())) void requestJar.save()
  if (!res.ok) {
    // An unread body keeps its connection until it is collected; during a run of refusals that is one per request.
    void res.body?.cancel().catch(() => {})
    throw statusError(res, url)
  }
  try { return (await res.json()) as BiliResponse<T> } catch (error) { throw readable(error, options.signal) }
}

/** Like {@link biliRequest} but throws unless `code === 0`. */
export async function biliData<T>(url: string, options?: RequestOptions): Promise<T> {
  const res = await biliRequest<T>(url, options)
  if (res.code !== 0) {
    // B 站's own text for -352 is often just the number. The advice is left out where the retry is said anyway.
    if (res.code === -352) throw new BiliApiError(-352, '触发风控 [-352]，请稍后重试或先登录', { brief: '触发风控 [-352]' })
    throw new BiliApiError(res.code, `${res.message || 'B 站接口错误'} [${res.code}]`)
  }
  return res.data
}
