// Audit item #32 (docs/audit-2026-12-17-modules.md, performance review C1): what the main process pays for passing live
// video through, and whether a change to that path pays for itself. On demand; not part of any test run.
//
//   bun tests/research/stream-path-ab.cjs --variants=base:node,work:node [--rounds=4] [--streams=8] [--seconds=60]
//   bun tests/research/stream-path-ab.cjs --variants=work:node,work:net --record
//
// A variant is <build>:<fetch>. Builds: `base` is the stream code at `--base=<ref>` (default HEAD), `work` the working
// tree. Fetch: `node` is the main process's global fetch (undici, as player-runtime.ts injects it), `net` Electron's
// net.fetch (Chromium's network stack). Runs alternate A B A B … (`--rounds` pairs), each a fresh Electron process.
// net.fetch opens at most 6 HTTP/1.1 connections to one host, and every stream here comes from the one local host: with
// more than 6 streams the 7th and later never start (seen 2026-12-18). Compare it at `--streams=6` or fewer.
//
// The CDN is a local HTTPS server in this (Bun) process, so its work never lands in the measured process: a real
// H.264 + AAC FLV (WebCodecs, tests/flv-fixture.cjs's generator) padded with H.264 filler data up to `--mbps` per
// stream, sent as a CDN does (the GOP from the last keyframe, then each tag as it falls due, checked every 20 ms).
// `--http` uses plain HTTP instead (no TLS in the main process). `--record` adds one recording of another room through
// the real recorder code (recorder/capture.ts, with its live tap), writing to a temporary folder. `--count-chunks` puts
// one more stream layer on each response to count what the network hands over (a diagnostic, not a comparison).
//
// The page plays every stream with mpegts.js configured close to LivePlayer.tsx (its back-buffer limits are left out:
// they change only the page's memory, not the main process), in a window placed beyond the right
// edge of every display (drawn, never seen, never focused). Measured over `--seconds` after `--warmup`: the CPU time of
// the main process's main thread (where its JS runs; read from this process with GetThreadTimes) and of the whole
// process, the event-loop delay (monitorEventLoopDelay; on Windows its low percentiles are the 15.6 ms timer tick) and
// a 50 ms tick's hold-ups over 25 and 50 ms, the CPU time of every Electron process, each stream's bytes (counted by the
// CDN) and its pictures (presented, dropped, gaps, stalls). Electron's main loop is not libuv's, so event-loop
// utilisation reads 0 there and is not used. The seconds since the last keyboard or mouse input are sampled every 2 s:
// a run with input in it is marked `userActive`. Not covered: a player started from a recording's live tap (the
// StreamProxy here has no `liveTap`), and cancelling one stream while the others go on.
// Each run's profile (and the `--record` recording in it, about 80 MB) is removed by tests/support/temp-dir.cjs once
// that run's process has ended: Chromium holds its files until then.
// Results: test-results/stream-path-ab/<time>/ (summary.json and one file per run).
const { spawn, spawnSync } = require('node:child_process')
const { join, resolve } = require('node:path')
const { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const root = resolve(__dirname, '../..')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
// Windows only (macos-port): the thread times are read through kernel32, and the window is kept off the desktop, where
// macOS allows none and would show it on a display instead.
if (process.platform !== 'win32') throw new Error('stream-path-ab.cjs runs on Windows only: it reads thread times through kernel32 and keeps its window off the desktop')

if (!process.versions.electron) {
  const args = Object.fromEntries(process.argv.slice(2).filter(arg => arg.startsWith('--')).map(arg => { const [key, value = 'true'] = arg.slice(2).split('='); return [key, value] }))
  const variants = (args.variants ?? 'base:node,work:node').split(',').map(spec => { const [build, fetch = 'node'] = spec.split(':'); return { name: spec, build, fetch } })
  for (const variant of variants) if (!['base', 'work'].includes(variant.build) || !['node', 'net'].includes(variant.fetch)) throw new Error(`Unknown variant ${variant.name}`)
  const options = { rounds: Number(args.rounds ?? 4), streams: Number(args.streams ?? 8), seconds: Number(args.seconds ?? 60), warmup: Number(args.warmup ?? 20),
    mbps: Number(args.mbps ?? 8), width: Number(args.width ?? 1920), height: Number(args.height ?? 1080), record: args.record === 'true', tls: args.http !== 'true',
    base: args.base ?? 'HEAD', countChunks: args['count-chunks'] === 'true', profile: args.profile === 'true' }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-'), base = join(root, 'test-results/stream-path-ab'), output = join(base, stamp)
  mkdirSync(join(output, 'runs'), { recursive: true })

  // ---- Builds --------------------------------------------------------------------------------------------------
  const ENTRIES = ['src/main/stream-proxy.ts', 'src/main/recorder/capture.ts', 'src/main/live-tap.ts']
  const builds = {}
  for (const name of new Set(variants.map(variant => variant.build))) {
    let source = root
    if (name === 'base') {
      source = join(output, 'base-src'); mkdirSync(source, { recursive: true })
      const tar = join(output, 'base.tar')
      for (const [command, list] of [['git', ['archive', '-o', tar, options.base, 'src', 'tsconfig.json']], ['tar', ['-xf', tar, '-C', source]]]) {
        const result = spawnSync(command, list, { cwd: root, stdio: 'inherit', windowsHide: true })
        if (result.status !== 0) throw new Error(`${command} failed`)
      }
    }
    const outdir = join(output, `build-${name}`)
    const result = spawnSync('bun', ['build', ...ENTRIES, '--target=node', '--format=cjs', '--external=electron', `--outdir=${outdir}`], { cwd: source, stdio: 'inherit', windowsHide: true })
    if (result.status !== 0) throw new Error(`build ${name} failed`)
    const find = file => { const hit = [join(outdir, file), join(outdir, 'src/main', file), join(outdir, 'main', file)].find(existsSync); if (!hit) throw new Error(`${file} not built`); return hit }
    builds[name] = { proxy: find('stream-proxy.js'), capture: find('recorder/capture.js'), tap: find('live-tap.js') }
  }
  writeFileSync(join(output, 'builds.json'), JSON.stringify({ base: options.base, head: spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim(),
    dirty: spawnSync('git', ['status', '--short', 'src'], { cwd: root, encoding: 'utf8' }).stdout, builds }, null, 2))

  const electron = require('electron')
  const runElectron = env => new Promise((done, fail) => {
    const child = spawn(electron, ['--mute-audio', __filename], { cwd: root, stdio: 'inherit', windowsHide: true, env: { ...process.env, ...env } })
    child.on('error', fail); child.on('exit', code => done(code))
  })

  ;(async () => {
    // ---- Fixture: encoded once per size, then padded per bitrate -------------------------------------------------
    const fixtureFile = join(base, `fixture-${options.width}x${options.height}.json`)
    if (!existsSync(fixtureFile)) {
      const code = await runElectron({ KALEIDO_SPA: JSON.stringify({ generate: fixtureFile, width: options.width, height: options.height }) })
      if (code !== 0 || !existsSync(fixtureFile)) throw new Error('fixture generation failed')
    }
    const fixture = JSON.parse(readFileSync(fixtureFile, 'utf8'))
    const media = flvMedia(fixture, options.mbps)

    // ---- The CDN ---------------------------------------------------------------------------------------------------
    const tls = options.tls ? selfSigned() : undefined
    const connections = []
    const t0 = Date.now()
    const marks = new Map(), preflights = []
    const handler = (req, res) => {
      // The run tells when its window opens and closes; the CPU time of each of its threads is read then, from here.
      const mark = /^\/mark\?pid=(\d+)&phase=(\w+)/.exec(req.url)
      if (mark) { marks.set(`${mark[1]}:${mark[2]}`, { at: performance.now(), threads: threadTimes(Number(mark[1])) }); res.writeHead(204); res.end(); return }
      if (req.url === '/stats') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(connections)); return }
      const room = /^\/live\/(\d+)\.flv/.exec(req.url)?.[1]
      if (!room) { res.writeHead(404); res.end(); return }
      // net.fetch sends the Origin header as a browser would, and Chromium then holds the answer to CORS (Bilibili's
      // CDN answers its web player's cross-origin requests); undici does neither. A preflight is noted, not counted.
      const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET' }
      if (req.method === 'OPTIONS') { preflights.push({ room: Number(room), at: Date.now() - t0, headers: req.headers['access-control-request-headers'] }); res.writeHead(204, cors); res.end(); return }
      const connection = { id: connections.length, room: Number(room), run: Number(/[?&]run=(\d+)/.exec(req.url)?.[1]), bytes: 0, writes: 0, open: true, openedAt: Date.now() - t0,
        headers: { 'user-agent': req.headers['user-agent'], referer: req.headers.referer, origin: req.headers.origin, cookie: req.headers.cookie !== undefined, via: req.headers.via } }
      connections.push(connection)
      res.writeHead(200, { 'Content-Type': 'video/x-flv', ...cors })
      // Bun does not always tell a response that its client went away: every sign of it ends the connection.
      let stopPump = () => {}
      const end = () => { if (!connection.open) return; connection.open = false; connection.closedAt = Date.now() - t0; stopPump() }
      const write = bytes => { if (res.destroyed || res.socket?.destroyed || res.writableEnded) { end(); return } connection.bytes += bytes.length; connection.writes++; res.write(bytes) }
      for (const target of [res, req, res.socket]) { target?.on?.('close', end); target?.on?.('error', end) }
      serveFlv(media, fixture, t0, write, stop => { stopPump = stop; if (!connection.open) stop() })
    }
    const server = tls ? require('node:https').createServer({ key: tls.key, cert: tls.cert }, handler) : require('node:http').createServer(handler)
    // A connection Chromium resets mid-write must not take the CDN down (Bun 1.3.13 panicked on an unheard socket error).
    for (const event of ['clientError', 'tlsClientError', 'error']) server.on(event, () => {})
    server.on('connection', socket => socket.on('error', () => {}))
    server.on('secureConnection', socket => socket.on('error', () => {}))
    await new Promise(done => server.listen(0, '127.0.0.1', done))
    const upstream = `${tls ? 'https' : 'http'}://127.0.0.1:${server.address().port}`
    console.log(`CDN ${upstream}; ${options.streams} streams at ${options.mbps} Mb/s (${(media.videoBytesPerSecond * 8 / 1e6).toFixed(2)} video + ${(media.audioBytesPerSecond * 8 / 1e6).toFixed(2)} audio Mb/s)`)

    const runs = []
    for (let round = 0; round < options.rounds; round++) for (const variant of variants) {
      const index = runs.length + 1, resultFile = join(output, 'runs', `${String(index).padStart(2, '0')}-${variant.name.replace(':', '-')}.json`)
      const first = connections.length, firstPreflight = preflights.length
      console.log(`run ${index}: ${variant.name}`)
      const code = await runElectron({ KALEIDO_SPA: JSON.stringify({ ...options, variant: variant.name, fetch: variant.fetch, bundle: builds[variant.build], upstream, result: resultFile }) })
      await new Promise(done => setTimeout(done, 3000))
      const result = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, 'utf8')) : { error: `exit ${code}` }
      if (result.pid && marks.has(`${result.pid}:start`) && marks.has(`${result.pid}:end`)) result.threads = threadDelta(marks.get(`${result.pid}:start`), marks.get(`${result.pid}:end`))
      result.connections = connections.slice(first)
      // Anything of this run still being written to once its process is gone is a leak of the harness, not of the run.
      result.leftOpen = connections.slice(first).filter(c => c.open).length
      result.preflights = preflights.slice(firstPreflight)
      if (result.leftOpen) console.log(`  ! ${result.leftOpen} connections of this run still open`)
      writeFileSync(resultFile, JSON.stringify(result, null, 2))
      runs.push({ index, variant: variant.name, ...pick(result) })
      console.log('  ' + JSON.stringify(runs.at(-1)))
    }
    server.closeAllConnections?.(); server.close()
    const summary = { options, upstream: tls ? 'https (self-signed, local)' : 'http (local)', media: { videoMbps: media.videoBytesPerSecond * 8 / 1e6, audioMbps: media.audioBytesPerSecond * 8 / 1e6, width: fixture.width, height: fixture.height },
      runs, byVariant: Object.fromEntries(variants.map(variant => [variant.name, aggregate(runs.filter(run => run.variant === variant.name && !run.error))])) }
    writeFileSync(join(output, 'summary.json'), JSON.stringify(summary, null, 2))
    console.log(JSON.stringify(summary.byVariant, null, 2))
    console.log(`→ ${output}`)
    process.exit(0)
  })().catch(error => { console.error(error); process.exit(1) })

  /** CPU time (100 ns units) of every thread of a process, by thread id, through kernel32 (Bun FFI). */
  function threadTimes(pid) {
    const { dlopen, FFIType } = require('bun:ffi')
    const k = threadTimes.lib ??= dlopen('kernel32.dll', {
      CreateToolhelp32Snapshot: { args: [FFIType.u32, FFIType.u32], returns: FFIType.ptr },
      Thread32First: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
      Thread32Next: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
      OpenThread: { args: [FFIType.u32, FFIType.i32, FFIType.u32], returns: FFIType.ptr },
      GetThreadTimes: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
      CloseHandle: { args: [FFIType.ptr], returns: FFIType.i32 },
    }).symbols
    const out = {}, entry = new Uint32Array(7), times = [new BigUint64Array(1), new BigUint64Array(1), new BigUint64Array(1), new BigUint64Array(1)]
    const snapshot = k.CreateToolhelp32Snapshot(0x4, 0)
    entry[0] = 28
    for (let ok = k.Thread32First(snapshot, entry); ok; entry[0] = 28, ok = k.Thread32Next(snapshot, entry)) {
      if (entry[3] !== pid) continue
      const handle = k.OpenThread(0x0800, 0, entry[2])
      if (!handle) continue
      if (k.GetThreadTimes(handle, ...times)) out[entry[2]] = { created: Number(times[0][0]), kernel: Number(times[2][0]), user: Number(times[3][0]) }
      k.CloseHandle(handle)
    }
    k.CloseHandle(snapshot)
    return out
  }
  /** Per cent of one core over the window: the main thread (the oldest), every thread, and the busiest others. */
  function threadDelta(start, end) {
    const seconds = (end.at - start.at) / 1000, percent = ticks => +(ticks / 1e7 / seconds * 100).toFixed(2)
    const rows = Object.entries(end.threads).map(([tid, t]) => { const s = start.threads[tid]; return { tid: Number(tid), created: t.created, cpu: t.kernel + t.user - (s ? s.kernel + s.user : 0) } })
    const main = rows.reduce((a, b) => (a.created <= b.created ? a : b))
    return { seconds: +seconds.toFixed(1), main: percent(main.cpu), all: percent(rows.reduce((sum, row) => sum + row.cpu, 0)),
      others: rows.filter(row => row !== main).sort((a, b) => b.cpu - a.cpu).slice(0, 4).map(row => percent(row.cpu)) }
  }

  /** The few numbers a run is compared by. */
  function pick(result) {
    if (result.error) return { error: result.error }
    const loop = result.main.loopDelay, streams = result.streams
    return { idleMin: result.system.idleMin, userActive: result.system.userActive,
      p50: loop.p50, p95: loop.p95, p99: loop.p99, max: loop.max, mean: loop.mean, late25: result.main.lag.over25, late50: result.main.lag.over50,
      mainThread: result.threads?.main, mainCpu: result.main.cpuPercent,
      cpu: result.processes, mbps: +(streams.reduce((sum, stream) => sum + stream.mbps, 0) / streams.length).toFixed(2),
      dropped: streams.reduce((sum, stream) => sum + stream.dropped, 0), presented: streams.reduce((sum, stream) => sum + stream.presented, 0),
      gaps100: streams.reduce((sum, stream) => sum + stream.gapsOver100, 0), maxGap: Math.max(...streams.map(stream => stream.maxGap)),
      stalls: streams.reduce((sum, stream) => sum + stream.waiting, 0), errors: streams.reduce((sum, stream) => sum + stream.errors.length, 0),
      chunks: result.chunks }
  }
  function aggregate(rows) {
    const median = values => { const sorted = values.filter(Number.isFinite).sort((a, b) => a - b); return sorted.length ? +((sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2).toFixed(3) : null }
    const keys = ['p50', 'p95', 'p99', 'max', 'mean', 'late25', 'late50', 'mainThread', 'mainCpu', 'mbps', 'dropped', 'gaps100', 'maxGap', 'stalls', 'errors']
    const idle = rows.filter(row => !row.userActive)
    return { runs: rows.length, idleRuns: idle.length, median: Object.fromEntries(keys.map(key => [key, median(rows.map(row => row[key]))])),
      medianIdle: Object.fromEntries(keys.map(key => [key, median(idle.map(row => row[key]))])),
      processes: Object.fromEntries(['Browser', 'Utility', 'GPU', 'Tab'].map(type => [type, median(rows.map(row => row.cpu?.[type]))])) }
  }
  return
}

// ---- Electron -------------------------------------------------------------------------------------------------------
const config = JSON.parse(process.env.KALEIDO_SPA)
const { app, BrowserWindow, net, powerMonitor, protocol, screen, session } = require('electron')
const profile = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-stream-path-')))
app.setPath('userData', profile); app.setPath('sessionData', profile)
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
app.commandLine.appendSwitch('mute-audio')
app.on('window-all-closed', () => {})
protocol.registerSchemesAsPrivileged([{ scheme: 'kaleido-stream', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }])
process.on('uncaughtException', error => { console.error('Uncaught in the main process:', error); app.exit(1) })
const deadline = setTimeout(() => { console.error('stream-path-ab: run timed out'); app.exit(1) }, ((config.seconds ?? 0) + (config.warmup ?? 0) + 120) * 1000)

/** A window that is drawn but never seen or focused: beyond the right edge of every display (as video-in-dom E3). */
function awayWindow(width, height) {
  const win = new BrowserWindow({ show: false, width, height, skipTaskbar: true, focusable: false, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } })
  const beyond = () => { const edge = Math.max(...screen.getAllDisplays().map(display => display.bounds.x + display.bounds.width)); win.setPosition(edge + 200, 0) }
  beyond(); win.showInactive(); beyond()
  return win
}

app.whenReady().then(async () => {
  let code = 0
  try {
    if (config.generate) {
      const win = awayWindow(400, 300)
      // WebCodecs needs a secure context: a file: page is one.
      const page = join(profile, 'gen.html'); writeFileSync(page, '<meta charset="utf-8">'); await win.loadFile(page)
      const { generate } = require(join(root, 'tests/flv-fixture.cjs'))
      // Moving colour and noise blocks give the encoder something to spend bits on; filler data makes up the rest.
      const fixture = await win.webContents.executeJavaScript(generate({ width: config.width, height: config.height, bitrate: 6_000_000, gop: 50, seconds: 8 }))
      writeFileSync(config.generate, JSON.stringify(fixture))
      win.destroy()
    } else await measure()
  } catch (error) { console.error(error); code = 1 }
  finally {
    clearTimeout(deadline)
    for (const win of BrowserWindow.getAllWindows()) win.destroy()
    setTimeout(() => app.exit(code), 300)
  }
})

async function measure() {
  const { monitorEventLoopDelay, performance } = require('node:perf_hooks')
  const { StreamProxy } = require(config.bundle.proxy)
  if (config.tls) {
    // Test only: the local CDN's certificate is self-signed. Undici reads this at each connection; Chromium asks the session.
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
    session.defaultSession.setCertificateVerifyProc((request, done) => done(request.hostname === '127.0.0.1' ? 0 : -3))
  }
  const counted = { chunks: 0, bytes: 0 }
  const plain = config.fetch === 'net' ? (url, init) => net.fetch(url, init) : (url, init) => fetch(url, init)
  // `--count-chunks`: one more stream layer to count what the network hands over; a diagnostic run, not a comparison.
  const upstreamFetch = !config.countChunks ? plain : async (url, init) => {
    const response = await plain(url, init)
    if (!response.body) return response
    const counter = new TransformStream({ transform(chunk, controller) { counted.chunks++; counted.bytes += chunk.byteLength; controller.enqueue(chunk) } })
    return new Response(response.body.pipeThrough(counter), { status: response.status, headers: response.headers })
  }
  const rooms = Array.from({ length: config.streams }, (_, i) => 201 + i)
  const proxy = new StreamProxy({ requirePrepared: true, userAgent: UA, maxStreams: () => null, fetch: upstreamFetch,
    playInfo: async (roomId, qn) => ({ roomId, liveStatus: 1, qn: 10000, codec: 'avc', qualities: [{ qn: 10000, name: '原画' }], urls: [`${config.upstream}/live/${roomId}.flv?run=${process.pid}`] }) })
  protocol.handle('kaleido-stream', request => proxy.handle(request))

  // One recording of another room, through the recorder's own code and its live tap.
  const recording = new AbortController()
  let recorded
  if (config.record) {
    const { captureFlv } = require(config.bundle.capture), { LiveTap } = require(config.bundle.tap)
    let part = 0
    const folder = join(profile, 'recording'); mkdirSync(folder)
    const tap = new LiveTap(299, 10000, 'avc', Date.now, () => true)
    recorded = { bytes: 0 }
    captureFlv([`${config.upstream}/live/299.flv?run=${process.pid}`], { fetch: (url, init) => fetch(url, init), userAgent: UA, nextPath: ext => join(folder, `part-${part++}.${ext}`), splitMs: 0,
      progress: state => { recorded.bytes = state.bytes }, closing: () => {}, tap }, recording.signal, () => true).then(result => { recorded.end = result.end })
  }

  const mpegts = readFileSync(require.resolve('mpegts.js'), 'utf8')
  const columns = Math.ceil(Math.sqrt(rooms.length)), cell = { width: 400, height: 225 }
  const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#000;display:grid;grid-template-columns:repeat(${columns},${cell.width}px)}video{width:${cell.width}px;height:${cell.height}px}</style>
<script>${mpegts.replace(/<\/script/gi, '<\\/script')}</script><script>
  const players = {}
  window.play = (room, url) => {
    const video = document.createElement('video'); video.muted = true; video.autoplay = true; document.body.append(video)
    const s = players[room] = { video, errors: [], waiting: 0, stallMs: 0, waitingAt: 0, gaps: [], last: 0, presented: 0, counting: false }
    // Close to how LivePlayer.tsx starts a live FLV (without its back-buffer limits).
    const player = mpegts.createPlayer({ type: 'flv', isLive: true, url, hasAudio: true, hasVideo: true },
      { enableWorker: true, enableWorkerForMSE: false, enableStashBuffer: false, lazyLoad: false, autoCleanupSourceBuffer: true, liveSync: false, liveBufferLatencyChasing: false })
    s.player = player
    player.on(mpegts.Events.ERROR, (type, detail, info) => s.errors.push({ at: Math.round(performance.now()), type, detail, info: info && info.msg }))
    video.addEventListener('waiting', () => { if (s.counting && !s.waitingAt) { s.waitingAt = performance.now(); s.waiting++ } })
    video.addEventListener('playing', () => { if (s.waitingAt) { s.stallMs += performance.now() - s.waitingAt; s.waitingAt = 0 } })
    const frame = (now) => { if (s.counting) { if (s.last) s.gaps.push(now - s.last); s.presented++ } s.last = now; video.requestVideoFrameCallback(frame) }
    video.requestVideoFrameCallback(frame)
    player.attachMediaElement(video); player.load(); player.play().catch(() => {})
  }
  window.mark = () => { for (const s of Object.values(players)) { const q = s.video.getVideoPlaybackQuality(); s.from = { total: q.totalVideoFrames, dropped: q.droppedVideoFrames, time: s.video.currentTime }; s.counting = true; s.last = 0; s.gaps = []; s.presented = 0; s.waiting = 0; s.stallMs = 0; s.ahead = [] } }
  window.sample = () => { for (const s of Object.values(players)) { const b = s.video.buffered; if (b.length) s.ahead.push(b.end(b.length - 1) - s.video.currentTime) } }
  window.collect = () => Object.entries(players).map(([room, s]) => { const q = s.video.getVideoPlaybackQuality(); const gaps = s.gaps
    if (s.waitingAt) s.stallMs += performance.now() - s.waitingAt
    return { room: Number(room), decoded: q.totalVideoFrames - s.from.total, dropped: q.droppedVideoFrames - s.from.dropped, played: +(s.video.currentTime - s.from.time).toFixed(2), presented: s.presented,
      maxGap: Math.round(Math.max(0, ...gaps)), gapsOver100: gaps.filter(g => g > 100).length, waiting: s.waiting, stallMs: Math.round(s.stallMs),
      aheadMin: s.ahead.length ? +Math.min(...s.ahead).toFixed(2) : null, aheadAvg: s.ahead.length ? +(s.ahead.reduce((a, b) => a + b, 0) / s.ahead.length).toFixed(2) : null, errors: s.errors, size: [s.video.videoWidth, s.video.videoHeight] } })
  window.stopAll = () => { for (const s of Object.values(players)) { try { s.player.destroy() } catch {} } }
</script>`
  const page = join(profile, 'page.html'); writeFileSync(page, html)
  const win = awayWindow(columns * cell.width, Math.ceil(rooms.length / columns) * cell.height)
  const crashes = []
  win.webContents.on('render-process-gone', (_event, details) => crashes.push(details.reason))
  await win.loadFile(page)
  for (const roomId of rooms) {
    const owner = `research-${roomId}`
    await proxy.info(roomId, 10000, { hevc: false, av1: false }, { owner, codec: 'auto' })
    await win.webContents.executeJavaScript(`window.play(${roomId}, ${JSON.stringify(`kaleido-stream://live/${roomId}?qn=10000&owner=${owner}&n=${Date.now()}`)})`)
  }

  const idle = []
  const idleTimer = setInterval(() => idle.push(powerMonitor.getSystemIdleTime()), 2000)
  idle.push(powerMonitor.getSystemIdleTime())
  await new Promise(done => setTimeout(done, config.warmup * 1000))
  const stats = async () => (await fetch(`${config.upstream}/stats`)).json()
  // Every process's CPU time, by type (Browser = this main process, Utility = the network service among others).
  const cpuTimes = () => { const out = {}; for (const metric of app.getAppMetrics()) { const seconds = metric.cpu.cumulativeCPUUsage; if (Number.isFinite(seconds)) out[metric.type] = (out[metric.type] ?? 0) + seconds } return out }
  await win.webContents.executeJavaScript('window.mark()')
  const mark = async phase => { await fetch(`${config.upstream}/mark?pid=${process.pid}&phase=${phase}`) }
  await mark('start')
  const before = { stats: await stats(), cpu: process.cpuUsage(), processes: cpuTimes(), at: performance.now(), chunks: { ...counted } }
  // On Windows the loop's timers wake about every 15.6 ms, so the histogram's low percentiles are that granularity; a
  // 50 ms tick late by more than 25 ms is a real hold-up.
  const loop = monitorEventLoopDelay({ resolution: 1 }); loop.enable()
  const lag = { over25: 0, over50: 0, max: 0 }
  let tickAt = performance.now()
  const lagProbe = setInterval(() => { const now = performance.now(), late = now - tickAt - 50; tickAt = now; if (late > 25) lag.over25++; if (late > 50) lag.over50++; if (late > lag.max) lag.max = late }, 50)
  const sampler = setInterval(() => { void win.webContents.executeJavaScript('window.sample()').catch(() => {}) }, 1000)
  // `--profile`: the main thread's JS sampled over the window (a diagnostic run: the sampling costs time of its own).
  let inspector
  if (config.profile) {
    inspector = new (require('node:inspector').Session)(); inspector.connect()
    const post = (method, params) => new Promise((done, fail) => inspector.post(method, params, (error, value) => error ? fail(error) : done(value)))
    inspector.call = post
    await post('Profiler.enable'); await post('Profiler.setSamplingInterval', { interval: 200 }); await post('Profiler.start')
  }
  await new Promise(done => setTimeout(done, config.seconds * 1000))
  const profileSummary = inspector ? summarizeProfile((await inspector.call('Profiler.stop')).profile) : undefined
  loop.disable(); clearInterval(sampler); clearInterval(lagProbe)
  const elapsed = (performance.now() - before.at) / 1000
  const after = { cpu: process.cpuUsage(before.cpu), processes: cpuTimes(), chunks: { ...counted } }
  await mark('end')
  const streams = await win.webContents.executeJavaScript('window.collect()')
  const end = await stats()
  clearInterval(idleTimer); idle.push(powerMonitor.getSystemIdleTime())
  for (const stream of streams) {
    const mine = c => c.room === stream.room && c.run === process.pid
    const now = end.filter(mine), then = before.stats.filter(mine)
    const bytes = now.reduce((sum, c) => sum + c.bytes, 0) - then.reduce((sum, c) => sum + c.bytes, 0)
    stream.mbps = +(bytes * 8 / 1e6 / elapsed).toFixed(2)
    stream.connections = now.length
  }
  const ms = ns => +(ns / 1e6).toFixed(2)
  const result = { variant: config.variant, fetch: config.fetch, pid: process.pid, electron: process.versions.electron, startedAt: new Date().toISOString(), seconds: +elapsed.toFixed(1),
    system: { idle, idleMin: Math.min(...idle), userActive: Math.min(...idle) < config.warmup + config.seconds - 2 },
    main: { loopDelay: { p50: ms(loop.percentile(50)), p95: ms(loop.percentile(95)), p99: ms(loop.percentile(99)), max: ms(loop.max), mean: ms(loop.mean) },
      lag: { over25: lag.over25, over50: lag.over50, max: Math.round(lag.max) }, cpuPercent: +((after.cpu.user + after.cpu.system) / 1e6 / elapsed * 100).toFixed(2) },
    processes: Object.fromEntries(Object.entries(after.processes).map(([type, seconds]) => [type, +((seconds - (before.processes[type] ?? 0)) / elapsed * 100).toFixed(2)])),
    chunks: config.countChunks ? { perSecond: Math.round((after.chunks.chunks - before.chunks.chunks) / elapsed), averageBytes: Math.round((after.chunks.bytes - before.chunks.bytes) / Math.max(1, after.chunks.chunks - before.chunks.chunks)) } : undefined,
    recording: recorded, crashes, profile: profileSummary, streams }
  await win.webContents.executeJavaScript('window.stopAll()').catch(() => {})
  recording.abort()
  proxy.dispose()
  writeFileSync(config.result, JSON.stringify(result, null, 2))
}

/** Self time of a CPU profile by function and by where the code lives, in ms. */
function summarizeProfile(profile) {
  const self = new Map(profile.nodes.map(node => [node.id, 0]))
  for (let i = 0; i < profile.samples.length; i++) self.set(profile.samples[i], self.get(profile.samples[i]) + (profile.timeDeltas[i] ?? 0) / 1000)
  const byFunction = new Map(), byArea = new Map()
  const area = url => !url ? '(native or idle)' : url.includes('undici') ? 'undici' : url.includes('webstreams') ? 'web streams' : url.includes('internal/streams') ? 'node streams'
    : url.includes('electron/js2c') ? 'electron' : /stream-proxy|capture|live-tap/.test(url) ? 'app' : url.startsWith('node:') ? 'node other' : url.split(/[\\/]/).at(-1)
  for (const node of profile.nodes) {
    const ms = self.get(node.id), { functionName, url, lineNumber } = node.callFrame
    const key = `${functionName || '(anonymous)'} ${url ? url.split(/[\\/]/).at(-1) : ''}:${lineNumber + 1}`
    byFunction.set(key, (byFunction.get(key) ?? 0) + ms)
    const where = functionName === '(idle)' ? '(idle)' : functionName === '(program)' ? '(program)' : functionName === '(garbage collector)' ? '(gc)' : area(url)
    byArea.set(where, (byArea.get(where) ?? 0) + ms)
  }
  const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n).map(([key, ms]) => [key, Math.round(ms)])
  return { areas: top(byArea, 20), functions: top(byFunction, 40) }
}

// ---- The CDN's media (Bun side) ---------------------------------------------------------------------------------------
/** FLV tags of the fixture, each picture padded with H.264 filler data (NAL type 12) so the stream carries `mbps`. */
function flvMedia(fixture, mbps) {
  const audio = fixture.audio.map(a => ({ type: 8, ts: a.ts, key: false, body: Buffer.concat([Buffer.from([0xaf, 1]), Buffer.from(a.d, 'base64')]) }))
  const audioBytes = audio.reduce((sum, tag) => sum + tag.body.length, 0)
  const seconds = fixture.duration / 1000, frames = fixture.video.length
  const target = Math.max(0, mbps * 1e6 / 8 * seconds - audioBytes)
  const coded = fixture.video.map(v => Buffer.from(v.d, 'base64')), codedBytes = coded.reduce((sum, b) => sum + b.length, 0)
  const pad = Math.max(0, Math.round((target - codedBytes) / frames))
  const filler = size => { const nal = Buffer.alloc(4 + size, 0xff); nal.writeUInt32BE(size, 0); nal[4] = 0x0c; nal[nal.length - 1] = 0x80; return nal }
  const video = fixture.video.map((v, i) => ({ type: 9, ts: v.ts, key: v.key, body: Buffer.concat([Buffer.from([v.key ? 0x17 : 0x27, 1, 0, 0, 0]), coded[i], ...(pad > 8 ? [filler(pad)] : [])]) }))
  const tags = [...video, ...audio].sort((a, b) => a.ts - b.ts || b.type - a.type)
  return { tags, videoBytesPerSecond: video.reduce((sum, tag) => sum + tag.body.length, 0) / seconds, audioBytesPerSecond: audioBytes / seconds }
}

function tag(type, ts, body) {
  const head = Buffer.alloc(11)
  head[0] = type; head.writeUIntBE(body.length, 1, 3); head.writeUIntBE(ts & 0xffffff, 4, 3); head[7] = (ts >>> 24) & 0xff
  const previous = Buffer.alloc(4); previous.writeUInt32BE(11 + body.length)
  return Buffer.concat([head, body, previous])
}

/** As tests/flv-fixture.cjs's liveFlv: the GOP from the last keyframe, then the tags as they fall due, one write per 20 ms. */
function serveFlv(media, fixture, t0, write, onClose) {
  const D = fixture.duration, tags = media.tags
  const now = Date.now() - t0
  let loop = Math.floor(now / D), i = 0
  const pos = now % D
  tags.forEach((m, index) => { if (m.type === 9 && m.key && m.ts <= pos) i = index })
  write(Buffer.concat([Buffer.from([0x46, 0x4c, 0x56, 0x01, 0x05, 0, 0, 0, 9, 0, 0, 0, 0]),
    tag(9, 0, Buffer.concat([Buffer.from([0x17, 0, 0, 0, 0]), Buffer.from(fixture.vdesc, 'base64')])),
    tag(8, 0, Buffer.concat([Buffer.from([0xaf, 0]), Buffer.from(fixture.adesc, 'base64')]))]))
  const pump = () => {
    const live = Date.now() - t0
    for (;;) {
      const m = tags[i], ts = loop * D + m.ts
      if (ts > live) break
      write(tag(m.type, ts, m.body))
      if (++i >= tags.length) { i = 0; loop++ }
    }
  }
  pump()
  const timer = setInterval(pump, 20)
  onClose(() => clearInterval(timer))
}

/** A self-signed certificate for 127.0.0.1 (P-256), built here: no openssl on this machine. Test only. */
function selfSigned() {
  const { generateKeyPairSync, sign } = require('node:crypto')
  const length = n => n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255])
  const der = (type, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([type]), length(body.length), body]) }
  const seq = (...parts) => der(0x30, ...parts)
  const oid = text => { const a = text.split('.').map(Number), bytes = [40 * a[0] + a[1]]; for (const v of a.slice(2)) { const enc = [v & 0x7f]; let x = v >> 7; while (x) { enc.unshift((x & 0x7f) | 0x80); x >>= 7 } bytes.push(...enc) } return der(0x06, Buffer.from(bytes)) }
  const utc = date => der(0x17, Buffer.from(date.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'))
  const name = cn => seq(der(0x31, seq(oid('2.5.4.3'), der(0x0c, Buffer.from(cn)))))
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const algorithm = seq(oid('1.2.840.10045.4.3.2'))
  const san = seq(oid('2.5.29.17'), der(0x04, seq(der(0x87, Buffer.from([127, 0, 0, 1])))))
  const tbs = seq(der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, Buffer.from([1])), algorithm, name('127.0.0.1'),
    seq(utc(new Date(Date.now() - 86400_000)), utc(new Date(Date.now() + 30 * 86400_000))), name('127.0.0.1'), publicKey.export({ type: 'spki', format: 'der' }), der(0xa3, seq(san)))
  const certificate = seq(tbs, algorithm, der(0x03, Buffer.concat([Buffer.from([0]), sign('sha256', tbs, privateKey)])))
  return { cert: `-----BEGIN CERTIFICATE-----\n${certificate.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }
}
