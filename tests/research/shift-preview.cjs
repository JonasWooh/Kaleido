// A minute of the same locally encoded 720p H.264 pictures, indexed every three
// seconds. Measure real file reads separately from UI, IPC and decoding.
const assert = require('node:assert/strict')
const { open } = require('node:fs/promises')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { liveHls, tag } = require('../flv-fixture.cjs')
const shot = require('../support/shots.cjs')
const { until } = require('../support/ui.cjs')

module.exports = async ({ win, ui, encoded, dir, built, shift, connections }) => {
  const { ShiftTape, ShiftPart, shiftFrame } = require(join(built, 'main/recorder/shift.js'))
  const { init, segment } = liveHls(encoded, require(join(built, 'mp4-generator.cjs')).default)
  const frames = encoded.video.filter(s => s.key && s.ts % 3000 === 0).map(s => Buffer.from(s.d, 'base64'))
  assert.equal(frames.length, 2)
  const header = Buffer.from(encoded.vdesc, 'base64')
  const video = tag(9, 0, Buffer.concat([Buffer.from([0x17, 0, 0, 0, 0]), header]))
  const seek = '.variant-column .live-player-seek'
  const mouse = (type, point) => win.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 })
  const count = connections()
  const snapshot = () => ui.evaluate(`(()=>{const v=document.querySelector('.player-source video'),q=v.getVideoPlaybackQuality()
    return [v.currentTime,q.totalVideoFrames,q.droppedVideoFrames]})()`)
  for (const kind of ['flv', 'fmp4']) {
    const tape = new ShiftTape(), disk = { written: 0 }
    const part = new ShiftPart(join(dir, 'preview.' + kind), 0, 1, disk)
    part.kind = kind
    const chunks = []
    if (kind === 'flv') {
      for (let i = 0; i < 20; i++) {
        const bytes = tag(9, i * 3000, Buffer.concat([Buffer.from([0x17, 1, 0, 0, 0]), frames[i % 2]]))
        part.note(disk.written, i * 3000, { video })
        chunks.push(bytes); disk.written += bytes.length
      }
      part.ms = 60000
    } else {
      chunks.push(init)
      part.init = disk.written = init.length
      for (let i = 0; i < 60; i++) {
        const bytes = segment(i)
        part.segment(disk.written, bytes.length, i * 1000, 1000, i % 3 === 0)
        chunks.push(bytes); disk.written += bytes.length
      }
    }
    writeFileSync(part.path, Buffer.concat(chunks))
    part.closed = true; part.endAt = Date.now(); tape.join()(part)
    assert.equal(tape.pieces()[0].preview, true)
    let reads = 0, bytes = 0, peak = 0
    const read = async path => {
      const file = await open(path, 'r')
      return {
        close: () => file.close(),
        read: async (...args) => {
          const result = await file.read(...args)
          reads++; bytes += result.bytesRead
          return result
        },
      }
    }
    const times = []
    for (let i = 0; i < 100; i++) {
      const offset = (i * 7 % 20) * 3000, at = performance.now(), before = bytes
      const frame = await shiftFrame(tape.source(), offset + 1200, { open: read })
      times.push(performance.now() - at)
      peak = Math.max(peak, bytes - before)
      assert.equal(frame?.ms, offset)
      assert.equal(frame.until, offset + 3000)
      assert.ok(Buffer.from(frame.description).equals(header))
      assert.ok(Buffer.from(frame.data).equals(frames[offset / 3000 % frames.length]))
    }
    const first = times[0]
    times.sort((a, b) => a - b)
    const before = shift.frames.length, start = await snapshot()
    shift.source((id, key) => id === 201 && key === tape.id ? tape.source() : undefined)
    shift.tell([], [{ roomId: 201, tape: tape.id, pieces: tape.pieces(), growing: false }])
    await ui.wait(`document.querySelector('${seek}')`)
    await ui.frames()
    const rail = await ui.evaluate(`document.querySelector('${seek}').getBoundingClientRect().toJSON()`)
    const where = t => ({ x: Math.round(rail.left + (rail.width - 16)*t/60000), y: Math.round(rail.top + rail.height/2) })
    const canvas = `document.querySelector('${seek}-tip canvas')`
    // Observe the visible wait and each decoder's lifetime, with no changes to the media or its clock.
    await ui.evaluate(`(()=>{
      const base=window.VideoDecoder, canvas=${canvas}, stats={decodes:[], active:0, peak:0}
      window.previewStats=stats
      window.VideoDecoder=class extends base {
        constructor(init){super(init);this.begin=performance.now();stats.peak=Math.max(stats.peak,++stats.active)}
        close(){stats.decodes.push(performance.now()-this.begin);stats.active--;super.close()}
      }
      const watch=new MutationObserver(()=>{if(!canvas.hidden && stats.wait===undefined)stats.wait=performance.now()-stats.move})
      watch.observe(canvas,{attributes:true,attributeFilter:['hidden']})
      document.addEventListener('pointermove',()=>{stats.move=performance.now()},{once:true})
      window.stopPreviewProbe=()=>{watch.disconnect();window.VideoDecoder=base;return stats}
    })()`)
    mouse('mouseMove', where(1200))
    await ui.wait(`!document.querySelector('${seek}-tip').hidden`)
    await ui.wait(`!${canvas}.hidden`)
    if (process.env.KALEIDO_UI_SHOTS) await shot(ui, 'preview-' + kind)
    mouse('mouseDown', where(1200))
    for (let t = 200; t < 60000; t += 400) { mouse('mouseMove', where(t)); await ui.frames() }
    await ui.wait(`!${canvas}.hidden`)
    const swept = shift.frames.length
    for (let t = 58500; t > 0; t -= 3000) { mouse('mouseMove', where(t)); await ui.frames() }
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
    mouse('mouseUp', where(1500)); mouse('mouseMove', {x: 2, y: 2})
    await ui.frames()
    const stats = await ui.evaluate('window.stopPreviewProbe()'), end = await snapshot()
    const result = { kind, first, median: times[49], p95: times[94], reads, bytes: bytes / 100, peakBytes: peak,
      requests: swept - before, repeats: shift.frames.length - swept, start, end, ...stats }
    console.log('Preview', JSON.stringify(result))
    assert.equal(connections(), count)
    assert.equal(shift.asked.length, 0)
    assert.ok(end[0] > start[0])
    assert.equal(stats.active, 0)
    assert.equal(stats.peak, 1)
    assert.equal(result.requests, 20)
    assert.equal(result.repeats, 0)
    assert.equal(stats.decodes.length, result.requests)
    shift.tell([], [])
    await ui.wait(`!document.querySelector('${seek}')`)
    if (kind !== 'fmp4') continue

    // Lose the file between the recording update and the hover. An earlier
    // tape's cached pictures must never appear over the new tape's time.
    const broken = new ShiftTape(), last = shift.frames.length
    broken.join()(part)
    writeFileSync(part.path, init)
    shift.source((id, key) => id === 201 && key === broken.id ? broken.source() : undefined)
    shift.tell([], [{ roomId: 201, tape: broken.id, pieces: broken.pieces(), growing: false }])
    await ui.wait(`document.querySelector('${seek}')`)
    await ui.frames()
    mouse('mouseMove', where(1200))
    await until(() => shift.frames.length > last, 'requested a picture of the second tape')
    await ui.frames()
    assert.equal(shift.frames.at(-1).ms, undefined)
    assert.equal(await ui.evaluate(`${canvas}.hidden`), true)
    assert.match(await ui.evaluate(`document.querySelector('${seek}-tip').innerText`), /\d\d:\d\d:\d\d/)
    assert.equal(connections(), count)
    assert.equal(shift.asked.length, 0)
  }
}
