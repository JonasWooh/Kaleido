import { describe, expect, spyOn, test } from 'bun:test'

test('overlapping playlists retain their discontinuity timeline after trimming', () => {
  for (const cuts of [0, 1]) {
    const header = (seq: number, base: number) => `#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:${seq}\n#EXT-X-DISCONTINUITY-SEQUENCE:${base}\n`
    const older = header(3, 7) + (cuts ? '#EXT-X-DISCONTINUITY\n' : '') + 'a.ts\nb.ts\nc.ts'
    const newer = header(4, 7 + cuts) + 'b.ts\nc.ts'
    expect(rewritePlaylist(older, x => x, { floor: 4 }).text).toBe(rewritePlaylist(newer, x => x).text)
  }
})
import { EmptyLiveStreamError, getPlayInfo, parsePlayInfo, type StreamSource } from '../src/main/bili/stream'
import type { biliData } from '../src/main/bili/http'
import { rewritePlaylist } from '../src/main/hls-playlist'
import { MAX_STREAMS, StreamProxy } from '../src/main/stream-proxy'
import { streamUrl, type VideoDecoders } from '../src/shared/player'

const codec = (name: string, extra: object = {}) => ({ codec_name: name, current_qn: 10000, accept_qn: [10000, 400, 150], base_url: '/live/abc.flv',
  url_info: [{ host: 'https://cn-a.bilivideo.com', extra: '?sig=1' }, { host: 'https://cn-b.bilivideo.com', extra: '?sig=2' }, { host: 'http://insecure', extra: '' }], ...extra })
const data = (streams: unknown[], live = 1) => ({ room_id: 5, live_status: live, playurl_info: { playurl: { stream: streams,
  g_qn_desc: [{ qn: 10000, desc: '原画' }, { qn: 400, desc: '蓝光' }, { qn: 150, desc: '高清' }] } } })
const flv = new Uint8Array([70, 76, 86, 1, 5, 0, 0, 0, 9, 0, 0, 0, 0, 8, 9, 10])

const hlsStream = (...codecs: object[]) => ({ protocol_name: 'http_hls', format: [{ format_name: 'fmp4', codec: codecs }] })
const flvStream = (...codecs: object[]) => ({ protocol_name: 'http_stream', format: [{ format_name: 'flv', codec: codecs }] })
const allDecoders = { hevc: true, av1: true }

describe('parsePlayInfo', () => {
  test('picks HTTP-FLV H.264 and lists every https host as a fallback', () => {
    const source = parsePlayInfo(5, data([
      hlsStream(codec('avc', { base_url: '/hls.m3u8' })),
      flvStream(codec('hevc', { base_url: '/hevc.flv' }), codec('avc')),
    ]), allDecoders)
    expect(source).toMatchObject({ roomId: 5, liveStatus: 1, qn: 10000, codec: 'avc',
      qualities: [{ qn: 10000, name: '原画' }, { qn: 400, name: '蓝光' }, { qn: 150, name: '高清' }],
      urls: ['https://cn-a.bilivideo.com/live/abc.flv?sig=1', 'https://cn-b.bilivideo.com/live/abc.flv?sig=2'] })
    expect(source.alternatives?.map(item => item.codec)).toEqual(['avc', 'hevc'])
  })

  test('a quality is named with the height of its picture where the server says it (2026-12-07: `media_base_desc`)', () => {
    const info = data([flvStream(codec('avc', { accept_qn: [10000, 400, 250, 150] }))])
    info.playurl_info.playurl.g_qn_desc = [
      { qn: 10000, desc: '原画', media_base_desc: { detail_desc: { desc: '1080P 原画', tag: ['高帧率'] }, brief_desc: { desc: '1080P', badge: '原画' } } },
      { qn: 400, desc: '蓝光', media_base_desc: { detail_desc: { desc: ' 1080P  蓝光 ' } } },
      { qn: 250, desc: '超清', media_base_desc: { detail_desc: { desc: '' } } },
      { qn: 150, desc: '高清', media_base_desc: null },
    ] as never
    expect(parsePlayInfo(5, info).qualities).toEqual([{ qn: 10000, name: '1080P 原画' }, { qn: 400, name: '1080P 蓝光' }, { qn: 250, name: '超清' }, { qn: 150, name: '高清' }])
  })

  test('a room that only offers HLS plays it (room 1907445415, 2026-11-28: fMP4 H.264 and H.265, no FLV)', () => {
    const source = parsePlayInfo(5, data([hlsStream(
      codec('avc', { base_url: '/live-bvc/1/live_x_2500/index.m3u8', current_qn: 250, accept_qn: [10000, 400, 250] }),
      codec('hevc', { base_url: '/live-bvc/2/live_x_minihevc/index.m3u8', current_qn: 250, accept_qn: [400, 250] }),
    )]), allDecoders)
    expect(source).toMatchObject({ format: 'hls', container: 'fmp4', codec: 'avc', qn: 250,
      urls: ['https://cn-a.bilivideo.com/live-bvc/1/live_x_2500/index.m3u8?sig=1', 'https://cn-b.bilivideo.com/live-bvc/1/live_x_2500/index.m3u8?sig=2'] })
    expect(source.qualities.map(q => q.qn)).toEqual([10000, 400, 250])
    // MPEG-TS segments play too (H.264 only: the light hls.js build has no H.265 in TS).
    expect(parsePlayInfo(5, data([{ protocol_name: 'http_hls', format: [{ format_name: 'ts', codec: [codec('avc')] }] }]))).toMatchObject({ format: 'hls', container: 'ts' })
  })

  test('H.265 and AV1 only where this computer decodes them; a room offering nothing else says why', () => {
    const hevcOnly = data([flvStream(codec('hevc'))])
    expect(parsePlayInfo(5, hevcOnly, { hevc: true, av1: false })).toMatchObject({ codec: 'hevc' })
    expect(parsePlayInfo(5, hevcOnly, { hevc: true, av1: false })).not.toHaveProperty('format')
    expect(() => parsePlayInfo(5, hevcOnly)).toThrow('仅提供 H.265 画面，当前显卡不支持解码')
    expect(() => parsePlayInfo(5, data([hlsStream(codec('av1'))]), { hevc: true, av1: false })).toThrow('仅提供 AV1 画面')
    expect(parsePlayInfo(5, data([hlsStream(codec('av1'))]), allDecoders)).toMatchObject({ format: 'hls', codec: 'av1' })
  })

  test('the quality asked for comes before the preferred kind, then FLV before HLS and H.264 before H.265', () => {
    const offers = data([
      flvStream(codec('avc', { current_qn: 400, accept_qn: [400, 150] }), codec('hevc', { base_url: '/hevc.flv', current_qn: 10000, accept_qn: [10000, 400] })),
      hlsStream(codec('avc', { base_url: '/a.m3u8', current_qn: 10000, accept_qn: [10000, 400, 150] })),
    ])
    // 原画 only exists as H.265 FLV and H.264 HLS: H.265 FLV wins (FLV first) where it decodes, else H.264 HLS.
    expect(parsePlayInfo(5, offers, allDecoders, 10000)).toMatchObject({ qn: 10000, codec: 'hevc', urls: ['https://cn-a.bilivideo.com/hevc.flv?sig=1', 'https://cn-b.bilivideo.com/hevc.flv?sig=2'] })
    expect(parsePlayInfo(5, offers, undefined, 10000)).toMatchObject({ qn: 10000, codec: 'avc', format: 'hls' })
    // Asking for 蓝光 (400): H.264 FLV has it exactly.
    expect(parsePlayInfo(5, offers, allDecoders, 400)).toMatchObject({ qn: 400, codec: 'avc' })
    expect(parsePlayInfo(5, offers, allDecoders, 400)).not.toHaveProperty('format')
    // Nothing matches exactly: the best below the request, never a higher (heavier) quality first.
    const below = data([flvStream(codec('avc', { current_qn: 150 }), codec('hevc', { base_url: '/hevc.flv', current_qn: 400 }))])
    expect(parsePlayInfo(5, below, allDecoders, 250)).toMatchObject({ qn: 150, codec: 'avc' })
    // The menu lists what any playable stream offers.
    expect(parsePlayInfo(5, offers, allDecoders, 10000).qualities.map(q => q.qn)).toEqual([10000, 400, 150])
  })

  test('explains offline rooms and unknown streams instead of guessing', () => {
    expect(() => parsePlayInfo(5, { live_status: 0, playurl_info: null })).toThrow('主播未开播')
    expect(() => parsePlayInfo(5, data([{ protocol_name: 'http_hls', format: [{ format_name: 'ts', codec: [codec('hevc')] }] }]), allDecoders))
      .toThrow('暂不支持该直播间的流格式（HLS/ts/H.265）')
    expect(() => parsePlayInfo(5, data([flvStream(codec('avc', { url_info: [] }))])))
      .toThrow('没有可用的直播流地址')
  })
})

test('only an unrestricted live room with a missing or empty list gets the short wait', () => {
  for (const playurl_info of [null, undefined, {}, { playurl: null }, { playurl: {} }, { playurl: { stream: [] } }]) {
    expect(() => parsePlayInfo(5, { live_status: 1, playurl_info })).toThrow(EmptyLiveStreamError)
  }
  for (const flags of [{ is_locked: true }, { is_hidden: true }, { encrypted: true }, { risk_with_delay: 1 }]) {
    expect(() => parsePlayInfo(5, { ...data([]), ...flags })).toThrow('没有取到直播流')
  }
  expect(() => parsePlayInfo(5, data([], 0))).toThrow('主播未开播')
  expect(() => parsePlayInfo(5, data([], 2))).toThrow('没有取到直播流')
  expect(() => parsePlayInfo(5, data([{}]))).toThrow('暂不支持')
})

test('empty live replies are never cached, double-counted as media failures or logged with response data', async () => {
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  let now = 0, reads = 0
  let payload: unknown = { live_status: 1, uid: 7654321, playurl_info: { conf_json: 'secret', expected_quality: { qn: 250 },
    playurl: { stream: [], signed: 'https://private.invalid/?token=secret' } } }
  const request = (async () => { reads++; return payload }) as typeof biliData
  const proxy = new StreamProxy({ now: () => now, userAgent: 'test', requirePrepared: true,
    playInfo: (id, qn, decoders) => getPlayInfo(id, qn, request, decoders), fetch: async () => { throw Error('unexpected CDN') } })
  const lookup = () => proxy.info(5, 10000, allDecoders, { owner: 'player', codec: 'avc' })
  try {
    expect(await lookup()).toBe('empty-live')
    expect(proxy.diagnostics(5)?.events.map(e => e.kind)).toEqual(['selecting', 'empty-live'])
    expect((await proxy.handle(new Request(streamUrl(5, 10000, 1, 'player')))).status).toBe(409)
    now = 29_999
    expect(await lookup()).toBe('empty-live')
    expect(reads).toBe(2)
    expect(warn.mock.calls).toEqual([['[stream] empty-live room=5 qn=10000 expected=250 missing=empty-array']])
    now++
    expect(await lookup()).toBe('empty-live')
    expect(warn).toHaveBeenCalledTimes(2)
    payload = { live_status: 1, playurl_info: { expected_quality: { qn: 'secret' }, playurl: null } }
    expect(await lookup()).toBe('empty-live')
    expect(warn.mock.calls.at(-1)).toEqual(['[stream] empty-live room=5 qn=10000 expected=- missing=playurl'])
    payload = data([hlsStream(codec('avc', { base_url: '/live/index.m3u8' }))])
    expect(await lookup()).toMatchObject({ qn: 10000, format: 'hls', codec: 'avc' })
    expect(reads).toBe(5)
    expect(proxy.diagnostics(5)?.events.some(e => e.kind === 'media-error')).toBe(false)
    expect(warn).toHaveBeenCalledTimes(3)
  } finally { proxy.dispose(); warn.mockRestore() }
})

test('a refused lookup keeps its original error even when the message matches an empty list', async () => {
  const proxy = new StreamProxy({ userAgent: 'test', playInfo: async () => { throw Error('暂未收到直播流') }, fetch })
  try {
    await expect(proxy.info(5, 10000, allDecoders, { owner: 'player' })).rejects.toThrow('暂未收到直播流')
    expect(proxy.diagnostics(5)?.events.at(-1)?.kind).toBe('unavailable')
  } finally { proxy.dispose() }
})

test('production-style leases keep the chosen codec and stream reference when another room starts', async () => {
  const lookups: number[] = [], cdns: string[] = []
  const owners = new Map([[5, 'first'], [6, 'other']])
  const proxy = new StreamProxy({
    userAgent: 'test', requirePrepared: true, canPlay: (id, owner) => owners.get(id) === owner,
    playInfo: async (id, qn, decoders) => {
      lookups.push(id)
      return parsePlayInfo(id, data([flvStream(codec('avc'), codec('hevc', { base_url: '/hevc.flv' }))]), decoders, qn)
    },
    fetch: async url => { cdns.push(url); return new Response(flv) },
  })
  try {
    const info = await proxy.info(5, 10000, allDecoders, { owner: 'first', codec: 'hevc' })
    expect(info).toMatchObject({ codec: 'hevc' })
    expect(info).not.toHaveProperty('alternatives')
    await proxy.info(6, 10000, { hevc: false, av1: false }, { owner: 'other' })
    const media = await proxy.handle(new Request(streamUrl(5, 10000, 1, 'first')))
    expect(media.status).toBe(200)
    await media.arrayBuffer()
    expect(cdns).toEqual(['https://cn-a.bilivideo.com/hevc.flv?sig=1'])
    expect(lookups).toEqual([5, 6])
    const ready = proxy.diagnostics(5)!
    expect(ready).toMatchObject({ host: 'cn-a.bilivideo.com', canSwitchLine: true, firstFrame: false })
    expect(proxy.diagnostics(5, ready.revision)).toBeNull()
    proxy.signal(5, 'first', 'first-frame')
    const framed = proxy.diagnostics(5, ready.revision)!
    expect(framed).toMatchObject({ firstFrame: true })
    expect(proxy.diagnostics(5, framed.revision)).toBeNull()
    expect(proxy.switchHost(5, 'first')).toBe('cn-a.bilivideo.com')
    owners.set(5, 'second')
    proxy.retainOwners(['second', 'other'])
    expect((await proxy.handle(new Request(streamUrl(5, 10000, 2, 'first')))).status).toBe(409)
    await proxy.info(5, 10000, allDecoders, { owner: 'second', codec: 'hevc', avoidHost: 'cn-a.bilivideo.com' })
    const newMedia = await proxy.handle(new Request(streamUrl(5, 10000, 3, 'second')))
    await newMedia.arrayBuffer()
    expect(cdns.at(-1)).toBe('https://cn-b.bilivideo.com/hevc.flv?sig=2')
    expect(proxy.diagnostics(5, framed.revision)).toMatchObject({ host: 'cn-b.bilivideo.com', lineChanged: true })
    expect(lookups).toEqual([5, 6])
  } finally { proxy.dispose() }
})

test('handing off to an unavailable alternate keeps the original CDN available once', async () => {
  const cdns: string[] = []
  const proxy = new StreamProxy({
    userAgent: 'test', requirePrepared: true,
    playInfo: async (id, qn, profile) => parsePlayInfo(id, data([flvStream(codec('avc'))]), profile, qn),
    fetch: async url => {
      cdns.push(new URL(url).hostname)
      return url.includes('cn-b') ? new Response(null, { status: 503 }) : new Response(flv)
    },
  })
  try {
    await proxy.info(5, 10000, allDecoders, { owner: 'old' })
    await (await proxy.handle(new Request(streamUrl(5, 10000, 1, 'old')))).arrayBuffer()
    proxy.retainOwners(['new'])
    await proxy.info(5, 10000, allDecoders, { owner: 'new', avoidHost: 'cn-a.bilivideo.com' })
    await (await proxy.handle(new Request(streamUrl(5, 10000, 2, 'new')))).arrayBuffer()
    expect(cdns).toEqual(['cn-a.bilivideo.com', 'cn-b.bilivideo.com', 'cn-a.bilivideo.com'])
    expect(proxy.diagnostics(5)).toMatchObject({ host: 'cn-a.bilivideo.com', lineChanged: false })
  } finally { proxy.dispose() }
})

describe('rewritePlaylist', () => {
  const P = (uri: string) => `P(${uri})`
  test('every address goes through the proxy, the start point is dropped and the rest is kept', () => {
    const playlist = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-START:TIME-OFFSET=0', '#EXT-X-MEDIA-SEQUENCE:328625114', '#EXT-X-TARGETDURATION:1',
      '#EXT-X-MAP:URI="h1795845849.m4s"', '#EXT-BILI-AUX:3f942b|K|5041d|ade187e0', '#EXTINF:1.00,5041d|ade187e0', '328625114.m4s', '',
      '#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x1', '#EXTINF:0.17,', 'https://other.example/abs.m4s?x=1'].join('\r\n')
    expect(rewritePlaylist(playlist, P)).toEqual({ first: 328625114, text: ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-MEDIA-SEQUENCE:328625114',
      '#EXT-X-TARGETDURATION:1', '#EXT-X-MAP:URI="P(h1795845849.m4s)"', '#EXT-BILI-AUX:3f942b|K|5041d|ade187e0', '#EXTINF:1.00,5041d|ade187e0',
      'P(328625114.m4s)', '', '#EXT-X-KEY:METHOD=AES-128,URI="P(key.bin)",IV=0x1', '#EXTINF:0.17,', 'P(https://other.example/abs.m4s?x=1)'].join('\n') })
  })

  // Room 1907445415, 2026-11-28: a keyframe every ~4.2 s against 1 s segments, marked K in Bilibili's aux tag.
  const bilibili = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-START:TIME-OFFSET=0', '#EXT-X-MEDIA-SEQUENCE:114', '#EXT-X-TARGETDURATION:1',
    '#EXT-X-MAP:URI="h1.m4s"', '#EXT-BILI-AUX:a|K|1|1', '#EXTINF:1.00,', '114.m4s', '#EXT-BILI-AUX:b|N|2|2', '#EXTINF:1.00,', '115.m4s',
    '#EXT-BILI-AUX:c|N|3|3', '#EXTINF:0.17,', '116.m4s', '#EXT-BILI-AUX:d|K|4|4', '#EXTINF:1.00,', '117.m4s', '#EXT-BILI-AUX:e|N|5|5', '#EXTINF:1.00,', '118.m4s'].join('\n')

  test('the playlist a player starts with begins at the newest keyframe segment and says to start there', () => {
    expect(rewritePlaylist(bilibili, P, { start: true })).toEqual({ first: 117, text: ['#EXTM3U', '#EXT-X-START:TIME-OFFSET=0', '#EXT-X-VERSION:7',
      '#EXT-X-MEDIA-SEQUENCE:117', '#EXT-X-TARGETDURATION:1', '#EXT-X-MAP:URI="P(h1.m4s)"', '#EXT-BILI-AUX:d|K|4|4', '#EXTINF:1.00,', 'P(117.m4s)',
      '#EXT-BILI-AUX:e|N|5|5', '#EXTINF:1.00,', 'P(118.m4s)'].join('\n') })
    // Later playlists never reach back before where the player started.
    expect(rewritePlaylist(bilibili, P, { floor: 116 })).toMatchObject({ first: 116 })
    expect(rewritePlaylist(bilibili, P, { floor: 116 }).text).not.toContain('115.m4s')
    expect(rewritePlaylist(bilibili, P, { floor: 116 }).text).not.toContain('EXT-X-START')
    expect(rewritePlaylist(bilibili, P, { floor: 100 })).toMatchObject({ first: 114 })
    expect(rewritePlaylist(bilibili, P, { floor: 999 })).toMatchObject({ first: 118 })
    // Without Bilibili's marks the playlist is left whole and the player starts near the live edge.
    const plain = bilibili.replace(/#EXT-BILI-AUX:[^\n]*\n/g, '')
    expect(rewritePlaylist(plain, P, { start: true })).toMatchObject({ first: 114 })
    expect(rewritePlaylist(plain, P, { start: true }).text).not.toContain('EXT-X-START')
  })

  test('dropping segments keeps the discontinuity count and the init segment in force', () => {
    const playlist = ['#EXTM3U', '#EXT-X-TARGETDURATION:1', '#EXT-X-MAP:URI="h1.m4s"', '#EXT-X-DISCONTINUITY', '#EXT-X-MAP:URI="h2.m4s"',
      '#EXT-BILI-AUX:a|N|1|1', '#EXTINF:1,', '0.m4s', '#EXT-BILI-AUX:b|K|1|1', '#EXTINF:1,', '1.m4s'].join('\n')
    expect(rewritePlaylist(playlist, P, { start: true })).toEqual({ first: 1, text: ['#EXTM3U', '#EXT-X-START:TIME-OFFSET=0', '#EXT-X-MEDIA-SEQUENCE:1',
      '#EXT-X-DISCONTINUITY-SEQUENCE:1', '#EXT-X-TARGETDURATION:1', '#EXT-X-MAP:URI="P(h1.m4s)"', '#EXT-X-MAP:URI="P(h2.m4s)"', '#EXT-BILI-AUX:b|K|1|1',
      '#EXTINF:1,', 'P(1.m4s)'].join('\n') })
    // A multivariant playlist only has its addresses rewritten.
    expect(rewritePlaylist('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nlow.m3u8', P, { start: true }).text).toBe('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nP(low.m3u8)')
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
    for (const url of ['kaleido-stream://live/abc?qn=1', 'kaleido-stream://other/5?qn=1', 'kaleido-stream://live/5?qn=0']) {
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

  test('info hands the decoders to the lookup, with a cache of its own per decoder set', async () => {
    const seen: VideoDecoders[] = []
    const service = new StreamProxy({ userAgent: 'UA', fetch: async () => new Response(flv),
      playInfo: async (roomId, qn, decoders) => { seen.push(decoders); return { roomId, qn, liveStatus: 1, qualities: [], urls: ['https://a/x'] } } })
    await service.info(5, 250, { hevc: true, av1: false })
    await service.info(5, 250, { hevc: true, av1: false })
    await service.info(5, 250, { hevc: 'yes', av1: false })
    expect(seen).toEqual([{ hevc: true, av1: false }, { hevc: false, av1: false }])
  })
})

describe('StreamProxy HLS', () => {
  const A = 'https://a.test/live/x/index.m3u8?sig=1', B = 'https://b.test/live/x/index.m3u8?sig=2'
  const playlist = (sequence: number) => ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-START:TIME-OFFSET=0', `#EXT-X-MEDIA-SEQUENCE:${sequence}`,
    '#EXT-X-TARGETDURATION:1', '#EXT-X-MAP:URI="h1.m4s"', '#EXTINF:1.00,', `${sequence}.m4s`, '#EXTINF:1.00,', `${sequence + 1}.m4s`].join('\n')
  const m3u8 = (text: string) => () => new Response(text, { headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } })
  const segment = new Uint8Array([0, 0, 0, 8, 109, 111, 111, 102])
  const m4s = () => new Response(segment, { headers: { 'Content-Type': 'video/iso.segment' } })
  const media = (id: number, owner = 'o1', room = 5) => new Request(`kaleido-stream://live/${room}/m/${id}?owner=${owner}`)
  function hlsProxy(routes: Record<string, () => Response | Promise<Response>>) {
    const calls: { url: string; init: RequestInit }[] = []
    let lookups = 0
    const service = new StreamProxy({ userAgent: 'UA', staggerMs: 200,
      playInfo: async (roomId, qn) => { lookups++; return { roomId, qn, liveStatus: 1, qualities: [], urls: [A, B], format: 'hls', container: 'fmp4', codec: 'avc' } },
      fetch: async (url, init) => { calls.push({ url, init }); return routes[url]?.() ?? new Response('missing', { status: 404 }) } })
    return { service, calls, urls: () => calls.map(c => c.url), lookups: () => lookups }
  }

  test('the playlist comes back with every address replaced by an id and without its start point', async () => {
    const p = hlsProxy({ [A]: m3u8(playlist(100)) })
    const res = await p.service.handle(new Request(streamUrl(5, 250, 1, 'o1')))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/vnd.apple.mpegurl')
    const text = await res.text()
    expect(text).not.toContain('a.test')
    expect(text).not.toContain('EXT-X-START')
    expect(text.split('\n').filter(line => line.includes('kaleido-stream'))).toEqual(
      ['#EXT-X-MAP:URI="kaleido-stream://live/5/m/0?owner=o1"', 'kaleido-stream://live/5/m/1?owner=o1', 'kaleido-stream://live/5/m/2?owner=o1'])
    expect(p.calls[0].init.headers).toMatchObject({ Referer: 'https://live.bilibili.com/', 'User-Agent': 'UA' })
    // Between hls.js's requests the session still holds the room's playback slot.
    expect(p.service.streams).toBe(1)
    p.service.dispose()
  })

  test('segments come through their ids, and another host stands in for one that fails', async () => {
    const p = hlsProxy({ [A]: m3u8(playlist(100)), 'https://a.test/live/x/h1.m4s': m4s,
      'https://a.test/live/x/100.m4s': () => new Response('gone', { status: 404 }), 'https://b.test/live/x/100.m4s': m4s })
    await (await p.service.handle(new Request(streamUrl(5, 250, 1, 'o1')))).text()
    expect(new Uint8Array(await (await p.service.handle(media(0))).arrayBuffer())).toEqual(segment)
    const res = await p.service.handle(media(1))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('video/iso.segment')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(segment)
    expect(p.urls()).toEqual([A, 'https://a.test/live/x/h1.m4s', 'https://a.test/live/x/100.m4s', 'https://b.test/live/x/100.m4s'])
    expect(p.calls[3].init.headers).toMatchObject({ Referer: 'https://live.bilibili.com/' })
    p.service.dispose()
  })

  test('playlist reloads reuse the session: no new lookup, the host that answered goes first, ids stay the same', async () => {
    const p = hlsProxy({ [A]: () => new Response('busy', { status: 503 }), [B]: m3u8(playlist(100)) })
    const first = await (await p.service.handle(new Request(streamUrl(5, 250, 1, 'o1')))).text()
    const second = await (await p.service.handle(new Request(streamUrl(5, 250, 2, 'o1')))).text()
    expect(p.lookups()).toBe(1)
    expect(p.urls()).toEqual([A, B, B])
    expect(second).toBe(first)
    p.service.dispose()
  })

  test('keyframe and floor trimming resolve byte ranges; a ranged request rejects a CDN that returns the wrong bytes', async () => {
    const shared = ['#EXTM3U', '#EXT-X-TARGETDURATION:1', '#EXT-X-MEDIA-SEQUENCE:100',
      '#EXTINF:1,', '#EXT-X-BYTERANGE:2@0', 'blob.mp4',
      '#EXTINF:1,', '#EXT-X-BYTERANGE:2', 'blob.mp4',
      '#EXT-BILI-AUX:a|K|b', '#EXTINF:1,', '#EXT-X-BYTERANGE:2', 'blob.mp4',
      '#EXTINF:1,', '#EXT-X-BYTERANGE:2', 'blob.mp4'].join('\n')
    const p = hlsProxy({ [A]: m3u8(shared), 'https://a.test/live/x/blob.mp4': () => new Response('e', {
      status: 206, headers: { 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 4-4/8' },
    }), 'https://b.test/live/x/blob.mp4': () => new Response('ef', {
      status: 206, headers: { 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 4-5/8', 'Content-Length': '2' },
    }) })
    const get = async () => (await p.service.handle(new Request(streamUrl(5, 250, 1, 'o1')))).text()
    for (const text of [await get(), await get()]) {
      expect(text).toContain('#EXT-X-MEDIA-SEQUENCE:102')
      expect(text.split('\n').filter(line => line.startsWith('#EXT-X-BYTERANGE:'))).toEqual(['#EXT-X-BYTERANGE:2@4', '#EXT-X-BYTERANGE:2'])
    }
    const res = await p.service.handle(new Request(media(0), { headers: { Range: 'bytes=4-5' } }))
    expect(p.calls.slice(-2).map(call => new Headers(call.init.headers).get('range'))).toEqual(['bytes=4-5', 'bytes=4-5'])
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toBe('bytes 4-5/8')
    expect(await res.text()).toBe('ef')
    p.service.dispose()
  })

  test('a reload served by the other host keeps every segment id (regression: hls.js stopped with "media sequence mismatch")', async () => {
    let calls = 0
    const p = hlsProxy({ [A]: () => ++calls === 1 ? m3u8(playlist(100))() : new Response('busy', { status: 503 }), [B]: m3u8(playlist(100)),
      'https://b.test/live/x/100.m4s': m4s })
    const first = await (await p.service.handle(new Request(streamUrl(5, 250, 1, 'o1')))).text()
    const second = await (await p.service.handle(new Request(streamUrl(5, 250, 2, 'o1')))).text()
    expect(p.urls()).toEqual([A, A, B])
    expect(second).toBe(first)
    // The id still reaches the segment through the host that answered.
    expect(new Uint8Array(await (await p.service.handle(media(1))).arrayBuffer())).toEqual(segment)
    p.service.dispose()
  })

  test('the init segment keeps its id for the whole stream; only addresses no longer listed are forgotten', async () => {
    let sequence = 100
    const p = hlsProxy({ [A]: () => m3u8(playlist(sequence))() })
    const map = (text: string) => text.split('\n').find(line => line.startsWith('#EXT-X-MAP'))
    const first = map(await (await p.service.handle(new Request(streamUrl(5, 250, 0, 'o1')))).text())
    // More segments than the proxy remembers (256), as in about five minutes of 1 s segments.
    for (let reload = 1; reload <= 300; reload++) {
      sequence++
      expect(map(await (await p.service.handle(new Request(streamUrl(5, 250, reload, 'o1')))).text())).toBe(first)
    }
    expect((await p.service.handle(media(1))).status).toBe(409) // segment 100 went out of the window long ago
    p.service.dispose()
  })

  test('a player starts at the newest keyframe segment; its reloads keep that floor', async () => {
    const marked = (sequence: number) => ['#EXTM3U', '#EXT-X-START:TIME-OFFSET=0', `#EXT-X-MEDIA-SEQUENCE:${sequence}`, '#EXT-X-TARGETDURATION:1', '#EXT-X-MAP:URI="h1.m4s"',
      ...[0, 1, 2, 3].flatMap(i => [`#EXT-BILI-AUX:x|${(sequence + i) % 4 === 2 ? 'K' : 'N'}|0|0`, '#EXTINF:1.00,', `${sequence + i}.m4s`])].join('\n')
    let sequence = 100
    const p = hlsProxy({ [A]: () => m3u8(marked(sequence))() })
    const first = await (await p.service.handle(new Request(streamUrl(5, 250, 1, 'o1')))).text()
    expect(first.split('\n').slice(0, 3)).toEqual(['#EXTM3U', '#EXT-X-START:TIME-OFFSET=0', '#EXT-X-MEDIA-SEQUENCE:102'])
    expect(first.split('\n').filter(line => line.startsWith('kaleido-stream:'))).toHaveLength(2)
    sequence = 101
    const reload = await (await p.service.handle(new Request(streamUrl(5, 250, 2, 'o1')))).text()
    expect(reload).toContain('#EXT-X-MEDIA-SEQUENCE:102')
    expect(reload).not.toContain('EXT-X-START')
    p.service.dispose()
  })

  test('a media playlist behind a multivariant playlist is rewritten the same way', async () => {
    const p = hlsProxy({ [A]: m3u8('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000\nlow/index.m3u8'),
      'https://a.test/live/x/low/index.m3u8': m3u8(playlist(7)), 'https://a.test/live/x/low/7.m4s': m4s })
    expect(await (await p.service.handle(new Request(streamUrl(5, 250, 1, 'o1')))).text()).toContain('kaleido-stream://live/5/m/0?owner=o1')
    const variant = await p.service.handle(media(0))
    expect(variant.headers.get('content-type')).toBe('application/vnd.apple.mpegurl')
    expect(await variant.text()).toContain('kaleido-stream://live/5/m/2?owner=o1')
    expect(new Uint8Array(await (await p.service.handle(media(2))).arrayBuffer())).toEqual(segment)
    p.service.dispose()
  })

  test('the session ends when another player takes the room, the lease goes or the room stops; it counts toward the limit', async () => {
    let cancelled = 0
    const p = hlsProxy({ [A]: m3u8(playlist(100)), 'https://a.test/live/x/100.m4s': () => endless(() => { cancelled++ }) })
    await (await p.service.handle(new Request(streamUrl(5, 250, 1, 'o1')))).text()
    await (await p.service.handle(new Request(streamUrl(5, 250, 2, 'o2')))).text()
    expect(p.service.streams).toBe(1)
    expect((await p.service.handle(media(1, 'o1'))).status).toBe(409)
    // A segment in flight is cut when the room stops.
    const reader = (await p.service.handle(media(1, 'o2'))).body!.getReader()
    await reader.read()
    p.service.stop(5)
    await Bun.sleep(0)
    expect(cancelled).toBe(1)
    expect(p.service.streams).toBe(0)
    // The limit counts sessions, not requests in flight.
    for (const room of [5, 6, 7]) expect((await p.service.handle(new Request(streamUrl(room, 250, 3, `r${room}`)))).status).toBe(200)
    expect((await p.service.handle(new Request(streamUrl(8, 250, 3, 'r8')))).status).toBe(429)
    p.service.retainOwners(['r6', 'r7'])
    await Bun.sleep(150)
    expect(p.service.streams).toBe(2)
    expect((await p.service.handle(media(0, 'r5'))).status).toBe(409)
    p.service.dispose()
  })

  test('hosts that fail or send something other than a playlist give 502, and the next attempt asks Bilibili again', async () => {
    const p = hlsProxy({ [A]: () => new Response('<html>error</html>', { headers: { 'Content-Type': 'text/html' } }), [B]: () => new Response('denied', { status: 403 }) })
    const res = await p.service.handle(new Request(streamUrl(5, 250, 1, 'o1')))
    expect(res.status).toBe(502)
    expect(await res.text()).toContain('所有线路')
    await p.service.info(5, 250)
    expect(p.lookups()).toBe(2)
    p.service.dispose()
  })

  test('malformed media addresses and ids of another room, owner or none at all are refused', async () => {
    const p = hlsProxy({ [A]: m3u8(playlist(100)) })
    await (await p.service.handle(new Request(streamUrl(5, 250, 1, 'o1')))).text()
    for (const url of ['kaleido-stream://live/5/m/abc?owner=o1', 'kaleido-stream://live/5/x/1?owner=o1', 'kaleido-stream://live/5/m/1/2?owner=o1']) {
      expect((await p.service.handle(new Request(url))).status).toBe(400)
    }
    expect((await p.service.handle(media(99))).status).toBe(409)
    expect((await p.service.handle(media(0, 'o2'))).status).toBe(409)
    expect((await p.service.handle(media(0, 'o1', 6))).status).toBe(409)
    expect(p.urls()).toEqual([A])
    p.service.dispose()
  })
})

describe('an FLV stream that holds no picture (room 24904525, 2026-12-08: 原画 FLV is sound alone, 原画 HLS has the picture)', () => {
  const tag = (type: number, size: number) => { const bytes = new Uint8Array(11 + size + 4); bytes[0] = type; bytes[1] = size >> 16; bytes[2] = (size >> 8) & 255; bytes[3] = size & 255; return bytes }
  const soundOnly = (() => {
    const parts = [new Uint8Array([70, 76, 86, 1, 4, 0, 0, 0, 9, 0, 0, 0, 0]), tag(18, 600), tag(8, 7), ...Array.from({ length: 12 }, () => tag(8, 420))]
    const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0
    for (const part of parts) { all.set(part, at); at += part.length }
    return all
  })()
  const playlist = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-MEDIA-SEQUENCE:7', '#EXT-X-TARGETDURATION:1', '#EXT-X-MAP:URI="h1.m4s"', '#EXTINF:1.00,', '7.m4s'].join('\n')
  /** As that room answers 原画: FLV and HLS fMP4 in H.264, and 原画 in no other codec. */
  const offers = (hls = true) => data([flvStream(codec('avc')), ...(hls ? [hlsStream(codec('avc', { base_url: '/live/abc/index.m3u8' }))] : [])])
  function room(options: { hls?: boolean; body?: () => Uint8Array } = {}) {
    let now = 1_000_000
    const cdns: string[] = []
    const service = new StreamProxy({ userAgent: 'UA', requirePrepared: true, now: () => now,
      playInfo: async (id, qn, decoders) => parsePlayInfo(id, offers(options.hls), decoders, qn),
      fetch: async url => {
        cdns.push(new URL(url).pathname)
        return url.includes('.m3u8') ? new Response(playlist, { headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } }) : new Response((options.body ?? (() => soundOnly))())
      } })
    return { service, cdns, later: (ms: number) => { now += ms } }
  }

  test('parsePlayInfo keeps the HLS streams of the chosen quality next to the FLV one', () => {
    const source = parsePlayInfo(5, data([flvStream(codec('avc'), codec('hevc', { base_url: '/hevc.flv' })),
      hlsStream(codec('avc', { base_url: '/a.m3u8' }), codec('hevc', { base_url: '/h.m3u8', current_qn: 400 }))]), allDecoders)
    expect(source).not.toHaveProperty('format')
    expect(source.segmented).toEqual([{ codec: 'avc', format: 'hls', container: 'fmp4', urls: ['https://cn-a.bilivideo.com/a.m3u8?sig=1', 'https://cn-b.bilivideo.com/a.m3u8?sig=2'] }])
    // Nothing to stand in for an HLS stream, and nothing kept when no HLS is offered.
    expect(parsePlayInfo(5, data([hlsStream(codec('avc', { base_url: '/a.m3u8' }))]))).not.toHaveProperty('segmented')
    expect(parsePlayInfo(5, data([flvStream(codec('avc'))]))).not.toHaveProperty('segmented')
  })

  test('a player that wants the picture is refused once, then given the same quality over HLS', async () => {
    const p = room()
    try {
      expect(await p.service.info(5, 10000, allDecoders, { owner: 'first' })).not.toHaveProperty('format')
      const refused = await p.service.handle(new Request(streamUrl(5, 10000, 1, 'first')))
      expect(refused.status).toBe(415)
      expect(p.service.streams).toBe(0)
      expect(p.service.diagnostics(5)?.events.at(-1)?.kind).toBe('no-picture')
      const info = await p.service.info(5, 10000, allDecoders, { owner: 'second' })
      expect(info).toMatchObject({ format: 'hls', container: 'fmp4', codec: 'avc', qn: 10000 })
      expect(info).not.toHaveProperty('soundOnly')
      expect(info).not.toHaveProperty('segmented')
      const served = await p.service.handle(new Request(streamUrl(5, 10000, 2, 'second')))
      expect(served.status).toBe(200)
      expect(served.headers.get('content-type')).toBe('application/vnd.apple.mpegurl')
      expect(p.cdns).toEqual(['/live/abc.flv', '/live/abc/index.m3u8'])
    } finally { p.service.dispose() }
  })

  test('a header that announces a picture and sends 64 KB of sound without one is treated the same', async () => {
    const parts = [new Uint8Array([70, 76, 86, 1, 5, 0, 0, 0, 9, 0, 0, 0, 0]), tag(18, 600), tag(8, 7), ...Array.from({ length: 160 }, () => tag(8, 420))]
    const claimed = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0
    for (const part of parts) { claimed.set(part, at); at += part.length }
    const p = room({ body: () => claimed })
    try {
      await p.service.info(5, 10000, allDecoders, { owner: 'first' })
      expect((await p.service.handle(new Request(streamUrl(5, 10000, 1, 'first')))).status).toBe(415)
      expect(await p.service.info(5, 10000, allDecoders, { owner: 'second' })).toMatchObject({ format: 'hls', qn: 10000 })
    } finally { p.service.dispose() }
  })

  test('仅听声音 is served the sound-only stream as ever: not looked at, not held back, nothing concluded from it', async () => {
    const p = room()
    try {
      await p.service.info(5, 10000, allDecoders, { owner: 'listener', audioOnly: true })
      const served = await p.service.handle(new Request(streamUrl(5, 10000, 1, 'listener')))
      expect(served.status).toBe(200)
      expect(new Uint8Array(await served.arrayBuffer())).toEqual(soundOnly)
      expect(await p.service.info(5, 10000, allDecoders, { owner: 'viewer' })).not.toHaveProperty('format')
      expect((await p.service.handle(new Request(streamUrl(5, 10000, 2, 'viewer')))).status).toBe(415)
      // Once known, 仅听声音 still gets the FLV while a picture gets HLS.
      expect(await p.service.info(5, 10000, allDecoders, { owner: 'listener-2', audioOnly: true })).not.toHaveProperty('format')
      expect(await p.service.info(5, 10000, allDecoders, { owner: 'viewer-2' })).toMatchObject({ format: 'hls' })
    } finally { p.service.dispose() }
  })

  test('with no HLS at that quality the player is told to play the sound, and is then served it', async () => {
    const p = room({ hls: false })
    try {
      await p.service.info(5, 10000, allDecoders, { owner: 'first' })
      expect((await p.service.handle(new Request(streamUrl(5, 10000, 1, 'first')))).status).toBe(415)
      const info = await p.service.info(5, 10000, allDecoders, { owner: 'second' })
      expect(info).toMatchObject({ soundOnly: true, codec: 'avc' })
      expect(info).not.toHaveProperty('format')
      const served = await p.service.handle(new Request(streamUrl(5, 10000, 2, 'second')))
      expect(served.status).toBe(200)
      expect(new Uint8Array(await served.arrayBuffer())).toEqual(soundOnly)
    } finally { p.service.dispose() }
  })

  test('it is tried again after ten minutes, when the room is refreshed, and never for a stream with a picture', async () => {
    let body = soundOnly
    const p = room({ body: () => body })
    try {
      await p.service.info(5, 10000, allDecoders, { owner: 'a' })
      expect((await p.service.handle(new Request(streamUrl(5, 10000, 1, 'a')))).status).toBe(415)
      p.later(9 * 60_000)
      expect(await p.service.info(5, 10000, allDecoders, { owner: 'b' })).toMatchObject({ format: 'hls' })
      p.later(2 * 60_000)
      // The sender has put the picture back meanwhile.
      body = flv
      expect(await p.service.info(5, 10000, allDecoders, { owner: 'c' })).not.toHaveProperty('format')
      const served = await p.service.handle(new Request(streamUrl(5, 10000, 2, 'c')))
      expect(served.status).toBe(200)
      await served.arrayBuffer()
      expect(await p.service.info(5, 10000, allDecoders, { owner: 'd' })).not.toHaveProperty('format')
      // Found again, then the room is refreshed: what was known about it goes with the rest.
      body = soundOnly
      expect((await p.service.handle(new Request(streamUrl(5, 10000, 3, 'd')))).status).toBe(415)
      p.service.stop(5)
      expect(await p.service.info(5, 10000, allDecoders, { owner: 'e' })).not.toHaveProperty('format')
    } finally { p.service.dispose() }
  })

  test('a codec picked by hand is kept: its own HLS stream stands in, never another codec', async () => {
    const service = new StreamProxy({ userAgent: 'UA', requirePrepared: true,
      playInfo: async (id, qn, decoders) => parsePlayInfo(id, data([flvStream(codec('avc'), codec('hevc', { base_url: '/hevc.flv' })), hlsStream(codec('avc', { base_url: '/a.m3u8' }))]), decoders, qn),
      fetch: async () => new Response(soundOnly) })
    try {
      await service.info(5, 10000, allDecoders, { owner: 'a', codec: 'hevc' })
      expect((await service.handle(new Request(streamUrl(5, 10000, 1, 'a')))).status).toBe(415)
      // No H.265 over HLS here: the sound of the H.265 stream, not the H.264 picture nobody asked for.
      expect(await service.info(5, 10000, allDecoders, { owner: 'b', codec: 'hevc' })).toMatchObject({ codec: 'hevc', soundOnly: true })
      // What was found about H.265 says nothing about the H.264 stream.
      expect(await service.info(5, 10000, allDecoders, { owner: 'c' })).not.toHaveProperty('soundOnly')
    } finally { service.dispose() }
  })
})
