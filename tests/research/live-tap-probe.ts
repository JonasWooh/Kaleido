/**
 * 回到最新 from the recording's connection, on real rooms: read only, not signed in, no window. The app's own recorder
 * (captureFlv with a LiveTap) records a room into a temporary folder; after a while a player's start is stitched from it
 * the way the proxy does (live-stitch.ts), while a fresh connection is opened at the same moment, as 回到最新 did
 * before. Then the recording is stopped, and the stitched stream must go on over its own connection.
 *
 * The stitched pictures are checked one by one against the recording's connection (by the hash of their bytes): in
 * order, none twice, none missing at the switch, times always going forward.
 *
 *   bun tests/research/live-tap-probe.ts [--room=<id>] [--rounds=3]
 *
 * Writes test-results/research/live-tap-probe.json.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parsePlayInfo, type StreamSource } from '../../src/main/bili/stream'
import { FlvTagReader, TAG_AUDIO, TAG_VIDEO, tagBytes, type FlvTag } from '../../src/main/flv-tags'
import { LiveTap } from '../../src/main/live-tap'
import { stitchLive, type StitchReport } from '../../src/main/live-stitch'
import { captureFlv } from '../../src/main/recorder/capture'
import { withFlvPrefix } from '../../src/main/stream-readiness'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
const arg = (name: string): string | undefined => process.argv.find(item => item.startsWith(`--${name}=`))?.slice(name.length + 3)
const ROOM = Number(arg('room') ?? 0)
const ROUNDS = Number(arg('rounds') ?? 3)
const wait = (ms: number): Promise<void> => new Promise(done => setTimeout(done, ms))
const ms = (value: number): number => Math.round(value)

async function api<T>(url: string): Promise<{ data: T; ms: number }> {
  if (!/^https:\/\/api\.live\.bilibili\.com\/(room\/v1\/Area\/getListByAreaID|xlive\/web-room\/v2\/index\/getRoomPlayInfo)\?/.test(url)) throw new Error('not a listed read')
  const started = performance.now()
  const response = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://live.bilibili.com/' }, signal: AbortSignal.timeout(15_000) })
  const body = await response.json() as { code: number; data: T }
  if (body.code !== 0) throw new Error(`read failed (${body.code})`)
  return { data: body.data, ms: performance.now() - started }
}
const playInfo = (roomId: number) => api<Parameters<typeof parsePlayInfo>[1]>(`https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?${new URLSearchParams({ room_id: String(roomId), protocol: '0,1', format: '0,1,2', codec: '0,1', qn: '10000', platform: 'web', ptype: '8', dolby: '5', panorama: '1' })}`)
const headers = { 'User-Agent': UA, Referer: 'https://live.bilibili.com/', Origin: 'https://live.bilibili.com', Accept: '*/*' }
const body = (tag: FlvTag): Uint8Array => tagBytes(tag).subarray(11, tag.size - 4)
const hostOf = (url: string): string => new URL(url).hostname

interface Seen { type: number; ts: number; key: boolean; hash: number | bigint; at: number }

async function round(source: StreamSource, index: number): Promise<Record<string, unknown>> {
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-live-tap-'))
  const stopRecording = new AbortController()
  const tap = new LiveTap(source.roomId, source.qn, source.codec)
  // The recording's connection, picture by picture, as the reference the stitched stream is checked against.
  const reference: Seen[] = []
  let tapNs = 0, tapBytes = 0
  const push = tap.push.bind(tap)
  tap.push = (chunk: Uint8Array) => { const t = Bun.nanoseconds(); push(chunk); tapNs += Bun.nanoseconds() - t; tapBytes += chunk.length }
  let files = 0
  const recording = captureFlv(source.urls, { fetch: (url, init) => fetch(url, init), userAgent: UA, splitMs: 0, nextPath: extension => join(dir, `part-${++files}.${extension}`),
    progress: () => {}, closing: done => { done.catch(() => {}) }, tap }, stopRecording.signal, () => false)
  const recordingStarted = performance.now()
  while (!tap.ready(Date.now()) && performance.now() - recordingStarted < 15_000) await wait(100)
  if (!tap.ready(Date.now()) || !tap.picture) { stopRecording.abort(); await recording; rmSync(dir, { recursive: true, force: true }); return { roomId: source.roomId, skipped: 'no picture in the recording' } }
  const refStart = tap.subscribe({ tag: tag => { if ((tag.type === TAG_VIDEO || tag.type === TAG_AUDIO) && !tag.config) reference.push({ type: tag.type, ts: tag.ts, key: tag.key, hash: Bun.hash(body(tag)), at: performance.now() }) }, end: () => {} }, 0)!
  for (const tag of refStart.tags) if ((tag.type === TAG_VIDEO || tag.type === TAG_AUDIO) && !tag.config) reference.push({ type: tag.type, ts: tag.ts, key: tag.key, hash: Bun.hash(body(tag)), at: performance.now() })
  await wait(6000 + index * 1500)

  // 回到最新: the stitched start, and at the same moment a fresh connection and a fresh lookup as the old way had.
  const t0 = performance.now()
  const own: { connectedMs?: number; host?: string } = {}
  // The own connection's own frames as they came (read before the stitch writes the player's times into them).
  const ownRef: Seen[] = []
  const tee = (stream: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> => {
    const parse = new FlvTagReader(tag => { if ((tag.type === TAG_VIDEO || tag.type === TAG_AUDIO) && !tag.config) ownRef.push({ type: tag.type, ts: tag.ts, key: tag.key, hash: Bun.hash(body(tag)), at: performance.now() }) })
    return stream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, controller) { parse.push(chunk); controller.enqueue(chunk) } }))
  }
  let switched: { atMs: number; host: string; report: StitchReport } | undefined
  const stayed: string[] = []
  let released = false
  const stopPlayer = new AbortController()
  const stitched = stitchLive({ tap, stop: stopPlayer.signal, release: () => { released = true },
    connect: async signal => {
      const order = [...source.urls.filter(url => hostOf(url) === tap.host), ...source.urls.filter(url => hostOf(url) !== tap.host)]
      for (const url of order) {
        try {
          const response = await withFlvPrefix(await fetch(url, { headers, signal }), signal, true)
          if (!response.ok || !response.body) continue
          own.connectedMs = ms(performance.now() - t0); own.host = hostOf(url)
          return { body: tee(response.body), host: hostOf(url) }
        } catch { if (signal.aborted) return undefined }
      }
      return undefined
    },
    switched: (host, report) => { switched = { atMs: ms(performance.now() - t0), host, report } },
    stayed: reason => stayed.push(reason) })!
  const fresh = (async () => {
    const lookup = await playInfo(source.roomId).catch(() => undefined)
    const started = performance.now()
    const stop = new AbortController()
    try {
      const response = await fetch(source.urls[0], { headers, signal: stop.signal })
      const reader = response.body!.getReader()
      let first: number | undefined
      const tags = new FlvTagReader(tag => { if (tag.key && first === undefined) first = performance.now() })
      while (first === undefined) { const next = await reader.read(); if (next.done) break; tags.push(next.value) }
      return { lookupMs: lookup && ms(lookup.ms), headersAndFirstKeyMs: first && ms(first - started), sinceClickMs: first && ms(first - t0) }
    } finally { stop.abort() }
  })()

  const out: Seen[] = []
  let firstKeyMs: number | undefined, firstBytesMs: number | undefined, chunks = 0, maxGapMs = 0, lastChunkAt = performance.now()
  const reader = stitched.getReader()
  const parse = new FlvTagReader(tag => {
    if ((tag.type !== TAG_VIDEO && tag.type !== TAG_AUDIO) || tag.config) return
    if (tag.key && firstKeyMs === undefined) firstKeyMs = ms(performance.now() - t0)
    out.push({ type: tag.type, ts: tag.ts, key: tag.key, hash: Bun.hash(body(tag)), at: performance.now() })
  })
  let ended: string | undefined
  const reading = (async () => {
    try {
      for (;;) {
        const next = await reader.read()
        if (next.done) { ended = 'closed'; return }
        const at = performance.now()
        firstBytesMs ??= ms(at - t0)
        if (chunks++ > 0) maxGapMs = Math.max(maxGapMs, at - lastChunkAt)
        lastChunkAt = at
        parse.push(next.value)
      }
    } catch (error) { ended = `error: ${error instanceof Error ? error.message : String(error)}` }
  })()
  await wait(12_000)
  // Stop the recording: the stitched stream must go on over its own connection.
  const stoppedAt = performance.now()
  const outBeforeStop = out.length
  stopRecording.abort()
  const result = await recording
  const gapBefore = maxGapMs
  maxGapMs = 0
  await wait(6000)
  const afterStop = out.filter(item => item.at > stoppedAt).length
  stopPlayer.abort()
  await reading
  const freshResult = await fresh

  const firstOff: Record<string, number[]> = {}
  // The recording's own clock against itself: a host that drops a stretch closes its clock up over it, after which no
  // other connection's frames are at the same times on it. Its jumps (a time step well over a frame) are listed.
  const refVideoTimes = reference.filter(item => item.type === TAG_VIDEO).map(item => item.ts)
  const refJumps = refVideoTimes.slice(1).map((ts, i) => ({ at: i + 1, step: ts - refVideoTimes[i] })).filter(item => item.step > 200 || item.step <= 0).slice(0, 5)
  // The stitched stream plays on the recording's clock, before the switch and after it, so every picture and sound it
  // sent while the recording ran must be on the recording's connection at the same time with the same bytes, and none
  // of the recording's in that stretch may be missing. (Matching by bytes alone is not enough: a still picture sends
  // many identical frames.)
  const against = (type: number): Record<string, number> => {
    const ref = new Map(reference.filter(item => item.type === type).map(item => [item.ts, item.hash]))
    const sent = out.filter(item => item.type === type && item.at <= stoppedAt)
    // Own a little ahead when the recording stopped: frames sent that the recording's connection had not brought yet.
    let refNewest = -Infinity
    for (const ts of ref.keys()) if (ts > refNewest) refNewest = ts
    const isAhead = (item: Seen): boolean => item.ts > refNewest
    // `rounded`: the same bytes 1-2 ms away. Each connection counts from its own first frame, and a sound frame every
    // 21.33 ms (a picture every 33.33 ms) rounds to whole ms differently from a different start.
    let exact = 0, rounded = 0, otherBytes = 0, noSuchTime = 0, ahead = 0
    for (const item of sent) {
      const hash = ref.get(item.ts)
      if (hash === item.hash) { exact++; continue }
      if ([-2, -1, 1, 2].some(d => ref.get(item.ts + d) === item.hash)) { rounded++; continue }
      if (isAhead(item)) ahead++
      else if (hash === undefined) noSuchTime++; else otherBytes++
    }
    // Where the first ones that are not on the recording's connection were sent, after the click.
    const off = sent.filter(item => !isAhead(item) && ref.get(item.ts) !== item.hash && ![-2, -1, 1, 2].some(d => ref.get(item.ts + d) === item.hash)).slice(0, 3).map(item => ms(item.at - t0))
    if (off.length) firstOff[type === TAG_VIDEO ? 'video' : 'audio'] = off
    const hashes = new Set(sent.map(item => item.hash)), lo = sent[0]?.ts ?? 0, hi = sent.at(-1)?.ts ?? -1
    // Missing: the recording's frames in that stretch whose bytes were never sent (a still picture repeats its bytes,
    // so those count as sent).
    const missing = [...ref].filter(([ts, hash]) => ts >= lo && ts <= hi && !hashes.has(hash)).length
    const times = new Set(sent.map(item => item.ts))
    return { sent: sent.length, exact, rounded, ahead, otherBytes, noSuchTime, missing, twice: sent.length - times.size }
  }
  const outVideo = out.filter(item => item.type === TAG_VIDEO && item.at <= stoppedAt)
  // After the switch every frame sent is one of own's, at own's time plus one offset: listed are the offsets seen (by
  // bytes no other own frame has), which should be one, and the recording's offset for the same frames (how far the
  // recording's clock is from own's), which differs only where one of the two hosts dropped a stretch.
  const offsets = (type: number): Record<string, number> => {
    const counts = new Map<number | bigint, number>()
    for (const item of ownRef) if (item.type === type) counts.set(item.hash, (counts.get(item.hash) ?? 0) + 1)
    const ownBy = new Map(ownRef.filter(item => item.type === type && counts.get(item.hash) === 1).map(item => [item.hash, item.ts]))
    const seen: Record<string, number> = {}
    for (const item of out) if (item.type === type && switched && item.at - t0 > switched.atMs + 5) { const ts = ownBy.get(item.hash); if (ts !== undefined) { const d = String(item.ts - ts); seen[d] = (seen[d] ?? 0) + 1 } }
    return seen
  }
  const recordingVsOwn = (type: number): Record<string, number> => {
    const ownBy = new Map(ownRef.filter(item => item.type === type).map(item => [item.hash, item.ts]))
    const seen: Record<string, number> = {}
    for (const item of reference) if (item.type === type) { const ts = ownBy.get(item.hash); if (ts !== undefined) { const d = String(item.ts - ts); seen[d] = (seen[d] ?? 0) + 1 } }
    return seen
  }
  const backwards = (type: number): number => { let count = 0, last = -1; for (const item of out) if (item.type === type) { if (item.ts <= last) count++; last = item.ts }; return count }
  rmSync(dir, { recursive: true, force: true })
  return {
    roomId: source.roomId, qn: source.qn, hosts: source.urls.map(hostOf), recorderHost: tap.host,
    click: { firstBytesMs, firstKeyframeMs: firstKeyMs, fresh: freshResult },
    own, switched, stayed, released, ended,
    output: { pictures: outVideo.length, sounds: out.filter(item => item.type === TAG_AUDIO).length, videoTimesBack: backwards(TAG_VIDEO), audioTimesBack: backwards(TAG_AUDIO), maxChunkGapMsBeforeStop: ms(gapBefore), maxChunkGapMsAfterStop: ms(maxGapMs) },
    againstRecording: { video: against(TAG_VIDEO), audio: against(TAG_AUDIO), firstOffAtMs: firstOff, recordingJumps: refJumps, note: 'exact: same time and bytes on the recording; ahead: sent before the recording brought them (own a little ahead at the stop); otherBytes/noSuchTime/missing/twice should all be 0' },
    afterSwitch: { sentMinusOwn: { video: offsets(TAG_VIDEO), audio: offsets(TAG_AUDIO) }, recordingMinusOwn: { video: recordingVsOwn(TAG_VIDEO), audio: recordingVsOwn(TAG_AUDIO) } },
    afterRecordingStopped: { pictures: afterStop, outBeforeStop, recordingEnd: result.end },
    tapCost: { msPerStreamSecond: +(tapNs / 1e6 / ((stoppedAt - recordingStarted) / 1000)).toFixed(3), mbps: +((tapBytes * 8) / ((stoppedAt - recordingStarted) / 1000) / 1e6).toFixed(2) },
  }
}

const rooms = ROOM ? [ROOM] : (await api<{ roomid: number }[]>('https://api.live.bilibili.com/room/v1/Area/getListByAreaID?areaId=0&sort=online&pageSize=30&page=1')).data.map(room => Number(room.roomid))
const results: Record<string, unknown>[] = []
for (const roomId of rooms) {
  if (results.filter(item => !item.skipped).length >= ROUNDS) break
  let source: StreamSource
  try { source = parsePlayInfo(roomId, (await playInfo(roomId)).data, { hevc: false, av1: false }, 10000) } catch { await wait(200); continue }
  if (source.liveStatus !== 1 || source.format !== undefined || source.codec !== 'avc' || !source.urls.length) { await wait(200); continue }
  const outcome = await round(source, results.length)
  console.log(JSON.stringify(outcome, null, 1))
  results.push(outcome)
}
mkdirSync('test-results/research', { recursive: true })
writeFileSync('test-results/research/live-tap-probe.json', JSON.stringify({ at: new Date().toISOString(), results }, null, 1))
