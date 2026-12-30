import { describe, expect, spyOn, test } from 'bun:test'

test('overlapping playlists retain their discontinuity timeline after trimming', () => {
  for (const cuts of [0, 1]) {
    const header = (seq: number, base: number) => `#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:${seq}\n#EXT-X-DISCONTINUITY-SEQUENCE:${base}\n`
    const older = header(3, 7) + (cuts ? '#EXT-X-DISCONTINUITY\n' : '') + 'a.ts\nb.ts\nc.ts'
    const newer = header(4, 7 + cuts) + 'b.ts\nc.ts'
    expect(rewritePlaylist(older, x => x, { floor: 4 }).text).toBe(rewritePlaylist(newer, x => x).text)
  }
})
import { EmptyLiveStreamError, NoStreamAddressError, StreamOfflineError, StreamUnplayableError, UnsupportedStreamError, getPlayInfo, parsePlayInfo, type StreamSource } from '../src/main/bili/stream'
import type { biliData } from '../src/main/bili/http'
import { rewritePlaylist } from '../src/main/hls-playlist'
import { MAX_STREAMS, StreamProxy } from '../src/main/stream-proxy'
import { EXPIRED_STREAM_STATUS, streamUrl, type VideoDecoders } from '../src/shared/player'
import type { StreamAttemptOptions, StreamCodec } from '../src/shared/player'
import { LiveTap, TAP_FRESH_MS } from '../src/main/live-tap'
import { Broadcast, TAG_AUDIO, TAG_VIDEO, concat, flvHeaderBytes, readFrames, type Connection } from './support/flv-broadcast'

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
    // A stated 0 is told apart by its type (a recording takes it as the room's answer); a reply without the field is not.
    expect(() => parsePlayInfo(5, { live_status: 0, playurl_info: null })).toThrow(StreamOfflineError)
    expect(() => parsePlayInfo(5, data([], 0))).toThrow(StreamOfflineError)
    const thrown = (read: () => unknown): unknown => { try { read() } catch (error) { return error } }
    for (const reply of [{ playurl_info: null }, data([], 2)]) {
      expect(thrown(() => parsePlayInfo(5, reply))).toBeInstanceOf(Error)
      expect(thrown(() => parsePlayInfo(5, reply))).not.toBeInstanceOf(StreamOfflineError)
    }
    expect(() => parsePlayInfo(5, data([{ protocol_name: 'http_hls', format: [{ format_name: 'ts', codec: [codec('hevc')] }] }]), allDecoders))
      .toThrow('暂不支持该直播间的流格式（HLS/ts/H.265）')
    expect(() => parsePlayInfo(5, data([flvStream(codec('avc', { url_info: [] }))])))
      .toThrow('没有可用的直播流地址')
    // Whether the player retries goes by the kind, not the words (2026-12-17; it matched 「未开播|不支持」 before).
    const reason = (read: () => unknown): unknown => { const error = thrown(read); return error instanceof StreamUnplayableError ? error.reason : 'retried' }
    expect(reason(() => parsePlayInfo(5, { live_status: 0, playurl_info: null }))).toBe('offline')
    expect(reason(() => parsePlayInfo(5, { playurl_info: null }))).toBe('offline')
    expect(reason(() => parsePlayInfo(5, data([flvStream(codec('hevc'))])))).toBe('unsupported')
    expect(reason(() => parsePlayInfo(5, data([{}])))).toBe('unsupported')
    expect(reason(() => parsePlayInfo(5, data([flvStream(codec('avc', { url_info: [] }))])))).toBe('retried')
    // Nothing that can be taken, told apart by its type (a recording gives up instead of asking all broadcast long); a
    // broadcast that is not there yet, or a refusal, is not that. No address is retried by the player but counted there.
    expect(() => parsePlayInfo(5, data([{ protocol_name: 'http_hls', format: [{ format_name: 'ts', codec: [codec('hevc')] }] }]), allDecoders)).toThrow(UnsupportedStreamError)
    expect(() => parsePlayInfo(5, data([flvStream(codec('avc', { url_info: [] }))]))).toThrow(NoStreamAddressError)
    expect(() => parsePlayInfo(5, data([flvStream(codec('hevc'))]))).toThrow(UnsupportedStreamError)
    for (const reply of [{ live_status: 1, playurl_info: null }, { ...data([]), is_locked: true }, data([], 0)]) {
      expect(thrown(() => parsePlayInfo(5, reply))).not.toBeInstanceOf(UnsupportedStreamError)
      expect(thrown(() => parsePlayInfo(5, reply))).not.toBeInstanceOf(NoStreamAddressError)
    }
  })
})

test('info hands back a room with nothing to play as a stop the player does not retry; any other failure stays an error', async () => {
  let reply: unknown = data([flvStream(codec('hevc'))])
  const proxy = new StreamProxy({ userAgent: 'test', requirePrepared: true, fetch,
    playInfo: (id, qn, decoders) => getPlayInfo(id, qn, (async () => reply) as typeof biliData, decoders) })
  const info = () => proxy.info(5, 10000, { hevc: false, av1: false }, { owner: 'player' })
  try {
    expect(await info()).toEqual({ stop: 'unsupported', message: '直播间仅提供 H.265 画面，当前显卡不支持解码' })
    reply = { ...data([]), encrypted: true }
    expect(await info()).toEqual({ stop: 'restricted', message: '直播间已加密' })
    reply = { live_status: 0, playurl_info: null }
    expect(await info()).toEqual({ stop: 'offline', message: '主播未开播' })
    expect(proxy.diagnostics(5)?.events.map(event => event.kind)).toEqual(['selecting', 'unavailable', 'selecting', 'unavailable', 'selecting', 'unavailable'])
    reply = { ...data([]), is_hidden: true }
    await expect(info()).rejects.toThrow('没有取到直播流')
  } finally { proxy.dispose() }
})

test('only an unrestricted live room with a missing or empty list gets the short wait', () => {
  for (const playurl_info of [null, undefined, {}, { playurl: null }, { playurl: {} }, { playurl: { stream: [] } }]) {
    expect(() => parsePlayInfo(5, { live_status: 1, playurl_info })).toThrow(EmptyLiveStreamError)
  }
  for (const flags of [{ is_hidden: true }, { risk_with_delay: 1 }]) {
    expect(() => parsePlayInfo(5, { ...data([]), ...flags })).toThrow('没有取到直播流')
    expect(() => parsePlayInfo(5, { ...data([]), ...flags })).not.toThrow(StreamUnplayableError)
  }
  // A room with a password or closed by the site: said, and not retried (2026-12-17; before, 「请稍后重试」 and retried).
  for (const [flags, message] of [[{ encrypted: true }, '直播间已加密'], [{ is_locked: true }, '直播间已锁定']] as const) {
    const error = (() => { try { parsePlayInfo(5, { ...data([]), ...flags }) } catch (caught) { return caught } })()
    expect(error).toBeInstanceOf(StreamUnplayableError)
    expect(error).toMatchObject({ reason: 'restricted', message })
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
  test('only a whole set of expired, explicitly refused FLV addresses reports expiry', async () => {
    const address = 'https://a/stream?expires=999'
    const open = async (second: string, status = 403) => {
      let reads = 0
      const service = new StreamProxy({ userAgent: 'UA', now: () => 1000000,
        playInfo: async () => ({ roomId: 5, liveStatus: 1, qn: 1, codec: 'avc', qualities: [],
          urls: ++reads === 1 ? [address, second] : ['https://fresh/stream'] }),
        fetch: async url => url.includes('fresh') || url === second && status === 200
          ? new Response(flv) : new Response(null, { status: url === address ? 403 : status }) })
      try {
        const response = await service.handle(new Request(streamUrl(5, 1, 1)))
        await response.arrayBuffer()
        expect(reads).toBe(1)
        if (response.status === EXPIRED_STREAM_STATUS) {
          const again = await service.handle(new Request(streamUrl(5, 1, 2)))
          expect(again.status).toBe(200)
          await again.arrayBuffer()
          expect(reads).toBe(2)
        }
        return response.status
      } finally { service.dispose() }
    }
    const other = 'https://b/stream?expires=1000'
    expect(await open(other)).toBe(EXPIRED_STREAM_STATUS)
    for (const seconds of ['1001', '0', '-1', '1.5', '1000&expires=1000', '9e2', '', 'NaN']) {
      expect(await open('https://b/stream?expires=' + seconds), seconds).toBe(502)
    }
    expect(await open('https://b/stream')).toBe(502)
    for (const status of [401, 404, 410, 429, 500]) expect(await open(other, status)).toBe(502)
    expect(await open(other, 200)).toBe(200)
  })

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

  test('the short info cache gives up an expired set, sharing the fresh lookup without discarding a usable alternative', async () => {
    for (const [extra, reads] of [['?expires=1002', 2], ['?expires=1005', 1], ['?expires=invalid', 1], ['', 1]] as const) {
      let clock = 1000000, calls = 0
      const service = new StreamProxy({ userAgent: 'UA', now: () => clock, fetch: async () => new Response(flv),
        playInfo: async () => {
          calls++
          return { roomId: 5, liveStatus: 1, qn: 1, qualities: [],
            urls: ['https://a/live?expires=1001', 'https://b/live' + extra] }
        } })
      try {
        await service.info(5, 1)
        clock += 1500
        await service.info(5, 1)
        expect(calls).toBe(1)
        clock += 500
        await Promise.all([service.info(5, 1), service.info(5, 1)])
        expect(calls, extra).toBe(reads)
      } finally { service.dispose() }
    }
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

  test('hosts that fail or send something other than a playlist give 502 after one new address, and the next attempt asks Bilibili again', async () => {
    const p = hlsProxy({ [A]: () => new Response('<html>error</html>', { headers: { 'Content-Type': 'text/html' } }), [B]: () => new Response('denied', { status: 403 }) })
    const res = await p.service.handle(new Request(streamUrl(5, 250, 1, 'o1')))
    expect(res.status).toBe(502)
    expect(await res.text()).toContain('所有线路')
    // The session asked for a new address once (the same here) before giving up.
    expect(p.urls()).toEqual([A, B, A, B])
    expect(p.lookups()).toBe(2)
    await p.service.info(5, 250)
    expect(p.lookups()).toBe(3)
    p.service.dispose()
  })

  test('a signed address that runs out during the session is looked up again within it: the ids stay, hls.js sees no failure', async () => {
    let now = 0, lookups = 0, refusedUpTo = 0
    const addresses = (lookup: number) => [`https://a.test/live/x/index.m3u8?sig=${lookup}`, `https://b.test/live/x/index.m3u8?sig=${lookup}`]
    const fetched: string[] = []
    const service = new StreamProxy({ userAgent: 'UA', staggerMs: 200, now: () => now,
      playInfo: async (roomId, qn) => { lookups++; return { roomId, qn, liveStatus: 1, qualities: [], urls: addresses(lookups), format: 'hls', container: 'fmp4', codec: 'avc' } },
      fetch: async url => {
        const address = new URL(url)
        fetched.push(`${address.hostname}${address.search}`)
        if (!address.pathname.endsWith('.m3u8')) return m4s()
        return Number(address.searchParams.get('sig')) <= refusedUpTo ? new Response('expired', { status: 403 }) : m3u8(playlist(100))()
      } })
    const reload = (nonce: number) => service.handle(new Request(streamUrl(5, 250, nonce, 'o1')))
    try {
      const first = await (await reload(1)).text()
      // The signature runs out: both hosts refuse, a new address is looked up, and the same reload is answered from it.
      refusedUpTo = 1
      now = 5000
      const second = await reload(2)
      expect(second.status).toBe(200)
      expect(await second.text()).toBe(first)
      expect(lookups).toBe(2)
      expect(fetched).toEqual(['a.test?sig=1', 'a.test?sig=1', 'b.test?sig=1', 'a.test?sig=2'])
      expect(service.diagnostics(5)).toBeUndefined() // no owner went through info: nothing recorded, nothing failed
      expect((await service.handle(media(1))).status).toBe(200)
      // Hosts that stay down: at most one new address every 30 s, then 502 as before (hls.js and the player retry).
      refusedUpTo = 99
      now = 34_999
      expect((await reload(3)).status).toBe(502)
      expect(lookups).toBe(2)
      now = 35_000
      expect((await reload(4)).status).toBe(502)
      expect(lookups).toBe(3)
      expect(service.streams).toBe(1)
    } finally { service.dispose() }
  })

  test('a session stopped while its new address is looked up gives up without starting anything', async () => {
    let lookups = 0, open!: () => void
    const held = new Promise<void>(resolve => { open = resolve })
    const fetched: string[] = []
    const service = new StreamProxy({ userAgent: 'UA', staggerMs: 200,
      playInfo: async (roomId, qn) => { if (++lookups > 1) await held; return { roomId, qn, liveStatus: 1, qualities: [], urls: [`https://a.test/live/x/index.m3u8?sig=${lookups}`], format: 'hls', container: 'fmp4', codec: 'avc' } },
      fetch: async url => { fetched.push(url); return fetched.length === 1 ? m3u8(playlist(100))() : new Response('expired', { status: 403 }) } })
    try {
      await (await service.handle(new Request(streamUrl(5, 250, 1, 'o1')))).text()
      const pending = service.handle(new Request(streamUrl(5, 250, 2, 'o1')))
      await Bun.sleep(5)
      expect(lookups).toBe(2)
      service.stop(5)
      open()
      expect((await pending).status).toBe(502)
      expect(fetched).toHaveLength(2)
      expect(service.streams).toBe(0)
    } finally { service.dispose() }
  })

  // A new address for a session, by what it was started with (review of 2026-12-17).
  function refreshing(answer: (lookup: number) => Partial<StreamSource>) {
    let lookups = 0, refusedUpTo = 0
    const fetched: string[] = []
    const service = new StreamProxy({ userAgent: 'UA', staggerMs: 200,
      playInfo: async (roomId, qn) => { lookups++; return { roomId, qn, liveStatus: 1, qualities: [], format: 'hls', container: 'fmp4', codec: 'avc', urls: [], ...answer(lookups) } as StreamSource },
      fetch: async url => {
        const address = new URL(url)
        fetched.push(`${address.hostname}${address.pathname.includes('/hevc/') ? '/hevc' : ''}${address.search}`)
        return Number(address.searchParams.get('sig')) <= refusedUpTo ? new Response('expired', { status: 403 }) : m3u8(playlist(100))()
      } })
    return { service, fetched, lookups: () => lookups, refuse: (sig: number) => { refusedUpTo = sig } }
  }
  const signed = (lookup: number, path = 'x') => ['a', 'b'].map(host => `https://${host}.test/live/${path}/index.m3u8?sig=${lookup}`)

  test('a new address of another quality is another rendition: the session gives up (502) instead of swapping it in', async () => {
    const r = refreshing(lookup => ({ urls: signed(lookup), ...(lookup > 1 ? { qn: 150 } : {}) }))
    try {
      await (await r.service.handle(new Request(streamUrl(5, 250, 1, 'o1')))).text()
      r.refuse(1)
      expect((await r.service.handle(new Request(streamUrl(5, 250, 2, 'o1')))).status).toBe(502)
      expect(r.lookups()).toBe(2)
      expect(r.fetched).toEqual(['a.test?sig=1', 'a.test?sig=1', 'b.test?sig=1'])
    } finally { r.service.dispose() }
  })

  test('a codec picked by hand is found again among the new address\'s alternatives', async () => {
    const r = refreshing(lookup => ({ urls: signed(lookup), alternatives: [
      { codec: 'avc', format: 'hls', container: 'fmp4', urls: signed(lookup) },
      { codec: 'hevc', format: 'hls', container: 'fmp4', urls: signed(lookup, 'hevc') }] }))
    try {
      expect(await r.service.info(5, 250, undefined, { owner: 'o1', codec: 'hevc' })).toMatchObject({ codec: 'hevc' })
      const first = await (await r.service.handle(new Request(streamUrl(5, 250, 1, 'o1')))).text()
      r.refuse(1)
      const second = await r.service.handle(new Request(streamUrl(5, 250, 2, 'o1')))
      expect(second.status).toBe(200)
      expect(await second.text()).toBe(first)
      expect(r.fetched).toEqual(['a.test/hevc?sig=1', 'a.test/hevc?sig=1', 'b.test/hevc?sig=1', 'a.test/hevc?sig=2'])
    } finally { r.service.dispose() }
  })

  test('before its first playlist, a session started by 换线路 keeps off that host in the new address too', async () => {
    const r = refreshing(lookup => ({ urls: signed(lookup) }))
    try {
      await r.service.info(5, 250, undefined, { owner: 'o1', avoidHost: 'a.test' })
      r.refuse(1)
      const res = await r.service.handle(new Request(streamUrl(5, 250, 1, 'o1')))
      expect(res.status).toBe(200)
      expect(r.fetched).toEqual(['b.test?sig=1', 'a.test?sig=1', 'b.test?sig=2'])
    } finally { r.service.dispose() }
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

describe('a live start while the room is recorded (回到最新: live-tap.ts, live-stitch.ts)', () => {
  const A = 'cn-a.bilivideo.com', B = 'cn-b.bilivideo.com'
  /** Each lookup signs the addresses anew, so a test can tell which lookup an address came from. */
  const hosts = (lookup: number) => [A, B].map(host => ({ host: `https://${host}`, extra: `?lookup=${lookup}` }))
  /** A room at the quality asked for: H.264 and H.265 FLV on both hosts, the recording's host (B) listed second. */
  const flvOffer = (roomId: number, qn: number, lookup: number) => ({ ...data([flvStream(codec('avc', { current_qn: qn, url_info: hosts(lookup) }),
    codec('hevc', { base_url: '/hevc.flv', current_qn: qn, url_info: hosts(lookup) }))]), room_id: roomId })
  const playlist = ['#EXTM3U', '#EXT-X-TARGETDURATION:1', '#EXT-X-MEDIA-SEQUENCE:7', '#EXTINF:1.00,', '7.m4s'].join('\n')

  /**
   * Lets every read, fetch and flush that can go on do so. They are promise jobs, so no timer is waited for (a timer turn
   * is a clock tick, some 16 ms, on Windows); the longest chain here is about 15 jobs deep.
   */
  const settle = async (): Promise<void> => { for (let turn = 0; turn < 100; turn++) await Promise.resolve() }
  /** Whether a promise has settled once nothing is left to run but timers. */
  async function answered(promise: Promise<unknown>): Promise<boolean> {
    let done = false
    void promise.then(() => { done = true }, () => { done = true })
    await settle()
    return done
  }
  const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i)
  /** Pictures or sound frames, configurations left out. */
  const frames = (bytes: Uint8Array, type: number) => readFrames(bytes).tags.filter(tag => tag.type === type && !tag.config)
  /** A host that never answers, until its request is given up. */
  const silent = (_url: string, signal: AbortSignal): Promise<Response> => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
  })

  /** Reads a response as the player does, keeping each chunk and how it ended. */
  function collect(body: ReadableStream<Uint8Array>) {
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    let end: 'open' | 'closed' | 'failed' = 'open'
    void (async () => {
      try {
        for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value)
        end = 'closed'
      } catch { end = 'failed' }
    })()
    return { chunks, bytes: () => concat(chunks), end: () => end, cancel: () => reader.cancel() }
  }
  type Collected = ReturnType<typeof collect>

  /** A host's answer whose bytes come when the test sends them. */
  function upstream(connection: Connection) {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({ start: c => { controller = c }, cancel: () => { cancelled = true } })
    return { answer: () => new Response(body), send: (ms: number) => controller.enqueue(connection.upTo(ms)), close: () => controller.close(), cancelled: () => cancelled }
  }

  /**
   * Room 5 while it is recorded at 原画 H.264 over host B: the recorder's connection is 12 s in, read a tenth of a second
   * at a time as the clock goes on. Room 6 is not recorded. Set up as in production (requirePrepared, canPlay), with the
   * clock injected. A host answers as `route` says, or never; the stagger is long, so the next host is asked only when
   * one fails.
   */
  function recordedRoom(options: { limit?: number; codec?: StreamCodec; source?: (roomId: number, qn: number, decoders: VideoDecoders, lookup: number) => StreamSource } = {}) {
    let now = 1_000_000, lookups = 0, recordedTo = 0
    let gate: Promise<void> | undefined
    const broadcast = new Broadcast()
    const recording = broadcast.connection(0)
    const tap = new LiveTap(5, 10000, options.codec ?? 'avc', () => now)
    tap.host = B
    let offered: LiveTap | undefined = tap
    const calls: { host: string; url: string; signal: AbortSignal }[] = []
    const routes = new Map<string, (url: string, signal: AbortSignal) => Response | Promise<Response>>()
    const owners = new Map([[5, 'viewer'], [6, 'other']])
    const service = new StreamProxy({ userAgent: 'UA', requirePrepared: true, now: () => now, staggerMs: 10_000,
      canPlay: (id, owner) => owners.get(id) === owner, maxStreams: () => options.limit ?? MAX_STREAMS, liveTap: id => id === 5 ? offered : undefined,
      playInfo: async (id, qn, decoders) => {
        const lookup = ++lookups
        await gate
        return options.source?.(id, qn, decoders, lookup) ?? parsePlayInfo(id, flvOffer(id, qn, lookup), decoders, qn)
      },
      fetch: async (url, init) => {
        const host = new URL(url).hostname
        calls.push({ host, url, signal: init.signal! })
        return (routes.get(host) ?? silent)(url, init.signal!)
      } })
    const room = {
      service, broadcast, tap, owners, calls,
      /** The recorder's connection on to broadcast time `ms`. */
      record(ms: number): void {
        while (recordedTo < ms) {
          const to = Math.min(recordedTo + 100, ms)
          now += to - recordedTo
          recordedTo = to
          tap.push(recording.upTo(to))
        }
      },
      later(ms: number): void { now += ms },
      now: () => now,
      /** What the proxy is given for room 5 in place of the recorder's tap. */
      offer(other: LiveTap | undefined): void { offered = other },
      route(host: string, answer: (url: string, signal: AbortSignal) => Response | Promise<Response>): void { routes.set(host, answer) },
      /** The hosts asked, in order, each with the lookup its address came from. */
      asked: () => calls.map(call => `${call.host}#${new URL(call.url).searchParams.get('lookup')}`),
      lookups: () => lookups,
      /** Lookups wait from now until the returned function is called. */
      holdLookups(): () => void {
        let open!: () => void
        gate = new Promise<void>(resolve => { open = resolve })
        return () => { gate = undefined; open() }
      },
      events: () => service.diagnostics(5)?.events.map(event => event.kind),
      /** What a host sends a connection of the player's own: 8 s of backlog from a keyframe, then it ends. */
      cdn: () => broadcast.connection(recordedTo, { backlogMs: 8000 }).upTo(recordedTo),
    }
    room.record(12_000)
    return room
  }
  type Room = ReturnType<typeof recordedRoom>
  const start = (room: Room, owner = 'viewer', nonce = 1, init?: RequestInit) => room.service.handle(new Request(streamUrl(5, 10000, nonce, owner), init))
  /** A start served as before this feature: a connection of its own on the first host, the recording left alone. */
  async function servedOwn(room: Room, res: Response, cdn: Uint8Array, { tap = room.tap, events = ['selecting', 'connected'] }: { tap?: LiveTap; events?: string[] } = {}): Promise<void> {
    // Looked at before the body is read: a response from the recording never ends.
    expect(room.events()).toEqual(events)
    expect(tap.held.listeners).toBe(0)
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(cdn)
  }

  test('answers at once from the recording, asks for its own connection behind it on the recording\'s host first, and goes over to that at a keyframe both have', async () => {
    const room = recordedRoom()
    const own = upstream(room.broadcast.connection(12_000, { backlogMs: 8000 }))
    let refuse!: () => void
    room.route(B, (_url, signal) => new Promise((resolve, reject) => {
      refuse = () => resolve(new Response('busy', { status: 503 }))
      signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
    }))
    room.route(A, () => own.answer())
    try {
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      const pending = start(room)
      // No CDN host has answered yet.
      expect(await answered(pending)).toBe(true)
      const res = await pending
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('video/x-flv')
      // Asked once, the recording's host first though the address lists it second.
      expect(room.asked()).toEqual([`${B}#1`])
      const out = collect(res.body!)
      await settle()
      // The start comes as one chunk: the header, the description and configurations at the keyframe's time, then the
      // newest keyframe at least TAP_LEAD_MS behind the newest picture (12 s in: the one at 10 s, picture 250) and on.
      expect(out.chunks).toHaveLength(1)
      const { flags, tags, rest } = readFrames(out.chunks[0])
      expect([flags, rest]).toEqual([5, 0])
      const [script, video, audio, key] = tags
      expect([script.script, video.type === TAG_VIDEO && video.config, audio.type === TAG_AUDIO && audio.config, key.key, key.index]).toEqual([true, true, true, true, 250])
      expect([script.ts, video.ts, audio.ts]).toEqual([key.ts, key.ts, key.ts])
      expect(frames(out.chunks[0], TAG_VIDEO).map(tag => tag.index)).toEqual(range(250, 300))
      expect(room.events()).toEqual(['selecting', 'from-recording'])
      expect(room.service.diagnostics(5)?.host).toBe(B)

      // The recording's host refuses; the other brings 8 s of backlog, then a little more than the recording has.
      refuse()
      await settle()
      expect(room.asked()).toEqual([`${B}#1`, `${A}#1`])
      own.send(12_000); await settle()
      own.send(14_100); await settle()
      expect(room.events()).toEqual(['selecting', 'from-recording'])
      // At the recording's next keyframe, which its own connection has brought too, the player goes over to that.
      room.record(14_000); await settle()
      expect(room.events()).toEqual(['selecting', 'from-recording', 'connected', 'own-connection'])
      expect(room.service.diagnostics(5)?.host).toBe(A)
      expect(room.tap.held.listeners).toBe(0)
      // From then on only its own connection is read: every picture and sound frame once, on the clock it started with.
      own.send(16_000); room.record(16_000); await settle()
      const pictures = frames(out.bytes(), TAG_VIDEO)
      expect(pictures.map(tag => tag.index)).toEqual(range(250, 400))
      expect(pictures.map(tag => tag.ts)).toEqual(range(250, 400).map(index => index * 40 + 2))
      expect(frames(out.bytes(), TAG_AUDIO).map(tag => tag.index)).toEqual(range(435, 695))
      expect(out.end()).toBe('open')
    } finally { room.service.dispose() }
  })

  test('its own connection on the recording\'s host: the line shown stays, and is the one 换线路 keeps off', async () => {
    const room = recordedRoom()
    const own = upstream(room.broadcast.connection(12_000, { backlogMs: 8000 }))
    room.route(B, () => own.answer())
    try {
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      const out = collect((await start(room)).body!)
      own.send(14_100); await settle()
      room.record(14_000); await settle()
      expect(room.asked()).toEqual([`${B}#1`])
      expect(room.events()).toEqual(['selecting', 'from-recording', 'own-connection'])
      room.service.signal(5, 'viewer', 'first-frame')
      expect(room.service.diagnostics(5)).toMatchObject({ host: B, canSwitchLine: true, firstFrame: true })
      expect(room.service.switchHost(5, 'viewer')).toBe(B)
      expect(frames(out.bytes(), TAG_VIDEO).map(tag => tag.index)).toEqual(range(250, 352))
    } finally { room.service.dispose() }
  })

  test('换线路 while the picture still comes over the recording\'s connection keeps off the recording\'s host', async () => {
    const room = recordedRoom()
    try {
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      const out = collect((await start(room)).body!)
      await settle()
      room.service.signal(5, 'viewer', 'first-frame')
      // The menu offers another line and shows the recording's host as the one in use...
      expect(room.service.diagnostics(5)).toMatchObject({ host: B, canSwitchLine: true, firstFrame: true })
      // ...so that is the host the next start is to keep off.
      expect(room.service.switchHost(5, 'viewer')).toBe(B)
      room.owners.set(5, 'switched')
      const cdn = room.cdn()
      room.route(A, () => new Response(cdn))
      await room.service.info(5, 10000, allDecoders, { owner: 'switched', avoidHost: B })
      expect(new Uint8Array(await (await start(room, 'switched', 2)).arrayBuffer())).toEqual(cdn)
      expect(room.service.diagnostics(5)).toMatchObject({ host: A, lineChanged: true })
      expect(out.end()).not.toBe('open')
    } finally { room.service.dispose() }
  })

  test('another quality or another codec than the recording\'s starts over a connection of its own', async () => {
    for (const [qn, codec, path] of [[400, 'auto', '/live/abc.flv'], [10000, 'hevc', '/hevc.flv']] as const) {
      const room = recordedRoom()
      const cdn = room.cdn()
      room.route(A, () => new Response(cdn))
      try {
        await room.service.info(5, qn, allDecoders, { owner: 'viewer', codec })
        await servedOwn(room, await room.service.handle(new Request(streamUrl(5, qn, 1, 'viewer'))), cdn)
        expect(room.calls.map(call => call.host + new URL(call.url).pathname)).toEqual([A + path])
      } finally { room.service.dispose() }
    }
  })

  test('a recording with nothing to start from is passed over: ended, before its first keyframe, or silent for TAP_FRESH_MS', async () => {
    const cases: ((room: Room) => LiveTap)[] = [
      room => { room.tap.end(); return room.tap },
      room => {
        // Its header, description and configurations have come, and no picture yet.
        const opening = new LiveTap(5, 10000, 'avc', room.now)
        opening.push(room.broadcast.connection(12_000).upTo(11_999))
        room.offer(opening)
        return opening
      },
      room => { room.later(TAP_FRESH_MS); return room.tap },
    ]
    for (const prepare of cases) {
      const room = recordedRoom()
      const cdn = room.cdn()
      room.route(A, () => new Response(cdn))
      try {
        const tap = prepare(room)
        await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
        await servedOwn(room, await start(room), cdn, { tap })
      } finally { room.service.dispose() }
    }
  })

  test('a recording counts as stalled once nothing has come over it for TAP_FRESH_MS', async () => {
    const room = recordedRoom()
    const cdn = room.cdn()
    room.route(A, () => new Response(cdn))
    try {
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      room.later(TAP_FRESH_MS - 1)
      const first = collect((await start(room)).body!)
      expect(room.events()).toEqual(['selecting', 'from-recording'])
      room.later(1)
      await servedOwn(room, await start(room, 'viewer', 2), cdn, { events: ['selecting', 'from-recording', 'connected'] })
      expect(first.end()).not.toBe('open')
    } finally { room.service.dispose() }
  })

  test('换线路: a start asked to keep off a host opens a connection of its own, whichever host it keeps off', async () => {
    for (const [avoid, other] of [[B, A], [A, B]]) {
      const room = recordedRoom()
      const cdn = room.cdn()
      for (const host of [A, B]) room.route(host, () => new Response(cdn))
      try {
        await room.service.info(5, 10000, allDecoders, { owner: 'viewer', avoidHost: avoid })
        await servedOwn(room, await start(room), cdn)
        expect(room.calls.map(call => call.host)).toEqual([other])
      } finally { room.service.dispose() }
    }
  })

  test('a player that wants the picture is not started from a recording of sound alone', async () => {
    const room = recordedRoom()
    const b = room.broadcast
    // As room 24904525's 原画 FLV (2026-12-08): flags 4, and not one video tag.
    const sound = new LiveTap(5, 10000, 'avc', room.now)
    sound.push(concat([flvHeaderBytes(4), b.script(0), b.audioConfig(0),
      ...b.frames(0, 12_000).filter(frame => frame.kind === 'audio').map(frame => b.tag(frame, frame.ms + 2))]))
    room.offer(sound)
    const cdn = room.cdn()
    room.route(A, () => new Response(cdn))
    try {
      expect([sound.flags, sound.picture]).toEqual([4, false])
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      await servedOwn(room, await start(room), cdn, { tap: sound })
    } finally { room.service.dispose() }
  })

  test('HLS and round-play MP4 are served as ever', async () => {
    const hls = recordedRoom({ source: (id, qn, decoders, lookup) =>
      parsePlayInfo(id, data([hlsStream(codec('avc', { base_url: '/live/x/index.m3u8', current_qn: qn, url_info: hosts(lookup) }))]), decoders, qn) })
    hls.route(A, () => new Response(playlist, { headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } }))
    try {
      // The same quality and codec as the recording: only the format keeps it off.
      expect(await hls.service.info(5, 10000, allDecoders, { owner: 'viewer' })).toMatchObject({ format: 'hls', codec: 'avc', qn: 10000 })
      const res = await start(hls)
      expect(res.headers.get('content-type')).toBe('application/vnd.apple.mpegurl')
      expect(hls.events()).toEqual(['selecting', 'connected'])
      expect(hls.tap.held.listeners).toBe(0)
      expect(await res.text()).toContain('kaleido-stream://live/5/m/0?owner=viewer')
    } finally { hls.service.dispose() }

    const round = recordedRoom({ source: id => ({ roomId: id, liveStatus: 2, format: 'mp4', qn: 10000, qualities: [], urls: [`https://${A}/round.mp4`],
      round: { position: 0, syncedAt: 0, duration: 60 } }) })
    const mp4 = new Uint8Array([0, 0, 0, 8, 109, 100, 97, 116])
    round.route(A, () => new Response(mp4, { headers: { 'Content-Type': 'video/mp4' } }))
    try {
      expect(await round.service.info(5, 10000, allDecoders, { owner: 'viewer' })).toMatchObject({ format: 'mp4' })
      const res = await start(round)
      expect(res.headers.get('content-type')).toBe('video/mp4')
      await servedOwn(round, res, mp4)
    } finally { round.service.dispose() }
  })

  test('info answers at once from an address older than the cache keeps while the recording can start the picture, and looks a new one up behind it', async () => {
    const room = recordedRoom()
    try {
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      room.later(60_001)
      room.record(12_200)
      const release = room.holdLookups()
      const info = room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      expect(await answered(info)).toBe(true)
      expect(await info).toMatchObject({ qn: 10000, codec: 'avc' })
      expect(room.lookups()).toBe(2)
      // Asked again while that lookup is out: it is the one, not a second.
      expect(await answered(room.service.info(5, 10000, allDecoders, { owner: 'viewer' }))).toBe(true)
      expect(room.lookups()).toBe(2)
      release(); await settle()
      // The picture starts from the recording; its own connection goes to the address looked up behind it.
      const out = collect((await start(room)).body!)
      await settle()
      expect(room.events()?.at(-1)).toBe('from-recording')
      expect(room.asked()).toEqual([`${B}#2`])
      expect(out.end()).toBe('open')
    } finally { room.service.dispose() }
  })

  test('with no recording to start from, a codec picked by hand or 换线路, info waits for the new address as before', async () => {
    const cases: [StreamAttemptOptions, (room: Room) => void][] = [
      [{ owner: 'viewer' }, room => room.offer(undefined)],
      [{ owner: 'viewer' }, room => room.later(TAP_FRESH_MS)],
      [{ owner: 'viewer', codec: 'avc' }, () => {}],
      [{ owner: 'viewer', codec: 'hevc' }, () => {}],
      [{ owner: 'viewer', avoidHost: B }, () => {}],
    ]
    for (const [options, prepare] of cases) {
      const room = recordedRoom()
      try {
        await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
        room.later(60_001)
        room.record(12_200)
        prepare(room)
        const release = room.holdLookups()
        const info = room.service.info(5, 10000, allDecoders, options)
        expect({ options, answered: await answered(info), lookups: room.lookups() }).toEqual({ options, answered: false, lookups: 2 })
        release()
        expect(await answered(info)).toBe(true)
      } finally { room.service.dispose() }
    }
  })

  /** Addresses signed until `until` (seconds, as Bilibili's `expires`), so an old one may be used again while well inside it. */
  const signedUntil = (until: (lookup: number) => number) => (id: number, qn: number, decoders: VideoDecoders, lookup: number) =>
    parsePlayInfo(id, { ...data([flvStream(codec('avc', { current_qn: qn,
      url_info: [A, B].map(host => ({ host: `https://${host}`, extra: `?lookup=${lookup}&expires=${until(lookup)}` })) }))]), room_id: id }, decoders, qn)
  /** The room's clock starts at 1000 s: an hour on, and a minute on (inside the two minutes kept clear of the end). */
  const HOUR_ON = () => 1000 + 3600, MINUTE_ON = () => 1000 + 60

  test('with no recording, a live address well inside its signature is answered at once past the cache time; the stream takes the one looked up behind it', async () => {
    const room = recordedRoom({ source: signedUntil(HOUR_ON) })
    room.offer(undefined)
    room.route(A, () => new Response(room.cdn()))
    try {
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      room.later(60_001)
      const release = room.holdLookups()
      const info = room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      expect(await answered(info)).toBe(true)
      expect(room.lookups()).toBe(2)
      release(); await settle()
      const res = await start(room)
      expect(res.status).toBe(200)
      await res.arrayBuffer()
      expect(room.asked()).toEqual([`${A}#2`])
      expect(room.lookups()).toBe(2)
    } finally { room.service.dispose() }
  })

  test('an address near the end of its signature, without one, or for a codec picked by hand is waited for as before', async () => {
    const cases: [(lookup: number) => number, StreamAttemptOptions][] = [
      [MINUTE_ON, { owner: 'viewer' }], [() => Number.NaN, { owner: 'viewer' }], [HOUR_ON, { owner: 'viewer', codec: 'avc' }],
    ]
    for (const [until, options] of cases) {
      const room = recordedRoom({ source: signedUntil(until) })
      room.offer(undefined)
      try {
        await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
        room.later(60_001)
        const release = room.holdLookups()
        const info = room.service.info(5, 10000, allDecoders, options)
        expect({ options, answered: await answered(info) }).toEqual({ options, answered: false })
        release()
        expect(await answered(info)).toBe(true)
      } finally { room.service.dispose() }
    }
  })

  test('an address used again that every host refuses (run out early, or tied to a network left behind) is asked for again within the same request', async () => {
    const room = recordedRoom({ source: signedUntil(HOUR_ON) })
    room.offer(undefined)
    for (const host of [A, B]) room.route(host, url => url.includes('lookup=1') ? new Response('denied', { status: 403 }) : new Response(room.cdn()))
    try {
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      room.later(60_001)
      const release = room.holdLookups()
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      const pending = start(room)
      await settle()
      // Both hosts refused the old address; the lookup info started behind it is waited for, not a second one.
      expect(room.asked()).toEqual([`${A}#1`, `${B}#1`])
      release()
      const res = await pending
      expect(res.status).toBe(200)
      await res.arrayBuffer()
      expect(room.asked()).toEqual([`${A}#1`, `${B}#1`, `${A}#2`])
      expect(room.lookups()).toBe(2)
      // No failure on the way: the player never saw one.
      expect(room.events()).toEqual(['selecting', 'selecting', 'connected'])
    } finally { room.service.dispose() }
  })

  test('the recording gone quiet between info and the stream request: the start takes the address looked up behind the old one', async () => {
    // info answered from an old address because the recording could start the picture; by the request it cannot.
    const room = recordedRoom()
    room.route(A, () => new Response(room.cdn()))
    try {
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      room.later(60_001)
      room.record(12_200)
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      await settle()
      room.later(TAP_FRESH_MS)
      const res = await start(room)
      expect(res.status).toBe(200)
      await res.arrayBuffer()
      expect(room.asked()).toEqual([`${A}#2`])
    } finally { room.service.dispose() }
  })

  test('an address that ran out is asked for once more: the lookup info started behind it is the one waited for', async () => {
    const room = recordedRoom()
    const own = upstream(room.broadcast.connection(12_200, { backlogMs: 8000 }))
    const expired = (url: string) => url.includes('lookup=1')
    room.route(B, url => expired(url) ? new Response('expired', { status: 403 }) : own.answer())
    room.route(A, (url, signal) => expired(url) ? new Response('expired', { status: 403 }) : silent(url, signal))
    try {
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      room.later(60_001)
      room.record(12_200)
      const release = room.holdLookups()
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      const out = collect((await start(room)).body!)
      await settle()
      // Both hosts refused the old address; the lookup already under way is waited for, not a second one.
      expect(room.asked()).toEqual([`${B}#1`, `${A}#1`])
      expect(room.lookups()).toBe(2)
      release(); await settle()
      expect(room.asked()).toEqual([`${B}#1`, `${A}#1`, `${B}#2`])
      own.send(14_100); await settle()
      room.record(14_000); await settle()
      expect(room.events()).toEqual(['selecting', 'selecting', 'from-recording', 'own-connection'])
      expect(frames(out.bytes(), TAG_VIDEO).map(tag => tag.index)).toEqual(range(250, 352))
    } finally { room.service.dispose() }
  })

  test('an address that ran out is looked up again with the decoders the player gave info: an H.265 picture gets its own connection too', async () => {
    // 原画 only in H.265, which this computer decodes; the recorder takes the same stream.
    const room = recordedRoom({ codec: 'hevc', source: (id, qn, decoders, lookup) =>
      parsePlayInfo(id, data([flvStream(codec('hevc', { base_url: '/hevc.flv', current_qn: qn, url_info: hosts(lookup) }))]), decoders, qn) })
    const own = upstream(room.broadcast.connection(12_000, { backlogMs: 8000 }))
    const expired = (url: string) => url.includes('lookup=1')
    room.route(B, url => expired(url) ? new Response('expired', { status: 403 }) : own.answer())
    room.route(A, (url, signal) => expired(url) ? new Response('expired', { status: 403 }) : silent(url, signal))
    try {
      expect(await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })).toMatchObject({ codec: 'hevc', qn: 10000 })
      const out = collect((await start(room)).body!)
      await settle()
      expect(room.asked()).toEqual([`${B}#1`, `${A}#1`, `${B}#2`])
      own.send(14_100); await settle()
      room.record(14_000); await settle()
      expect(room.events()).toEqual(['selecting', 'from-recording', 'own-connection'])
      expect(out.end()).toBe('open')
    } finally { room.service.dispose() }
  })

  test('its own connection failing on every host, the new address too, leaves the picture on the recording until that ends', async () => {
    const room = recordedRoom()
    for (const host of [A, B]) room.route(host, () => new Response('busy', { status: 503 }))
    try {
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      const out = collect((await start(room)).body!)
      await settle()
      // Every host refused: the address was dropped, looked up once more and raced again, then given up.
      expect(room.asked()).toEqual([`${B}#1`, `${A}#1`, `${B}#2`, `${A}#2`])
      expect(room.lookups()).toBe(2)
      expect(room.events()).toEqual(['selecting', 'from-recording', 'failed', 'stay-on-recording'])
      // The picture goes on over the recording's connection.
      room.record(16_000); await settle()
      expect(frames(out.bytes(), TAG_VIDEO).map(tag => tag.index)).toEqual(range(250, 400))
      expect([out.end(), room.service.streams]).toEqual(['open', 1])
      // Once that ends there is nothing to go on with: the response fails, and the player reconnects.
      room.tap.end(); await settle()
      expect([out.end(), room.service.streams, room.tap.held.listeners]).toEqual(['failed', 0, 0])
    } finally { room.service.dispose() }
  })

  test('the room stopping, the lease going, the request going away or the player stopping each end the response and let go of all it holds', async () => {
    const ends: [string, (room: Room, request: AbortController, out: Collected) => Promise<unknown>][] = [
      ['stop', async room => room.service.stop(5)],
      ['lease', async room => {
        room.service.retainOwners([])
        // The renderer is given a moment to let go of it first.
        await settle()
        expect(room.service.streams).toBe(1)
        await Bun.sleep(150)
      }],
      ['request', async (_room, request) => request.abort()],
      ['player', async (_room, _request, out) => out.cancel()],
    ]
    for (const [way, end] of ends) {
      const room = recordedRoom()
      try {
        await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
        const request = new AbortController()
        const out = collect((await start(room, 'viewer', 1, { signal: request.signal })).body!)
        await settle()
        const [own] = room.calls
        const state = () => ({ way, ended: out.end() !== 'open', streams: room.service.streams, listeners: room.tap.held.listeners, ownAborted: own.signal.aborted })
        expect(state()).toEqual({ way, ended: false, streams: 1, listeners: 1, ownAborted: false })
        await end(room, request, out)
        await settle()
        expect(state()).toEqual({ way, ended: true, streams: 0, listeners: 0, ownAborted: true })
      } finally { room.service.dispose() }
    }
  })

  test('after the switch the response lasts as long as its own connection: stopping cancels that, and that ending fails the response', async () => {
    for (const ending of ['stop', 'own ends'] as const) {
      const room = recordedRoom()
      const own = upstream(room.broadcast.connection(12_000, { backlogMs: 8000 }))
      room.route(B, () => own.answer())
      try {
        await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
        const out = collect((await start(room)).body!)
        own.send(14_100); await settle()
        room.record(14_000); await settle()
        expect(room.events()?.at(-1)).toBe('own-connection')
        if (ending === 'stop') room.service.stop(5)
        else own.close()
        await settle()
        // Never a clean end: the player reconnects after an error only, and would stop at its last picture.
        expect({ ending, response: out.end(), streams: room.service.streams, ownAborted: room.calls[0].signal.aborted, cancelled: own.cancelled() })
          .toEqual({ ending, response: 'failed', streams: 0, ownAborted: true, cancelled: ending === 'stop' })
      } finally { room.service.dispose() }
    }
  })

  test('a picture started from the recording counts toward the playback limit, and a new start of its room takes its place', async () => {
    const room = recordedRoom({ limit: 1 })
    try {
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      const first = collect((await start(room)).body!)
      await settle()
      // 回到最新 again: the new start takes the room's place and the recording's listener over from the old one.
      const second = collect((await start(room, 'viewer', 2)).body!)
      await settle()
      expect([first.end() !== 'open', second.end(), room.service.streams, room.tap.held.listeners]).toEqual([true, 'open', 1, 1])
      expect(room.events()).toEqual(['selecting', 'from-recording', 'from-recording'])
      // Another room is refused while it plays.
      await room.service.info(6, 10000, allDecoders, { owner: 'other' })
      expect((await room.service.handle(new Request(streamUrl(6, 10000, 1, 'other')))).status).toBe(429)
      room.service.stop(5); await settle()
      expect([second.end() !== 'open', room.service.streams]).toEqual([true, 0])
      const cdn = room.cdn()
      room.route(A, () => new Response(cdn))
      const other = await room.service.handle(new Request(streamUrl(6, 10000, 2, 'other')))
      expect(other.status).toBe(200)
      // And the recording gets no start round the limit either.
      await room.service.info(5, 10000, allDecoders, { owner: 'viewer' })
      expect((await start(room, 'viewer', 3)).status).toBe(429)
      expect(room.tap.held.listeners).toBe(0)
      expect(new Uint8Array(await other.arrayBuffer())).toEqual(cdn)
    } finally { room.service.dispose() }
  })
})
