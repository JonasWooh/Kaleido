// Two real decoders, a waiting tile and an independent FLV recording. Only the main timer's clock is advanced.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { until } = require('../support/ui.cjs')
const { hoverAudit } = require('../support/hover.cjs')
const shot = require('../support/shots.cjs')

module.exports = async ({ win, ui, views, upstreamActive, roomConnections, built, dir, port }) => {
  const { captureFlv } = require(join(built, 'main/recorder/capture.js'))
  let bytes = 0
  const stop = new AbortController(), closing = []
  const recording = captureFlv(['http://127.0.0.1:' + port + '/live/201'], {
    fetch, userAgent: 'fixture', splitMs: 0, nextPath: ext => join(dir, 'sleep.' + ext),
    progress: sample => { bytes = sample.bytes }, closing: done => closing.push(done),
  }, stop.signal)
  const menu = '.playback-panel:popover-open '
  const form = menu + '.sleep-timer'
  const editor = async () => {
    await ui.click(menu + '.playback-sleep')
    await ui.wait('document.activeElement?.matches(".sleep-timer header button")')
  }
  const plan = () => views.playbackState().sleep
  const count = () => [201,202,203].map(id => roomConnections.get(id) ?? 0)
  const zoom = win.webContents.getZoomFactor()
  const real = process.env.KALEIDO_SLEEP_WALL_CLOCK === '1'
  try {
    await until(() => bytes > 0, 'recording active')
    views.setLimit(2)
    for (const id of [202,203]) {
      await ui.fill('.join-form input', String(id))
      await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
      await ui.wait('document.querySelector(\'.room-slot[data-room-id="'+id+'"] .player-toggle\')')
    }
    await ui.click('.topbar .playback-menu-trigger')
    await ui.wait('document.querySelector(".playback-panel:popover-open .playback-sleep")')
    await ui.settled('.playback-panel:popover-open')
    const alignment = menu + '.playback-align'
    assert.deepEqual(await ui.evaluate(`(()=>{const row=document.querySelector('${alignment}')
      return [row.getAttribute('aria-disabled'),row.innerText.includes('两路直播画面')]})()`), ['true', true])
    await ui.pointerClick(alignment)
    assert.equal(await ui.evaluate('!!document.querySelector(".alignment-form")'), false)
    await ui.pointerClick(menu + '.playback-sleep')
    await ui.wait('document.querySelector(".sleep-timer .segmented")')
    assert.deepEqual(await ui.evaluate('[...document.querySelectorAll(".sleep-timer .segmented:first-of-type button")].slice(0,4).map(b=>b.textContent)'), ['15','30','60','自定义'])
    const pointer = hoverAudit(win.webContents, ui)
    await pointer.run(() => pointer.check('sleep timer', '.sleep-timer'))
    pointer.finish('sleep timer')
    await ui.click(form + ' [data-value=other]')
    await ui.fill(form + ' input[type=number]', '1441')
    assert.equal(await ui.evaluate('document.querySelector(".sleep-timer [type=submit]").disabled'), true)
    await ui.fill(form + ' input[type=number]', '1')
    await ui.click('.sleep-fade input')
    await ui.click(form + ' [type=submit]')
    await until(() => plan()?.minutes === 1, 'sleep timer on')
    await ui.wait('document.activeElement?.matches(".playback-sleep[data-active]")')
    const video = 'document.querySelector(\'.player-source[data-room-id="201"] video\')'
    const level = views.uiState(201).volume.volume
    await ui.wait(video+'.volume < '+level+' && '+video+'.volume > 0 && !'+video+'.muted')
    assert.equal(views.uiState(201).volume.volume, level)
    await editor()
    await ui.click(form + ' .sleep-cancel')
    await ui.wait(video+'.volume === '+level+' && !'+video+'.muted')
    assert.equal(plan(), undefined)
    await editor()
    await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));void 0')
    await ui.wait('document.activeElement?.matches(".playback-panel:popover-open .playback-sleep")')
    await editor()
    const other = views.setSleep({ minutes: 15, action: 'mute', fade: false }, null).sleep
    await ui.wait('document.activeElement?.matches(".playback-panel:popover-open .playback-sleep[data-active]")')
    views.setSleep(null, other.id)
    await ui.click('.topbar .playback-menu-trigger')
    await ui.click('.wall-trigger')
    await until(() => views.uiState(202)?.phase === 'playing' && upstreamActive() === 3, 'two videos + recording')
    await ui.wait('document.querySelector(".wall-replace")')
    const starts = count()
    const mute = views.setSleep({ minutes: 1, action: 'mute', fade: true }, null).sleep
    if (real) {
      const samples = []
      while (plan() && Date.now() < mute.at + 3000) {
        samples.push([Date.now(), await ui.evaluate(video+'.volume')])
        await delay(1000)
      }
      console.log('sleep fade samples', JSON.stringify(samples.map(([,level])=>+level.toFixed(4))))
      assert.ok(samples.length >= 55 && samples.at(-1)[1] < .002)
      assert.ok(samples.every((s,i) => !i || samples[i-1][1] >= s[1]))
    } else views.checkSleep(mute.at + 1)
    await ui.wait(video+'.muted && !'+video+'.paused')
    assert.equal(plan(), undefined)
    assert.deepEqual(count(), starts)
    views.toggleMuteAll()
    await ui.wait('!'+video+'.muted && '+video+'.volume==='+level)
    win.setSize(720, 540); win.webContents.setZoomFactor(1.25)
    await ui.click('.wall-bar .playback-menu-trigger')
    await editor()
    await ui.click(form + ' [data-value="60"]')
    await ui.click(form + ' [data-value=stop]')
    await ui.click(form + ' .sleep-fade input')
    await ui.settled(form)
    if (process.env.KALEIDO_UI_SHOTS) await shot(ui,'sleep-stop')
    await ui.click(form + ' [type=submit]')
    await until(() => plan()?.minutes === 60 && plan().action==='stop' && plan().fade, 'stop timer')
    await ui.wait('document.querySelector(".playback-panel:popover-open .playback-sleep")?.textContent.includes("停止播放")')
    await ui.settled('.playback-panel:popover-open')
    const clear = await ui.evaluate(`(()=>{
      const trigger=document.querySelector('.wall-bar .playback-menu-trigger')
      const r=trigger.getBoundingClientRect(),p=document.querySelector('.playback-panel:popover-open').getBoundingClientRect()
      return p.top>=r.bottom && p.bottom<=innerHeight && trigger.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
    })()`)
    assert.ok(clear, 'the playback trigger stays visible and clickable even on the short wall')
    if (process.env.KALEIDO_UI_SHOTS) await shot(ui,'sleep-active')
    await editor()
    await ui.click(form + ' [data-value=other]')
    await ui.fill(form + ' input[type=number]', '45')
    await ui.settled(form)
    if (process.env.KALEIDO_UI_SHOTS) await shot(ui,'sleep-custom')
    await ui.click(form + ' [type=submit]')
    await until(() => plan()?.minutes === 45, 'timer edited')
    await ui.click('.wall-bar .playback-menu-trigger')
    views.checkSleep(plan().at + 3600000)
    await until(() => !views.canStream(201) && !views.canStream(202) && upstreamActive() === 1, 'the recording is the only active connection')
    await ui.wait('document.querySelector(\'.wall-tile[data-room-id="203"] .wall-tile-state\')?.textContent==="已暂停播放"')
    const before = bytes
    await until(() => bytes>before, 'recording still growing')
    assert.deepEqual(count(), starts)
    assert.deepEqual(views.playbackState().rooms.map(r=>r.playing), [false,false])
    await ui.click('.wall-tile[data-room-id="203"] .wall-tile-state button')
    await until(() => views.uiState(203)?.phase === 'playing' && upstreamActive() === 2, 'one requested stream and recording')
    assert.deepEqual(count(), [starts[0],starts[1],1])
  } finally {
    // Zoom belongs to the shared test origin, including the next scenario's pointer coordinates.
    win.webContents.setZoomFactor(zoom)
    stop.abort()
    const result = await recording
    await Promise.all(closing)
    assert.equal(result.end,'stopped')
  }
}
