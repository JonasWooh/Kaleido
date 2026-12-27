// Exercise the actual seek control and IPC with synthetic timelines. Playback stays paused for
// the long recording so a two-hour sample is unnecessary. Stills use real H.264 keyframes.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')
const { until } = require('../support/ui.cjs')

module.exports = async ({ win, ui, views, encoded, dir, built, shift }) => {
  const { ShiftPart, ShiftTape } = require(join(built, 'main/recorder/shift.js'))
  const roomId = 201, tape = new ShiftTape()
  const seek = '.variant-column .live-player-seek', stage = '.variant-column .live-player-stage'
  const state = () => views.uiState(roomId)
  const tell = (pieces, growing = false) => shift.tell([], [{ roomId, tape: tape.id, growing, pieces }])
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const box = selector => ui.evaluate(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`)
  const tip = () => ui.evaluate(`document.querySelector('${seek}-tip').innerText`)
  const mouse = (type, pos) => win.webContents.sendInputEvent({ type, ...pos, button: 'left', clickCount: 1 })
  const move = async pos => { mouse('mouseMove', pos); await ui.frames() }
  const click = async pos => { await move(pos); mouse('mouseDown', pos); mouse('mouseUp', pos); await ui.frames() }
  const key = keyCode => { for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode }) }
  const railPoint = (rail, x) => ({ x: Math.round(x), y: Math.round(rail.top + rail.height / 2) })

  // A minute of stills indexed every three seconds. Each tag is the individually decodable
  // picture that the real shiftFrame reads, with no intervening data needed for these checks.
  const tag = (kind, data) => {
    const body = Buffer.from(data, 'base64'), bytes = Buffer.alloc(body.length + 20)
    bytes[0] = 9; bytes.writeUIntBE(body.length + 5, 1, 3)
    bytes[11] = 0x17; bytes[12] = kind; body.copy(bytes, 16)
    bytes.writeUInt32BE(bytes.length - 4, bytes.length - 4)
    return bytes
  }
  const video = tag(0, encoded.vdesc), frame = tag(1, encoded.video.find(sample => sample.key).d)
  const part = new ShiftPart(join(dir, 'seek-frames.flv'), 0, 1, { written: frame.length * 20 })
  writeFileSync(part.path, Buffer.concat(Array(20).fill(frame)))
  for (let i = 0; i < 20; i++) part.note(i * frame.length, i * 3000, { video })
  part.ms = 60_000; part.endAt = Date.now(); part.closed = true
  tape.join()(part)
  shift.source((id, key) => id === roomId && key === tape.id ? tape.source() : undefined)
  tell(tape.pieces())
  await ui.wait(`document.querySelector('${seek}')`)
  const rail = await box(seek)
  // Delay the first two decoded frames. Once the pointer has passed to the second interval,
  // finishing the first frame must never put that old picture on screen.
  await ui.evaluate(`(() => {
    const make = window.createImageBitmap
    window.createImageBitmap = async (...args) => {
      const bitmap = await make(...args)
      if (args[0] instanceof VideoFrame) await new Promise(resolve => { window.finishPreview = resolve })
      return bitmap
    }
    window.restorePreview = () => { window.createImageBitmap = make }
  })()`)
  await move(railPoint(rail, rail.left + 8))
  await ui.wait('window.finishPreview')
  await move(railPoint(rail, rail.left + 36))
  await sleep(80)
  await ui.evaluate('window.finishPreview(); delete window.finishPreview')
  await ui.wait('window.finishPreview')
  assert.equal((await box(seek + '-tip canvas')).height, 0, 'a late frame never replaces the pending target')
  await ui.evaluate('window.restorePreview(); window.finishPreview(); delete window.finishPreview')
  await ui.wait(`!document.querySelector('${seek}-tip canvas').hidden`)
  // A stopped recording devotes its last 16 px to the live point and the gap in front of it.
  for (let t = 200; t < 60_000; t += 400) await move(railPoint(rail, rail.left + (rail.width - 16) * t / 60_000))
  await until(() => shift.frames.at(-1)?.ms === 57_000, 'last cached frame')
  await ui.wait(`!document.querySelector('${seek}-tip canvas').hidden`)
  assert.equal(shift.frames.length, 20, 'one frame request per three-second interval')
  assert.equal(new Set(shift.frames.map(frame => frame.ms)).size, 20)

  const size = async (height, withImage) => {
    await ui.evaluate(`document.querySelector('.variant-column.live-player').style.setProperty('--player-h', '${height}px')`)
    await ui.frames()
    const line = await box(seek)
    await move(railPoint(line, line.left + 20))
    await ui.wait(`!document.querySelector('${seek}-tip').hidden && document.querySelector('${seek}-tip canvas').hidden === ${!withImage}`)
    const outer = await box(stage), inner = await box(seek + '-tip'), still = await box(seek + '-tip canvas')
    assert.ok(inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top, `tooltip inside ${height}px picture`)
    if (withImage) assert.ok(still.height > 0 && still.height < 90 && Math.abs(still.width / still.height - 16 / 9) < 0.05, 'scaled without cropping')
  }
  await size(96, false)
  await size(136, true)
  await ui.evaluate("document.querySelector('.variant-column.live-player').style.width = '250px'")
  await size(136, false)
  await ui.evaluate("document.querySelector('.variant-column.live-player').style.removeProperty('width')")
  assert.equal(shift.frames.length, 20, 'resizing reuses the cached frame')
  await ui.evaluate("document.querySelector('.variant-column.live-player').style.removeProperty('--player-h')")
  await move({ x: 30, y: 30 })
  await ui.frames()

  // An HLS-only recording offers no previews. The first left arrow still asks for five seconds.
  const sent = [], send = views.command.bind(views)
  let observeOnly = true
  views.command = (sender, command) => {
    if (command.action === 'shift') {
      sent.push(command)
      if (observeOnly) return
    }
    return send(sender, command)
  }
  const zero = Date.now()
  tell([{ from: 0, to: 60_000, end: zero }], true)
  await move(railPoint(rail, rail.left + 100))
  await ui.wait(`!document.querySelector('${seek}-tip').hidden && !document.querySelector('${seek}-track .is-mark')`)
  await ui.evaluate(`document.querySelector('${seek}').focus()`)
  await sleep(120)
  assert.equal(shift.frames.length, 20)
  assert.equal((await box(seek + '-tip canvas')).height, 0)
  const before = Date.now()
  key('Left')
  await until(() => sent.length === 1, 'one left arrow')
  assert.ok(Math.abs(sent[0].value - (55_000 + before - zero)) < 300, 'only one step back from live')
  assert.equal(sent[0].tape, tape.id)
  // From the live picture 后退 10 秒 goes back from where that is: behind the end of the recording by the player's buffer.
  const pressedAt = Date.now()
  await ui.click('.variant-column .live-player-bar .shift-back')
  await until(() => sent.length === 2, '后退 10 秒 from live')
  const backFromLive = 50_000 + pressedAt - zero - sent[1].value
  assert.ok(backFromLive > -300 && backFromLive < 10_000, `ten seconds back from the live picture, not from the end (${backFromLive} ms more)`)
  sent.pop()
  observeOnly = false
  await ui.click('.variant-column [aria-label="暂停直播画面"]')
  await until(() => state()?.phase === 'paused' && state().shift, 'held a place')

  // A new snapshot moves a break (15 minutes in wall time) across a stationary pointer.
  // Holding the pointer fixes the selected time on the near side of the break until release.
  const start = Date.now()
  const gap = () => tell([{ from: 0, to: 9000, end: start - 909_000 },
    { from: 9020, to: 18_020 + Date.now() - start, end: Date.now(), gap: 'unsaved' }], true)
  gap()
  const first = seek + '-track > i:not([class])'
  await ui.wait(`document.querySelectorAll('${first}').length === 2`)
  const begin = railPoint(rail, rail.right - 110)
  await move(begin)
  mouse('mouseDown', begin)
  const target = railPoint(rail, (await box(first)).right - 3)
  await move(target)
  await sleep(100)
  const pinned = await tip()
  assert.match(pinned, /−15:/)
  await sleep(800); gap(); await sleep(750)
  assert.equal(await tip(), pinned, 'pointer and tip stay on the pre-break time')
  mouse('mouseUp', target)
  await until(() => sent.length === 2 && state()?.shift?.at < 9000, 'seek on release')
  assert.ok(sent[1].value > 8000 && sent[1].value < 9000)
  assert.equal(state().phase, 'paused')
  await move(begin); mouse('mouseDown', begin); await move(railPoint(rail, rail.left + 5))
  key('Escape'); await ui.frames(); mouse('mouseUp', target); await sleep(150)
  assert.equal(sent.length, 2, 'escape cancels the drag')

  // On a two-hour recording a few pixels represent minutes. Only the rounded centre is a no-op.
  tell([{ from: 0, to: 7_200_000, end: Date.now() }])
  await ui.wait(`document.querySelector('${seek}-track .is-mark')`)
  await ui.evaluate(`window.api.player.command(${JSON.stringify({ roomId, action: 'shift', value: 3_450_000, tape: tape.id })})`)
  await until(() => state()?.shift?.at === 3_450_000, '57:30 while paused')
  await sleep(450)
  const thumb = await box(seek + '-thumb'), centre = thumb.left + thumb.width / 2
  const count = sent.length
  await click(railPoint(rail, centre))
  assert.equal(sent.length, count, 'no new seek at the centre of the thumb')
  const beside = railPoint(rail, centre + 7.5)
  await click(beside)
  await until(() => sent.length === count + 1 && state()?.shift?.at === sent.at(-1).value, 'seek beside thumb')
  const expected = (beside.x - rail.left) / ((rail.width - 16) / 2) * 6_900_000
  assert.ok(Math.abs(state().shift.at - expected) < 2, `landed at ${state().shift.at}, expected ${expected}`)
  assert.equal(state().phase, 'paused')
  // Fine positioning preserves the coarse target on entry and commits once on release.
  await sleep(250)
  const up = { x: beside.x, y: beside.y - 40 }, fine = { ...up, x: up.x + Math.round(rail.width / 10) }
  const dragTo = pos => move({ ...pos, modifiers: ['leftButtonDown'] })
  await move(beside); mouse('mouseDown', beside); await dragTo(up)
  await ui.wait(`document.querySelector('${seek}-tip[data-fine]')?.textContent.includes('微调 0 秒')`)
  await dragTo(fine)
  assert.match(await tip(), /微调 \+12 秒/)
  assert.equal(sent.length, count + 1)
  mouse('mouseUp', fine)
  await until(() => sent.length === count + 2 && state()?.shift?.at === sent.at(-1).value, 'fine seek')
  assert.ok(Math.abs(state().shift.at - expected - 120_000 * (fine.x - up.x) / rail.width) < 3)
  // 后退 10 秒 beside play: two quick presses go back twenty seconds, the second from where the first went.
  const backButton = '.variant-column .live-player-bar .shift-back', from = state().shift.at, pressed = sent.length
  await ui.click(backButton); await ui.click(backButton)
  await until(() => sent.length === pressed + 2 && state()?.shift?.at === from - 20_000, 'two presses of 后退 10 秒')
  assert.deepEqual(sent.slice(pressed).map(command => command.value), [from - 10_000, from - 20_000])
  assert.equal(state().phase, 'paused', 'a paused picture stays paused')
  assert.equal(await ui.evaluate(`document.querySelector('${backButton}').innerText.trim()`), '10')  // In a narrow picture the arrow alone, and the bar still holds everything in it.
  await ui.evaluate("document.querySelector('.variant-column.live-player').style.width = '340px'")
  await ui.frames()
  // (The bar's own scroll width counts the floating tip over the line, so each control in the row is measured instead.)
  assert.deepEqual(await ui.evaluate(`(() => { const bar = document.querySelector('.variant-column .live-player-bar'), button = document.querySelector('${backButton}'), b = bar.getBoundingClientRect()
    const row = [...bar.children].filter(el => getComputedStyle(el).display !== 'none' && getComputedStyle(el).position !== 'absolute').map(el => el.getBoundingClientRect())
    return [button.innerText.trim(), Math.round(button.getBoundingClientRect().width), row.every(r => r.left >= b.left && r.right <= b.right)] })()`), ['', 28, true])
  await ui.evaluate("document.querySelector('.variant-column.live-player').style.removeProperty('width')")
  assert.equal(shift.asked.length, 0, 'no connection while paused')
  console.log('PASS: seek hold, escape, fine adjustment, nearby clicks, left arrow, 后退 10 秒 from live and twice in a row, small picture bounds, 20 preview requests for 150 points.')
}
