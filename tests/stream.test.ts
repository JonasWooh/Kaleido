import { describe, expect, test } from 'bun:test'
import { parsePlayInfo, type StreamSource } from '../src/main/bili/stream'
import { MAX_STREAMS, StreamProxy } from '../src/main/stream-proxy'
import { streamUrl } from '../src/shared/player'

const codec = (name: string, extra: object = {}) => ({ codec_name: name, current_qn: 10000, accept_qn: [10000, 400, 150], base_url: '/live/abc.flv',
  url_info: [{ host: 'https://cn-a.bilivideo.com', extra: '?sig=1' }, { host: 'https://cn-b.bilivideo.com', extra: '?sig=2' }, { host: 'http://insecure', extra: '' }], ...extra })
const data = (streams: unknown[], live = 1) => ({ room_id: 5, live_status: live, playurl_info: { playurl: { stream: streams,
  g_qn_desc: [{ qn: 10000, desc: '原画' }, { qn: 400, desc: '蓝光' }, { qn: 150, desc: '高清' }] } } })

describe('parsePlayInfo', () => {
  test('picks HTTP-FLV H.264 and lists every https host as a fallback', () => {
    const source = parsePlayInfo(5, data([
      { protocol_name: 'http_hls', format: [{ format_name: 'fmp4', codec: [codec('avc', { base_url: '/hls.m3u8' })] }] },
      { protocol_name: 'http_stream', format: [{ format_name: 'flv', codec: [codec('hevc', { base_url: '/hevc.flv' }), codec('avc')] }] },
    ]))
    expect(source).toEqual({ roomId: 5, liveStatus: 1, qn: 10000,
      qualities: [{ qn: 10000, name: '原画' }, { qn: 400, name: '蓝光' }, { qn: 150, name: '高清' }],
      urls: ['https://cn-a.bilivideo.com/live/abc.flv?sig=1', 'https://cn-b.bilivideo.com/live/abc.flv?sig=2'] })
  })

  test('explains offline rooms and unsupported streams instead of guessing', () => {
    expect(() => parsePlayInfo(5, { live_status: 0, playurl_info: null })).toThrow('主播未开播')
    expect(() => parsePlayInfo(5, data([{ protocol_name: 'http_hls', format: [{ format_name: 'fmp4', codec: [codec('avc')] }] }])))
      .toThrow('暂不支持')
    expect(() => parsePlayInfo(5, data([{ protocol_name: 'http_stream', format: [{ format_name: 'flv', codec: [codec('avc', { url_info: [] })] }] }])))
      .toThrow('没有可用的直播流地址')
  })
})

function proxy(responses: Record<string, () => Response | Promise<Response>>) {
  const calls: { url: string; init: RequestInit }[] = []
  let lookups = 0
  const source: StreamSource = { roomId: 5, liveStatus: 1, qn: 10000, qualities: [], urls: Object.keys(responses) }
  const service = new StreamProxy({ userAgent: 'UA', playInfo: async () => { lookups++; return { ...source, roomId: 5 } },
    fetch: async (url, init) => { calls.push({ url, init }); return responses[url]() } })
  return { service, calls, lookups: () => lookups }
}

/** An upstream body that keeps the stream open until cancelled. */
function endless(onCancel: () => void): Response {
  let closed = false
  return new Response(new ReadableStream({
    pull: (c) => new Promise((r) => setTimeout(() => { if (!closed) c.enqueue(new Uint8Array([1, 2, 3])); r() }, 5)),
    cancel: () => { closed = true; onCancel() },
  }))
}

describe('StreamProxy', () => {
  test('falls back to the next host and sends the CDN headers', async () => {
    const p = proxy({ 'https://a/x': () => new Response('no', { status: 403 }), 'https://b/x': () => new Response(new Uint8Array([70, 76, 86])) })
    const res = await p.service.handle(new Request(streamUrl(5, 10000, 1)))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('video/x-flv')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([70, 76, 86]))
    expect(p.calls.map((c) => c.url)).toEqual(['https://a/x', 'https://b/x'])
    expect(p.calls[1].init.headers).toMatchObject({ Referer: 'https://live.bilibili.com/', 'User-Agent': 'UA' })
    expect(p.service.streams).toBe(0)
  })

  test('all hosts failing returns 502 and the next try asks Bilibili again', async () => {
    const p = proxy({ 'https://a/x': () => { throw new Error('reset') } })
    expect((await p.service.handle(new Request(streamUrl(5, 10000, 1)))).status).toBe(502)
    await p.service.handle(new Request(streamUrl(5, 10000, 2)))
    expect(p.lookups()).toBe(2)
  })

  test('info is cached briefly so the stream request does not look up again', async () => {
    const p = proxy({ 'https://a/x': () => new Response('ok') })
    const info = await p.service.info(5, 10000)
    expect(info).not.toHaveProperty('urls')
    await (await p.service.handle(new Request(streamUrl(5, 10000, 1)))).text()
    expect(p.lookups()).toBe(1)
  })

  test('the connect timeout never cuts a stream that already started (regression: drops every 10 s)', async () => {
    let signal: AbortSignal | undefined
    const service = new StreamProxy({ userAgent: 'UA', connectTimeoutMs: 20,
      playInfo: async () => ({ roomId: 5, liveStatus: 1, qn: 1, qualities: [], urls: ['https://a/x'] }),
      fetch: async (_url, init) => { signal = init.signal ?? undefined; return endless(() => {}) } })
    const reader = (await service.handle(new Request(streamUrl(5, 1, 1)))).body!.getReader()
    await new Promise((r) => setTimeout(r, 80))
    expect(signal!.aborted).toBe(false)
    expect((await reader.read()).done).toBe(false)
    await reader.cancel()
    expect(signal!.aborted).toBe(true)
  })

  test('a host that never answers times out and the next one is used', async () => {
    const calls: string[] = []
    const service = new StreamProxy({ userAgent: 'UA', connectTimeoutMs: 20,
      playInfo: async () => ({ roomId: 5, liveStatus: 1, qn: 1, qualities: [], urls: ['https://slow/x', 'https://ok/x'] }),
      fetch: (url, init) => {
        calls.push(url)
        if (url.includes('ok')) return Promise.resolve(new Response('data'))
        return new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))
      } })
    const res = await service.handle(new Request(streamUrl(5, 1, 1)))
    expect(await res.text()).toBe('data')
    expect(calls).toEqual(['https://slow/x', 'https://ok/x'])
  })

  test('a silent first host does not hold up start-up: the next one starts after the stagger and wins', async () => {
    const signals: Record<string, AbortSignal> = {}
    const service = new StreamProxy({ userAgent: 'UA', connectTimeoutMs: 10_000, staggerMs: 30,
      playInfo: async () => ({ roomId: 5, liveStatus: 1, qn: 1, qualities: [], urls: ['https://slow/x', 'https://fast/x', 'https://unused/x'] }),
      fetch: (url, init) => {
        signals[url] = init.signal!
        if (url.includes('fast')) return Promise.resolve(new Response('data'))
        return new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))
      } })
    const started = Date.now()
    const res = await service.handle(new Request(streamUrl(5, 1, 1)))
    expect(Date.now() - started).toBeLessThan(1000)
    expect(await res.text()).toBe('data')
    expect(Object.keys(signals)).toEqual(['https://slow/x', 'https://fast/x'])
    expect(signals['https://slow/x'].aborted).toBe(true)
  })

  test('rejects malformed addresses', async () => {
    const p = proxy({})
    for (const url of ['laplace-stream://live/abc?qn=1', 'laplace-stream://other/5?qn=1', 'laplace-stream://live/5?qn=0']) {
      expect((await p.service.handle(new Request(url))).status).toBe(400)
    }
    await expect(p.service.info(-1, 1)).rejects.toThrow('无效的房间号')
  })

  test('cancellation and same-room replacement release streams; a fourth room cannot evict an existing room', async () => {
    let cancelled = 0
    const p = proxy({ 'https://a/x': () => endless(() => { cancelled++ }) })
    const first = await p.service.handle(new Request(streamUrl(5, 10000, 1)))
    const reader = first.body!.getReader()
    await reader.read()
    await reader.cancel()
    expect(cancelled).toBe(1)
    expect(p.service.streams).toBe(0)

    const open = await Promise.all(Array.from({ length: MAX_STREAMS }, (_, i) => p.service.handle(new Request(streamUrl(5 + i, 10000, i)))))
    expect(p.service.streams).toBe(MAX_STREAMS)
    expect((await p.service.handle(new Request(streamUrl(99, 10000, 0)))).status).toBe(429)
    expect(cancelled).toBe(1)
    const replacement = await p.service.handle(new Request(streamUrl(5, 10000, 9)))
    expect(replacement.status).toBe(200); expect(p.service.streams).toBe(MAX_STREAMS)
    expect((await open[1].body!.getReader().read()).done).toBe(false)
    for (const id of [5, 6, 7]) p.service.stop(id)
    await new Promise((r) => setTimeout(r, 20))
    expect(p.service.streams).toBe(0)
    expect(cancelled).toBe(1 + MAX_STREAMS + 1)
  })
})
