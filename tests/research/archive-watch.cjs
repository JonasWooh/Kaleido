// Opt-in offline workload. All media, SQLite files and renderer state belong to the test fixture.
// KALEIDO_WATCH_ROOMS=4 KALEIDO_WATCH_RECORDINGS=2 bun run test:integration -- --suite=archive-watch
const assert = require('node:assert/strict')
const { appendFileSync, mkdirSync, statSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { until } = require('../support/ui.cjs')
const { constant } = require('../support/limits.cjs')
const hitLimit = constant('src/renderer/src/historyWindow.ts', 'HISTORY_HIT_LIMIT')
const shot = require('../support/shots.cjs')
const param = (key, standard, min, max) => {
  const value = Number(process.env['KALEIDO_WATCH_' + key] ?? standard)
  assert(Number.isSafeInteger(value) && value >= min && value <= max, key)
  return value
}
const rooms = param('ROOMS', 1, 1, 8)
const pages = param('PAGES', 10, 1, 100)
const options = exports.options = {
  rooms, pages, seed: param('SEED', 1000000, pages * 50, 5000000), interval: param('INTERVAL', 300, 5, 3600),
  seconds: param('SECONDS', 60, 1, 86400), rate: param('RATE', 8, 1, 100), recordings: param('RECORDINGS', 0, 0, rooms),
  splitMinutes: param('SPLIT_MINUTES', 30, 1, 720)
}
exports.run = async ({ win, ui, built, dir, library, views, upstreamActive, roomConnections, broadcast, rooms: opened }) => {
  const { app, ipcMain } = require('electron')
  const load = name => require(join(built, 'main', name + '.js'))
  const file = join(dir, 'soak.sqlite')
  const client = new (load('archive-client').ArchiveClient)(file, join(built, 'main/archive-worker.js'))
  const failures = []
  const archive = new (load('buffered-archive').BufferedArchive)(client, error => failures.push(error))
  const ids = [...opened.keys()]
  const folder = process.env.KALEIDO_UI_SHOTS || join(process.cwd(), 'test-results', 'archive-watch')
  mkdirSync(folder, { recursive: true })
  const log = row => appendFileSync(join(folder, 'samples.jsonl'), JSON.stringify({ at: new Date(), ...row }) + '\n')
  const counts = new Map(ids.map(id => [id, 0]))
  let total = 0
  function events(roomId, count, ts) {
    counts.set(roomId, counts.get(roomId) + count)
    return { roomId, events: Array.from({ length: count }, () => {
      const serial = ++total
      return { id: String(serial), roomId, ts, kind: 'danmaku', uid: 1 + serial % 3001, uname: '观众 ' + (serial % 3001),
        text: '回放 ' + serial + (serial % 257 ? ' 这段很有意思' : ' 小众片段') }
    }) }
  }
  const writers = ids.slice(0, options.recordings)
  const record = code => ui.evaluate(`window.api.recorder.${code}`)
  const bytes = new Map()
  const catalog = join(dir, 'recordings.sqlite')
  const size = path => statSync(path, { throwIfNoEntry: false })?.size ?? 0
  async function checkFiles() {
    const last = await record('get()')
    assert.equal(last.recordings.length, 0)
    assert(!last.space)
    assert.equal(last.finished.length, writers.length)
    const { items, issue } = await library.list({ text: '' })
    assert(!issue, issue)
    assert.equal(items.length, writers.length)
    const results = []
    for (const roomId of writers) {
      const saved = last.finished.find(r => r.roomId === roomId)
      const entry = items.find(r => r.roomId === roomId)
      assert(saved && entry)
      assert.equal(entry.phase, 'saved')
      assert.equal(entry.gaps, 0)
      assert.equal(entry.files, saved.files)
      assert.equal(entry.bytes, saved.bytes)
      let count = 0, actual = 0
      for (;;) {
        const { files, more } = await library.details(entry.id, count)
        assert(files.length)
        for (const part of files) {
          assert.equal(part.number, ++count)
          assert.equal(part.state, 'ready')
          assert(!part.gap)
          const length = size(join(part.folder, part.filename))
          assert(length > 0)
          assert.equal(length, part.bytes)
          actual += length
        }
        if (!more) break
      }
      assert.equal(count, saved.files)
      assert.equal(actual, saved.bytes)
      assert(actual >= bytes.get(roomId))
      bytes.set(roomId, actual)
      results.push({ roomId, count, actual, duration: saved.ms })
    }
    return results
  }
  const debuggerApi = win.webContents.debugger
  debuggerApi.attach('1.3')
  const cdp = name => debuggerApi.sendCommand(name)
  let writing, workerMs, before, started, closed = false
  const sample = async (stage, data = {}) => {
    if (writers.length && stage !== 'stopped' && stage !== 'drained') {
      const snap = await record('get()')
      assert.deepEqual(new Set(snap.recordings.map(r => r.roomId)), new Set(writers))
      for (const r of snap.recordings) {
        assert.equal(r.phase, 'recording')
        assert(r.bytes >= (bytes.get(r.roomId) ?? 0))
        bytes.set(r.roomId, r.bytes)
      }
      data.parts = snap.recordings.map(r => [r.roomId, r.files])
      data.space = snap.space?.map(s => ({ rooms: s.rooms, rate: s.rate, remainingMs: s.remainingMs, warning: s.warning }))
    }
    const heap = (await cdp('Runtime.getHeapUsage')).usedSize
    await cdp('HeapProfiler.collectGarbage')
    const { usedSize, embedderHeapUsedSize } = await cdp('Runtime.getHeapUsage')
    const { Nodes, Documents, JSEventListeners } = Object.fromEntries((await cdp('Performance.getMetrics')).metrics.map(m => [m.name, m.value]))
    const hits = await ui.evaluate('document.querySelectorAll(".history-hit").length')
    const handles = process.getActiveResourcesInfo().sort()
    const videos = await ui.evaluate('[...document.querySelectorAll(".player-source video")].map(v=>{const q=v.getVideoPlaybackQuality();return [v.currentTime,q.totalVideoFrames,q.droppedVideoFrames]})')
    if (stage === 'saved') {
      assert.equal(videos.length, ids.length)
      assert(videos.every(([, frames]) => frames > 0))
    }
    if (stage === 'stopped' || stage === 'drained') {
      assert.equal(videos.length, 0)
      assert.equal(hits, 0)
      assert.equal(upstreamActive(), 0)
      assert.equal(size(file + '-wal'), 0)
      // querySelectorAll misses entire closed columns kept alive by a
      // renderer observer. Inspect the detached roots after collection.
      await cdp('DOM.enable')
      try {
        const { detachedNodes } = await cdp('DOM.getDetachedDomNodes')
        const retained = detachedNodes.filter(({ treeNode }) => treeNode.attributes?.some((name, i, attrs) =>
          i % 2 === 0 && name === 'class' && attrs[i + 1].split(' ').includes('room-slot')))
        assert.equal(retained.length, 0, 'detached room columns')
      } finally { await cdp('DOM.disable') }
    }
    const processes = app.getAppMetrics().map(m => [m.type, m.memory.workingSetSize, m.cpu.percentCPUUsage])
    log({ stage, elapsed: performance.now() - started, total, videos, hits, handles, active: upstreamActive(), connections: [...roomConnections], bytes: [...bytes],
      db: size(file), wal: size(file + '-wal'), catalogWal: size(catalog + '-wal'), heap, usedSize, embedderHeapUsedSize, Nodes, Documents, JSEventListeners, main: process.memoryUsage(), processes, ...data })
  }
  const search = async (pictures = false) => {
    await ui.click('.tools-trigger')
    await ui.click('.pop-menu:popover-open [aria-label=打开本地记录工具]')
    await ui.fill('[aria-label=搜索内容]', '回放')
    const times = []
    before = undefined
    for (let i = 0; i < pages; i++) {
      const ms = await ui.evaluate(`new Promise((resolve,reject)=>{
        const panel=document.querySelector('.history-tools')
        const action=panel.querySelector('${i ? '.history-older' : '.history-search'}')
        action.scrollIntoView({block:'nearest',behavior:'instant'})
        const observer=new MutationObserver(()=>{
          if(panel.querySelectorAll('.history-hit').length!==${Math.min(hitLimit, (i + 1) * 50)})return
          clearTimeout(timer);observer.disconnect()
          requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(performance.now()-start)))
        })
        const timer=setTimeout(()=>{observer.disconnect();reject(Error(panel.textContent.slice(0,150)))},12000)
        observer.observe(panel.querySelector('.history-hits'),{childList:true})
        const start=performance.now()
        ${i ? 'action.click()' : 'action.requestSubmit()'}
      })`)
      times.push({ ms, workerMs })
      const seq = await ui.evaluate("[...document.querySelectorAll('.history-hits > li')].map(row=>Number(row.dataset.seq))")
      assert.deepEqual(seq, Array.from({ length: Math.min(hitLimit, (i + 1) * 50) }, (_, k) => before + seq.length - k - 1))
    }
    if (pictures && process.env.KALEIDO_UI_SHOTS) await shot(ui, 'history-watch')
    await sample('open', { times })
    await ui.click('.floating-panel:has(.history-tools) .floating-close')
    await ui.wait('!document.querySelector(".history-tools")')
    const rare = performance.now()
    const result = await client.search({ text: '小众' })
    const rareMs = performance.now() - rare
    await ui.frames()
    await sample('closed', { rareMs, found: result.hits.length })
    assert.equal(failures.length, 0, String(failures[0]))
  }
  ipcMain.removeHandler('history:rooms')
  ipcMain.handle('history:rooms', async () => ({ ok: true, data: await archive.rooms() }))
  ipcMain.handle('history:search', async (_, query) => {
    const start = performance.now()
    await archive.trySave()
    const data = await client.search(query)
    workerMs = performance.now() - start
    assert.equal(query.before, before)
    assert.equal(data.hits.length, 50)
    for (const hit of data.hits) {
      if (before !== undefined) assert.equal(hit.seq, before - 1)
      before = hit.seq
    }
    return { ok: true, data }
  })
  try {
    await cdp('Performance.enable')
    log({ stage: 'config', options })
    win.setSize(1160, 760)
    await ui.evaluate('window.api.player.setLimit(' + rooms + ')')
    for (const id of ids.slice(1)) {
      await ui.fill('.join-form input', String(id))
      await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
      await ui.click('.room-slot[data-room-id="' + id + '"] .player-toggle')
      await until(() => views.uiState(id)?.phase === 'playing', 'room ' + id)
    }
    for (const id of ids) await archive.remember(id, opened.get(id).anchorName)
    const epoch = Date.now()
    while (total < options.seed) {
      const batches = ids.map(id => events(id, Math.min(500, options.seed - total), epoch - (options.seed - total))).filter(b => b.events.length)
      await client.append(batches)
    }
    archive.configure(30)
    // Use the recorder service and the same library and volume accounting as a viewer.
    // Alternate timed splits and one uninterrupted file on the same volume.
    for (const [index, id] of writers.entries()) {
      const splitMinutes = index % 2 ? 0 : options.splitMinutes
      await record(`start(${id}, { splitMinutes: ${splitMinutes} })`)
    }
    if (writers.length) await until(async () => {
      const { recordings } = await record('get()')
      return recordings.length === writers.length && recordings.every(r => r.phase === 'recording' && r.bytes > 0)
    }, 'recording')
    started = performance.now()
    await sample('start')
    writing = setInterval(() => {
      const batches = ids.map(id => events(id, options.rate, Date.now()))
      archive.enqueue(batches)
      broadcast('room:events', batches)
    }, 1000)
    const end = started + options.seconds * 1000
    for (let next = started; next < end; next += options.interval * 1000) {
      await search(next === started)
      await delay(Math.max(0, Math.min(end, next + options.interval * 1000) - performance.now()))
      if (performance.now() >= end) break
    }
    await search()
    clearInterval(writing)
    await archive.sync()
    const stored = await archive.rooms()
    assert.deepEqual(new Map(stored.map(r => [r.roomId, r.count])), counts)
    await sample('saved', { stored })
    for (const id of ids) await ui.click('.room-slot[data-room-id="' + id + '"] [aria-label=关闭直播间]')
    await until(() => upstreamActive() === options.recordings, 'players closed')
    for (const id of writers) await record(`stop(${id})`)
    const files = writers.length ? await checkFiles() : []
    await until(() => upstreamActive() === 0, 'recording stopped')
    await archive.close()
    closed = true
    const stopTime = performance.now()
    await delay(3000)
    if (writers.length) {
      await sample('drained', { files })
      // The recording library closes its worker one minute after the last
      // catalog query. Leave the app alive and observe the actual SQLite close.
      assert(size(catalog + '-shm') > 0)
      await until(async () => {
        await delay(500)
        return !statSync(catalog + '-shm', { throwIfNoEntry: false })
      }, 'catalog idle', 75_000)
      assert.equal(size(catalog + '-wal'), 0)
    }
    await sample('stopped', { files, releaseMs: performance.now() - stopTime })
    assert.equal(failures.length, 0, String(failures[0]))
  } finally {
    clearInterval(writing)
    ipcMain.removeHandler('history:rooms')
    ipcMain.removeHandler('history:search')
    if (!closed) await archive.close()
    debuggerApi.detach()
  }
}

exports.run.withRecorder = options.recordings > 0
