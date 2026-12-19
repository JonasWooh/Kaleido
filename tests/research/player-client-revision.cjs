// Ran against the rooms' own player pages (native views), removed on 2026-12-18; kept for its history and no longer
// runnable (run-player-research.cjs refuses it). Frame and layout costs in the page: video-in-dom E3 and E7.
const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { app } = require('electron')
const { page, until } = require('../support/ui.cjs')

module.exports = async ({ ui, win, views, broadcast, roomConnections, overlay, overlayWindow }) => {
  const result = []
  const debuggerApi = win.webContents.debugger
  debuggerApi.attach('1.3')
  await debuggerApi.sendCommand('Performance.enable')
  const metrics = async () => Object.fromEntries((await debuggerApi.sendCommand('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]))
  await ui.evaluate("window.api.player.setLimit(null)")
  win.setSize(1530, 820)
  let seq = 0, durations
  const attach = views.attach.bind(views)
  views.attach = (...args) => {
    const start = performance.now()
    const answer = attach(...args)
    durations?.push(performance.now() - start)
    return answer
  }
  const script = `() => {
    const stats = window.revisionStats = { stageReads: 0, panelWidthReads: 0, fieldReads: 0 }
    const bounds = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function () {
      if (this.matches('.player-surface .live-player-stage')) stats.stageReads++
      return bounds.call(this)
    }
    for (const [proto, name, selector, key] of [
      [HTMLElement.prototype, 'offsetWidth', '.floating-panel', 'panelWidthReads'],
      [Element.prototype, 'scrollHeight', 'textarea[aria-label=弹幕内容]', 'fieldReads'],
    ]) {
      const property = Object.getOwnPropertyDescriptor(proto, name)
      Object.defineProperty(proto, name, { ...property, get() {
        if (this.matches(selector)) stats[key]++
        return property.get.call(this)
      } })
    }
    window.sendMoves = (selector, duration, distance) => new Promise(resolve => {
      const target = document.querySelector(selector)
      // Only capture wiring is shimmed. Pointer events reach the same live React controls.
      target.setPointerCapture = () => {}
      const dispatch = (type, x, y) => target.dispatchEvent(new PointerEvent(type, { pointerId: 91, bubbles: true, button: 0, clientX: x, clientY: y }))
      const rect = target.getBoundingClientRect(), x = rect.left + 10, y = rect.top + 6
      dispatch('pointerdown', x, y)
      const start = performance.now()
      const timer = setInterval(() => {
        const elapsed = performance.now() - start, dy = -distance * Math.sin(elapsed / 110)
        for (let i = 0; i < 5; i++) dispatch('pointermove', x + i, y + dy + i)
        if (elapsed >= duration) { clearInterval(timer); dispatch('pointerup', x + 12, y - 40); resolve() }
      }, 4)
    })
  }`
  await ui.evaluate(`(${script})()`)
  const dropped = async ids => {
    const values = await Promise.all(ids.map(id => page(views.contentsFor(id)).evaluate("document.querySelector('video').getVideoPlaybackQuality().droppedVideoFrames")))
    return values.reduce((sum, n) => sum + n, 0)
  }
  async function sample(ids, name, action, messages = false) {
    const before = await metrics(), framesBefore = await dropped(ids)
    durations = []
    const frames = ui.evaluate(`new Promise(resolve => {
      window.stopRevisionSample = false
      const times = [], stats = window.revisionStats
      for (const key of Object.keys(stats)) stats[key] = 0
      let last
      const tick = now => {
        if (last !== undefined) times.push(now - last)
        last = now
        if (window.stopRevisionSample) resolve({ times, ...stats })
        else requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })`)
    const feed = n => broadcast('room:events', ids.map(roomId => ({
      roomId, events: Array.from({ length: n }, () => ({ kind: 'danmaku', roomId, id: 'bench-' + ++seq,
        text: '本地固定负载 ' + seq, uid: 99, uname: '测试观众', ts: Date.now() })),
    })))
    const timer = messages ? setInterval(() => feed(2), 100) : undefined
    const start = performance.now()
    try { await action() }
    finally { clearInterval(timer); await ui.evaluate('void (window.stopRevisionSample = true)') }
    const measured = await frames, ms = performance.now() - start
    const after = await metrics(), framesAfter = await dropped(ids)
    const ordered = measured.times.sort((a, b) => a - b)
    result.push({ rooms: ids.length, scene: name, seconds: +(ms/1000).toFixed(2),
      readsPerSecond: +(measured.stageReads * 1000 / ms).toFixed(1), panelWidthReads: measured.panelWidthReads,
      fieldReads: measured.fieldReads, layoutMs: +(1000 * (after.LayoutDuration - before.LayoutDuration)).toFixed(2),
      p95FrameMs: +ordered[Math.ceil(ordered.length * .95) - 1]?.toFixed(1),
      longFrames: ordered.filter(ms => ms > 25).length, droppedVideoFrames: framesAfter - framesBefore,
      attachCalls: durations.length, attachMs: +durations.reduce((sum, value) => sum + value, 0).toFixed(2) })
    durations = undefined
  }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  try {
    for (const ids of [[201], [201, 202, 203, 204]]) {
      for (const id of ids.slice(1)) {
        await ui.fill('.join-form input', String(id)); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
        const toggle = `.room-slot[data-room-id="${id}"] .player-toggle`
        await ui.click(toggle)
      }
      await until(() => ids.every(id => views.uiState(id)?.phase === 'playing'), 'local decoders playing')
      await until(async () => (await Promise.all(ids.map(id => page(views.contentsFor(id)).evaluate("document.querySelector('video')?.currentTime > 0")))).every(Boolean), 'decoded frames')
      const connections = ids.map(id => roomConnections.get(id))
      const batches = ids.map(roomId => ({
        roomId, events: Array.from({ length: 2400 }, () => ({ kind: 'danmaku', roomId, id: 'seed-' + ++seq, text: '历史测试 ' + seq, uid: 99, uname: '测试观众', ts: Date.now() })),
      }))
      broadcast('room:events', batches)
      await ui.evaluate("document.querySelector('.rooms').scrollLeft=0;void 0")
      await ui.wait(`document.querySelector('[data-event-id="${batches[0].events.at(-1).id}"]')`)
      await wait(250)
      const first = '.room-slot[data-room-id="201"]'
      await sample(ids, 'playing', () => wait(1000))
      await sample(ids, 'messages', () => wait(1000), true)
      await sample(ids, 'history', () => ui.evaluate(`(async () => {
        const list = document.querySelector('${first} .event-list')
        for (let i = 0; i < 8; i++) {
          list.scrollTop = 20
          list.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -20, cancelable: true }))
          await new Promise(resolve => setTimeout(resolve, 100))
        }
      })()`), true)
      await ui.click(first + ' .jump-latest')
      await wait(750)
      await ui.click('.tools-trigger')
      await ui.click('.pop-menu:popover-open [aria-label=打开消费账本]')
      await ui.wait('document.querySelector(".floating-head")')
      await wait(240)
      await sample(ids, 'panel-drag', () => ui.evaluate('sendMoves(".floating-head", 1000, 64)'), true)
      assert.equal(await ui.evaluate(`document.querySelector('.floating-panel').getAnimations().some(animation =>
        animation.animationName === 'pop-in' && animation.playState === 'running')`), false, 'ending a drag does not replay the entrance')
      await ui.click('.floating-close')
      await ui.wait('!document.querySelector(".floating-panel")')
      await sample(ids, 'player-resize', () => ui.evaluate(`sendMoves('${first} .live-player-resize', 1000, 55)`), true)
      await ui.frames()
      const stage = await ui.evaluate(`(() => {
        const r = document.querySelector('${first} .live-player-stage').getBoundingClientRect()
        return {x:r.x,y:r.y,width:r.width,height:r.height}
      })()`)
      const native = win.contentView.children.find(view => view.webContents === views.contentsFor(201)).getBounds()
      assert.ok(Object.keys(stage).every(key => Math.abs(stage[key] - native[key]) <= 2), JSON.stringify({stage,native}))
      await sample(ids, 'composer-input', () => ui.evaluate(`(async () => {
        const field = document.querySelector('${first} textarea'), setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
        const heights = []
        for (let i = 1; i <= 50; i++) {
          setter.call(field, i % 3 === 0 ? '中文组合字'.repeat(3)+'\\n下一行\\n又一行' : '输入测试')
          field.dispatchEvent(new Event('input', { bubbles: true }))
          await new Promise(resolve => requestAnimationFrame(resolve))
          heights.push(field.clientHeight)
        }
        if (Math.max(...heights) <= Math.min(...heights)) throw Error('textarea stays the same height')
      })()`))
      assert.deepEqual(ids.map(id => roomConnections.get(id)), connections, 'measured interactions keep the same streams')
    }
  } finally { debuggerApi.detach() }
  overlay.open(201, '基准房间', 1)
  await until(() => Boolean(overlayWindow()), 'overlay window')
  const picture = page(overlayWindow().webContents)
  await picture.wait('document.querySelector(".overlay-bar")')
  overlay.resize(660, 1200)
  overlay.update({ mode: 'scroll', fontSize: 12, showDanmaku: true, showVideo: true })
  await picture.wait('document.querySelector(".mode-scroll.has-video")')
  await until(() => views.state(201).variant === 'overlay', 'video moved into overlay')
  for (let batch = 0; batch < 3; batch++) {
    overlay.forward([{ roomId: 201, events: Array.from({ length: 30 }, (_, i) => ({
      id: `overlay-${batch}-${i}`, roomId: 201, kind: 'danmaku', uid: 1, uname: 'U', text: 'Hello', ts: Date.now(),
    })) }])
    await wait(950)
  }
  const original = await picture.evaluate(`(() => {
    window.revisionFlights = [...document.querySelectorAll('.overlay-fly')].map(node => ({ node, motion: node.getAnimations()[0] }))
    return { count: revisionFlights.length, compiles: window.__filterCompiles ?? 0 }
  })()`)
  assert.ok(original.count >= 57, `expected near 60 simultaneous messages, got ${original.count}`)
  // Each preview push follows the same path as a frame of video drag.
  for (let i = 0; i < 30; i++) { overlay.previewVideoPosition({ x: i / 30, y: 0.5 }); await wait(16) }
  const preview = await picture.evaluate(`({
    compiles: window.__filterCompiles ?? 0,
    retained: revisionFlights.filter(({ node, motion }) => node.isConnected && node.getAnimations()[0] === motion).length
  })`)
  assert.equal(preview.retained, original.count, 'geometry updates keep every flight running')
  const overlaySample = { activeFlights: original.count, previews: 30, filterCompiles: preview.compiles - original.compiles }
  const label = process.env.KALEIDO_CLIENT_BASELINE ? 'before' : 'after'
  if (label === 'after') assert.equal(overlaySample.filterCompiles, 0)
  const output = join(__dirname, '../../test-results/player-research', `client-revision-${label}.json`)
  writeFileSync(output, JSON.stringify({ samples: result, overlay: overlaySample, gpu: app.getGPUFeatureStatus(),
    limits: 'Offscreen, hardware acceleration allowed, fixed loopback 720p video, synthetic input, Vite React development renderer' }, null, 2))
  console.log(JSON.stringify({ samples: result, overlay: overlaySample }))
  overlay.close()
  await ui.wait(`!document.querySelector('.room-slot[data-room-id="201"] .player-placeholder')`)
  await ui.frames()
}
