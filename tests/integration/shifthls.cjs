// 回看 of a room that only offers HLS, on the real player: its stream (fragmented MP4, a keyframe every four seconds
// against segments of one, as Bilibili's) is saved by the real capture onto a real tape while its picture plays, and
// the picture is then taken back into what was saved from its own bar. What was saved is listed again by the real
// shift module (a playlist of pieces of the files) and played by hls.js, as in player-runtime.ts and LivePlayer.tsx.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { readFileSync, statSync } = require('node:fs')
const shot = require('../support/shots.cjs')
const { until } = require('../support/ui.cjs')

module.exports = async ({ win, ui, host, views, port, dir, built, shift }) => {
  const { captureHls, captureFlv } = require(join(built, 'main/recorder/capture.js')), { ShiftTape } = require(join(built, 'main/recorder/shift.js'))
  const { fragmentTimes } = require(join(built, 'main/recorder/fmp4.js'))
  const room = 201, video = host === ui ? 'document.querySelector(".player-source video")' : 'document.querySelector("video")', column = `.room-slot[data-room-id="${room}"]`
  const seek = `${column} .variant-column .live-player-seek`, track = `${seek} .live-player-seek-track`
  const state = () => views.uiState(room)
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const clock = () => host.evaluate(`${video}.currentTime`)
  const moving = async label => { const from = await clock(); await until(async () => await clock() > from + 0.5, label) }
  const mouse = (type, point) => win.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 })
  const box = selector => ui.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {left:r.left,top:r.top,width:r.width,height:r.height}})()`)
  // A recording under a minute is drawn on a bar that stands for a minute; `after` px right of the place are not picture.
  const pointAt = async (lag, after = 0) => { const r = await box(track); return { x: Math.round(r.left + r.width - after - (r.width - after) * lag / 60000), y: Math.round(r.top + r.height / 2) } }
  const press = async point => { for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) mouse(type, point) }
  const thumbX = () => ui.evaluate(`new DOMMatrix(getComputedStyle(document.querySelector(${JSON.stringify(`${seek} .live-player-seek-thumb`)})).transform).m41`)
  const tip = () => ui.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(`${seek} .live-player-seek-tip`)});return el&&!el.hidden?[...el.querySelectorAll('span')].map(child=>child.textContent).filter(Boolean):null})()`)
  const tag = () => ui.evaluate(`document.querySelector('${column} .variant-column .shift-tag')?.textContent ?? null`)
  const exists = selector => ui.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)
  const looking = () => state()?.shift && state().phase === 'playing' && !state().shift.jump

  await moving('the live picture moves')
  assert.equal(state().stream?.format, 'hls', 'the room plays over HLS')
  assert.equal(await exists(seek), false, 'no bar while nothing of the broadcast is saved')

  // The recording, as the recorder makes it: the room's HLS stream, a new file every six seconds of it (cut where a
  // segment starts on a keyframe, so every eight), onto one tape for the broadcast.
  const tape = new ShiftTape(), closings = []
  let files = 0
  const publish = () => shift.tell(tape.growing ? [{ roomId: room, name: '测试主播', phase: 'recording', auto: false, startedAt: Date.now(), bytes: 0, ms: 0, files }] : [],
    tape.pieces().length ? [{ roomId: room, tape: tape.id, pieces: tape.pieces(), growing: tape.growing }] : [])
  shift.source(id => id === room ? tape.source() : undefined)
  const stop = new AbortController()
  // Keep the same local fixture in both containers for the handoffs at the end of this scenario.
  const flv = new ShiftTape()
  const other = captureFlv([`http://127.0.0.1:${port}/live/${room}`], { fetch: (url, init) => fetch(url, init), userAgent: 'fixture', splitMs: 4000, nextPath: extension => join(dir, `other-${++files}.${extension}`),
    progress: () => {}, closing: closed => closings.push(closed.catch(error => error)), shift: flv.join('原画') }, stop.signal)
  tape.growing = true
  const recording = captureHls([`http://127.0.0.1:${port}/hls/${room}/index.m3u8`], 'fmp4', { fetch: (url, init) => fetch(url, init), userAgent: 'fixture', splitMs: 6000, nextPath: extension => join(dir, `recording-${++files}.${extension}`),
    progress: publish, closing: closed => closings.push(closed.catch(error => error)), shift: tape.join('超清') }, stop.signal).then(result => { tape.growing = false; publish(); return result })
  const length = () => tape.pieces().at(-1)?.to ?? 0
  try {
    await until(() => length() >= 15_000, 'fifteen seconds saved', 30_000)
    assert.ok(tape.parts.length >= 2 && tape.parts.every(part => part.kind === 'fmp4' && part.init > 0), 'saved as fragmented MP4, in more than one file')
    // Each file knows where its segments lie, and which of them a picture can start on: one in four.
    const whole = tape.parts[0]
    assert.ok(whole.closed && whole.segAt.length === 8 && whole.keyAt.length === 2 && whole.keyMs.join() === '0,4000', `the first file: eight segments, a picture can start on two: ${JSON.stringify({ segments: whole.segMs, keys: whole.keyMs })}`)
    assert.equal(whole.segAt[0], whole.init, 'its first segment lies behind the init segment')
    assert.equal(whole.segAt.at(-1) + whole.segSize.at(-1), statSync(whole.path).size, 'and its last ends the file')

    // The bar is there, as for a room saved from FLV.
    await ui.wait(`document.querySelector(${JSON.stringify(seek)})`)
    // Paused while live, the picture keeps its place on the recording, before anything was ever sought; 播放 goes on
    // from there, out of what was saved. (The native pictures' page needed the recording's snapshot for this.)
    await ui.click(`${column} [aria-label="暂停直播画面"]`)
    await until(() => state()?.phase === 'paused' && state().shift?.tape === tape.id, 'a pause on live holds its place on the recording')
    const held = state().shift.at
    await ui.click(`${column} [aria-label="播放直播画面"]`)
    await until(looking, 'playing again goes on from the held place', 12_000)
    assert.equal(shift.asked.at(-1).at, held)
    await moving('the picture goes on from the recording')
    if (host !== ui) {
      stop.abort()
      await Promise.all([recording, other, ...closings])
    } else {
      // Back to the live picture for what follows.
      await ui.evaluate('window.api.player.command(' + JSON.stringify({ roomId: room, action: 'shift', tape: tape.id, value: null }) + ').then(()=>true)')
      await until(() => state() && !state().shift && state().phase === 'playing', 'back to the live picture')
      await moving('the live picture moves again')
      const askedBefore = shift.asked.length
      const stage = await box(`${column} .variant-column .live-player-stage`), aside = { x: Math.round(stage.left + stage.width / 2), y: Math.round(stage.top + 30) }
      mouse('mouseMove', aside); await sleep(150)
      const bar = await box(track)
      await until(async () => Math.abs(await thumbX() - bar.width) < 0.5, 'the thumb is at the right end')
      // The hover reads the last independent segment already saved. It must not start playback.
      mouse('mouseMove', await pointAt(9000)); await sleep(400)
      const said = await tip()
      assert.ok(said && /^\u22120:(0[89]|10)$/.test(said[0]) && /^\d\d:\d\d:\d\d$/.test(said[1]), `nine seconds back, and when that was: ${JSON.stringify(said)}`)
      await ui.wait(`!document.querySelector('${seek}-tip canvas').hidden`)
      const still = shift.frames.at(-1)
      assert.ok(still?.bytes && still.ms <= still.at && still.at - still.ms < 4000)
      assert.equal(shift.asked.length, askedBefore)
      if (process.env.KALEIDO_UI_SHOTS) await shot(ui, 'hls-preview')

      // A press nine seconds back: the picture is what was saved, from there, played by the player for HLS from a list
      // of pieces of the files.
      const before = length()
      await press(await pointAt(9000))
      await until(() => shift.asked.length === askedBefore + 1 && looking(), 'what was saved plays from the place pressed', 12_000)
      const asked = shift.asked[askedBefore], after = length()
      assert.equal(asked.hls, true)
      // The bar carries a growing recording's end on by the wall clock, up to 2.5 s past the last word of it
      // (AHEAD_MS in shift-scale.ts), and the recording grows while the press travels: nine seconds back lies between
      // the end as it was before the press and that end carried on from the newest word; 1.5 s either side for pixels.
      assert.ok(asked.at > before - 9000 - 1500 && asked.at < after + 2500 - 9000 + 1500, `asked for nine seconds before the end (${before}–${after}): ${JSON.stringify(asked)}`)
      assert.ok(asked.startMs <= asked.at && asked.at - asked.startMs < 4000 && tape.parts.some(part => part.keyMs.some(ms => part.base + ms === asked.startMs)), `listed from the segment before it that starts on a keyframe: ${JSON.stringify(asked)}`)
      await moving('the picture moves')
      // It is at the place asked for, not at the keyframe the list began with, and not at the newest picture.
      const at = state().shift.at
      assert.ok(at >= asked.at - 300 && at < asked.at + 3500, `the picture is where it was asked to be: ${at} for ${asked.at}`)
      // (Nine seconds back, and the seconds the list, its pieces and the first picture took: the recording went on meanwhile.)
      const behind = await tag()
      assert.ok(/^回看 −0:(0[6-9]|1[0-4])$/.test(behind ?? ''), `the picture says how far behind it is: ${behind}`)
      assert.equal(await ui.evaluate(`document.querySelector('${column} .variant-column .live-player-bar .shift-live')?.textContent`), '回到最新')
      assert.ok(shift.loads.some(load => load.what === 'list' && load.t === asked.startMs) && shift.loads.some(load => load.what === 'piece' && load.bytes > 0), `a list from there, and pieces of the files: ${JSON.stringify(shift.loads.slice(0, 4))}`)

      // Left alone it plays on at the speed of time, out of one file and into the next, and the bar stands still.
      mouse('mouseMove', aside); await sleep(600)
      const from = { at: state().shift.at + (Date.now() - state().shift.when), when: Date.now(), x: await thumbX() }, xs = []
      for (let index = 0; index < 20; index++) { xs.push(await thumbX()); await sleep(400) }
      const to = { at: state().shift.at + (Date.now() - state().shift.when), when: Date.now() }
      assert.ok(Math.abs((to.at - from.at) - (to.when - from.when)) < 900, `eight seconds played in eight: ${to.at - from.at} ms of picture in ${to.when - from.when} ms`)
      assert.ok(Math.max(...xs) - Math.min(...xs) < 1.5, `the thumb stands still while it plays: ${xs.map(x => x.toFixed(1)).join(' ')}`)
      assert.ok(new Set(shift.loads.filter(load => load.what === 'piece').map(load => load.part)).size >= 2, 'pieces of more than one file were played')
      assert.equal(state().phase, 'playing'); assert.equal(state().message, undefined)

      // The recording is stopped while the picture looks back: the picture stays, plays what was saved to its end, and
      // the live picture comes back by itself.
      stop.abort(); await Promise.all([recording, other])
      await sleep(600)
      assert.ok(state().shift && state().phase === 'playing', 'still looking back')
      const end = length()
      mouse('mouseMove', aside); await sleep(300)
      await until(async () => await ui.evaluate(`Boolean(document.querySelector(${JSON.stringify(`${track} > i.is-mark`)}))`), 'the live picture is marked after the end of what was saved')
      await press(await pointAt(3000, 16))
      await until(() => shift.asked.at(-1).at > end - 4500 && looking(), 'near the end of what was saved', 12_000)
      await until(() => state() && !state().shift && state().phase === 'playing', 'the live picture once what was saved has been played out', 15_000)
      await moving('the live picture moves')
      assert.equal(state().stream?.format, 'hls')
      assert.ok(await exists(seek), 'the bar is still there')
      assert.equal(await tag(), null)
    }

    // The files are what they would have been with nobody reading them: whole, each starting at zero.
    await Promise.all(closings)
    for (const part of tape.parts) {
      const file = readFileSync(part.path)
      assert.equal(file.length, part.written)
      assert.ok(fragmentTimes(file).filter(time => time.track === 1)[0].seconds < 0.1, 'its picture begins at zero')
    }

    // FLV remuxes to fMP4. Reproduce the browser's event ordering with two real
    // fragments: the final append lands after the first endOfStream call.
    const bytes = readFileSync(tape.parts[0].path)
    const [, secondAt, thirdAt] = tape.parts[0].segAt
    const start = bytes.subarray(0, secondAt).toString('base64')
    const tail = bytes.subarray(secondAt, thirdAt).toString('base64')
    const result = await host.evaluate(`(async()=>{
      const { finishReopenedRecording } = await import('/src/shiftPlayback.ts')
      const source = new MediaSource(), picture = document.createElement('video')
      finishReopenedRecording(source)
      const url = URL.createObjectURL(source)
      const once = (target, name) => new Promise(resolve => target.addEventListener(name, resolve, {once:true}))
      try {
        picture.muted = true
        picture.src = url
        await once(source, 'sourceopen')
        const track = source.addSourceBuffer('video/mp4; codecs="avc1.42001f,mp4a.40.2"')
        track.appendBuffer(Uint8Array.from(atob('${start}'), ch=>ch.charCodeAt(0)))
        await once(track, 'updateend')
        source.endOfStream()
        const first = source.duration
        track.appendBuffer(Uint8Array.from(atob('${tail}'), ch=>ch.charCodeAt(0)))
        const reopened = source.readyState
        await once(track, 'updateend')
        await new Promise(resolve => requestAnimationFrame(resolve))
        return { first, reopened, final:source.readyState, duration:source.duration }
      } finally {
        picture.removeAttribute('src')
        picture.load()
        URL.revokeObjectURL(url)
      }
    })()`)
    assert.equal(result.reopened, 'open')
    assert.equal(result.final, 'ended')
    assert.ok(result.duration > result.first + 0.9, 'both fragments reached the media clock')

    // A connection's last decoded timestamp is imprecise. Continue with the recorder's next file even
    // when only 20 ms separate the files, or the first decoder reports a time past the seam.
    for (const [before, after, growing] of [[tape, flv, false], [flv, tape, true]]) {
      const mixed = new ShiftTape()
      const append = parts => {
        const add = mixed.join()
        for (const part of parts) add(Object.create(part))
      }
      append(before.parts)
      const seam = mixed.parts.length
      append(after.parts)
      mixed.growing = growing
      const next = mixed.parts[seam], boundary = next.base + next.keyMs[0]
      assert.ok(next.playable && mixed.parts[seam + 1]?.playable, 'there are several files after the boundary')
      shift.source(id => id === room ? mixed.source() : undefined)
      const command = value => ui.evaluate('window.api.player.command(' + JSON.stringify({ roomId: room, action: 'shift', tape: mixed.id, value }) + ').then(()=>true)')
      await ui.evaluate('window.oldSeek=document.querySelector(".live-player-seek");void 0')
      shift.tell([], [{ roomId: room, tape: mixed.id, pieces: mixed.pieces(), growing }])
      await ui.wait('!window.oldSeek.isConnected && document.querySelector(".live-player-seek")')
      const count = shift.asked.length
      await command(boundary - 2300)
      await until(() => shift.asked.length === count + 2 && looking(), 'the right decoder takes over at the format change', 14_000)
      const [first, second] = shift.asked.slice(count)
      assert.equal(first.hls, before === tape)
      assert.equal(second.hls, after === tape, `format handoff at ${boundary}: ${JSON.stringify([first, second])}`)
      assert.equal(second.at, boundary, 'the first file of the new format was not skipped')
      assert.equal(second.startMs, boundary)
      await moving('the first file plays')
      await command(null)
      await until(() => !state().shift && state().phase === 'playing', 'returned to live playback')
    }
  } finally { stop.abort(); await Promise.allSettled([recording, other]) }
}
