// 录像, measured on real live streams: what saving 1, 4 and 8 streams costs the main process (CPU, event-loop delay,
// memory), how the tidied FLV compares with a plain copy, how fast the tidying could go, which way of writing is
// cheaper, and whether the files play (structure read back, then decoded in a hidden page).
// Read-only: the room list, play addresses and the streams themselves are GET requests; nothing is sent.
//   bun tests/research/recording-probe.cjs [--seconds=20] [--rooms=a,b,c] [--hls-only] [--manager-only]
// Most rooms offer FLV, which the app prefers; the HLS path is measured on the same rooms' HLS addresses, asked for by name.
const { spawnSync } = require('node:child_process')
const { join, resolve } = require('node:path')
const root = resolve(__dirname, '../..')
if (!process.versions.electron) {
  const build = spawnSync('bun', ['tests/build-integration.ts', 'src/main/recorder/capture.ts', 'src/main/recorder/flv.ts', 'src/main/recorder/part.ts', 'src/main/recorder/fmp4.ts', 'src/main/recorder/recorder.ts', 'src/main/bili/room.ts', 'src/main/bili/stream.ts'], { cwd: root, stdio: 'inherit', windowsHide: true })
  if (build.status !== 0) process.exit(build.status ?? 1)
  const result = spawnSync(require('electron'), ['--mute-audio', '--autoplay-policy=no-user-gesture-required', __filename, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit', windowsHide: true })
  process.exit(result.status ?? 1)
} else {
  const { app, safeStorage, BrowserWindow } = require('electron')
  const { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, existsSync, readFileSync, statSync, createReadStream, readdirSync } = require('node:fs')
  const { open } = require('node:fs/promises')
  const { tmpdir } = require('node:os')
  const http = require('node:http')
  const { monitorEventLoopDelay } = require('node:perf_hooks')
  const dir = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-recording-probe-')))
  const realState = join(app.getPath('appData'), 'Kaleido', 'Local State'), storedSession = join(app.getPath('appData'), 'Kaleido', 'session.bin')
  if (existsSync(realState)) copyFileSync(realState, join(dir, 'Local State'))
  app.setPath('userData', dir); app.setPath('sessionData', dir)
  app.on('window-all-closed', () => {})
  const built = join(root, 'test-results/integration/main')
  const { captureFlv, captureHls } = require(join(built, 'recorder/capture.js'))
  const { FlvRemuxer, inspectFlv, durationBytes } = require(join(built, 'recorder/flv.js'))
  const { PartFile } = require(join(built, 'recorder/part.js'))
  const { fragmentTimes } = require(join(built, 'recorder/fmp4.js'))
  const { Recorder } = require(join(built, 'recorder/recorder.js'))
  const { parseRoomBase } = require(join(built, 'bili/room.js'))
  const MANAGER_ONLY = process.argv.includes('--manager-only')
  const { parsePlayInfo } = require(join(built, 'bili/stream.js'))
  const SECONDS = Number(process.argv.find(arg => arg.startsWith('--seconds='))?.slice(10) ?? 20)
  const ASKED = (process.argv.find(arg => arg.startsWith('--rooms='))?.slice(8) ?? '').split(',').map(Number).filter(n => Number.isSafeInteger(n) && n > 0)
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
  const wait = ms => new Promise(done => setTimeout(done, ms))
  let cookie = ''
  const api = async url => {
    if (!/^https:\/\/api\.live\.bilibili\.com\/(room\/v1\/Area\/getListByAreaID|xlive\/web-room\/v2\/index\/getRoomPlayInfo|xlive\/web-room\/v1\/index\/getRoomBaseInfo)\?/.test(url)) throw Error('not a listed read')
    const response = await fetch(url, { method: 'GET', headers: { 'User-Agent': UA, Referer: 'https://live.bilibili.com/', ...(cookie ? { Cookie: cookie } : {}) }, signal: AbortSignal.timeout(15000) })
    const body = await response.json()
    if (body.code !== 0) throw Error(`read failed (${body.code})`)
    return body.data
  }
  const source = async roomId => parsePlayInfo(roomId, await api(`https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?${new URLSearchParams({ room_id: String(roomId), protocol: '0,1', format: '0,1,2', codec: '0,1', qn: '10000', platform: 'web', ptype: '8', dolby: '5', panorama: '1' })}`), { hevc: true, av1: true }, 10000)
  const HLS_ONLY = process.argv.includes('--hls-only')
  /** A room's HLS streams, which `parsePlayInfo` passes over while the room also offers FLV. */
  const hlsSources = async roomId => {
    const data = await api(`https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?${new URLSearchParams({ room_id: String(roomId), protocol: '0,1', format: '0,1,2', codec: '0,1', qn: '10000', platform: 'web', ptype: '8', dolby: '5', panorama: '1' })}`)
    const found = []
    for (const stream of data.playurl_info?.playurl?.stream ?? []) if (stream.protocol_name === 'http_hls') for (const format of stream.format ?? []) for (const codec of format.codec ?? []) {
      const urls = (codec.url_info ?? []).map(info => `${info.host}${codec.base_url}${info.extra}`).filter(url => url.startsWith('https://'))
      if (urls.length && (format.format_name === 'fmp4' || format.format_name === 'ts')) found.push({ roomId, format: 'hls', container: format.format_name, codec: codec.codec_name, urls })
    }
    return found
  }
  const round = (value, digits = 1) => +value.toFixed(digits)
  /** CPU of this process and the delay of its event loop over one stretch. */
  const measure = async action => {
    const delay = monitorEventLoopDelay({ resolution: 1 }); delay.enable()
    const cpu = process.cpuUsage(), at = performance.now(), rss = process.memoryUsage().rss
    const result = await action()
    const used = process.cpuUsage(cpu), seconds = (performance.now() - at) / 1000
    delay.disable()
    return { result, seconds: round(seconds), cpuPercentOfOneCore: round((used.user + used.system) / 10_000 / seconds, 2), loopDelayMs: { p50: round(delay.percentile(50) / 1e6, 2), p99: round(delay.percentile(99) / 1e6, 2), max: round(delay.max / 1e6, 2) },
      rssMB: round(process.memoryUsage().rss / 1048576), rssGrowthMB: round((process.memoryUsage().rss - rss) / 1048576) }
  }
  let fileIndex = 0
  const record = async (label, sources, seconds, splitMs = 0) => {
    const stop = new AbortController(), files = [], pending = []
    const timer = setTimeout(() => stop.abort(), seconds * 1000)
    const runs = await Promise.all(sources.map(async item => {
      const deps = { fetch: (url, init) => fetch(url, init), userAgent: UA, splitMs, nextPath: extension => { const path = join(dir, `${label}-${item.roomId}-${++fileIndex}.${extension}`); files.push({ roomId: item.roomId, path }); return path },
        progress: () => {}, closing: done => pending.push(done) }
      const result = item.format === 'hls' ? await captureHls(item.urls, item.container, deps, stop.signal) : await captureFlv(item.urls, deps, stop.signal)
      return { roomId: item.roomId, kind: `${item.format === 'hls' ? 'HLS ' + item.container : 'FLV'} ${item.codec}`, ...result }
    }))
    clearTimeout(timer)
    await Promise.all(pending)
    return { runs, files }
  }
  const sizeOf = path => { try { return statSync(path).size } catch { return 0 } }
  const describeFlv = path => { const bytes = readFileSync(path), summary = inspectFlv(bytes); return { MB: round(bytes.length / 1048576, 2), ...summary, duration: summary.duration === undefined ? undefined : round(summary.duration, 2) } }
  const describeMp4 = path => {
    const bytes = readFileSync(path), boxes = {}
    let at = 0, whole = true
    while (at + 8 <= bytes.length) {
      const size = bytes.readUInt32BE(at), type = bytes.toString('latin1', at + 4, at + 8)
      if (size < 8 || at + size > bytes.length) { whole = false; break }
      boxes[type] = (boxes[type] ?? 0) + 1; at += size
    }
    const times = fragmentTimes(bytes), tracks = [...new Set(times.map(time => time.track))]
    return { MB: round(bytes.length / 1048576, 2), boxes, endsOnWholeBox: whole && at === bytes.length,
      tracks: tracks.map(track => { const own = times.filter(time => time.track === track); return { fragments: own.length, firstSeconds: round(own[0].seconds, 3), lastSeconds: round(own.at(-1).seconds, 3) } }) }
  }

  app.whenReady().then(async () => {
    try {
      const raw = readFileSync(storedSession)
      let text
      try { text = (await safeStorage.decryptStringAsync(raw)).result } catch { text = raw.toString('utf8') }
      cookie = Object.entries(JSON.parse(text).cookies ?? {}).map(([name, value]) => `${name}=${value}`).join('; ')
    } catch { /* without a login the streams are still there, at a lower quality */ }
    const report = { at: new Date().toISOString(), loggedIn: /SESSDATA=/.test(cookie), seconds: SECONDS }
    let rooms = ASKED
    if (!rooms.length) rooms = (await api('https://api.live.bilibili.com/room/v1/Area/getListByAreaID?areaId=0&sort=online&pageSize=30&page=1')).map(room => Number(room.roomid))
    const sources = []
    for (const roomId of rooms) {
      if (sources.length >= 8) break
      try { const found = await source(roomId); if (found.liveStatus === 1) sources.push(found) } catch { /* not playable: the next one */ }
      await wait(150)
    }
    if (!sources.length) throw Error('no live room to record')
    report.streams = sources.map(item => ({ kind: `${item.format === 'hls' ? 'HLS ' + item.container : 'FLV'} ${item.codec}`, qn: item.qn, hosts: item.urls.length }))
    const flv = sources.filter(item => item.format !== 'hls'), hls = sources.filter(item => item.format === 'hls')

    report.idle = await measure(() => wait(5000))
    delete report.idle.result

    // One stream copied as it comes (a write per chunk), then the same room through the recorder.
    for (const item of MANAGER_ONLY ? [] : sources) { if (hls.length >= 2) break; try { for (const found of await hlsSources(item.roomId)) if (!hls.some(other => other.container === found.container && other.codec === found.codec)) hls.push(found) } catch { /* the next room */ } }
    report.hlsStreams = hls.map(item => `HLS ${item.container} ${item.codec}`)
    if (flv.length && !HLS_ONLY && !MANAGER_ONLY) {
      const one = flv[0]
      const copy = await measure(async () => {
        const stop = new AbortController(), timer = setTimeout(() => stop.abort(), SECONDS * 1000)
        const path = join(dir, 'plain.flv'), handle = await open(path, 'w')
        let chunks = 0, bytes = 0
        try {
          const response = await fetch(one.urls[0], { signal: stop.signal, headers: { 'User-Agent': UA, Referer: 'https://live.bilibili.com/', Origin: 'https://live.bilibili.com' } })
          const reader = response.body.getReader()
          for (;;) { const next = await reader.read(); if (next.done) break; chunks++; bytes += next.value.length; await handle.write(next.value) }
        } catch { /* stopped */ } finally { clearTimeout(timer); await handle.close() }
        return { chunks, MB: round(bytes / 1048576, 2), meanChunkKB: round(bytes / Math.max(1, chunks) / 1024, 1), file: describeFlv(path) }
      })
      report.plainCopy = { ...copy, ...copy.result, result: undefined, MBps: round(copy.result.MB / copy.seconds, 2) }
      const tidy = await measure(() => record('one', [one], SECONDS))
      report.oneStream = { ...tidy, result: undefined, runs: tidy.result.runs, files: tidy.result.files.map(file => describeFlv(file.path)) }
      report.oneStream.MBps = round(report.oneStream.files.reduce((sum, file) => sum + file.MB, 0) / tidy.seconds, 2)

      // Splitting: a new file every 6 seconds of picture, each starting on a keyframe behind its own header.
      const split = await record('split', [one], Math.max(SECONDS, 20), 6000)
      report.split = { runs: split.runs, files: split.files.map(file => describeFlv(file.path)) }

      // How fast the tidying itself goes, and which way of writing costs less: a saved file pushed through again in
      // 16 KiB chunks, as fast as the disk takes it.
      const sample = readFileSync(join(dir, 'plain.flv'))
      const replay = async (name, makeSink) => {
        let passes = 0, bytes = 0
        const run = await measure(async () => {
          const until = performance.now() + 4000
          while (performance.now() < until) {
            const sink = await makeSink(join(dir, `${name}-${passes++}.flv`))
            const remux = new FlvRemuxer({ write: piece => sink.write(piece), tag: () => sink.mark() })
            for (let at = 0; at < sample.length; at += 16384) { remux.push(sample.subarray(at, Math.min(sample.length, at + 16384))); if (sink.due) await sink.flush() }
            await sink.close(); bytes += sample.length
          }
        })
        return { MBps: round(bytes / 1048576 / run.seconds), cpuPercentOfOneCore: run.cpuPercentOfOneCore, loopDelayMs: run.loopDelayMs }
      }
      // The same collecting, written as the pieces they came in (one vectored write) instead of one joined buffer.
      const vectored = async path => {
        const handle = await open(path, 'w'), pieces = []
        let waiting = 0, safe = 0, safeBytes = 0
        return { write: piece => { pieces.push(piece); waiting += piece.length }, mark: () => { safe = pieces.length; safeBytes = waiting }, get due() { return safeBytes >= 262144 },
          flush: async () => { if (!safe) return; const out = pieces.splice(0, safe); waiting -= safeBytes; safe = 0; safeBytes = 0; await handle.writev(out) },
          close: async function () { await this.flush(); await handle.close() } }
      }
      const nothing = async () => ({ write() {}, mark() {}, due: false, flush: async () => {}, close: async () => {} })
      report.tidying = { sampleMB: round(sample.length / 1048576, 2), noWriting: await replay('none', nothing), joinedWrite: await replay('joined', async path => new PartFile(path)), vectoredWrite: await replay('vectored', vectored) }
    }
    report.hls = []
    for (const item of hls) {
      const one = await measure(() => record(`hls${item.container}${item.codec}`, [item], SECONDS, 8000))
      report.hls.push({ kind: `HLS ${item.container} ${item.codec}`, ...one, result: undefined, runs: one.result.runs, files: one.result.files.map(file => file.path.endsWith('.mp4') ? describeMp4(file.path) : { MB: round(sizeOf(file.path) / 1048576, 2) }) })
    }
    for (const count of HLS_ONLY || MANAGER_ONLY ? [] : [4, 8]) {
      if (sources.length < count) { report[`streams${count}`] = `only ${sources.length} live rooms found`; continue }
      const many = await measure(() => record(`many${count}`, sources.slice(0, count), SECONDS))
      const total = many.result.files.reduce((sum, file) => sum + sizeOf(file.path), 0)
      report[`streams${count}`] = { ...many, result: undefined, MBps: round(total / 1048576 / many.seconds, 2), ends: many.result.runs.map(run => `${run.kind}: ${run.end}${run.error ? ' ' + run.error : ''}, ${round(run.ms / 1000)} s`) }
    }

    // The whole of it, as the app runs it: one room on the automatic list (found live by the regular look), one
    // started by hand, a room number that does not exist; then everything stopped, as on quitting.
    if (!HLS_ONLY && sources.length >= 2) {
      const folder = join(dir, 'manager'), listed = sources[0].roomId, byHand = sources[1].roomId, changes = []
      const recorder = new Recorder({ playInfo: roomId => source(roomId), userAgent: UA, fetch: (url, init) => fetch(url, init), exists: existsSync, folder: () => folder,
        rooms: async ids => parseRoomBase(await api(`https://api.live.bilibili.com/xlive/web-room/v1/index/getRoomBaseInfo?${ids.map(id => `room_ids=${id}`).join('&')}&req_biz=web_room_componet`), ids),
        settings: () => ({ qn: 10000, splitMinutes: 0, autoRooms: [listed] }), changed: () => changes.push(performance.now()) })
      const started = performance.now(), phases = {}
      const watch = setInterval(() => { for (const item of recorder.list()) if (item.phase === 'recording' && phases[item.roomId] === undefined) phases[item.roomId] = Math.round(performance.now() - started) }, 50)
      const run = await measure(async () => {
        await recorder.tick()
        recorder.start(byHand)
        recorder.start(1)
        await wait(12_000)
        const before = recorder.list()
        const stopping = performance.now()
        await recorder.stopAll()
        return { before, stopMs: Math.round(performance.now() - stopping) }
      })
      clearInterval(watch)
      const saved = existsSync(folder) ? readdirSync(folder).flatMap(room => readdirSync(join(folder, room)).map(name => ({ folderNamed: /_\d+$/.test(room), name: /^\d{8}-\d{6}(-\d+)?\.(flv|mp4|ts)$/.test(name), ...(name.endsWith('.flv') ? describeFlv(join(folder, room, name)) : { MB: round(sizeOf(join(folder, room, name)) / 1048576, 2) }) }))) : []
      report.manager = { ...run, result: undefined, msUntilRecording: Object.values(phases), stopAllMs: run.result.stopMs, notifications: changes.length,
        states: run.result.before.map(item => ({ auto: item.auto, phase: item.phase, named: !!item.name, files: item.files, MB: round(item.bytes / 1048576, 2), seconds: round(item.ms / 1000), message: item.message })),
        leftAfterStop: recorder.list().map(item => ({ phase: item.phase, message: item.message })), files: saved }
    }

    // Do they play? Each kind of file is opened in a hidden page: FLV through the demuxer the app plays with, MP4 by
    // the browser itself. A file counts when the picture has a size and its time moves.
    const server = http.createServer((request, response) => {
      const name = decodeURIComponent(new URL(request.url, 'http://x').pathname.slice(1))
      const path = name === 'mpegts.js' ? join(root, 'node_modules/mpegts.js/dist/mpegts.js') : join(dir, name)
      if (name.includes('..') || !existsSync(path)) { response.writeHead(404).end(); return }
      const size = statSync(path).size, range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '')
      const head = { 'Content-Type': name.endsWith('.js') ? 'text/javascript' : name.endsWith('.mp4') ? 'video/mp4' : 'video/x-flv', 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes' }
      if (range) { const from = Number(range[1]), to = range[2] ? Number(range[2]) : size - 1; response.writeHead(206, { ...head, 'Content-Range': `bytes ${from}-${to}/${size}`, 'Content-Length': to - from + 1 }); createReadStream(path, { start: from, end: to }).pipe(response) }
      else { response.writeHead(200, { ...head, 'Content-Length': size }); createReadStream(path).pipe(response) }
    })
    await new Promise(done => server.listen(0, '127.0.0.1', done))
    const origin = `http://127.0.0.1:${server.address().port}`
    const plays = async name => {
      const win = new BrowserWindow({ show: false, width: 640, height: 360, webPreferences: { offscreen: true, backgroundThrottling: false } })
      try {
        await win.loadURL(`data:text/html,<video muted></video>`)
        return await win.webContents.executeJavaScript(`(async () => {
          const video = document.querySelector('video'), url = ${JSON.stringify(origin + '/' + encodeURIComponent(name))}
          if (url.endsWith('.flv')) {
            await new Promise((done, fail) => { const script = document.createElement('script'); script.src = ${JSON.stringify(origin + '/mpegts.js')}; script.onload = done; script.onerror = fail; document.head.append(script) })
            const player = mpegts.createPlayer({ type: 'flv', url, isLive: false }, { enableWorker: false })
            player.attachMediaElement(video); player.load()
          } else video.src = url
          const wait = ms => new Promise(done => setTimeout(done, ms))
          video.play().catch(() => {})
          for (let i = 0; i < 80 && !(video.videoWidth && video.currentTime > 1.5); i++) await wait(100)
          const seekable = video.seekable.length ? video.seekable.end(video.seekable.length - 1) : 0
          return { width: video.videoWidth, height: video.videoHeight, playedTo: +video.currentTime.toFixed(2), duration: Number.isFinite(video.duration) ? +video.duration.toFixed(2) : String(video.duration), bufferedFrom: video.buffered.length ? +video.buffered.start(0).toFixed(2) : null, error: video.error?.message }
        })()`)
      } catch (error) { return { error: String(error) } } finally { win.destroy() }
    }
    report.playback = {}
    const names = readdirSync(dir).filter(name => /\.(flv|mp4)$/.test(name))
    const pick = pattern => names.find(name => pattern.test(name) && sizeOf(join(dir, name)) > 200_000)
    for (const [label, name] of [['tidiedFlv', pick(/^one-.*\.flv$/)], ['secondSplitFile', names.filter(name => /^split-.*\.flv$/.test(name))[1]], ['plainCopy', pick(/^plain\.flv$/)], ['hlsMp4', pick(/^hlsfmp4avc-.*\.mp4$/)], ['hlsMp4SecondFile', names.filter(name => /^hlsfmp4avc-.*\.mp4$/.test(name))[1]]])
      if (name) report.playback[label] = await plays(name)
    server.close()

    const folder = join(root, 'test-results/recording')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'report.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify(report, null, 2))
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
}
