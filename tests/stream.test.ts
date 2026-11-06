import { describe, expect, test } from 'bun:test'
import { parsePlayInfo, type StreamSource } from '../src/main/bili/stream'
import { MAX_STREAMS, StreamProxy } from '../src/main/stream-proxy'
import { streamUrl } from '../src/shared/player'

const codec = (name: string, extra: object = {}) => ({ codec_name: name, current_qn: 10000, accept_qn: [10000, 400, 150], base_url: '/live/abc.flv',
  url_info: [{ host: 'https://cn-a.bilivideo.com', extra: '?sig=1' }, { host: 'https://cn-b.bilivideo.com', extra: '?sig=2' }, { host: 'http://insecure', extra: '' }], ...extra })
const data = (streams: unknown[], live = 1) => ({ room_id: 5, live_status: live, playurl_info: { playurl: { stream: streams,
  g_qn_desc: [{ qn: 10000, desc: '原画' }, { qn: 400, desc: '蓝光' }, { qn: 150, desc: '高清' }] } } })
const flv = new Uint8Array([70, 76, 86, 1, 5, 0, 0, 0, 9, 0, 0, 0, 0, 8, 9, 10])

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
    start(c) { c.enqueue(flv) },
    pull: (c) => new Promise((r) => setTimeout(() => { if (!closed) c.enqueue(new Uint8Array([1, 2, 3])); r() }, 5)),
    cancel: () => { closed = true; onCancel() },
  }))
}

describe('StreamProxy', () => {
  test('falls back to the next host and sends the CDN headers', async () => {
    const p = proxy({ 'https://a/x': () => new Response('no', { status: 403 }), 'https://b/x': () => new Response(flv) })
    const res = await p.service.handle(new Request(streamUrl(5, 10000, 1)))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('video/x-flv')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(flv)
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
    const p = proxy({ 'https://a/x': () => new Response(flv) })
    const info = await p.service.info(5, 10000)
    expect(info).not.toHaveProperty('urls')
    await (await p.service.handle(new Request(streamUrl(5, 10000, 1)))).text()
    expect(p.lookups()).toBe(1)
  })

  test('room refresh clears every quality for that room, preserving other rooms and blocking stale lookups', async () => {
    let version = 'old', finish!: () => void, gated = false
    const calls: string[] = [], upstream: string[] = []
    const service = new StreamProxy({ userAgent: 'test', playInfo: async (roomId, qn) => {
      const current = version; calls.push(`${roomId}:${qn}:${current}`)
      if (gated && roomId === 5) await new Promise<void>(resolve => { finish = resolve })
      return { roomId, qn, liveStatus: 1, qualities: [], urls: [`https://test.invalid/${current}`] }
    }, fetch: async url => { upstream.push(url); return new Response(flv) } })
    await service.info(5, 10000); await service.info(5, 400); await service.info(6, 400)
    service.stop(5); version = 'fresh'
    await service.info(5, 10000); await service.info(5, 400); await service.info(6, 400)
    expect(calls).toEqual(['5:10000:old', '5:400:old', '6:400:old', '5:10000:fresh', '5:400:fresh'])
    service.stop(5); gated = true; version = 'stale'
    const old = service.handle(new Request(streamUrl(5, 400, 1)))
    await Bun.sleep(0); service.stop(5); finish()
    expect((await old).status).toBe(409)
    expect(upstream).toEqual([])
    gated = false; version = 'latest'
    await (await service.handle(new Request(streamUrl(5, 400, 2)))).text()
    expect(upstream).toEqual(['https://test.invalid/latest'])
    service.dispose()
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
        if (url.includes('ok')) return Promise.resolve(new Response(flv))
        return new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))
      } })
    const res = await service.handle(new Request(streamUrl(5, 1, 1)))
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(flv)
    expect(calls).toEqual(['https://slow/x', 'https://ok/x'])
  })

  test('a silent first host does not hold up start-up: the next one starts after the stagger and wins', async () => {
    const signals: Record<string, AbortSignal> = {}
    const service = new StreamProxy({ userAgent: 'UA', connectTimeoutMs: 10_000, staggerMs: 30,
      playInfo: async () => ({ roomId: 5, liveStatus: 1, qn: 1, qualities: [], urls: ['https://slow/x', 'https://fast/x', 'https://unused/x'] }),
      fetch: (url, init) => {
        signals[url] = init.signal!
        if (url.includes('fast')) return Promise.resolve(new Response(flv))
        return new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))
      } })
    const started = Date.now()
    const res = await service.handle(new Request(streamUrl(5, 1, 1)))
    expect(Date.now() - started).toBeLessThan(1000)
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(flv)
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

  test('rejects an HTTP 200 error page and preserves the complete fallback body', async () => {
    const p = proxy({ 'https://a/x': () => new Response('<html>upstream error</html>'), 'https://b/x': () => new Response(flv) })
    const response = await p.service.handle(new Request(streamUrl(5, 10000, 1)))
    expect(response.status).toBe(200)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(flv)
    expect(p.service.streams).toBe(0)
  })

  test('headers without media do not win; the losing body is cancelled', async () => {
    let cancelled = false
    const signals: AbortSignal[] = []
    const service = new StreamProxy({ userAgent: 'UA', staggerMs: 5,
      playInfo: async () => ({ roomId: 5, liveStatus: 1, qn: 1, qualities: [], urls: ['https://silent/x', 'https://valid/x'] }),
      fetch: async (url, init) => {
        signals.push(init.signal!)
        return url.includes('valid') ? new Response(flv) : new Response(new ReadableStream({ cancel() { cancelled = true } }))
      } })
    const response = await service.handle(new Request(streamUrl(5, 1, 1)))
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(flv)
    expect(signals[0].aborted).toBe(true)
    expect(cancelled).toBe(true)
    expect(service.streams).toBe(0)
  })

  test('a slow valid body survives its header timeout while all alternatives are also waiting', async () => {
    let deliver!: () => void
    const signals: AbortSignal[] = []
    const service = new StreamProxy({ userAgent: 'UA', connectTimeoutMs: 5, staggerMs: 5,
      playInfo: async () => ({ roomId: 5, liveStatus: 1, qn: 1, qualities: [], urls: ['https://slow/x', 'https://silent/x'] }),
      fetch: async (url, init) => {
        signals.push(init.signal!)
        return new Response(new ReadableStream({ start(c) { if (url.includes('slow')) deliver = () => { c.enqueue(flv); c.close() } } }))
      } })
    const pending = service.handle(new Request(streamUrl(5, 1, 1)))
    await new Promise(resolve => setTimeout(resolve, 40))
    expect(signals).toHaveLength(2)
    expect(signals.every(signal => !signal.aborted)).toBe(true)
    deliver()
    const response = await pending
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(flv)
    expect(signals[1].aborted).toBe(true)
    expect(service.streams).toBe(0)
  })

  test('when no host delivers anything in time the request fails, so the player can retry with a fresh address', async () => {
    const signals: AbortSignal[] = []
    let lookups = 0
    const service = new StreamProxy({ userAgent: 'UA', staggerMs: 1, readyTimeoutMs: 30,
      playInfo: async () => { lookups++; return { roomId: 5, liveStatus: 1, qn: 1, qualities: [], urls: ['https://silent-a/x', 'https://silent-b/x'] } },
      fetch: async (_url, init) => { signals.push(init.signal!); return new Response(new ReadableStream({})) } })
    const response = await service.handle(new Request(streamUrl(5, 1, 1)))
    expect(response.status).toBe(502)
    expect(await response.text()).toContain('所有线路')
    expect(signals).toHaveLength(2)
    expect(signals.every(signal => signal.aborted)).toBe(true)
    expect(service.streams).toBe(0) // The playback slot is free again.
    await service.handle(new Request(streamUrl(5, 1, 2)))
    expect(lookups).toBe(2) // The old address may have expired, so it is not reused.
  })

  test('a slow valid host inside the limit still wins, and the limit stops counting once it does', async () => {
    let deliver!: () => void
    const service = new StreamProxy({ userAgent: 'UA', staggerMs: 1, readyTimeoutMs: 60,
      playInfo: async () => ({ roomId: 5, liveStatus: 1, qn: 1, qualities: [], urls: ['https://slow/x'] }),
      fetch: async () => new Response(new ReadableStream({ start(c) { deliver = () => c.enqueue(flv) } })) })
    const pending = service.handle(new Request(streamUrl(5, 1, 1)))
    await new Promise(resolve => setTimeout(resolve, 20))
    deliver()
    const response = await pending
    expect(response.status).toBe(200)
    await new Promise(resolve => setTimeout(resolve, 80))
    expect(service.streams).toBe(1) // Well past the limit, and the stream is still running.
    service.stop(5)
  })

  test('stopping during prefix acquisition releases every pending body and playback slot', async () => {
    let started!: () => void, cancelled = 0
    const ready = new Promise<void>(resolve => { started = resolve })
    const service = new StreamProxy({ userAgent: 'UA',
      playInfo: async () => ({ roomId: 5, liveStatus: 1, qn: 1, qualities: [], urls: ['https://silent/x'] }),
      fetch: async () => new Response(new ReadableStream({ start() { started() }, cancel() { cancelled++ } })) })
    const pending = service.handle(new Request(streamUrl(5, 1, 1)))
    await ready
    service.stop(5)
    expect((await pending).status).toBe(502)
    await Promise.resolve()
    expect(cancelled).toBe(1)
    expect(service.streams).toBe(0)
  })

  test('a request cancelled before or during source lookup cannot start CDN requests', async () => {
    let lookups = 0, fetches = 0, deliver!: () => void
    const lookup = new Promise<void>(resolve => { deliver = resolve })
    const service = new StreamProxy({ userAgent: 'UA',
      playInfo: async () => { lookups++; await lookup; return { roomId: 5, liveStatus: 1, qn: 1, qualities: [], urls: ['https://valid/x'] } },
      fetch: async () => { fetches++; return new Response(flv) } })
    const first = new AbortController(); first.abort()
    expect((await service.handle(new Request(streamUrl(5, 1, 1), { signal: first.signal }))).status).toBe(502)
    expect(lookups).toBe(0)
    const second = new AbortController()
    const pending = service.handle(new Request(streamUrl(5, 1, 2), { signal: second.signal }))
    second.abort(); deliver()
    expect((await pending).status).toBe(502)
    expect(fetches).toBe(0)
    expect(service.streams).toBe(0)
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
