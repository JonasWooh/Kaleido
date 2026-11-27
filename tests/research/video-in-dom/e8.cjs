// E8 画质增强 (option B): the focused picture with enhancement on, under E3's chat traffic. Counted in one steady
// window: frames the enhancer finished (one GPU submit each) against frames the source decoded. Then the three ways the
// enhancer gives up (no GPU, an error, a timeout): the original picture must go on and the control must say so.
const assert = require('node:assert/strict')
const createTraffic = require('../stress-traffic.cjs')

module.exports = async ({ harness, report, save, option }) => {
  const seconds = Number(option('seconds', 30))
  await harness({ inDom: true, fixture: { width: 1280, height: 720, bitrate: 2500000 }, research: async context => {
    const lib = require('./lib.cjs')(context), { ui, views, broadcast, win } = context
    win.setSize(1600, 1000); win.center()
    await lib.realTransitions()
    await lib.focus(201)
    await lib.delay(3000)
    const select = '.room-slot.is-focused select[aria-label="画面增强"]'
    const status = () => views.uiState(201)?.enhancement
    const set = mode => ui.fill(select, mode, 'HTMLSelectElement')
    // Every frame the enhancer finishes is one queue submit.
    await ui.evaluate(`(()=>{const own=GPUQueue.prototype.submit;window.__gpu={submits:0,own,ownDone:GPUQueue.prototype.onSubmittedWorkDone,ownAdapter:navigator.gpu.requestAdapter.bind(navigator.gpu)};GPUQueue.prototype.submit=function(...args){window.__gpu.submits++;return own.apply(this,args)}})()`)
    const traffic = createTraffic(20261127), room = { id: 201, seq: 0, superChats: [] }
    const pump = setInterval(() => broadcast('room:events', [{ roomId: 201, events: Array.from({ length: 8 }, () => traffic.nextEvent(room)) }]), 100)
    report.setup = { mode: 'b', seconds, traffic: '80 条每秒', window: win.getBounds(), devicePixelRatio: await ui.evaluate('devicePixelRatio'), stage: await ui.evaluate('(r=>({width:Math.round(r.width),height:Math.round(r.height)}))(document.querySelector(".room-slot.is-focused .live-player-stage").getBoundingClientRect())') }
    report.modes = []
    try {
      for (const mode of ['clarity', 'anime']) {
        const asked = performance.now()
        await set(mode)
        await lib.until(() => status()?.status === 'active', `${mode} active`, 20000)
        const record = { mode, preparingMs: Math.round(performance.now() - asked), message: status().message }
        // Warm-up and resource building are not part of the steady window.
        await lib.delay(3000)
        const read = () => ui.evaluate('(()=>{const v=window.__playerProbe.room(201).video,q=v.getVideoPlaybackQuality(),c=v.parentElement.querySelector("canvas.enhanced-video");return {submits:window.__gpu.submits,decoded:q.totalVideoFrames,dropped:q.droppedVideoFrames,canvas:c.width+"x"+c.height,canvasShown:getComputedStyle(c).visibility,videoShown:getComputedStyle(v).visibility}})()')
        const before = await read()
        await lib.delay(seconds * 1000)
        const after = await read()
        assert.equal(status().status, 'active', `${mode} stayed active`)
        Object.assign(record, { enhanced: after.submits - before.submits, sourceDecoded: after.decoded - before.decoded, sourceDropped: after.dropped - before.dropped, canvas: after.canvas, canvasShown: after.canvasShown, videoShown: after.videoShown })
        record.ratio = +(record.enhanced / record.sourceDecoded).toFixed(4)
        record.pass = record.ratio >= 0.95 && record.canvasShown === 'visible'
        report.modes.push(record); save()
        console.log(`E8 ${mode}: ${record.enhanced}/${record.sourceDecoded} = ${record.ratio}`)
        await set('off'); await lib.until(() => status()?.status === 'off', 'enhancement off')
      }
      // Giving up: the original goes on, and the control says it fell back.
      report.fallbacks = []
      const faults = {
        'GPU 不可用（没有适配器）': 'navigator.gpu.requestAdapter=async()=>null',
        '执行报错（提交失败）': 'GPUQueue.prototype.submit=function(){throw new Error("E8 injected")}',
        '超时（提交后不返回）': 'GPUQueue.prototype.onSubmittedWorkDone=()=>new Promise(()=>{})',
      }
      const restore = 'navigator.gpu.requestAdapter=window.__gpu.ownAdapter;GPUQueue.prototype.onSubmittedWorkDone=window.__gpu.ownDone;GPUQueue.prototype.submit=function(...args){window.__gpu.submits++;return window.__gpu.own.apply(this,args)}'
      for (const [name, fault] of Object.entries(faults)) {
        await ui.evaluate(`${fault};void 0`)
        const asked = performance.now()
        await set('clarity')
        await lib.until(() => status()?.status === 'unavailable', `${name}: falls back`, 15000)
        const fellBackMs = Math.round(performance.now() - asked), before = await lib.state(201)
        await lib.delay(1200)
        const after = await lib.state(201)
        const shown = await ui.evaluate(`(()=>{const v=window.__playerProbe.room(201).video;return {video:getComputedStyle(v).visibility,canvas:getComputedStyle(v.parentElement.querySelector('canvas.enhanced-video')).visibility,notice:document.querySelector('.room-slot.is-focused .enhancement-control [role=status]')?.textContent}})()`)
        assert.ok(after.totalVideoFrames > before.totalVideoFrames && after.phase === 'playing', `${name}: the original picture plays on`)
        assert.deepEqual([shown.video, shown.canvas, shown.notice], ['visible', 'hidden', '已回退原画'], `${name}: the original is shown and the control says so`)
        report.fallbacks.push({ name, fellBackMs, message: status().message, ...shown, pass: true }); save()
        console.log(`E8 fallback ok: ${name} (${fellBackMs} ms)`)
        await ui.evaluate(`${restore};void 0`)
        await set('off'); await lib.until(() => status()?.status === 'off', 'enhancement off')
      }
      // And it works again afterwards.
      await set('clarity'); await lib.until(() => status()?.status === 'active', 'enhancement active again', 20000)
      report.recoversAfterFaults = true
    } finally { clearInterval(pump) }
    report.criteria = { ratio: '增强完成帧数 / 源解码帧数 ≥ 0.95（稳态窗口，预热与资源重建不计）' }
    report.verdict = report.modes.every(item => item.pass) && report.fallbacks.length === 3 ? 'pass' : 'fail'
    assert.equal(report.verdict, 'pass', JSON.stringify(report.modes))
  } })
}
