// A real, decodable live FLV for offline tests. The renderer encodes a few seconds of H.264 video (numbered colour
// frames) and silent AAC audio with WebCodecs; Node wraps them in FLV tags and replays them as an endless
// live stream: a new connection gets the current GOP first (like a CDN's GOP cache), then tags in real time.

// AAC-LC always advances 1024 samples. The encoder adds priming and padding,
// and 4 seconds at 44.1 kHz does not contain a whole number of AAC packets.
// Loop the silent payloads on their own sample clock, independently of video.
// Every boundary is half-open on the same (integer milliseconds) time base.
const audioTime = index => Math.round(index * 1024 * 1000 / 44100)
const audioStart = ms => Math.ceil((ms - 0.5) * 44100 / (1024 * 1000))
function audioBetween(entries, from, to) {
  const samples = []
  for (let i = audioStart(from); i < audioStart(to); i++) {
    const ts = audioTime(i)
    samples.push({ ...entries[i % entries.length], ts, duration: audioTime(i + 1) - ts })
  }
  return samples
}

/** Finite MP4 fixture from the same WebCodecs samples, using mpegts.js's own ISO-BMFF generator. */
function generateMp4(fixture, MP4) {
  const duration=fixture.duration*3, video={id:1,type:'video',codec:'avc1.42001f',timescale:1000,duration,codecWidth:fixture.width,codecHeight:fixture.height,presentWidth:fixture.width,presentHeight:fixture.height,avcc:Buffer.from(fixture.vdesc,'base64')};
  const audio={id:2,type:'audio',codec:'mp4a.40.2',timescale:1000,duration,audioSampleRate:44100,channelCount:2,config:[...Buffer.from(fixture.adesc,'base64')]};
  const header=MP4.box(MP4.types.ftyp,MP4.constants.FTYP),movie=MP4.box(MP4.types.moov,MP4.mvhd(1000,duration),MP4.trak(video),MP4.trak(audio),MP4.box(MP4.types.mvex,MP4.trex(video),MP4.trex(audio))),parts=[header,movie];
  let sequence = 1
  for (let repeat = 0; repeat < 3; repeat++) {
    const start = repeat * fixture.duration
    for (const [meta, entries] of [[video, fixture.video], [audio, audioBetween(fixture.audio, start, start + fixture.duration)]]) {
      const chunks = entries.map(s => Buffer.from(s.d,'base64'))
      const samples = entries.map((s,i) => ({ size: chunks[i].length, duration: s.duration ?? (entries[i+1]?.ts ?? fixture.duration) - s.ts, cts: 0,
        flags: { isLeading: 0, dependsOn: meta.type === 'audio' || s.key ? 2 : 1, isDependedOn: 0, hasRedundancy: 0, isNonSync: meta.type === 'audio' || s.key ? 0 : 1 } }))
      parts.push(MP4.moof({ id: meta.id, sequenceNumber: sequence++, samples }, meta === video ? start : entries[0].ts), MP4.mdat(Buffer.concat(chunks)))
    }
  }
  return Buffer.concat(parts.map(p=>Buffer.from(p)));
}

/**
 * A live fMP4 HLS stream from the same samples, shaped like Bilibili's (room 1907445415, 2026-11-28): 1 s segments, an
 * `#EXT-X-MAP` init segment, a sliding window of 6 segments, `#EXT-X-START:TIME-OFFSET=0`, a moof/mdat pair per track in
 * each segment, and an `#EXT-BILI-AUX` tag marking the segments that start on a keyframe `K` (the rest `N`; generate the
 * samples with a `gop` longer than 25 frames for those). It started 10 s before it was built, so segments exist at once.
 * Returns `serve(path, res)` for `<anything>/index.m3u8`, `<anything>/h0.m4s` and `<anything>/<n>.m4s`, and `requests`.
 */
function liveHls(fixture, MP4) {
  const D = fixture.duration, SEGMENT = 1000, PER_LOOP = D / SEGMENT, WINDOW = 6
  const video = { id: 1, type: 'video', codec: 'avc1.42001f', timescale: 1000, duration: 0, codecWidth: fixture.width, codecHeight: fixture.height,
    presentWidth: fixture.width, presentHeight: fixture.height, avcc: Buffer.from(fixture.vdesc, 'base64') }
  const audio = { id: 2, type: 'audio', codec: 'mp4a.40.2', timescale: 1000, duration: 0, audioSampleRate: 44100, channelCount: 2, config: [...Buffer.from(fixture.adesc, 'base64')] }
  const init = Buffer.concat([MP4.box(MP4.types.ftyp, MP4.constants.FTYP), MP4.box(MP4.types.moov, MP4.mvhd(1000, 0), MP4.trak(video), MP4.trak(audio),
    MP4.box(MP4.types.mvex, MP4.trex(video), MP4.trex(audio)))].map(part => Buffer.from(part)))
  const tracks = [[video, fixture.video], [audio, fixture.audio]].map(([meta, entries]) => [meta, entries.map((s, i) => ({ ts: s.ts, key: s.key,
    data: Buffer.from(s.d, 'base64'), duration: (entries[i + 1]?.ts ?? D) - s.ts }))])
  let sequence = 1
  const segment = n => {
    const loop = Math.floor(n / PER_LOOP), from = (n % PER_LOOP) * SEGMENT, parts = []
    for (const [meta, entries] of tracks) {
      const chosen = meta === audio ? audioBetween(entries, n * SEGMENT, (n + 1) * SEGMENT)
        : entries.filter(s => s.ts >= from && s.ts < from + SEGMENT)
      if (!chosen.length) continue
      const samples = chosen.map(s => ({ size: s.data.length, duration: s.duration, cts: 0, flags: { isLeading: 0, dependsOn: meta.type === 'audio' || s.key ? 2 : 1,
        isDependedOn: 0, hasRedundancy: 0, isNonSync: meta.type === 'audio' || s.key ? 0 : 1 } }))
      parts.push(MP4.moof({ id: meta.id, sequenceNumber: sequence++, samples }, (meta === audio ? 0 : loop * D) + chosen[0].ts), MP4.mdat(Buffer.concat(chosen.map(s => s.data))))
    }
    return Buffer.concat(parts.map(part => Buffer.from(part)))
  }
  const t0 = Date.now() - 10_000, requests = { playlist: 0, init: 0, segments: 0 }
  const serve = (path, res) => {
    const name = path.split('/').at(-1), last = Math.floor((Date.now() - t0) / SEGMENT) - 1
    if (name === 'index.m3u8') {
      requests.playlist++
      const first = Math.max(0, last - WINDOW + 1), lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-START:TIME-OFFSET=0', `#EXT-X-MEDIA-SEQUENCE:${first}`,
        '#EXT-X-TARGETDURATION:1', '#EXT-X-MAP:URI="h0.m4s"']
      for (let n = first; n <= last; n++) {
        const from = (n % PER_LOOP) * SEGMENT, key = tracks[0][1].find(s => s.ts >= from)?.key
        lines.push(`#EXT-BILI-AUX:${n.toString(16)}|${key ? 'K' : 'N'}|0|0`, '#EXTINF:1.00,', `${n}.m4s`)
      }
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); res.end(lines.join('\n') + '\n'); return
    }
    const n = /^(\d+)\.m4s$/.exec(name)?.[1]
    if (name === 'h0.m4s') { requests.init++; res.writeHead(200, { 'Content-Type': 'video/iso.segment' }); res.end(init); return }
    if (n !== undefined && Number(n) <= last) { requests.segments++; res.writeHead(200, { 'Content-Type': 'video/iso.segment' }); res.end(segment(Number(n))); return }
    res.writeHead(404); res.end()
  }
  return { serve, requests, init, segment }
}

/** Code to run in a secure-context page (WebCodecs); resolves with base64 payloads. */
// `barcode` adds the frame's number to the picture itself, so two elements showing the stream can be compared frame by
// frame: 16 blocks along the top, a ninth of the height. Blocks 0–7 are the number's bits (white = 1), blocks 8–15 the
// same bits inverted, which tells a clean read from a blend of two frames. Numbers repeat with the media, every
// `seconds` (4 s: 100 frames; at most 10 s, which still fits the eight bits).
// `gop`: frames from one keyframe to the next (25 = every second).
const generate = ({ width = 320, height = 180, bitrate = 400000, barcode = false, gop = 25, seconds = 4 } = {}) => `(async () => {
  const W = ${width}, H = ${height}, FPS = 25, SECONDS = ${seconds}, RATE = 44100, FRAMES = 1024, BARCODE = ${barcode ? 'true' : 'false'}, GOP = ${gop}
  const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s) }
  const video = []; let vdesc
  const venc = new VideoEncoder({ error: (e) => { throw e }, output: (chunk, meta) => {
    if (meta?.decoderConfig?.description) vdesc = new Uint8Array(meta.decoderConfig.description)
    const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data)
    video.push({ ts: Math.round(chunk.timestamp / 1000), key: chunk.type === 'key', d: b64(data) })
  } })
  venc.configure({ codec: W > 640 ? 'avc1.42002a' : 'avc1.42001f', width: W, height: H, bitrate: ${bitrate}, framerate: FPS, avc: { format: 'avc' }, latencyMode: 'realtime' })
  const canvas = new OffscreenCanvas(W, H), ctx = canvas.getContext('2d')
  for (let i = 0; i < FPS * SECONDS; i++) {
    ctx.fillStyle = 'hsl(' + (i * 9 % 360) + ' 70% 45%)'; ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = '#fff'; ctx.font = 'bold 64px sans-serif'; ctx.fillText(String(i), 24, BARCODE ? Math.round(H / 9) + 80 : 120)
    if (BARCODE) for (let k = 0; k < 16; k++) {
      const bit = k < 8 ? (i >> k) & 1 : ((~i) >> (k - 8)) & 1
      ctx.fillStyle = bit ? '#fff' : '#000'; ctx.fillRect(Math.round(k * W / 16), 0, Math.ceil(W / 16), Math.round(H / 9))
    }
    const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / FPS) })
    venc.encode(frame, { keyFrame: i % GOP === 0 }); frame.close()
  }
  await venc.flush()
  const audio = []; let adesc
  const aenc = new AudioEncoder({ error: (e) => { throw e }, output: (chunk, meta) => {
    if (meta?.decoderConfig?.description) adesc = new Uint8Array(meta.decoderConfig.description)
    const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data)
    audio.push({ ts: Math.round(chunk.timestamp / 1000), d: b64(data) })
  } })
  aenc.configure({ codec: 'mp4a.40.2', sampleRate: RATE, numberOfChannels: 2, bitrate: 96000 })
  for (let n = 0; n * FRAMES < RATE * SECONDS; n++) {
    const pcm = new Float32Array(FRAMES * 2)
    // Zero samples retain a real AAC track and audio decoding without disturbing the desktop.
    const data = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: FRAMES, numberOfChannels: 2, timestamp: Math.round(n * FRAMES * 1e6 / RATE), data: pcm })
    aenc.encode(data); data.close()
  }
  await aenc.flush()
  // AAC-LC, 44.1 kHz, stereo AudioSpecificConfig if the encoder did not report one.
  return { width: W, height: H, duration: SECONDS * 1000, vdesc: b64(vdesc), adesc: b64(adesc ?? new Uint8Array([0x12, 0x10])), video, audio }
})()`

function tag(type, ts, body) {
  const head = Buffer.alloc(11)
  head[0] = type
  head.writeUIntBE(body.length, 1, 3)
  head.writeUIntBE(ts & 0xffffff, 4, 3)
  head[7] = (ts >>> 24) & 0xff
  const previous = Buffer.alloc(4)
  previous.writeUInt32BE(11 + body.length)
  return Buffer.concat([head, body, previous])
}

/**
 * Builds an endless live source from the generated media; returns `serve(res)`.
 * `picture: false` leaves the picture out, header flag included: sound alone, as the 原画 FLV of room 24904525 was on
 * 2026-12-08 (flags 4, no video tag in half a minute).
 * `connectionClock`: each connection numbers its tags from its own first picture, at 2 ms, as every Bilibili FLV
 * connection does (2026-12-15), so the same frame has a different time on each. By default all share one clock.
 */
function liveFlv(fixture, { picture = true, connectionClock = false } = {}) {
  const header = Buffer.from([0x46, 0x4c, 0x56, 0x01, picture ? 0x05 : 0x04, 0, 0, 0, 9, 0, 0, 0, 0])
  const vdesc = Buffer.from(fixture.vdesc, 'base64'), adesc = Buffer.from(fixture.adesc, 'base64')
  const video = (picture ? fixture.video : []).map(v => ({ ts: v.ts, key: v.key, body: Buffer.concat([Buffer.from([v.key ? 0x17 : 0x27, 1, 0, 0, 0]), Buffer.from(v.d, 'base64')]) }))
  const audio = fixture.audio.map(a => Buffer.concat([Buffer.from([0xaf, 1]), Buffer.from(a.d, 'base64')]))
  const D = fixture.duration
  const t0 = Date.now()
  return function serve(res) {
    const now = Date.now() - t0
    let loop = Math.floor(now / D)
    const pos = now % D
    // Start at the last keyframe at or before the live position (a CDN's GOP cache).
    let i = 0
    video.forEach((m, index) => { if (m.key && m.ts <= pos) i = index })
    const start = loop * D + (picture ? video[i].ts : 0)
    let a = audioStart(start)
    const zero = connectionClock ? start - 2 : 0
    res.write(header)
    if (picture) res.write(tag(9, 0, Buffer.concat([Buffer.from([0x17, 0, 0, 0, 0]), vdesc])))
    res.write(tag(8, 0, Buffer.concat([Buffer.from([0xaf, 0]), adesc])))
    const pump = () => {
      const live = Date.now() - t0
      for (;;) {
        const at = audioTime(a), vt = picture ? loop * D + video[i].ts : Infinity
        if (Math.min(at, vt) > live) break
        if (vt <= at) {
          res.write(tag(9, vt - zero, video[i].body))
          if (++i >= video.length) { i = 0; loop++ }
        } else {
          res.write(tag(8, at - zero, audio[a % audio.length]))
          a++
        }
      }
    }
    pump()
    const timer = setInterval(pump, 20)
    res.on('close', () => clearInterval(timer))
  }
}

module.exports = { generate, generateMp4, liveFlv, liveHls, tag }
