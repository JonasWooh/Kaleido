// Compare one selected room with the same session left alone. The loopback CDN
// measures actual media and playlist bytes. Nothing contacts the site.
const { app } = require('electron')
const { mkdirSync, readdirSync, statSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')
const { until } = require('../support/ui.cjs')

const rooms = Number(process.env.KALEIDO_REPLAY_ROOMS ?? 1)
const seconds = Number(process.env.KALEIDO_REPLAY_SECONDS ?? 52)
const keep = Number(process.env.KALEIDO_REPLAY_KEEP ?? 30)
const kind = process.env.KALEIDO_REPLAY_KIND ?? 'flv'
assert(Number.isInteger(rooms) && rooms >= 1 && rooms <= 8)
assert(Number.isInteger(seconds) && seconds >= 10 && seconds <= 3600)
assert([0, 30, 60, 120, 180, 300].includes(keep))
assert(['flv', 'hls'].includes(kind))
exports.seconds = seconds
exports.scenario = () => {
  let bytes = 0, selected = 0, requests = 0
  const upstreamHook = (_, response, id) => {
    requests++
    for (const key of ['write', 'end']) {
      const original = response[key]
      response[key] = function (data, ...args) {
        if (typeof data === 'string' || ArrayBuffer.isView(data)) {
          const n = Buffer.byteLength(data)
          bytes += n
          if (id === 201) selected += n
        }
        return original.call(this, data, ...args)
      }
    }
  }
  const research = async ({ dir, ui, views, win, hls, upstreamActive, roomConnections, rooms: opened }) => {
    const ids = [...opened.keys()]
    const folder = process.env.KALEIDO_UI_SHOTS || join(process.cwd(), 'test-results', 'replay-cost')
    const temp = join(dir, 'temporary-replay'), rows = []
    const files = () => readdirSync(temp, { withFileTypes: true }).filter(f => f.isFile()).map(f => join(temp, f.name))
    mkdirSync(folder, { recursive: true })
    const sample = async phase => {
      const videos = await ui.evaluate(`[...document.querySelectorAll(".player-source video")].map(v=>{
        const q=v.getVideoPlaybackQuality()
        return [v.currentTime,q.totalVideoFrames,q.droppedVideoFrames,v.videoWidth,v.readyState]
      })`)
      const processes = app.getAppMetrics().map(m => [m.type, m.memory.workingSetSize, m.cpu.percentCPUUsage])
      const { replay } = await ui.evaluate('window.api.recorder.get()')
      const cache = replay && { ...replay, disk: files().reduce((n, path) => n + (statSync(path, { throwIfNoEntry: false })?.size ?? 0), 0) }
      const row = { ts: Date.now(), phase, videos, processes, cpu: process.cpuUsage(), main: process.memoryUsage(),
        active: upstreamActive(), calls: [...roomConnections], requests, bytes, selected, hls: hls && { ...hls.requests }, cache }
      rows.push(row)
      return row
    }
    win.setSize(1360, 830)
    await ui.evaluate('window.api.player.setLimit(' + rooms + ')')
    for (const id of ids.slice(1)) {
      await ui.fill('.join-form input', String(id))
      await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
      await ui.click('.room-slot[data-room-id="' + id + '"] .player-toggle')
      await until(() => views.uiState(id)?.phase === 'playing', 'room ' + id)
    }
    await delay(2500)
    await sample('open')
    if (keep) await ui.evaluate(`window.api.recorder.replay(201,${keep})`)
    await delay(3000)
    const a = await sample('start'), start = performance.now()
    for (let t = 2; t < seconds; t += 2) {
      await delay(Math.max(0, start + t * 1000 - performance.now()))
      await sample('during')
    }
    await delay(Math.max(0, start + seconds * 1000 - performance.now()))
    const b = await sample('end')
    for (const id of ids) await ui.click('.room-slot[data-room-id="' + id + '"] [aria-label=关闭直播间]')
    await until(() => !upstreamActive() && (!keep || !files().length), 'streams and temporary files released')
    // HLS is idle between requests. The exit animation may still own its
    // picture even when there is no request in flight.
    await ui.wait('!document.querySelector(".player-source video")')
    const c = await sample('closed')
    const label = `${kind}-${rooms}-${keep}`
    writeFileSync(join(folder, label + '.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n')
    assert.equal(b.videos.length, rooms)
    assert.equal(c.videos.length, 0)
    assert(!c.cache)
    if (keep) {
      assert.equal(b.cache.message, undefined)
      assert(b.cache.ms > 0 && b.cache.ms <= keep * 1000)
      if (seconds >= keep + 10) assert.equal(b.cache.ms, keep * 1000)
    } else assert(!b.cache)
    if (!hls) assert.equal(b.calls.reduce((sum, [, n]) => sum + n, 0), rooms)
    assert(b.videos.every(([, frames], i) => frames > a.videos[i][1]))
    const delta = k => b.videos.reduce((sum, v, i) => sum + v[k] - a.videos[i][k], 0)
    console.log('PASS:', label, { seconds, Mbps: (b.bytes - a.bytes) * 8 / (b.ts - a.ts) / 1000,
      calls: b.requests - a.requests, frames: delta(1), dropped: delta(2), peak: Math.max(...rows.map(row => row.cache?.disk ?? 0)) })
  }
  research.withRecorder = true
  return { upstreamHook, research, roomIds: Array.from({ length: rooms }, (_, index) => index + 201),
    fixture: { width: 1280, height: 720, bitrate: 2500000, gop: 50, seconds: 6 }, hlsFixture: kind === 'hls' }
}
