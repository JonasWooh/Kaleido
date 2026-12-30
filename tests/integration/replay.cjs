// A temporary replay on the actual playback connection, without a recording.
// Use --suite=replayhls for the same lifecycle on a fragmented MP4 broadcast.
const assert = require('node:assert/strict')
const { readdirSync, readFileSync, statSync, copyFileSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { until } = require('../support/ui.cjs')
const shot = require('../support/shots.cjs')

module.exports = async ({ win, ui, views, roomConnections, upstreamActive, recorder, shift, dir, hls, built, revealed }) => {
  const column = id => `.room-slot[data-room-id="${id}"]`
  const button = id => column(id) + ' .replay-toggle'
  const field = '.record-panel:popover-open [aria-label="临时回看"]'
  const choose = n => ui.fill(field, String(n), 'HTMLSelectElement')
  const snapshot = () => ui.evaluate('window.api.recorder.get()')
  const state = () => views.uiState(201)
  const bar = column(201) + ' .variant-column .live-player-bar'
  const files = () => readdirSync(join(dir, 'temporary-replay'))
  const picture = name => process.env.KALEIDO_UI_SHOTS && shot(ui, (hls ? 'replay-hls-' : 'replay-flv-') + name)
  const playing = () => state()?.phase === 'playing' && state().shift?.moving
  const moving = async () => {
    const at = state().shift.at
    await until(() => playing() && state().shift.at > at + 500, 'replay clock advances')
  }
  const check = async () => {
    const data = await snapshot()
    assert.equal(data.recordings.length, 0)
    assert.equal(data.finished.length, 0)
    assert.equal(data.replay?.message, undefined)
    assert.equal(data.replay.roomId, 201)
    assert.equal(recorder.active(), 0)
    return data.replay
  }
  await ui.click(button(201))
  await ui.wait(`document.querySelector('${field}')?.value === '0'`)
  await picture('off')
  await choose(30)
  await until(async () => (await snapshot()).replay?.seconds === 30, 'explicitly on')
  const { tape } = await check()
  await ui.click(button(201))
  await until(() => recorder.shifts()[0]?.pieces.at(-1).to > 13_000, 'ten seconds and a place to seek', 24000)
  const source = recorder.shift(201, tape), oldest = source.parts[0].path
  assert.equal(recorder.shift(202, tape), undefined)
  if (!hls) assert.equal(roomConnections.get(201), 1)
  await ui.click(button(201))
  await ui.wait(`document.querySelector('${field}')?.value === '30'`)
  const saved = []
  const minute = process.env.KALEIDO_CLIP_MINUTE === '1'
  const save = async long => {
    const action = '.record-replay-save button'
    await ui.wait(`!document.querySelector('${action}').disabled && document.querySelector('${action}').textContent.includes('${long ? '一分钟' : '秒'}')`)
    const label = await ui.evaluate(`document.querySelector('${action}').textContent`)
    if (!long) assert.match(label, /^保存刚才 \d+ 秒$/)
    const before = (await check()).clipMs
    if (!long) assert(Math.abs(before - parseInt(label.match(/\d+/)[0])*1000) < 2500, JSON.stringify({before,label}))
    await ui.evaluate(`document.querySelector('${field}').focus()`)
    for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Tab' })
    await ui.wait(`document.querySelector('${action}') === document.activeElement`)
    await picture(long ? 'minute' : 'ready')
    if (long) {
      win.setSize(720,540); win.webContents.setZoomFactor(1.25)
      await ui.evaluate("document.documentElement.dataset.theme='light'; document.documentElement.dataset.palette='purple'; void 0")
      await ui.wait('innerWidth <= 580')
      await ui.settled('.record-panel:popover-open')
      await ui.wait(`(()=>{const p=document.querySelector('.record-panel:popover-open'),b=document.querySelector('${action}'),r=p.getBoundingClientRect(),a=b.getBoundingClientRect()
        return p.scrollWidth===p.clientWidth && document.activeElement===b && a.top>=r.top && a.bottom<=r.bottom && a.right<=r.right && b.contains(document.elementFromPoint(a.x+a.width/2,a.y+a.height/2))})()`)
      await picture('minute-narrow')
      await ui.click(action)
    }
    else for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({type, keyCode:'Space'})
    await ui.wait(`!document.querySelector('.record-panel:popover-open') && [...document.querySelectorAll('.toast-stack button')].some(b=>b.parentElement.textContent.includes('已保存片段'))`).catch(async error => {
      console.log('clip status', await ui.evaluate(`[document.activeElement?.outerHTML?.slice(0,200), document.querySelector('.toast-stack')?.textContent]`))
      throw error
    })
    await picture(long ? 'saved-minute' : 'saved')
    await ui.evaluate(`[...document.querySelectorAll('.toast-stack button')].find(b=>b.parentElement.textContent.includes('已保存片段')).click()`)
    await until(() => revealed.length > saved.length, 'the file announced in the toast')
    const {path, file} = revealed.at(-1)
    assert.equal(file,true)
    assert.equal(path.startsWith(join(dir,'Kaleido') + require('node:path').sep),true)
    assert(path.endsWith('片段.'+(hls?'mp4':'flv')))
    assert(!saved.includes(path))
    saved.push(path)
    if (long) {
      win.setSize(1100,820); win.webContents.setZoomFactor(1)
      await ui.evaluate("document.documentElement.dataset.theme='dark'; void 0")
    }
    const bytes = readFileSync(path)
    const clips = await ui.evaluate('window.api.recorder.recordings({text:"201"})')
    assert.equal(clips.items.length, saved.length)
    assert.equal(clips.items[0].kind, 'clip')
    assert.equal(clips.items[0].bytes, bytes.length)
    assert.equal(clips.items[0].phase, 'saved')
    const details = await ui.evaluate(`window.api.recorder.recordingFiles("${clips.items[0].id}",0)`)
    assert.equal(details.files[0].state, 'ready')
    assert.equal(details.files[0].filename, require('node:path').basename(path))
    let ms
    if (hls) {
      const times = require(join(built,'main/recorder/fmp4.js')).fragmentTimes(bytes)
      const video = times.filter(x=>x.track===times[0].track)
      assert(Math.abs(video[0].seconds)<0.1)
      for (let i=1;i<video.length;i++) assert(Math.abs(video[i].seconds-video[i-1].seconds-1)<0.1)
      ms = Math.round((video.at(-1).seconds-video[0].seconds + 1)*1000)
    } else {
      const info = require(join(built,'main/recorder/flv.js')).inspectFlv(bytes)
      assert.equal(info.firstMs,0)
      assert(info.hasVideoConfig && info.hasAudioConfig && info.complete && info.index?.sound && info.keyframes>=5 && info.backwards===0, JSON.stringify(info))
      ms = info.lastMs
    }
    if (long) assert(ms>=60000 && ms<=62000, String(ms))
    else assert(ms>=before && ms-before<=3000, JSON.stringify({before,ms}))
    if(process.env.KALEIDO_CLIP_OUTPUT) copyFileSync(path,join(process.env.KALEIDO_CLIP_OUTPUT,(long?'minute':'short')+(hls?'.mp4':'.flv')))
    console.log('PASS: saved clip',JSON.stringify({label,ms,before,bytes:bytes.length,hls:!!hls}))
  }
  await save(false)
  await ui.click(bar + ' .shift-back')
  await until(playing, 'back ten seconds from live', 12000)
  await moving()
  assert.equal(shift.asked[0].hls, !!hls)
  const began = state().shift.startMs
  await picture('behind')
  // Let the file we started playing disappear while this same decoder continues.
  await until(() => !source.parts.some(part => part.path === oldest) && !files().some(file => oldest.endsWith(file)), 'oldest file gone', 36000)
  await moving()
  assert.equal(state().shift.startMs, began, 'no decoder restart at an eviction')
  assert.equal((await check()).ms, 30000)
  assert.equal(shift.asked.length, 1)
  assert(!files().some(name => !name.startsWith(tape)))
  if (hls) assert(shift.loads.some(load => load.what === 'piece' && load.part > 3))
  await ui.click(bar + ' .shift-live')
  await until(() => !state()?.shift && state()?.phase === 'playing', 'live again')
  if (!hls) assert.equal(roomConnections.get(201), 1, 'same FLV on return')
  assert.equal((await check()).tape, tape)
  if (process.env.KALEIDO_REPLAY_PAUSE === '1') {
    await ui.click(bar + ' [aria-label="暂停直播画面"]')
    await until(() => state()?.phase === 'paused' && state()?.shift?.at > 0, 'remember the pause point')
    const held = state().shift.at
    await until(() => recorder.shifts()[0].pieces[0].from > held + 3000,'pause longer than the cache',42000)
    await ui.click(bar + ' [aria-label="播放直播画面"]')
    await until(playing, 'back after the cache moved',12000)
    assert(state().shift.at > held+2000, JSON.stringify(state().shift))
    await moving()
    assert.equal(await ui.evaluate(`document.querySelectorAll('${column(201)} .variant-column .shift-tag').length`), 1)
    await picture('expired')
    await ui.click(bar + ' .shift-live')
    await until(() => !state()?.shift && state()?.phase === 'playing', 'live after the pause')
    console.log('PASS pause past the oldest frame',JSON.stringify({held,first:recorder.shifts()[0].pieces[0].from}))
  }
  await ui.click(button(201))
  await choose(300)
  await until(async () => (await snapshot()).replay?.seconds === 300, 'longer window')
  assert.equal((await check()).tape, tape)
  if (minute) {
    await until(async () => (await check()).ms >= 64000, 'more than a minute across real splits', 48000)
    await save(true)
  } else await ui.click(button(201))

  await ui.fill('.join-form input', '202')
  await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
  await ui.click(button(202))
  await ui.wait(`document.querySelector('${field}')?.disabled && document.querySelector('.replay-show')`)
  await picture('show-picture')
  await ui.click('.replay-show')
  await until(() => views.uiState(202)?.phase === 'playing', 'second picture from replay')
  await ui.wait(`document.querySelector('${field}')?.disabled === false`)
  assert.equal((await check()).tape, tape, 'showing a picture does not switch the cache')
  await choose(60)
  const confirm = '.record-replay .confirm-actions'
  await ui.wait(`document.querySelector('${confirm}')?.contains(document.activeElement)`)
  await picture('replace')
  win.setSize(720, 540)
  win.webContents.setZoomFactor(1.25)
  await ui.evaluate("document.documentElement.dataset.theme='light'; document.documentElement.dataset.palette='purple'; void 0")
  await ui.wait('innerWidth <= 580')
  await ui.wait(`document.querySelector('${field}').value === '60'`)
  await ui.settled('.record-panel:popover-open')
  await ui.wait(`(()=>{const p=document.querySelector('.record-panel:popover-open'),r=p?.getBoundingClientRect();
    const buttons=document.querySelector('${confirm}'), b=buttons.getBoundingClientRect()
    return r && r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight && p.scrollWidth===p.clientWidth
      && buttons.contains(document.activeElement) && b.top>=r.top && b.bottom<=r.bottom})()`)
  await picture('narrow')
  await ui.click(confirm + ' button:first-child')
  assert.equal((await check()).tape, tape, 'cancel keeps the old buffer')
  await choose(60)
  await ui.click(confirm + ' button.danger')
  await until(async () => (await snapshot()).replay?.roomId === 202, 'move to the other room')
  assert.equal(recorder.shift(201, tape), undefined)
  assert(!files().some(name => name.startsWith(tape)))
  await until(() => files().length, 'second cache begins', 10000)
  await choose(0)
  await until(async () => !(await snapshot()).replay && !files().length, 'switch off and clear')
  await choose(60)
  await until(() => files().length, 'second cache begins again', 10000)
  await ui.click(button(202))
  win.setSize(1100, 820)
  win.webContents.setZoomFactor(1)
  for (const id of [202, 201]) await ui.click(column(id) + ' [aria-label=关闭直播间]')
  await until(() => !files().length && !upstreamActive(), 'no streams or temporary files after closing the rooms')
  assert.equal((await snapshot()).replay, undefined)
  for (const path of saved) assert(statSync(path).size > 0, 'saved clips survive switching rooms and closing')
  console.log('PASS: temporary replay, seek, rolling files, return, resize, cancel, change rooms and clear', hls ? 'HLS' : 'FLV')
}

module.exports.withRecorder = true
