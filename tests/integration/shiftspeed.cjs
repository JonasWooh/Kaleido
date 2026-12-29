// Leave a recorded broadcast, resume it at speed and let it catch up, on a real decoder.
// KALEIDO_SHIFT_AWAY=120 repeats the full two-minute absence. No media clock is mocked.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { page, until } = require('../support/ui.cjs')
const shot = require('../support/shots.cjs')

const away = exports.away = Number(process.env.KALEIDO_SHIFT_AWAY ?? 8)
assert.ok(Number.isSafeInteger(away) && away >= 6 && away <= 300)
exports.run = async ({ win, ui, views, port, dir, built, shift, hls, popoutChild }) => {
  const { captureHls, captureFlv } = require(join(built, 'main/recorder/capture.js'))
  const { ShiftTape } = require(join(built, 'main/recorder/shift.js'))
  const tape = new ShiftTape(), roomId = 201, closing = []
  const state = () => views.uiState(roomId)
  const length = () => tape.pieces().at(-1)?.to ?? 0
  const bar = '.variant-column .live-player-bar'
  const speed = bar + ' > [aria-label="回看倍速"]'
  const video = 'document.querySelector(".player-source video")'
  const evaluate = expr => ui.evaluate(`(()=>{const el=document.querySelector('${speed}'),v=${video};return ${expr}})()`)
  const set = async (value, selector = speed) => {
    await ui.fill(selector, String(value), 'HTMLSelectElement')
    await until(() => state()?.shift?.rate === value, 'selected ' + value)
  }
  const rate = value => until(() => evaluate('v.playbackRate===' + value + ' && !v.paused && !v.seeking'), 'playing at ' + value)
  const shots = async name => {
    if (process.env.KALEIDO_UI_SHOTS) await shot(ui, (hls ? 'hls-' : 'flv-') + name)
  }
  const publish = () => shift.tell([], [{ roomId, tape: tape.id, pieces: tape.pieces(), growing: tape.growing }])
  shift.source(id => id === roomId ? tape.source() : undefined)
  tape.growing = true
  let files = 0
  const stop = new AbortController()
  const options = { fetch, userAgent: 'fixture', splitMs: 8000, nextPath: ext => join(dir, `rate-${++files}.${ext}`),
    progress: publish, closing: done => closing.push(done), shift: tape.join('原画') }
  const base = `http://127.0.0.1:${port}`
  const recording = hls ? captureHls([base + '/hls/201/index.m3u8'], 'fmp4', options, stop.signal)
    : captureFlv([base + '/live/201'], options, stop.signal)
  const command = (tape, value) => ui.evaluate(`window.api.player.command(${JSON.stringify({ roomId, action: 'shift-rate', value, tape })})`)
  try {
    win.setSize(820, 600)
    await until(() => length() >= 12000 && state()?.buffer && !state().starting, 'live playback with a usable recording', 25000)
    assert.equal(await evaluate('!!el'), false)
    await ui.click(bar + ' [aria-label="暂停直播画面"]')
    await until(() => state()?.phase === 'paused' && state().shift?.tape === tape.id, 'pause on live')
    const held = state().shift.at, when = performance.now()
    await ui.wait(`document.querySelector('${speed}')`)
    assert.deepEqual(await evaluate('[...el.options].map(o=>o.textContent)'), ['1×','1.25×','1.5×'])
    await set(1.25)
    await command('expired', 1.5)
    for (const invalid of [0, 2, '1.5']) await command(tape.id, invalid)
    await shots('rate-paused')
    await delay(Math.max(0, away * 1000 - (performance.now() - when)))
    assert.equal(state().shift.at, held)
    assert.equal(state().phase, 'paused')
    assert.equal(state().shift.rate, 1.25)
    assert.equal(shift.asked.length, 0)
    const resumed = performance.now(), lag = length() - held
    await ui.click(bar + ' [aria-label="播放直播画面"]')
    await until(() => state()?.phase === 'playing' && state().shift?.moving, 'playing from the held position', 15000)
    assert.ok(Math.abs(shift.asked[0].at - held) < 50)
    await rate(1.25)
    const source = await evaluate('v.src')
    const measured = async wanted => {
      // Setting playbackRate does not retime audio already queued. Start at the
      // first media clock report after the change and measure two seconds of
      // uninterrupted playback, including the time between timestamp updates.
      const sample = await evaluate(`new Promise(resolve=>{
        let at, start
        const finish = result => {
          for(const name of ['waiting','seeking','pause']) v.removeEventListener(name, interrupted)
          v.removeEventListener('timeupdate', step)
          clearTimeout(timer)
          resolve(result)
        }
        const interrupted = event => finish({error:event.type})
        const step = () => {
          const now = performance.now()
          if(v.playbackRate!==${wanted}) return finish({error:'rate changed',rate:v.playbackRate})
          if(start===undefined) { start=now; at=v.currentTime }
          if(now-start>=2000) finish({rate:(v.currentTime-at)*1000/(now-start),ms:now-start})
        }
        const timer = setTimeout(()=>finish({error:'media clock stopped'}),5000)
        for(const name of ['waiting','seeking','pause']) v.addEventListener(name, interrupted)
        v.addEventListener('timeupdate', step)
      })`)
      assert.ok(!sample.error && Math.abs(sample.rate - wanted) < 0.09, `expected ${wanted}×, measured ${JSON.stringify(sample)}`)
      console.log('Media clock', wanted, sample)
    }
    await measured(1.25)
    await set(1)
    await rate(1)
    await set(1.5)
    await rate(1.5)
    await measured(1.5)
    assert.equal(await evaluate('v.src'), source, 'speed changes keep the current decoder')
    const point = await evaluate(`(()=>{const r=v.getBoundingClientRect();return {x:Math.round(r.x+50),y:Math.round(r.y+90)}})()`)
    win.webContents.sendInputEvent({ type: 'mouseMove', ...point })
    await ui.evaluate(`document.querySelector('${speed}').focus()`)
    await ui.wait('document.querySelector(".shift-tag")?.textContent.includes("1.5×")')
    await shots('rate-playing')
    // The narrowest player folds selectors into 更多. Both views edit the same rate.
    const resize = async key => {
      await ui.evaluate(`document.querySelector('.col-resizer').dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true}));void 0`)
      await ui.frames()
    }
    for (let i = 0; i < 4; i++) {
      await resize('ArrowLeft')
      await ui.frames()
      const tip = await evaluate(`(()=>{const b=el.closest('.live-player-bar'),t=b.querySelector('.live-player-seek-thumb')
        return [t.getBoundingClientRect().right,b.getBoundingClientRect().right]})()`)
      assert.ok(tip[0] <= tip[1], 'thumb stays in its own frame while narrowing ' + tip)
    }
    await ui.wait("document.querySelector('.col-resizer').getAttribute('aria-valuenow')==='340'")
    await ui.settled('.room-slot')
    const folded = await evaluate('el.inert')
    if (folded) {
      await ui.click(bar + ' .player-more-trigger')
      const menu = '.player-more-panel:popover-open [aria-label="回看倍速"]'
      await ui.wait(`document.querySelector('${menu}')?.value==='1.5'`)
      await shots('rate-narrow')
      await set(1.25, menu)
      await ui.evaluate("document.querySelector('.player-more-panel:popover-open').hidePopover()")
    } else {
      await shots('rate-narrow')
      await set(1.25)
    }
    const row = await evaluate(`(()=>{const b=el.closest('.live-player-bar'),r=b.getBoundingClientRect(),t=b.querySelector('.live-player-seek-thumb').getBoundingClientRect()
      return {width:b.clientWidth,scroll:b.scrollWidth,thumb:t.x-r.x,right:t.right-r.x,
        items:[...b.querySelectorAll(':scope > button,:scope > select,.player-volume-trigger')].filter(e=>e.checkVisibility({visibilityProperty:true}))
          .map(e=>{const x=e.getBoundingClientRect();return [x.left-r.left,x.right-r.left,e.getAttribute('aria-label')]})}
    })()`)
    assert.ok(row.thumb>=0 && row.right<=row.width && row.scroll<=row.width+1 &&
      row.items.every(([x,y],i)=>x>=0 && y<=row.width && (!i || row.items[i-1][1]<=x)), JSON.stringify(row))
    await resize('Home')
    const finalRate = hls ? 1.25 : 1.5
    if (finalRate !== state().shift.rate) await set(finalRate)
    await rate(finalRate)
    assert.equal(shift.asked.length, 1)
    await until(() => !state()?.shift, 'caught up automatically', (away + 25) * 1000 / (finalRate - 1))
    const elapsed = performance.now() - resumed
    assert.ok(elapsed >= (lag - 7000) / 0.5, 'did not skip the missed programme')
    assert.equal(state().shiftNotice, undefined)
    await until(() => state()?.phase === 'playing' && !state()?.shift && !state().starting, 'back at live edge', 15000)
    await command(tape.id, 1.5)
    assert.equal(await evaluate('!!el'), false)
    await ui.wait(`${video}.currentTime>0 && ${video}.playbackRate<=1.1`)
    assert.ok(length() > held + lag, 'recording has kept going')
    assert.equal(shift.asked.length, 1)
    // A subsequent replay starts at 1×. In the popout use the narrowest allowed viewport,
    // choose a speed there, then explicitly leave replay via 回到最新.
    await ui.click(bar + ' .shift-back')
    await until(() => state()?.shift?.moving && state().shift.rate === 1, 'replay starts again at normal speed', 12000)
    await ui.click(bar + ' [aria-label="小窗播放"]')
    await until(() => popoutChild() && views.state(roomId).variant === 'popout', 'hidden picture window')
    const child = popoutChild(), panel = page(child.webContents), debug = child.webContents.debugger
    assert.equal(child.isVisible(), false)
    debug.attach()
    try {
      await debug.sendCommand('Emulation.setDeviceMetricsOverride', { width: 256, height: 144, deviceScaleFactor: 1, mobile: false })
      await panel.wait('innerWidth===256 && !!document.querySelector(".variant-popout .shift-live")')
      await panel.frames()
      const collapsed = await panel.evaluate(`document.querySelector('.live-player-bar > [aria-label="回看倍速"]').inert`)
      if (collapsed) await panel.click('.player-more-trigger')
      const field = (collapsed ? '.player-more-panel:popover-open ' : '.live-player-bar > ') + '[aria-label="回看倍速"]'
      await panel.wait(`document.querySelector('${field}')?.value==='1'`)
      await panel.fill(field, '1.5', 'HTMLSelectElement')
      await rate(1.5)
      if (process.env.KALEIDO_UI_SHOTS) await shot(panel, (hls ? 'hls-' : 'flv-') + 'rate-window')
      assert.ok(await panel.evaluate(`(()=>{const el=document.querySelector('${field}'),r=el.getBoundingClientRect()
        return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight && el.value==='1.5'
      })()`))
      if (collapsed) {
        await panel.settled('.player-more-panel:popover-open')
        const rows = await panel.evaluate(`(()=>{const menu=document.querySelector('.player-more-panel:popover-open')
          const row=menu.querySelector('.recorded-quality'), audio=menu.querySelector('[aria-label="仅听声音"]')
          return [row.textContent,audio.getBoundingClientRect().bottom,menu.getBoundingClientRect().bottom]
        })()`)
        assert.ok(rows[0].includes('原画') && rows[1]<=rows[2], 'the small window shows the next complete action ' + rows)
        await panel.click('.player-more-trigger')
      }
      await panel.click('.shift-live')
      await until(() => !state().shift && state().phase === 'playing', 'manual return at speed', 15000)
      await ui.wait(`${video}.currentTime>0 && ${video}.playbackRate<=1.1`)
    } finally {
      debug.detach()
      await ui.evaluate('window.api.popout.close()')
    }
    console.log('PASS: speed', JSON.stringify({ format: hls ? 'hls' : 'flv', away, held, lag, finalRate, elapsed, files, folded }))
  } finally {
    stop.abort()
    assert.equal((await recording).end, 'stopped')
    await Promise.all(closing)
  }
}
