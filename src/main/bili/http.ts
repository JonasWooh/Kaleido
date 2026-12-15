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
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message)
  }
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
  const res = await fetch(url, {
    method: options.method ?? (body ? 'POST' : 'GET'), headers, body,
    redirect: body !== undefined || options.method === 'POST' ? 'error' : options.redirect,
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
  })
  options.signal?.throwIfAborted()
  if (new URL(url).hostname.endsWith('.bilibili.com')) noteServerDate(res.headers.get('date'), res.headers.get('age'))
  if (requestJar.loginRevision === loginRevision && requestJar.get('SESSDATA') === sessionCookie && requestJar.applySetCookie(res.headers.getSetCookie())) void requestJar.save()
  // An unread body keeps its connection until it is collected; during a run of refusals that is one per request.
  if (!res.ok) void res.body?.cancel().catch(() => {})
  if (!res.ok) throw new BiliApiError(res.status, `HTTP ${res.status} ${res.statusText} (${new URL(url).pathname})`)
  return (await res.json()) as BiliResponse<T>
}

/** Like {@link biliRequest} but throws unless `code === 0`. */
export async function biliData<T>(url: string, options?: RequestOptions): Promise<T> {
  const res = await biliRequest<T>(url, options)
  if (res.code !== 0) {
    const hint = res.code === -352 ? '（触发风控，请稍后重试或先登录）' : ''
    throw new BiliApiError(res.code, `${res.message || 'B 站接口错误'} [${res.code}]${hint}`)
  }
  return res.data
}
