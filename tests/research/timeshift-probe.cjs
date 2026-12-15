// 回看 (looking back in a broadcast while it is recorded), on a real live stream: the app's own capture records a room
// and its own shift module (src/main/recorder/shift.ts) sends the recording again from earlier moments, to the library
// and the settings the app plays live streams with, in a window that is never shown. Measured: the time to the first
// picture after a jump back, whether playing runs on across the cut between two files, whether it keeps up once it
// reaches what is being written, how much the player takes in when nothing holds the sender back, and whether the
// recording is as sound as without it. The same things on a made-up stream, through the app's own bar, are
// tests/integration/shift.cjs.
// Read-only: the room list, the play address and the stream itself are GET requests; nothing is sent and no login is used.
//   bun tests/research/timeshift-probe.cjs [--room=<id>] [--split=15]
const { spawnSync } = require('node:child_process')
const { join, resolve } = require('node:path')
const root = resolve(__dirname, '../..')
if (!process.versions.electron) {
  const build = spawnSync('bun', ['tests/build-integration.ts', 'src/main/recorder/capture.ts', 'src/main/recorder/flv.ts', 'src/main/recorder/shift.ts', 'src/main/bili/stream.ts'], { cwd: root, stdio: 'inherit', windowsHide: true, env: process.env })
  if (build.status !== 0) process.exit(build.status ?? 1)
  const result = spawnSync(require('electron'), ['--mute-audio', '--autoplay-policy=no-user-gesture-required', __filename, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit', windowsHide: true, env: process.env })
  process.exit(result.status ?? 1)
} else {
  const { app, BrowserWindow } = require('electron')
  const { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const http = require('node:http')
  const dir = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-timeshift-probe-')))
  app.setPath('userData', dir); app.setPath('sessionData', dir)
  app.on('window-all-closed', () => {})
  const built = join(root, 'test-results/integration/main')
  const { captureFlv, captureHls } = require(join(built, 'recorder/capture.js'))
  const { inspectFlv } = require(join(built, 'recorder/flv.js'))
  const { locateShift, shiftLength, shiftResponse, shiftFrame, shiftPlaylist, shiftPiece, ShiftTape } = require(join(built, 'recorder/shift.js'))
  const { parsePlayInfo } = require(join(built, 'bili/stream.js'))
  const ROOM = Number(process.argv.find(arg => arg.startsWith('--room='))?.slice(7) ?? 0)
  const SPLIT_MS = Number(process.argv.find(arg => arg.startsWith('--split='))?.slice(8) ?? 15) * 1000
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
  const wait = ms => new Promise(done => setTimeout(done, ms))
  const round = (value, digits = 1) => +value.toFixed(digits)
  const api = async url => {
    if (!/^https:\/\/api\.live\.bilibili\.com\/(room\/v1\/Area\/getListByAreaID|xlive\/web-room\/v2\/index\/getRoomPlayInfo)\?/.test(url)) throw Error('not a listed read')
    const response = await fetch(url, { method: 'GET', headers: { 'User-Agent': UA, Referer: 'https://live.bilibili.com/' }, signal: AbortSignal.timeout(15000) })
    const body = await response.json()
    if (body.code !== 0) throw Error(`read failed (${body.code})`)
    return body.data
  }
  // H.264 over FLV only: what nearly every room gives, and what a hidden window decodes without a graphics card.
  const source = async roomId => parsePlayInfo(roomId, await api(`https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?${new URLSearchParams({ room_id: String(roomId), protocol: '0,1', format: '0,1,2', codec: '0,1', qn: '10000', platform: 'web', ptype: '8', dolby: '5', panorama: '1' })}`), { hevc: false, av1: false }, 10000)

  app.whenReady().then(async () => {
    const report = { at: new Date().toISOString(), splitSeconds: SPLIT_MS / 1000 }
    const rooms = ROOM ? [ROOM] : (await api('https://api.live.bilibili.com/room/v1/Area/getListByAreaID?areaId=0&sort=online&pageSize=30&page=1')).map(room => Number(room.roomid))
    // The recording, as the app makes it, split so that the cut between files is met too. A room whose FLV stream holds
    // sound alone (the app saves such a room's HLS stream in its place) is passed over: the first whose picture arrives.
    const pending = []
    let found, stop, tape, recording, files = 0
    for (const roomId of rooms) {
      let item
      try { item = await source(roomId) } catch { /* the next one */ }
      await wait(150)
      if (!item || item.liveStatus !== 1 || item.format !== undefined || item.codec !== 'avc' || !item.urls.length) continue
      const ending = new AbortController(), trial = new ShiftTape()
      trial.growing = true
      let over = false
      const saving = captureFlv(item.urls, { fetch: (url, init) => fetch(url, init), userAgent: UA, splitMs: SPLIT_MS, closing: done => pending.push(done.catch(() => {})),
        nextPath: () => join(dir, `part-${++files}.flv`), progress: () => {}, shift: trial.join() }, ending.signal, () => false).then(result => { trial.growing = false; over = true; return result })
      const until = performance.now() + 15_000
      while (!over && !shiftLength(trial.parts) && performance.now() < until) await wait(200)
      if (shiftLength(trial.parts)) { found = item; stop = ending; tape = trial; recording = saving; break }
      ending.abort(); await saving.catch(() => {})
    }
    if (!found) throw Error('no live FLV room with a picture to record')
    report.stream = { kind: `FLV ${found.codec}`, qn: found.qn, hosts: found.urls.length }
    const parts = tape.parts, shown = tape.source()
    const head = () => shiftLength(parts) ?? 0
    // The bar carries the end of the recording on by the clock between the times it is told of it (ShiftClock). That
    // holds if the recording's own clock keeps step with the one on the wall: read here four times a second as the
    // pages would be told, "when its newest picture arrived" less "its time on the recording". Steady after the
    // opening burst (a CDN sends some seconds at once to a new connection), it is a constant.
    const readings = []
    const reading = setInterval(() => { const last = tape.pieces().at(-1); if (last) readings.push({ at: Date.now(), to: last.to, epoch: last.end - last.to }) }, 250)

    // What the app serves through its stream protocol, here over HTTP for a page that is not the app's.
    const served = new Map()
    const server = http.createServer(async (request, response) => {
      const url = new URL(request.url, 'http://x')
      if (url.pathname === '/mpegts.js') { response.writeHead(200, { 'Content-Type': 'text/javascript', 'Access-Control-Allow-Origin': '*' }).end(readFileSync(join(root, 'node_modules/mpegts.js/dist/mpegts.js'))); return }
      if (url.pathname === '/page') { response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><body></body>'); return }
      if (url.pathname === '/hls.js') { response.writeHead(200, { 'Content-Type': 'text/javascript', 'Access-Control-Allow-Origin': '*' }).end(readFileSync(join(root, 'node_modules/hls.js/dist/hls.light.min.js'))); return }
      // What was saved from HLS, as the app lists it again: the list, and pieces of the files.
      if (url.pathname === '/list.m3u8' && segmented) {
        const start = locateShift(segmented.parts, Number(url.searchParams.get('t')))
        const list = start && shiftPlaylist(segmented, start, Date.now() - Number(url.searchParams.get('since')), (part, from, to) => `${origin}/piece?part=${part}&from=${from}&to=${to}`)
        segmentedLoads.lists++
        response.writeHead(list ? 200 : 404, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Access-Control-Allow-Origin': '*' }).end(list ?? ''); return
      }
      if (url.pathname === '/piece' && segmented) {
        const answer = await shiftPiece(segmented, Number(url.searchParams.get('part')), Number(url.searchParams.get('from')), Number(url.searchParams.get('to')))
        const bytes = Buffer.from(await answer.arrayBuffer())
        segmentedLoads.pieces++; segmentedLoads.bytes += bytes.length
        response.writeHead(answer.status, Object.fromEntries(answer.headers)).end(bytes); return
      }
      if (url.pathname !== '/shift') { response.writeHead(404).end(); return }
      const t = Number(url.searchParams.get('t')), start = locateShift(parts, t), note = { askedMs: t, startMs: start?.ms, bytes: 0 }
      served.set(url.searchParams.get('id'), note)
      const left = new AbortController()
      response.on('close', () => left.abort())
      const answer = shiftResponse(shown, t, left.signal, url.searchParams.get('pace') === '1' ? { now: Date.now } : { leadMs: Infinity })
      response.writeHead(answer.status, Object.fromEntries(answer.headers))
      try { for await (const piece of answer.body) { note.bytes += piece.length; if (!response.write(piece)) await new Promise(resolve => response.once('drain', resolve)) } } catch { /* the page left */ }
      response.end()
    })
    let segmented
    const segmentedLoads = { lists: 0, pieces: 0, bytes: 0 }
    await new Promise(done => server.listen(0, '127.0.0.1', done))
    const origin = `http://127.0.0.1:${server.address().port}`
    const win = new BrowserWindow({ show: false, width: 640, height: 360, webPreferences: { offscreen: true, backgroundThrottling: false } })
    // From this machine's own address, not a `data:` page: decoding a single frame (WebCodecs) is only there in a secure context.
    await win.loadURL(`${origin}/page`)
    await win.webContents.executeJavaScript(`new Promise((done, fail) => { const script = document.createElement('script'); script.src = ${JSON.stringify(origin + '/mpegts.js')}; script.onload = () => done(true); script.onerror = () => fail(Error('library')); document.head.append(script) })`)
    let requests = 0
    /** Plays from `t` on the recording's clock for `watchMs`, with the app's own player settings for a live FLV stream. */
    const play = async (t, watchMs, pace) => {
      const id = String(++requests)
      const seen = await win.webContents.executeJavaScript(`(async () => {
        const video = document.createElement('video'); video.muted = true; document.body.replaceChildren(video)
        const wait = ms => new Promise(done => setTimeout(done, ms))
        const began = performance.now()
        let error, loaded, moving, waiting = 0, startTime, maxAhead = 0
        const player = mpegts.createPlayer({ type: 'flv', isLive: true, url: ${JSON.stringify(`${origin}/shift?t=${Math.round(t)}&pace=${pace ? 1 : 0}&id=${id}`)}, hasAudio: true, hasVideo: true },
          { enableWorker: false, enableStashBuffer: false, lazyLoad: false, autoCleanupSourceBuffer: true, autoCleanupMaxBackwardDuration: 30, autoCleanupMinBackwardDuration: 10, liveSync: false, liveBufferLatencyChasing: false })
        player.on(mpegts.Events.ERROR, (...parts) => { error = parts.map(part => typeof part === 'string' ? part : JSON.stringify(part)).join(' ') })
        video.addEventListener('loadeddata', () => { loaded ??= performance.now() - began })
        video.addEventListener('waiting', () => { if (moving !== undefined) waiting++ })
        player.attachMediaElement(video); player.load(); video.play().catch(() => {})
        while (performance.now() - began < ${watchMs} + (moving ?? 4000) && !error) {
          await wait(50)
          if (video.buffered.length) {
            startTime ??= video.buffered.start(0)
            maxAhead = Math.max(maxAhead, video.buffered.end(video.buffered.length - 1) - video.currentTime)
            if (moving === undefined && video.videoWidth && video.currentTime > startTime + 0.1) moving = performance.now() - began
          }
        }
        const quality = video.getVideoPlaybackQuality?.()
        const result = { firstPictureMs: loaded === undefined ? null : Math.round(loaded), movingMs: moving === undefined ? null : Math.round(moving), width: video.videoWidth, height: video.videoHeight,
          mediaStartSeconds: startTime === undefined ? null : +startTime.toFixed(3), playedSeconds: startTime === undefined ? 0 : +(video.currentTime - startTime).toFixed(2),
          watchedSeconds: +((performance.now() - began - (moving ?? 0)) / 1000).toFixed(2), ranges: Array.from({ length: video.buffered.length }, (_, i) => [+video.buffered.start(i).toFixed(2), +video.buffered.end(i).toFixed(2)]),
          aheadAtEndSeconds: video.buffered.length ? +(video.buffered.end(video.buffered.length - 1) - video.currentTime).toFixed(2) : 0, maxAheadSeconds: +maxAhead.toFixed(2), stalls: waiting,
          frames: quality?.totalVideoFrames, dropped: quality?.droppedVideoFrames, error }
        try { player.destroy() } catch {}
        return result
      })()`)
      const note = served.get(id) ?? {}
      return { ...seen, startedSecondsBeforeAsked: note.startMs === undefined ? null : round((note.askedMs - note.startMs) / 1000, 2), sentMB: round((note.bytes ?? 0) / 1048576, 2),
        positionAtEndMs: note.startMs === undefined ? null : Math.round(note.startMs + seen.playedSeconds * 1000) }
    }

    try {
      // Two files finished and a third being written, so there is a past to go back to and a cut to cross.
      const need = SPLIT_MS * 2 + 6000, deadline = performance.now() + need + 45_000
      while (head() < need && performance.now() < deadline) await wait(250)
      if (head() < need) throw Error(`the recording did not get far enough (${Math.round(head() / 1000)} s; room ${found.roomId}; it ${JSON.stringify(await Promise.race([recording, wait(50).then(() => 'is still going')]))})`)
      report.recordedSecondsBeforeTests = round(head() / 1000)
      report.filesBeforeTests = parts.length

      const back = Math.min(25_000, head() - 3000)
      report.jumpBackUnpaced = { secondsBack: back / 1000, ...await play(head() - back, 6000, false) }
      report.jumpBackPaced = { secondsBack: back / 1000, ...await play(head() - back, 6000, true) }
      // From four seconds before the first cut, through it.
      report.acrossFiles = { from: 'four seconds before the first cut', ...await play(parts[1].base - 4000, 9000, true) }
      // At the newest picture, while the file grows: does it keep up, and how far behind what is recorded does it end?
      const follow = await play(head() - 3000, 12_000, true)
      report.followingTheWrite = { ...follow, behindRecordingAtEndSeconds: follow.positionAtEndMs === null ? null : round((head() - follow.positionAtEndMs) / 1000, 2) }
      // Jumps to scattered places, one after another: how long each takes to show its picture.
      const jumps = []
      for (const share of [0.1, 0.8, 0.35, 0.6, 0.02, 0.95]) { const result = await play(head() * share, 600, true); jumps.push({ at: `${Math.round(share * 100)}%`, firstPictureMs: result.firstPictureMs, movingMs: result.movingMs, startedSecondsBeforeAsked: result.startedSecondsBeforeAsked, error: result.error }) }
      report.jumps = jumps
      const moving = jumps.map(jump => jump.movingMs).filter(value => value !== null).sort((a, b) => a - b)
      report.jumpMovingMs = moving.length ? { fastest: moving[0], median: moving[Math.floor(moving.length / 2)], slowest: moving.at(-1) } : null

      // The small picture over the pointer: one keyframe read from the recording by the app's own module, decoded by
      // itself in the page as PlayerSeek.tsx does it (in software where the codec allows). How long each step takes.
      const stills = []
      for (const share of [0.15, 0.4, 0.65, 0.9, 0.41, 0.05]) {
        const asked = performance.now(), frame = await shiftFrame(shown, head() * share), read = performance.now() - asked
        if (!frame) { stills.push({ at: `${Math.round(share * 100)}%`, none: true }); continue }
        const seen = await win.webContents.executeJavaScript(`(async () => {
          const frame = ${JSON.stringify({ codec: frame.codec, description: Buffer.from(frame.description).toString('base64'), data: Buffer.from(frame.data).toString('base64') })}
          const bytes = text => Uint8Array.from(atob(text), char => char.charCodeAt(0)), description = bytes(frame.description), data = bytes(frame.data)
          let mode
          for (const how of ['prefer-software', 'no-preference']) if ((await VideoDecoder.isConfigSupported({ codec: frame.codec, description, hardwareAcceleration: how }).catch(() => ({}))).supported) { mode = how; break }
          if (!mode) return { unsupported: true }
          const began = performance.now()
          return new Promise(done => {
            const decoder = new VideoDecoder({ error: error => done({ mode, error: String(error) }), output: async picture => {
              const ratio = Math.min(160 / picture.displayWidth, 160 / picture.displayHeight), size = [picture.displayWidth, picture.displayHeight]
              const bitmap = await createImageBitmap(picture, { resizeWidth: Math.round(size[0] * ratio), resizeHeight: Math.round(size[1] * ratio), resizeQuality: 'low' })
              picture.close(); try { decoder.close() } catch {}
              done({ mode, decodeMs: Math.round(performance.now() - began), picture: size.join('x'), small: bitmap.width + 'x' + bitmap.height })
            } })
            decoder.configure({ codec: frame.codec, description, hardwareAcceleration: mode, optimizeForLatency: true })
            decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: 0, data }))
            decoder.flush().catch(error => done({ mode, error: String(error) }))
            setTimeout(() => done({ mode, error: 'no picture in 3 s' }), 3000)
          })
        })()`)
        stills.push({ at: `${Math.round(share * 100)}%`, codec: frame.codec, keyframeKB: round(frame.data.length / 1024), readMs: round(read), ...seen })
      }
      report.stills = stills

      // The same room's stream over HLS, where it has one at this quality: saved by the app's own capture, listed again
      // by its own module, played by hls.js with the app's settings. A new file every eight seconds, so a cut is met.
      const other = found.segmented?.find(item => item.codec === 'avc') ?? found.segmented?.[0]
      if (!other) report.hls = { none: 'this room has no HLS stream at this quality' }
      else {
        const tapeHls = new ShiftTape(), stopHls = new AbortController()
        let filesHls = 0
        tapeHls.growing = true
        const saving = captureHls(other.urls, other.container ?? 'fmp4', { fetch: (url, init) => fetch(url, init), userAgent: UA, splitMs: 8000, closing: done => pending.push(done.catch(() => {})),
          nextPath: extension => join(dir, `hls-${++filesHls}.${extension}`), progress: () => {}, shift: tapeHls.join() }, stopHls.signal).then(result => { tapeHls.growing = false; return result })
        segmented = tapeHls.source()
        try {
          const headHls = () => shiftLength(tapeHls.parts) ?? 0, until = performance.now() + 70_000
          while (headHls() < 26_000 && performance.now() < until) await wait(250)
          if (headHls() < 26_000) throw Error(`the HLS recording did not get far enough (${Math.round(headHls() / 1000)} s)`)
          await win.webContents.executeJavaScript(`new Promise((done, fail) => { const script = document.createElement('script'); script.src = ${JSON.stringify(origin + '/hls.js')}; script.onload = () => done(true); script.onerror = () => fail(Error('library')); document.head.append(script) })`)
          const asked = headHls() - 20_000, start = locateShift(tapeHls.parts, asked)
          const seen = await win.webContents.executeJavaScript(`(async () => {
            const video = document.createElement('video'); video.muted = true; document.body.replaceChildren(video)
            const wait = ms => new Promise(done => setTimeout(done, ms)), began = performance.now()
            let error, loaded, moving, waiting = 0, landed, eos = false
            const player = new Hls({ lowLatencyMode: false, liveDurationInfinity: true, liveSyncDurationCount: 2, maxLiveSyncPlaybackRate: 1, backBufferLength: 10, maxBufferLength: 10, enableWorker: false, startPosition: 0 })
            player.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) error = data.details })
            player.on(Hls.Events.BUFFER_EOS, () => { eos = true })
            video.addEventListener('loadeddata', () => { loaded ??= performance.now() - began })
            video.addEventListener('waiting', () => { if (moving !== undefined) waiting++ })
            player.loadSource(${JSON.stringify(`${origin}/list.m3u8?t=${start.ms}&since=${Date.now()}`)}); player.attachMedia(video); video.play().catch(() => {})
            const landing = ${(asked - start.ms) / 1000}
            while (performance.now() - began < 14000 + (moving ?? 5000) && !error) {
              await wait(50)
              const held = video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0
              if (landed === undefined && held >= landing + 0.2) { video.currentTime = landing; landed = performance.now() - began }
              if (landed !== undefined && moving === undefined && video.videoWidth && video.currentTime > landing + 0.1) moving = performance.now() - began
            }
            const quality = video.getVideoPlaybackQuality?.()
            const result = { firstPictureMs: loaded === undefined ? null : Math.round(loaded), landedMs: landed === undefined ? null : Math.round(landed), movingMs: moving === undefined ? null : Math.round(moving), width: video.videoWidth, height: video.videoHeight,
              playedSeconds: +(video.currentTime - landing).toFixed(2), watchedSeconds: +((performance.now() - began - (moving ?? 0)) / 1000).toFixed(2), stalls: waiting, dropped: quality?.droppedVideoFrames,
              ranges: Array.from({ length: video.buffered.length }, (_, i) => [+video.buffered.start(i).toFixed(2), +video.buffered.end(i).toFixed(2)]), saidOver: eos, error }
            try { player.destroy() } catch {}
            return result
          })()`)
          report.hls = { kind: `HLS ${other.container ?? 'fmp4'} ${other.codec}`, secondsBack: 20, startedSecondsBeforeAsked: round((asked - start.ms) / 1000, 2), ...seen, ...segmentedLoads,
            files: tapeHls.parts.map(part => ({ segments: part.segAt.length, canStartOn: part.keyAt.length, seconds: round(part.ms / 1000), closed: part.closed })),
            segmentSeconds: round((tapeHls.parts[0]?.segLength[0] ?? 0) / 1000, 2) }
        } catch (error) { report.hls = { error: String(error?.message ?? error) } } finally { stopHls.abort(); await saving.catch(() => {}) }
      }
    } finally {
      clearInterval(reading)
      stop.abort()
      // The opening burst: how much picture the first second of the connection brought. Then how far the recording's
      // clock strayed from the wall's once that was in (after five seconds), in ms.
      const begun = readings[0]?.at ?? 0, settled = readings.filter(item => item.at - begun > 5000).map(item => item.epoch)
      report.clock = { openingBurstSeconds: round((readings.find(item => item.at - begun >= 1000)?.to ?? 0) / 1000, 2), readings: settled.length,
        strayMs: settled.length ? { spread: Math.max(...settled) - Math.min(...settled), firstToLast: settled.at(-1) - settled[0] } : null }
      report.recording = await recording
      await Promise.allSettled(pending)
      server.close(); win.destroy()
    }
    // The reading must have left the recording as it would have been: every file whole, its length and keyframe list right.
    report.files = parts.map(part => { if (!existsSync(part.path)) return { missing: true }; const bytes = readFileSync(part.path), summary = inspectFlv(bytes)
      return { MB: round(bytes.length / 1048576, 2), startsAtSeconds: round(part.base / 1000, 2), seconds: round(summary.lastMs / 1000), complete: summary.complete, keyframes: summary.keyframes, keyframesNoted: part.keyAt.length, closed: part.closed,
        durationWritten: summary.duration === undefined ? null : round(summary.duration), indexSound: summary.index?.sound ?? null } })
    const spacing = parts.flatMap(part => part.keyMs.slice(1).map((ms, i) => ms - part.keyMs[i]))
    report.keyframeSpacingSeconds = spacing.length ? { median: round([...spacing].sort((a, b) => a - b)[Math.floor(spacing.length / 2)] / 1000, 2), longest: round(Math.max(...spacing) / 1000, 2) } : null

    const folder = join(root, 'test-results/timeshift')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'report.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify(report, null, 2))
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
}
