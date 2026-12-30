// E3: first play of a 4/6-room 一大多小 wall. All video, including the small
// rendition, is encoded here before timing starts. No saved user profile or remote source.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')
const { liveFlv } = require('../../flv-fixture.cjs')

const ORIGINAL = 10000, SMALL = 250
const qualities = [{ qn: ORIGINAL, name: '1080P 原画' }, { qn: SMALL, name: '720P 超清' }]

function rendition({ built, encoded }, width, height, bitrate) {
  const { FlvTagReader, TAG_VIDEO, tagBytes } = require(join(built, 'main/flv-tags.js'))
  // Same moving scene and GOPs at both sizes. This optional probe needs FFmpeg with libx264.
  const file = execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-filter_threads', '2',
    '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=25', '-vf', `scale=${width}:${height}`, '-frames:v', '100',
    '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-b:v', bitrate, '-maxrate', bitrate,
    '-bufsize', bitrate, '-pix_fmt', 'yuv420p', '-g', '25', '-bf', '0', '-sc_threshold', '0',
    '-flvflags', 'no_duration_filesize', '-f', 'flv', 'pipe:1'], { windowsHide: true, maxBuffer: 16 << 20 })
  const video = []
  let vdesc
  const reader = new FlvTagReader(tag => {
    if (tag.type !== TAG_VIDEO) return
    const data = Buffer.from(tagBytes(tag)), d = data.subarray(16, -4).toString('base64')
    if (tag.config) vdesc = d
    else if (data[12] === 1) video.push({ d, ts: tag.ts, key: tag.key })
  })
  reader.push(file)
  assert.ok(vdesc && encoded.duration === 4000 && video.length === 100)
  assert.deepEqual(video.filter(s => s.key).map(s => s.ts), [0, 1000, 2000, 3000])
  return { ...encoded, width, height, vdesc, video }
}

// Runs in the page. Start on the click opening the wall. Track compositor
// submissions separately from UI frames, with no texture reads in a timed run.
function watch(ids) {
  const rooms = Object.fromEntries(ids.map(id => [id, { times: [], decode: [], waits: 0, losses: 0 }]))
  let start, frame, active = true
  const gaps = []
  function tick(now) {
    if (!active) return
    if (frame !== undefined) gaps.push(now - frame)
    frame = now
    for (const id of ids) {
      const room = rooms[id]
      if (room.video) {
        if (room.presented !== undefined && now - start >= room.presented) {
          // A compositor submission can precede the player becoming visible.
          // Count only a visible-to-hidden transition as an interruption.
          const hidden = room.video.style.visibility !== 'visible' || room.video.readyState < 2
          if (!hidden) room.first ??= now - start
          if (hidden && room.hidden === false) room.losses++
          room.hidden = hidden
        }
        continue
      }
      const video = window.__playerProbe.room(id)?.video
      if (!video) continue
      room.video = video
      video.addEventListener('waiting', () => { if (room.first !== undefined) room.waits++ })
      function show(_time, info) {
        if (!active) return
        room.presented ??= info.expectedDisplayTime - start
        room.times.push(info.expectedDisplayTime)
        if (Number.isFinite(info.processingDuration)) room.decode.push(info.processingDuration * 1000)
        video.requestVideoFrameCallback(show)
      }
      video.requestVideoFrameCallback(show)
    }
    requestAnimationFrame(tick)
  }
  document.querySelector('.wall-trigger').addEventListener('click', () => {
    start = performance.now()
    requestAnimationFrame(tick)
  }, { once: true, capture: true })
  window.wallMeasure = {
    // Timed separately from the steady wall. Listening and promotion keep
    // the same media stream. Only the explicit selection may reopen it.
    promote(id) {
      const tile = document.querySelector(`.wall-tile[data-room-id="${id}"]`)
      const video = rooms[id].video, before = video.currentTime
      let hiddenFrames = 0, active = true
      function check() {
        if (!active) return
        if (!video.isConnected || video.style.visibility !== 'visible' || video.readyState < 2) hiddenFrames++
        requestAnimationFrame(check)
      }
      check()
      tile.click()
      tile.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      this.moved = () => {
        active = false
        return { hiddenFrames, same: video === tile.querySelector('video'), advanced: video.currentTime - before }
      }
    },
    select(id, quality, height) {
      const select = document.querySelector(`.wall-tile[data-room-id="${id}"] select[aria-label="清晰度"]`)
      const video = rooms[id].video, at = performance.now()
      let hidden, blankMs = 0
      const check = () => {
        const t = performance.now(), visible = video.style.visibility === 'visible' && video.readyState >= 2
        if (!visible) hidden ??= t
        else if (hidden !== undefined) { blankMs += t - hidden; hidden = undefined }
        if (visible && video.videoHeight === height && !video.paused) this.selected = { quality, ms: t - at, blankMs }
        else requestAnimationFrame(check)
      }
      select.value = String(quality)
      select.dispatchEvent(new Event('change', { bubbles: true }))
      requestAnimationFrame(check)
    },
    ready: () => ids.every(id => rooms[id].first !== undefined),
    // testsrc2 always has colour. Check actual source pixels after timing
    // to keep texture readback and its synchronization out of the measurements.
    black() {
      const canvas = new OffscreenCanvas(16, 9), ctx = canvas.getContext('2d', { willReadFrequently: true })
      return ids.filter(id => {
        const video = rooms[id].video, bounds = video.getBoundingClientRect()
        if (!video.isConnected || !bounds.width || !bounds.height || video.style.visibility === 'hidden' || video.readyState < 2) return true
        ctx.drawImage(video, 0, 0, 16, 9)
        return !ctx.getImageData(0, 0, 16, 9).data.some((channel, i) => i % 4 !== 3 && channel > 0)
      })
    },
    sample(begin) {
      active = begin
      const ui = gaps.splice(0)
      const data = ids.map(id => {
        const { video, times, decode, first, waits } = rooms[id]
        const { droppedVideoFrames, totalVideoFrames } = video.getVideoPlaybackQuality()
        return { id, first, presented: rooms[id].presented, waits, losses: rooms[id].losses, decode: decode.splice(0), times: times.splice(0), dropped: droppedVideoFrames, total: totalVideoFrames,
          width: video.videoWidth, height: video.videoHeight, muted: video.muted, time: video.currentTime, same: video === window.__playerProbe.room(id)?.video }
      })
      return { ui, data }
    },
  }
}

module.exports = async ({ harness, report, option, gpuTimes, gpuWork }) => {
  const count = Number(option('streams')), ids = Array.from({ length: count }, (_, i) => 201 + i)
  const variant = option('quality', 'original'), seconds = Number(option('seconds', 30)), settle = Number(option('settle', 5))
  assert.ok(['original', 'small'].includes(variant) && Number.isInteger(seconds) && seconds >= 4 && Number.isFinite(settle) && settle >= 0)
  const calls = [], bytes = Object.fromEntries(ids.map(id => [id, 0]))
  let streams, port
  const sourceFactory = async (roomId, qn) => {
    calls.push({ roomId, qn })
    return { roomId, liveStatus: 1, qn, qualities, codec: 'avc', urls: [`http://127.0.0.1:${port}/${qn}/${roomId}`] }
  }
  const upstreamHook = (request, response, id) => {
    const serve = streams.get(Number(request.url.split('/')[1]))
    response.writeHead(200, { 'Content-Type': 'video/x-flv' })
    serve({ on: response.on.bind(response), write: chunk => { bytes[id] += chunk.byteLength; return response.write(chunk) } })
    return true
  }

  return harness({ roomIds: ids, autoplay: false, sourceFactory, upstreamHook,
    fixture: { savedPreferences: { 'wall.smallQuality.v1': String(variant === 'small'), 'wall.layout.v1': 'spotlight', 'wall.main.v1': String(ids[0]) } },
    research: async context => {
      const ab = require('./ab.cjs')(context, 'b'), { win, ui, views } = context
      port = context.port
      const high = rendition(context, 1920, 1080, '6000k'), low = rendition(context, 1280, 720, '2500k')
      views.setLimit(null)
      for (const id of ids) await ab.join(id, false)
      await ui.evaluate(`(${watch})(${JSON.stringify(ids)})`)
      streams = new Map([[ORIGINAL, liveFlv(high)], [SMALL, liveFlv(low)]])
      await ui.click('.wall-trigger')
      await ab.until(() => ui.evaluate('window.wallMeasure.ready()'), 'first frame in every wall tile', 20000)
      await ab.delay(settle * 1000)
      const main = await ui.evaluate('Number(document.querySelector(".wall-tile.is-main")?.dataset.roomId)')
      assert.equal(main, ids[0])
      const heard = () => views.playbackState().rooms.filter(room => room.listening).map(room => room.roomId)
      assert.deepEqual(heard(), [main])
      const beforeGpu = process.platform === 'darwin' ? await gpuTimes() : null
      const before = await ui.evaluate('window.wallMeasure.sample(true)'), prior = { ...bytes }
      const start = performance.now(), cpu = []
      ab.processes()
      for (let step = 1; step <= seconds; step++) {
        await ab.delay(Math.max(0, start + step * 1000 - performance.now()))
        cpu.push(ab.totals(ab.processes()).cpu)
      }
      const after = await ui.evaluate('window.wallMeasure.sample(false)'), elapsed = (performance.now() - start) / 1000
      const delivered = { ...bytes }, gpu = beforeGpu && gpuWork(beforeGpu, await gpuTimes(), elapsed, ab.processes().map(p => p.pid))
      const rooms = after.data.map((row, i) => {
        const { times, decode, ...room } = row, priorRoom = before.data[i]
        const gaps = times.slice(1).map((t, k) => t - times[k])
        const total = row.total - priorRoom.total, dropped = row.dropped - priorRoom.dropped
        return { ...room, total, dropped, startupDropped: priorRoom.dropped, waits: row.waits - priorRoom.waits,
          mbps: (delivered[row.id] - prior[row.id]) * 8e-6 / elapsed, mpx: total * row.width * row.height / 1e6 / elapsed,
          decodeMs: ab.percentile(decode, 0.5), decodeP95: ab.percentile(decode, 0.95), callbacks: times.length, lows: ab.lows([gaps], 80) }
      })
      const black = []
      for (let i = 0; i < 5; i++) {
        black.push(await ui.evaluate('window.wallMeasure.black()'))
        await ab.delay(100)
      }
      const info = report.wallQuality = {
        variant, count, seconds, settle, black, elapsed, calls: calls.slice(), main, heard: heard(), contentSize: win.getContentSize(), rooms,
        cpu: ab.mean(cpu), gpu, ui: ab.lows([after.ui]), first: Math.max(...rooms.map(room => room.first)),
        mbps: rooms.reduce((n, room) => n + room.mbps, 0), mpx: rooms.reduce((n, room) => n + room.mpx, 0),
        dropped: rooms.reduce((n, room) => n + room.dropped, 0), startupDropped: rooms.reduce((n, room) => n + room.startupDropped, 0),
      }
      assert.deepEqual(heard(), [main])
      assert.deepEqual(black.flat(), [])
      assert.equal(calls.length, count)
      assert.equal(context.connections(), count)
      for (const room of rooms) {
        assert.ok(room.same && room.first >= room.presented && room.lows)
        assert.equal(room.muted, room.id !== main)
        assert.equal(calls.find(c => c.roomId === room.id).qn, variant === 'small' && room.id !== main ? SMALL : ORIGINAL)
        assert.equal(room.height, variant === 'small' && room.id !== main ? 720 : 1080)
      }
      const last = ids.at(-1)
      await ui.evaluate(`window.wallMeasure.promote(${last})`)
      await ui.wait(`document.querySelector('.wall-tile[data-room-id="${last}"].is-main.is-listening')`)
      await ab.delay(750)
      info.promotion = await ui.evaluate('window.wallMeasure.moved()')
      assert.ok(info.promotion.same && info.promotion.advanced > 0)
      assert.equal(context.connections(), count)
      const upgrade = variant === 'small'
      await ui.evaluate(`window.wallMeasure.select(${last},${upgrade ? ORIGINAL : SMALL},${upgrade ? 1080 : 720})`)
      await ui.wait('window.wallMeasure.selected')
      info.switch = await ui.evaluate('window.wallMeasure.selected')
      assert.equal(context.connections(), count + 1)
      assert.deepEqual(heard(), [last])
      await ab.until(() => ab.source(last, 'video.currentTime >= 1 && !video.paused'), 'selected rendition keeps playing', 10000)
      console.log('Wall', JSON.stringify(info))
    },
  })
}
