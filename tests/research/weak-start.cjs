// Isolated Electron fixture. No Internet, credentials or real stream URLs.
// KALEIDO_WEAK_ROOMS=6 KALEIDO_WEAK_ROUNDS=5 bun run test:integration -- --suite=weak-start
const assert = require('node:assert/strict')
const { appendFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { until } = require('../support/ui.cjs')
const { liveFlv } = require('../flv-fixture.cjs')

const cases = ['healthy', 'headers', 'body', 'third', 'expired', 'denied', 'offline', 'shared', 'cancel', 'cached', 'repeat', 'mixed']
function options() {
  const rooms = Number(process.env.KALEIDO_WEAK_ROOMS ?? 6)
  const rounds = Number(process.env.KALEIDO_WEAK_ROUNDS ?? 1)
  const tracks = process.env.KALEIDO_WEAK_CASES?.split(',') ?? cases
  assert(Number.isSafeInteger(rooms) && rooms >= 1 && rooms <= 6)
  assert(Number.isSafeInteger(rounds) && rounds >= 1 && rounds <= 50)
  assert(tracks.length <= cases.length && tracks.every(t => cases.includes(t)))
  return { rooms, rounds, tracks }
}
exports.budget = () => 30000 + options().rounds * options().tracks.length * 30000

// One fixed-capacity backend shared by secondary lines. Each request needs
// 180 ms of service alone. When k compete, each makes progress at 1/k speed.
// Service stops on disconnect. This models contention for the first response,
// not packet loss or the player's subsequent download bandwidth.
function sharedOrigin() {
  const jobs = new Map()
  let last = performance.now(), timer
  function advance() {
    const now = performance.now()
    for (const job of jobs.values()) job.left -= (now - last) / jobs.size
    last = now
  }
  function schedule() {
    clearTimeout(timer)
    if (!jobs.size) return
    const next = Math.min(...Array.from(jobs.values(), job => job.left)) * jobs.size
    timer = setTimeout(() => {
      advance()
      for (const [response, job] of jobs) if (job.left <= 0) {
        jobs.delete(response)
        job.send()
      }
      schedule()
    }, Math.ceil(next))
  }
  return (response, send) => {
    advance()
    jobs.set(response, { left: 180, send })
    response.once('close', () => {
      if (!jobs.has(response)) return
      advance()
      jobs.delete(response)
      schedule()
    })
    schedule()
  }
}

function measure(ids) {
  // Measure first visible pictures in the same renderer clock as the click.
  const times = {}, pending = new Set(ids), videos = new Map()
  let frame
  document.querySelector('.wall-trigger').addEventListener('click', () => {
    const start = performance.now()
    function check() {
      for (const id of pending) {
        const video = document.querySelector(`.wall-tile[data-room-id="${id}"] video`)
        if (!video) continue
        let state = videos.get(id)
        if (state?.video !== video) {
          state = { video, presented: Infinity }
          videos.set(id, state)
          video.requestVideoFrameCallback((_now, info) => { state.presented = info.expectedDisplayTime })
        }
        if (performance.now() >= state.presented && video.style.visibility === 'visible' && video.readyState >= 2 && video.videoWidth > 0 && !video.paused) {
          times[id] = performance.now() - start
          pending.delete(id)
        }
      }
      if (pending.size) frame = requestAnimationFrame(check)
    }
    frame = requestAnimationFrame(check)
  }, { once: true, capture: true })
  window.weakStart = { times, finish: () => { cancelAnimationFrame(frame); return times } }
}

exports.run = async context => {
  const { rooms, rounds, tracks } = options()
  const ids = Array.from({ length: rooms }, (_, i) => i + 201)
  const folder = process.env.KALEIDO_UI_SHOTS
  if (folder) mkdirSync(folder, { recursive: true })
  let port, trial, epoch, serve, share
  const now = () => performance.now() - epoch
  // Mixed trial keeps an audible, already playing room beside five joins.
  const scenario = id => trial.kind === 'mixed'
    ? ['healthy', 'expired', 'denied', 'headers', 'body', 'third'][id - ids[0]] : trial.kind
  const stale = (kind, read) => kind === 'repeat' ? read <= 2 : (kind === 'expired' || kind === 'cached') && read === 1
  const profiles = new Map()
  const sourceFactory = async (id, qn, profile) => {
    profiles.set(id, [qn, profile])
    const kind = scenario(id)
    const read = trial.reads[id] = (trial.reads[id] ?? 0) + 1
    if (kind === 'offline') throw Object.assign(new Error('主播未开播'), { reason: 'offline' })
    const expires = stale(kind, read) && kind === 'cached' ? trial.until : Math.floor(Date.now() / 1000) + (stale(kind, read) ? -10 : 3600)
    const urls = [0, 1, 2].map(line => `http://127.0.0.1:${port}/${line}/${read}/${id}?expires=${expires}`)
    return { roomId: id, liveStatus: 1, qn, codec: 'avc', qualities: [{ qn, name: '原画' }], urls }
  }
  const upstreamHook = (req, res, id) => {
    const [, line, read] = req.url.split('/').map(Number)
    const row = { id, line, read, request: now() }
    const { requests } = trial, kind = scenario(id)
    requests.push(row)
    const pending = requests.filter(r => r.closed === undefined)
    const extra = pending.length - new Set(pending.map(r => r.id)).size
    trial.peak = Math.max(trial.peak, pending.length)
    trial.extra = Math.max(trial.extra, extra)
    let timer
    res.once('close', () => { clearTimeout(timer); row.closed = now() })
    const headers = () => {
      res.writeHead(200, { 'Content-Type': 'video/x-flv' })
      res.flushHeaders()
      row.headers = now()
    }
    const send = () => {
      if (res.destroyed) return
      if (stale(kind, read) || (kind === 'denied' && line === 0)) {
        row.rejected = 403
        row.headers = now()
        res.writeHead(403).end()
        return
      }
      if (!res.headersSent) headers()
      row.body = now()
      serve(res)
    }
    if (kind === 'body' && !line) headers()
    if (kind === 'shared' && line) share(res, send)
    else {
      const ms = kind === 'cancel' ? 4000
        : kind === 'shared' ? 1600
        : kind === 'third' && line < 2 ? 1500
        : (kind === 'headers' || kind === 'body') && !line ? 1350 : 45
      timer = setTimeout(send, ms)
    }
    return true
  }
  return require('../player-integration.cjs')({ ...context, roomIds: ids, autoplay: false, sourceFactory, upstreamHook,
    research: async details => {
      const { ui, views, proxy, upstreamActive, encoded } = details
      const ab = require('./video-in-dom/ab.cjs')(details, 'b')
      port = details.port
      views.setLimit(null)
      // Opening the very first wall also loads the lazy player modules. Keep
      // that result separately, then alternate forward and reverse order.
      for (let i = -1; i < rounds; i++) for (const kind of i < 0 ? ['healthy'] : i % 2 ? tracks.slice().reverse() : tracks) {
        trial = { kind, rooms, run: i + 1, reads: {}, peak: 0, extra: 0, requests: [] }
        share = sharedOrigin()
        serve = liveFlv(encoded, { connectionClock: true })
        for (const id of ids) await ab.join(id, false)
        if (kind === 'cached') {
          // Normal short cache hit, but the signatures expire before opening.
          trial.until = Math.floor(Date.now() / 1000) + 1
          await Promise.all(ids.map(id => proxy.info(id, ...profiles.get(id))))
          await until(() => Date.now() >= trial.until * 1000, 'cached addresses expired')
        }
        if (kind === 'mixed') {
          epoch = performance.now()
          await ui.click('.player-toggle')
          await ui.wait(`document.querySelector('.player-source video')?.currentTime > 0`)
          await until(() => views.uiState(ids[0])?.phase === 'playing', 'existing player')
          const heard = () => views.playbackState().rooms.some(room => room.roomId === ids[0] && room.listening)
          if (!heard()) {
            await ui.click('.player-volume-trigger')
            await ui.click('.player-volume-mute[aria-label="收听直播间"]')
            await until(heard, 'opt in to hearing the active room')
          }
          await ui.evaluate(`window.kept = { node: document.querySelector('.player-source video'), at: document.querySelector('.player-source video').currentTime }; void 0`)
        }
        const play = kind !== 'offline' && kind !== 'cancel'
        if (play) await ui.evaluate(`(${measure})(${JSON.stringify(ids)})`)
        if (kind !== 'mixed') epoch = performance.now()
        await ui.click('.wall-trigger')
        if (kind === 'offline') {
          await until(() => ids.every(id => views.uiState(id)?.phase === 'offline'), 'rooms offline')
          await delay(1100)
          assert.equal(trial.requests.length, 0)
          assert.ok(ids.every(id => trial.reads[id] === 1))
        } else if (kind === 'cancel') {
          await until(() => trial.requests.length > rooms, 'a second candidate is pending')
        } else {
          await until(async () => await ui.evaluate('Object.keys(window.weakStart.times).length') === rooms, `first frames ${kind}`, 20000)
          await until(() => upstreamActive() === rooms && ids.every(id => views.uiState(id)?.phase === 'playing'), 'one live source per room')
          trial.winners = trial.requests.filter(r => r.closed === undefined).map(r => [r.id, r.line, r.read])
          assert.equal(new Set(trial.winners.map(r => r[0])).size, rooms)
          if (kind === 'healthy') assert.equal(trial.requests.length, rooms)
          for (const id of ids) {
            const route = scenario(id)
            assert.equal(trial.reads[id], route === 'repeat' ? 3 : stale(route, 1) ? 2 : 1)
          }
          if (kind === 'mixed') {
            assert.deepEqual(views.playbackState().rooms.filter(room => room.listening).map(room => room.roomId), [ids[0]])
            assert.equal(trial.requests.filter(row => row.id === ids[0]).length, 1)
            await ui.wait(`window.kept.node === document.querySelector('.wall-tile[data-room-id="${ids[0]}"] video') && window.kept.node.currentTime > window.kept.at`)
            await ui.evaluate('delete window.kept')
          }
          if (kind === 'denied') assert.ok(trial.winners.every(([, line]) => line !== 0))
          if (kind === 'repeat') for (const id of ids) {
            const lastRejected = trial.requests.filter(r => r.id === id && r.read === 2).at(-1)
            const refreshed = trial.requests.find(r => r.id === id && r.read === 3)
            assert.ok(refreshed.request - lastRejected.headers >= 2900, 'second expiry still waits for the next retry')
          }
        }
        trial.first = play ? await ui.evaluate('window.weakStart.finish()') : {}
        trial.end = now()
        await ui.click('.wall-exit')
        await ui.wait('!document.querySelector(".monitor-wall")')
        for (const id of ids) await ui.click(`.room-slot[data-room-id="${id}"] [aria-label=关闭直播间]`)
        trial.roomsClosed = now()
        await until(() => upstreamActive() === 0 && proxy.streams === 0, 'all requests released')
        await ui.wait('!document.querySelector(".room-slot, .player-source video")')
        trial.released = now()
        if (kind === 'cancel') await delay(500)
        trial.teardown = now() - trial.end
        assert.ok(trial.requests.every(r => r.closed !== undefined))
        assert.equal(upstreamActive(), 0)
        assert.equal(proxy.streams, 0)
        if (folder) appendFileSync(join(folder, i < 0 ? 'cold.jsonl' : 'samples.jsonl'), JSON.stringify(trial) + '\n')
        console.log('weak-start', rooms, kind, i + 1, 'ms', Math.round(Math.max(0, ...Object.values(trial.first))),
          'requests', trial.requests.length, 'peak extras', trial.extra)
      }
    },
  })
}
