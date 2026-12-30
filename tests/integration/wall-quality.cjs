// One existing player, one main tile, one hand-picked room, a real independent
// recording, a single-rendition room and one ordinary muted tile.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { until } = require('../support/ui.cjs')
const { generate, liveFlv } = require('../flv-fixture.cjs')
const shot = require('../support/shots.cjs')

module.exports = async context => {
  const roomIds = [201, 202, 203, 204, 205, 206]
  const choices = [{ qn: 10000, name: '原画' }, { qn: 400, name: '蓝光' }, { qn: 250, name: '超清' }]
  let address, high, low
  const sourceFactory = async (roomId, requested) => {
    const qualities = roomId === 205 ? choices.slice(0, 1) : choices
    const qn = qualities.find(q => q.qn === requested)?.qn ?? qualities[0].qn
    return { roomId, liveStatus: 1, qn, codec: 'avc', qualities, urls: [`${address}/${qn}/${roomId}`] }
  }
  const upstreamHook = (req, res) => {
    res.writeHead(200, { 'Content-Type': 'video/x-flv' })
    const serve = req.url.startsWith('/250/') ? low : high
    serve(res)
    return true
  }
  return require('../player-integration.cjs')({ ...context, roomIds, sourceFactory, upstreamHook, autoplay: false,
    fixture: { width: 640, height: 360, bitrate: 800000,
      savedPreferences: { 'wall.layout.v1': 'spotlight', 'wall.main.v1': '202', 'player.qn.v1': '10000', 'player.qn.v1.203': '400' } },
    research: async ({ ui, views, shift, port, built, dir, encoded, connections, sourceReads, roomConnections }) => {
      address = `http://127.0.0.1:${port}`
      high = liveFlv(encoded)
      low = liveFlv(await ui.evaluate(generate()))
      const option = 'input[aria-label="静音小格起播时节省流量"]'
      const open = async (fromSearch = false) => {
        await ui.click('[aria-label=打开设置]')
        await ui.wait('document.querySelector(".settings-modal")')
        if (fromSearch) {
          const input = '[aria-label="查找设置"]'
          await ui.fill(input, '静音 流量')
          await ui.wait(`document.querySelector('.settings-heading [role=option][aria-selected=true]')?.textContent.includes('监控室')`)
          await ui.evaluate(`document.querySelector('${input}').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`)
          await ui.wait("document.activeElement?.textContent === '监控室'")
        } else await ui.click('[data-settings-tab=player]')
        await ui.wait(`document.querySelector('${option}')`)
      }
      const close = async button => {
        await ui.button('.settings-modal', button)
        await ui.wait('!document.querySelector(".settings-modal")')
      }
      await open()
      assert.equal(await ui.evaluate(`document.querySelector('${option}').checked`), false)
      await ui.click(option)
      await close('取消')
      await open(true)
      assert.equal(await ui.evaluate(`document.querySelector('${option}').checked`), false)
      await ui.click(option)
      if (process.env.KALEIDO_UI_SHOTS) await shot(ui, 'wall-quality-setting')
      await close('保存')
      assert.equal(await ui.evaluate("localStorage.getItem('wall.smallQuality.v1')"), 'true')
      const { captureFlv } = require(join(built, 'main/recorder/capture.js'))
      const stop = new AbortController(), closing = []
      let bytes = 0
      const recording = captureFlv([`${address}/10000/204`], {
        fetch, userAgent: 'fixture', splitMs: 0, nextPath: ext => join(dir, 'recording.' + ext),
        progress: sample => { bytes = sample.bytes }, closing: done => closing.push(done),
      }, stop.signal)
      try {
        await until(() => bytes > 0, 'independent recording started')
        shift.tell([{ roomId: 204, name: '测试主播', phase: 'recording', auto: false, startedAt: Date.now(), bytes, ms: 0, files: 1, qn: 10000 }], [])
        views.setLimit(null)
        const playing = id => views.uiState(id)?.phase === 'playing'
        const tile = id => `.wall-tile[data-room-id="${id}"]`
        const current = () => roomIds.map(id => views.uiState(id)?.current)
        const heard = () => views.playbackState().rooms.filter(r => r.listening).map(r => r.roomId)
        await ui.click('.player-toggle')
        await until(() => playing(201), 'existing full-quality player')
        for (const id of roomIds.slice(1)) {
          await ui.fill('.join-form input', String(id))
          await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
          await ui.wait(`document.querySelector('.room-slot[data-room-id="${id}"] .player-toggle')`)
        }
        await ui.click('.wall-trigger')
        await ui.wait(`document.querySelector('${tile(202)}.is-main') && !document.documentElement.classList.contains("wall-morphing")`)
        await until(() => roomIds.every(playing), 'all slots play')
        await ui.wait('[...document.querySelectorAll(".wall-tile video")].every(v => v.currentTime >= 1 && !v.paused)')
        assert.deepEqual(heard(), [201])
        assert.deepEqual(current(), [10000, 10000, 400, 10000, 10000, 250])
        assert.deepEqual(roomIds.map(id => sourceReads.get(id)), [1, 1, 1, 1, 1, 1])
        assert.equal(connections(), 7)
        await ui.wait(`document.querySelector('${tile(206)} video').videoHeight === 180`)
        if (process.env.KALEIDO_UI_SHOTS) await shot(ui, 'wall-quality')
        await ui.click(tile(206))
        await until(() => heard()[0] === 206, 'hearing the small tile')
        await ui.evaluate(`document.querySelector('${tile(206)}').dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`)
        await ui.wait(`document.querySelector('${tile(206)}.is-main')`)
        await ui.settled(tile(206))
        assert.equal(await ui.evaluate("localStorage.getItem('player.qn.v1.206')"), null)
        assert.deepEqual(current(), [10000, 10000, 400, 10000, 10000, 250])
        assert.equal(connections(), 7, 'listening and promotion do not reconnect')
        const before = bytes
        await ui.evaluate(`(()=>{
          const menu = document.querySelector('${tile(206)} select[aria-label="清晰度"]')
          menu.value = '10000'
          menu.dispatchEvent(new Event('change', { bubbles: true }))
        })()`)
        await until(() => playing(206) && views.uiState(206).current === 10000, 'manual upgrade')
        await ui.wait(`document.querySelector('${tile(206)} video').videoHeight === 360`)
        await until(() => bytes > before, 'the original recording still grows')
        assert.equal(roomConnections.get(206), 2)
        assert.equal(roomConnections.get(204), 2, 'one recording and one player')
        assert.equal(connections(), 8)
        assert.deepEqual(heard(), [206])
        assert.equal(await ui.evaluate("localStorage.getItem('player.qn.v1.206')"), '10000')
        assert.equal(await ui.evaluate("localStorage.getItem('player.qn.v1.203')"), '400')
        await ui.wait(`document.querySelector('${tile(206)} video').currentTime >= 1 && !document.querySelector('.live-player-buffering')`)
        if (process.env.KALEIDO_UI_SHOTS) await shot(ui, 'wall-quality-main')
      } finally {
        stop.abort()
        const result = await recording
        await Promise.all(closing)
        assert.equal(result.end, 'stopped')
      }
    },
  })
}
