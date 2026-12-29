// 回看, end to end on the real player: the room's stream is recorded by the real capture onto a real tape (as the
// recorder does it) while its picture plays, and the picture is then taken back into the recording from its own bar,
// with the mouse and the keys. The recording is read back by the real shift module through the stream protocol, as in
// player-runtime.ts. What the bar is for a viewer who just leaves it alone is measured too: it must stand still.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { readFileSync, mkdirSync, writeFileSync } = require('node:fs')
const { until } = require('../support/ui.cjs')

module.exports = async ({ win, ui, views, port, dir, built, shift, upstreamActive, rooms, broadcast, proxy }) => {
  const { captureFlv } = require(join(built, 'main/recorder/capture.js')), { ShiftTape } = require(join(built, 'main/recorder/shift.js'))
  const { inspectFlv } = require(join(built, 'main/recorder/flv.js'))
  const room = 201, video = 'document.querySelector(".player-source video")', column = `.room-slot[data-room-id="${room}"]`
  const seek = `${column} .variant-column .live-player-seek`, track = `${seek} .live-player-seek-track`
  const state = () => views.uiState(room)
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const clock = () => ui.evaluate(`${video}.currentTime`)
  const moving = async label => { const from = await clock(); await until(async () => await clock() > from + 0.5, label) }
  const mouse = (type, point) => win.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 })
  const box = selector => ui.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {left:r.left,top:r.top,width:r.width,height:r.height}})()`)
  /**
   * The point on the bar for a place `lag` ms of saved picture before its end. A recording under a minute is drawn on
   * a bar that stands for a minute; `after` px right of the place are not picture (16 for the break and the mark of
   * the live picture after a recording that was stopped).
   */
  const pointAt = async (lag, after = 0) => { const r = await box(track); return { x: Math.round(r.left + r.width - after - (r.width - after) * lag / 60000), y: Math.round(r.top + r.height / 2) } }
  const hover = async point => { mouse('mouseMove', point); await sleep(120) }
  const press = async point => { for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) mouse(type, point) }
  const thumbX = () => ui.evaluate(`new DOMMatrix(getComputedStyle(document.querySelector(${JSON.stringify(`${seek} .live-player-seek-thumb`)})).transform).m41`)
  const tip = () => ui.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(`${seek} .live-player-seek-tip`)});return el&&!el.hidden?[...el.querySelectorAll('span')].map(child=>child.textContent).filter(Boolean):null})()`)
  /** The small picture in the tip, if one is shown: its size on the page, and how much of it is not black (a picture, not an empty box). */
  const small = () => ui.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(`${seek} .live-player-seek-tip canvas`)});if(!el||el.hidden||!el.width)return null;
    const data=el.getContext('2d').getImageData(0,0,el.width,el.height).data;let lit=0;for(let i=0;i<data.length;i+=4)if(data[i]+data[i+1]+data[i+2]>60)lit++;
    const r=el.getBoundingClientRect(),tip=el.parentElement.getBoundingClientRect(),stage=el.closest('.live-player-stage').getBoundingClientRect();
    return {width:Math.round(r.width),height:Math.round(r.height),lit:lit/(data.length/4),inside:tip.left>=stage.left-0.5&&tip.right<=stage.right+0.5&&tip.top>=stage.top-0.5}})()`)
  const tag = () => ui.evaluate(`document.querySelector('${column} .variant-column .shift-tag')?.textContent ?? null`)
  const lagShown = async () => { const text = await tag(); const found = /^回看 \u2212(\d+):(\d\d)$/.exec(text ?? ''); assert.ok(found, `the picture says how far behind it is: ${text}`); return Number(found[1]) * 60 + Number(found[2]) }
  const drawn = () => ui.evaluate(`(()=>{const all=[...document.querySelectorAll(${JSON.stringify(`${track} > i`)})];return {lines:all.filter(el=>!el.className).map(el=>[el.offsetLeft,el.offsetWidth]),mark:all.some(el=>el.className==='is-mark')}})()`)
  const exists = selector => ui.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)
  const looking = () => state()?.shift && state().phase === 'playing' && !state().shift.jump
  // KALEIDO_SHIFT_SHOTS=<folder>: the picture with its bar shown, written there for a look at the layout. Off in a normal run.
  const shot = async name => {
    if (!process.env.KALEIDO_SHIFT_SHOTS) return
    // The window is never shown, so the app holds its entrance animations at their first frame (opacity 0): dropped
    // for the photograph, with the bar kept shown as it is under the pointer.
    await ui.evaluate(`(()=>{const s=document.createElement('style');s.id='shift-shot';s.textContent='*{animation:none!important}.live-player-bar{opacity:1!important}';document.head.append(s)})()`)
    const rect = await ui.evaluate(`(()=>{const r=document.querySelector('${column} .live-player').getBoundingClientRect();return {x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`)
    await sleep(400)
    const image = await ui.capture(rect)
    mkdirSync(process.env.KALEIDO_SHIFT_SHOTS, { recursive: true })
    writeFileSync(join(process.env.KALEIDO_SHIFT_SHOTS, `${name}.png`), image.toPNG())
    await ui.evaluate(`document.getElementById('shift-shot').remove()`)
  }

  await moving('the live picture moves')
  assert.equal(await exists(seek), false, 'no bar while nothing of the broadcast is saved')
  assert.equal(upstreamActive(), 1, 'one connection: the picture')

  // The recording, as the recorder makes it: the same capture on the room's own stream, onto one tape for the broadcast.
  const tape = new ShiftTape(), closings = []
  let files = 0
  const publish = () => shift.tell(tape.growing ? [{ roomId: room, name: '测试主播', phase: 'recording', auto: false, startedAt: Date.now(), bytes: 0, ms: 0, files }] : [],
    tape.pieces().length ? [{ roomId: room, tape: tape.id, pieces: tape.pieces(), growing: tape.growing, over: tape.offline }] : [])
  shift.source(id => id === room ? tape.source() : undefined)
  const record = () => {
    const stop = new AbortController()
    tape.growing = true
    const done = captureFlv([`http://127.0.0.1:${port}/live/${room}`], { fetch: (url, init) => fetch(url, init), userAgent: 'fixture', splitMs: 4000, nextPath: extension => join(dir, `recording-${++files}.${extension}`),
      progress: publish, closing: closed => closings.push(closed.catch(error => error)), shift: tape.join('原画') }, stop.signal).then(result => { tape.growing = false; publish(); return result })
    return { stop: async () => { stop.abort(); return done }, done }
  }
  const length = () => tape.pieces().at(-1)?.to ?? 0
  let recording = record()
  try {
    await until(() => length() >= 11_000, 'eleven seconds recorded', 25_000)
    assert.ok(tape.parts.length >= 2, 'the recording was split')
    assert.equal(upstreamActive(), 2, 'the recording has a connection of its own')
    // The bar is there. With the pointer on the picture it is drawn: the thumb at its right end, the recording as one
    // line that takes the part of a minute it is long, nothing said.
    await ui.wait(`document.querySelector(${JSON.stringify(seek)})`)
    const stage = await box(`${column} .variant-column .live-player-stage`)
    const aside = { x: Math.round(stage.left + stage.width / 2), y: Math.round(stage.top + 30) }
    await hover(aside)
    const bar = await box(track)
    await until(async () => Math.abs(await thumbX() - bar.width) < 0.5, 'the thumb is at the right end')
    assert.equal(await tag(), null); assert.equal(await tip(), null); assert.equal(state().shift, undefined)
    const first = await drawn()
    assert.equal(first.lines.length, 1); assert.equal(first.mark, false)
    assert.ok(Math.abs(first.lines[0][0] + first.lines[0][1] - bar.width) <= 1 && first.lines[0][1] > bar.width * 0.15 && first.lines[0][1] < bar.width * 0.45, `the recording is the right part of the bar: ${JSON.stringify(first)} of ${bar.width}`)
    assert.ok(bar.left >= stage.left && bar.left + bar.width <= stage.left + stage.width && bar.top >= stage.top && bar.top + bar.height <= stage.top + stage.height, 'the bar lies inside the picture')
    // Under the pointer it says what is there: how far behind, and the time of day. At its end: the live picture.
    await hover(await pointAt(7000))
    const said = await tip()
    assert.ok(said && /^\u22120:0[678]$/.test(said[0]) && /^\d\d:\d\d:\d\d$/.test(said[1]), `seven seconds back, and when that was: ${JSON.stringify(said)}`)
    // And shows it: the keyframe before that place, read from the recording and decoded by itself. The picture that
    // plays is not asked for anything, and no connection is made.
    // Inspect the canvas that satisfied the wait. The moving tape can cross a keyframe boundary and
    // hide it for decoding between two renderer calls, even with the pointer held still.
    const picture = await until(small, 'a small picture of the place pointed at')
    const frame = shift.frames.at(-1)
    assert.ok(picture.width === 160 && picture.height === 90 && picture.lit > 0.5 && picture.inside, `a 16:9 picture, not an empty box, inside the picture's own frame: ${JSON.stringify(picture)}`)
    assert.ok(/^avc1\.[0-9a-f]{6}$/.test(frame.codec) && frame.bytes > 0 && frame.ms <= frame.at && frame.at - frame.ms <= 1000, `one keyframe, the one before the place: ${JSON.stringify(frame)}`)
    assert.equal(shift.asked.length, 0); assert.equal(upstreamActive(), 2)
    await shot('pointing')
    // Held there, the place under the pointer moves on with the recording (it stays seven seconds behind), and so
    // does its picture: a keyframe is asked for a few times a second at most, never once a frame.
    const frames = shift.frames.length
    await sleep(1250)
    const latest = shift.frames.slice(frames - 1)
    // The encoder can insert extra scene-change keyframes between the forced one-second entries.
    const keys = tape.parts.flatMap(part => part.keyMs.map(ms => part.base + ms))
    assert.ok(latest.length >= 2 && latest.every(frame => frame.bytes > 0 && frame.ms === keys.findLast(ms => ms <= frame.at))
      && new Set(latest.map(frame => frame.ms)).size === latest.length,
      `one request per new keyframe in 1.25 seconds: ${JSON.stringify(latest)}`)
    await until(async () => (await small())?.inside, 'picture inside while advancing')
    await hover(await pointAt(1000))
    assert.deepEqual(await tip(), ['最新'])
    assert.equal(await small(), null, 'the live end has no small picture')
    // A press at the live end asks nothing of the recording.
    await press(await pointAt(1000))
    await sleep(300)
    assert.equal(shift.asked.length, 0); assert.equal(state().shift, undefined)
    await shot('live')

    // Paused by hand while the room is recorded, the picture keeps its place: played again it goes on from there, a
    // little behind now, instead of jumping to the live picture.
    await ui.click(`${column} .variant-column .live-player-bar [aria-label="暂停直播画面"]`)
    await until(() => state()?.phase === 'paused' && state().shift, 'paused, with its place kept')
    assert.ok(await exists(seek), 'the bar stays while paused')
    const heldAt = state().shift.at
    assert.ok(length() - heldAt > 1000 && length() - heldAt < 9000, `the place kept is the picture's own, a few seconds from the end (${heldAt} of ${length()})`)
    await sleep(1200)
    await ui.click(`${column} .variant-column .live-player-bar [aria-label="播放直播画面"]`)
    await until(looking, 'playing on from the place kept')
    assert.ok(Math.abs(shift.asked.at(-1).at - heldAt) < 50, `the recording was asked for from that place: ${JSON.stringify(shift.asked.at(-1))} for ${heldAt}`)
    await moving('the picture from the recording moves')
    await until(() => upstreamActive() === 1, 'only the recording is connected')

    // A press seven seconds back: the picture is the recording from there.
    const before = length()
    await press(await pointAt(7000))
    await until(() => shift.asked.length === 2 && looking(), 'the recording plays from the place pressed')
    const asked = shift.asked.at(-1)
    assert.ok(Math.abs(asked.at - (before - 7000)) < 1500, `asked for seven seconds before the end (${before}): ${JSON.stringify(asked)}`)
    assert.ok(asked.startMs <= asked.at && asked.at - asked.startMs <= 1000, `sent from the keyframe before it (one a second): ${JSON.stringify(asked)}`)
    await moving('the picture moves')
    // The bar's controls while looking back: the way back says what it is, the latency list is gone, the quality is the recording's.
    assert.equal(await ui.evaluate(`document.querySelector('${column} .variant-column .live-player-bar .shift-live')?.textContent`), '回到最新')
    assert.equal(await exists(`${column} .variant-column .live-player-bar [aria-label="延迟模式"]`), false)
    assert.deepEqual(await ui.evaluate(`(()=>{const el=document.querySelector('${column} .variant-column .live-player-bar [aria-label="清晰度"]');return [el.disabled,el.selectedOptions[0].textContent]})()`), [true, '原画'])
    assert.equal(state().buffer, undefined, 'nothing catches up while looking back')
    // Left alone, the bar stands still: the picture and the recording move on together. The thumb does not move a
    // pixel in three seconds and the figure does not change. (The first version jumped left and right every second.)
    await hover(aside)
    await sleep(600)
    const xs = [], lags = new Set()
    for (let index = 0; index < 15; index++) { xs.push(await thumbX()); lags.add(await lagShown()); await sleep(200) }
    assert.ok(Math.max(...xs) - Math.min(...xs) < 1, `the thumb stands still while the recording plays: ${xs.map(x => x.toFixed(1)).join(' ')}`)
    assert.equal(lags.size, 1, `the figure does not flicker: ${[...lags]}`)
    const lag = [...lags][0]
    assert.ok(lag >= 6 && lag <= 9, `about seven seconds behind: ${lag}`)
    assert.ok(Math.abs((bar.width - xs[0]) - bar.width * lag / 60) < bar.width * 1.5 / 60, `the thumb is where that is on a bar that stands for a minute: ${xs[0]} of ${bar.width}`)
    await shot('looking-back')

    // Paused, it falls behind: the thumb moves left at that pace and the figure counts up. Played, it goes on from there.
    await ui.click(`${column} .variant-column .live-player-bar [aria-label="暂停直播画面"]`)
    await until(() => state()?.phase === 'paused', 'paused')
    assert.ok(await exists(seek), 'the bar stays')
    const pausedX = await thumbX()
    await sleep(2000)
    const fell = pausedX - await thumbX()
    assert.ok(Math.abs(fell - bar.width * 2 / 60) < bar.width * 0.7 / 60, `two seconds paused is two seconds further left: ${fell} px of ${bar.width}`)
    assert.ok(await lagShown() >= lag + 1, 'and the figure has counted up')
    await ui.click(`${column} .variant-column .live-player-bar [aria-label="播放直播画面"]`)
    await until(looking, 'playing the recording again')
    await moving('the picture moves after the pause')
    assert.ok(await lagShown() >= lag + 1, 'still as far behind as the pause left it')

    // The arrow keys step, and ask once they are let be: two presses are one place ten seconds on, not two connections.
    const requests = shift.asked.length, from = state().shift.at
    await ui.evaluate(`document.querySelector(${JSON.stringify(seek)}).focus()`)
    for (const keyCode of ['Left', 'Left']) { win.webContents.sendInputEvent({ type: 'keyDown', keyCode }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode }) }
    await sleep(150)
    assert.equal(shift.asked.length, requests, 'nothing asked while the keys are still going')
    assert.ok((await tip())?.[0]?.startsWith('\u2212'), 'the place stepped to is said')
    await until(() => shift.asked.length === requests + 1, 'asked once')
    assert.ok(Math.abs(shift.asked.at(-1).at - (from - 10_000)) < 2500 || shift.asked.at(-1).at < 1000, `ten seconds back from ${from}: ${JSON.stringify(shift.asked.at(-1))}`)
    await until(looking, 'playing from there')
    await ui.evaluate(`document.activeElement.blur()`)

    // The recording is stopped while the picture looks back: the picture stays where it is. What was saved is still
    // there, no longer added to; after its end come a break and a mark for the live picture.
    await recording.stop()
    await sleep(800)
    assert.ok(state().shift && state().phase === 'playing', 'still looking back')
    await hover(aside)
    await until(async () => (await drawn()).mark, 'the live picture is marked after the end of the recording')
    const stopped = await drawn()
    assert.ok(Math.abs(stopped.lines.at(-1)[0] + stopped.lines.at(-1)[1] - (bar.width - 16)) <= 1, `the recording ends a break before the mark: ${JSON.stringify(stopped)}`)
    await shot('stopped')
    // Three seconds before its end, the recording plays out, and the live picture comes back by itself.
    const end = length()
    await press(await pointAt(3000, 16))
    await until(() => shift.asked.at(-1).at > end - 4500 && state()?.shift && state().phase === 'playing', 'near the end of what was saved').catch(error => { console.log('DEBUG', JSON.stringify({ end, asked: shift.asked.slice(-2), state: { phase: state()?.phase, shift: state()?.shift, message: state()?.message } })); throw error })
    await until(() => state() && !state().shift && state().phase === 'playing', 'the live picture once the recording has been played out', 12_000)
    await moving('the live picture moves')
    assert.ok(await exists(seek), 'the bar is still there: what was saved can still be looked at')
    assert.equal(await tag(), null)

    // Recorded again later in the same broadcast (a quarter of an hour, here by moving the first recording back): one
    // bar, the two stretches with a break between them, and no mark now that it grows again.
    for (const part of tape.parts) part.endAt -= 900_000
    recording = record()
    await until(() => tape.pieces().some(piece => piece.gap) && length() - tape.pieces().find(piece => piece.gap).from > 2500, 'the second recording is on the tape', 15_000)
    await hover(aside)
    await until(async () => { const now = await drawn(); return now.lines.length === 2 && !now.mark }, 'two stretches, no mark')
    const two = await drawn()
    assert.ok(Math.abs(two.lines[1][0] - (two.lines[0][0] + two.lines[0][1]) - 8) <= 1, `a break of 8 px between them: ${JSON.stringify(two)}`)
    // In the break the pointer says what it is; a press there is where the picture goes on after it.
    // (Where the break is is read each time: on a bar whose right end is the newest picture, what was saved moves
    // left as more is; on a recording this short, a few px a second.)
    const gapFrom = tape.pieces().find(piece => piece.gap).from
    const gapPoint = () => ui.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(track)}).getBoundingClientRect(),after=[...document.querySelectorAll(${JSON.stringify(`${track} > i`)})].filter(el=>!el.className)[1];return {x:Math.round(r.left+after.offsetLeft-4),y:Math.round(r.top+r.height/2)}})()`)
    await shot('two-recordings')
    mouse('mouseMove', await gapPoint())
    await until(async () => /^未录制 \d\d:\d\d\u2013\d\d:\d\d$/.test((await tip())?.[0] ?? ''), 'the break says what it is')
    await press(await gapPoint())
    await until(() => Math.abs(shift.asked.at(-1).at - gapFrom) < 50 && looking(), 'the picture is the second recording from its start')
    await moving('the second recording plays')
    // Played across the break instead (from a moment before the first recording's end): the picture goes on into the
    // second, and for a moment the tag says how much time was left out, since the figure beside it drops by as much.
    const lastOfFirst = await ui.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(track)}).getBoundingClientRect(),first=[...document.querySelectorAll(${JSON.stringify(`${track} > i`)})].filter(el=>!el.className)[0];return {x:Math.round(r.left+first.offsetLeft+first.offsetWidth-14),y:Math.round(r.top+r.height/2)}})()`)
    await press(lastOfFirst)
    await until(() => shift.asked.at(-1).at < gapFrom - 500 && shift.asked.at(-1).at > gapFrom - 4000 && looking(), 'the picture is the last seconds of the first recording')
    assert.ok(await lagShown() >= 900, 'a quarter of an hour behind')
    await until(async () => await tag() === '跳过 15 分钟', 'the tag says what was skipped', 8000)
    await until(async () => /^回看 −0:\d\d$/.test(await tag() ?? ''), 'then how far behind the picture is now: seconds', 6000)
    assert.ok(state().shift.at > gapFrom, 'the picture is in the second recording')

    // Focus mode has the bar too, across its larger picture; the place looked back at goes there and back with the picture.
    const focused = `${column} .variant-focus .live-player-seek`
    await ui.click(`${column} .focus-toggle`)
    await ui.wait(`document.querySelector('${focused}') && !document.documentElement.classList.contains('focus-morphing')`)
    assert.equal(await ui.evaluate(`(()=>{const stage=document.querySelector('${column} .variant-focus .live-player-stage').getBoundingClientRect(),seek=document.querySelector('${focused}').getBoundingClientRect(),bar=document.querySelector('${column} .variant-focus .live-player-bar').getBoundingClientRect();
      return seek.left>=stage.left&&seek.right<=stage.right&&seek.top>=bar.top-0.5&&seek.bottom<=stage.bottom&&seek.width>stage.width*0.9})()`), true, 'the bar spans the focused picture, at the top of its controls')
    assert.ok(state().shift && state().phase === 'playing', 'still looking back in focus mode')
    assert.match(await ui.evaluate(`document.querySelector('${column} .variant-focus .shift-tag').textContent`), /^回看 \u2212\d:\d\d$/)
    await ui.click('.focus-exit'); await ui.wait('!document.querySelector(".app.is-focus") && !document.documentElement.classList.contains("focus-morphing")')
    assert.ok(state().shift && state().phase === 'playing', 'and after leaving it')

    // 回到最新: the live stream again.
    await ui.click(`${column} .variant-column .live-player-bar [aria-label="回到最新画面"]`)
    await until(() => state() && !state().shift && state().phase === 'playing', 'the live picture again')
    await moving('the live picture moves')
    await until(() => upstreamActive() === 2, 'the picture has its own connection again')
    assert.equal(await tag(), null)
    assert.ok(await exists(`${column} .variant-column .live-player-bar [aria-label="延迟模式"]`), 'the latency list is back')

    // The recording is what it would have been without anyone reading it.
    await recording.stop()
    await Promise.all(closings)
    for (const part of tape.parts) assert.equal(inspectFlv(readFileSync(part.path)).complete, true)

    // All three ways out of a paused recording should request live playback exactly once and restore its sound.
    const command = (action, value) => ui.evaluate('window.api.player.command(' + JSON.stringify({ roomId: room, action, value, tape: tape.id }) + ').then(()=>true)')
    const pause = async () => {
      await command('pause')
      await until(() => state().phase === 'paused' && state().shift, 'paused in the recording')
    }
    const replay = async at => {
      const count = shift.asked.length
      await command('shift', at)
      await until(() => shift.asked.length > count && looking(), 'recorded picture has started')
      assert.equal(state().shift.tape, tape.id)
      assert.equal(state().shift.startMs, shift.asked.at(-1).startMs)
    }
    const liveAgain = () => until(() => !state().shift && state().phase === 'playing', 'playing live')
    const status = live => {
      tape.offline = !live
      publish()
      rooms.get(room).liveStatus = live
      if (!live) proxy.stop(room)
      views.observe(room)
      broadcast('room:status', { roomId: room, state: 'connected', liveStatus: live })
    }
    for (const exit of ['button', 'End', 'right']) {
      const muted = state().volume.muted
      await replay(2500)
      await pause()
      const count = shift.asked.length
      await command('shift', 4100)
      await until(() => state().phase === 'paused' && state().shift?.at === 4100, 'seeking while paused changes the held point only')
      if (exit === 'button') await ui.click(`${column} .variant-column .shift-live`)
      else if (exit === 'right') {
        const r = await box(track)
        await press({ x: Math.floor(r.left + r.width - 2), y: Math.round(r.top + r.height / 2) })
      } else {
        await ui.evaluate(`document.querySelector(${JSON.stringify(seek)}).focus()`)
        for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'End' })
      }
      await liveAgain()
      assert.equal(state().volume.muted, muted, `${exit} preserves the sound selection`)
      assert.equal(shift.asked.length, count, `${exit} does not reopen the recording before returning to live`)
    }

    await replay(1000)
    const beforeWall = shift.asked.length
    await ui.click('.wall-trigger')
    await until(() => views.state(room).variant === 'wall', 'the same picture in the wall')
    await ui.wait('document.querySelector(".wall-tile .shift-tag")?.getClientRects().length && getComputedStyle(document.querySelector(".wall-tile .live-player-bar")).opacity==="0"')
    assert.ok(looking(), 'the tag survives the control bar fading away')
    status(0)
    await ui.wait('document.querySelector(".wall-tile .shift-live")?.textContent==="退出回看" && !document.querySelector(".wall-tile .wall-tile-state")')
    status(1)
    await ui.wait('document.querySelector(".wall-tile .shift-live")?.textContent==="回到最新"')
    await ui.click('.wall-exit')
    await until(() => views.state(room).variant === 'column', 'back to the column')
    assert.equal(shift.asked.length, beforeWall)

    // A direct pause (e.g. a media key) does not mean end of stream, even if all bytes are already here.
    await replay(length() - 4400)
    await moving('the last recording is playing')
    await ui.evaluate(`${video}.pause()`)
    const stoppedAt = await clock(), pausedCount = shift.asked.length
    await sleep(2600)
    assert.ok(state().shift && !state().shift.moving)
    assert.equal(shift.asked.length, pausedCount)
    assert.ok(Math.abs(await clock() - stoppedAt) < 0.05)
    await ui.evaluate(`${video}.play().then(()=>true)`)
    status(0)
    await ui.wait(`document.querySelector('${column} .shift-live')?.textContent==="退出回看"`)
    await moving('offline keeps the same decoder')
    await until(() => !state().shift && state().phase === 'offline', 'the old recording plays to its end', 10_000)
    assert.equal(shift.asked.length, pausedCount, 'offline did not restart playback')

    status(1)
    await liveAgain()
    await replay(2500)
    await pause()
    const beforeChange = shift.asked.length
    status(0)
    const other = new ShiftTape()
    other.parts.push(...tape.parts)
    shift.source(id => id === room ? other.source() : undefined)
    shift.tell([], [{ roomId: room, tape: other.id, pieces: other.pieces(), growing: false }])
    rooms.get(room).liveStatus = 1
    views.observe(room)
    broadcast('room:status', { roomId: room, state: 'connected', liveStatus: 1 })
    await until(() => state().phase === 'paused' && !state().shift, 'a new broadcast drops the held point, keeping the pause')
    await ui.wait(`document.querySelector('${column} .shift-tag')?.textContent.includes("已退出回看")`)
    await command('shift', null)
    assert.equal(views.canStream(room), false, 'a late End from the old tape cannot resume the new broadcast')
    await ui.wait(`document.querySelector('${column} .player-volume-mute')?.disabled && !document.querySelector('${column} .live-player-volume')?.disabled`)
    await command('play')
    await liveAgain()
    await command('shift', 2500) // a late command for the old tape
    await sleep(350)
    assert.equal(shift.asked.length, beforeChange, 'no seek into a new broadcast at an old timestamp')
    assert.equal(state().shift, undefined)

    // Record the browser's actual action handler. Trigger that handler like the system media key would.
    await ui.evaluate('window.api.player.setMode("multi-mix").then(()=>true)')
    if (!state().volume.muted) await command('mute')
    await ui.wait('navigator.mediaSession.metadata===null')
    await ui.evaluate(`(()=>{
      const media=navigator.mediaSession, set=media.setActionHandler
      media.setActionHandler=function(action,handler) {
        if(action==="nexttrack") window.nextMedia=handler
        if(action==="pause") window.pauseMedia=handler
        if(action==="play") window.playMedia=handler
        return set.call(this,action,handler)
      }
      localStorage.setItem('player.systemPause.v1','true')
      window.restoreMedia=()=>{localStorage.removeItem('player.systemPause.v1');delete media.setActionHandler; delete window.nextMedia; delete window.pauseMedia; delete window.playMedia}
    })()`)
    try {
      await ui.evaluate('window.api.player.command(' + JSON.stringify({ roomId: room, action: 'shift', value: 1000, tape: other.id }) + ').then(()=>true)')
      await until(looking, 'first room in playback')
      await command('mute')
      await ui.wait('navigator.mediaSession.metadata?.title.includes("201") && typeof window.nextMedia==="function"')
      const second = '.room-slot[data-room-id="202"]'
      await ui.fill('.join-form input', '202')
      await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
      await ui.click(second + ' .player-toggle')
      await until(() => views.uiState(202)?.phase === 'playing', 'second picture playing')
      await ui.click(second + ' .listen-toggle')
      await ui.wait('navigator.mediaSession.metadata?.title.includes("202")')
      assert.equal(views.playbackState().rooms.filter(item => item.listening).length, 2)
      await ui.evaluate('window.api.player.command({roomId:202,action:"volume",value:0})')
      await ui.wait('navigator.mediaSession.metadata?.title.includes("201")')
      await ui.evaluate('window.api.player.command({roomId:202,action:"volume",value:0.6})')
      await ui.wait('navigator.mediaSession.metadata?.title.includes("202")')
      await ui.click(second + ' .player-toggle')
      await ui.wait('navigator.mediaSession.metadata?.title.includes("201") && typeof window.nextMedia==="function"')
      assert.ok(looking(), 'the first room has not changed')
      await ui.evaluate('window.nextMedia({action:"nexttrack"})')
      await liveAgain()
      // The system's 暂停 key goes the bar's way: the stream stops and the bar says so (Chromium alone would only pause
      // the element, with the bar still playing and the stream still coming in). 播放 brings the picture and its sound back.
      await ui.wait('typeof window.pauseMedia==="function" && typeof window.playMedia==="function"')
      assert.equal(views.state(room).listening, true, 'the room is heard before the key')
      // Played from the bar after the 暂停 key (without its sound, so the keys stay held) and paused from the bar again:
      // the 播放 key no longer belongs to that pause and leaves the room alone.
      await ui.evaluate('window.pauseMedia({action:"pause"})')
      await until(() => state().phase === 'paused' && !views.canStream(room), 'the 暂停 key stops the stream')
      await command('play'); await liveAgain()
      await command('pause'); await until(() => state().phase === 'paused' && !views.canStream(room), 'paused from the bar')
      await ui.evaluate('window.playMedia({action:"play"})')
      await sleep(400)
      assert.ok(state().phase === 'paused' && !views.canStream(room), 'the 播放 key brings back only a pause nothing came after')
      await command('play'); await liveAgain()
      if (!views.state(room).listening) await command('mute')
      await until(() => views.state(room).listening, 'heard again')
      await ui.wait('typeof window.pauseMedia==="function" && typeof window.playMedia==="function"')
      await ui.evaluate('window.pauseMedia({action:"pause"})')
      await until(() => state().phase === 'paused' && !views.canStream(room), 'the 暂停 key stops the stream')
      await ui.wait(`document.querySelector('${column} [aria-label=播放直播画面]')`)
      await ui.evaluate('window.playMedia({action:"play"})')
      await liveAgain()
      await until(() => views.state(room).listening, 'the sound comes back with the picture')
      // 全部静音 must also clear a paused room's remembered sound selection.
      await ui.evaluate('window.api.player.command(' + JSON.stringify({ roomId: room, action: 'shift', value: 2000, tape: other.id }) + ').then(()=>true)')
      await until(looking, 'resumed the new recording')
      await pause()
      await ui.click(second + ' .player-toggle')
      await until(() => views.uiState(202)?.phase === 'playing', 'second picture reopened')
      if (!views.state(202).listening) await ui.click(second + ' .listen-toggle')
      await until(() => views.state(202).listening, 'second room audible')
      await command('shift', null)
      assert.equal(views.canStream(room), false, 'a delayed End cannot take a paused player out of a different tape')
      await ui.evaluate('window.api.player.muteAll()')
      await command('play')
      await until(looking, 'the muted recording plays again')
      assert.ok(views.playbackState().rooms.every(item => !item.listening), 'no sound comes back after muting all rooms')
    } finally { await ui.evaluate('window.restoreMedia();delete window.restoreMedia') }
  } finally { await recording.stop().catch(() => {}) }
}
