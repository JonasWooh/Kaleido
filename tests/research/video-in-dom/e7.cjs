// E7 动画观感, the measurable part: the page's frame intervals while four pictures play and the layout moves (into and
// out of focus, into and out of the wall, a swap in the wall, a dialog and a drawer over the pictures). The native
// pictures (mode A) were removed on 2026-12-18: only mode B runs now, and the A/B comparisons recorded before then
// (summary.cjs) are history.
// In B the picture is part of the page, so a run also checks that the source stays laid out through every movement and
// saves screenshots taken during the transitions for a person to look at (test-results/video-in-dom/e7/*.png).
// Whether a movement looks right (no black frame, nothing misplaced or wrongly covered) is still a judgement by eye.
const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

module.exports = async ({ harness, report, save, option, output }) => {
  const mode = option('mode', 'b'), repeats = Number(option('repeats', 5)), ids = [201, 202, 203, 204]
  report.setup = { mode, repeats, rooms: ids, real: false }
  report.manual = ['监控室拖动停靠、拖缝；栏拖动排序（需要真实指针拖动）', '各过渡是否有可见黑帧、错位或错误遮挡（看截图序列或实际操作）']
  await harness({ fixture: { width: 1280, height: 720, bitrate: 2500000 }, research: async context => {
    const ab = require('./ab.cjs')(context, mode), { ui, views, win } = context
    win.setSize(1600, 1000); win.center()
    await ab.delay(300)
    report.viewTransitions = await ui.evaluate('delete document.startViewTransition;typeof document.startViewTransition')
    await ui.evaluate('(async()=>{await window.api.player.setLimit(null);await window.api.player.setMode("multi-single")})()')
    for (const roomId of ids) await ab.join(roomId)
    for (const roomId of ids) await ab.playing(roomId)
    await ab.delay(4000)
    report.setup.window = win.getBounds()
    report.setup.declaredMode = context.domHost?.host === win.webContents ? 'b' : 'a'
    assert.equal(report.setup.declaredMode, mode)
    await ui.evaluate(`(()=>{const fr=window.__fr={on:false,gaps:[],last:0,hidden:0,frames:0,start(){fr.gaps=[];fr.last=0;fr.hidden=0;fr.frames=0;fr.on=true;requestAnimationFrame(fr.tick)},
      tick(now){if(!fr.on)return;if(fr.last)fr.gaps.push(+(now-fr.last).toFixed(2));fr.last=now;fr.frames++
        const v=window.__playerProbe?.room(201)?.video;if(v&&!(v.isConnected&&v.getClientRects().length&&v.checkVisibility({visibilityProperty:true})))fr.hidden++
        requestAnimationFrame(fr.tick)}};void 0})()`)
    const key = (code, name, modifiers = {}) => ui.evaluate(`(()=>{const e=new KeyboardEvent('keydown',{key:${JSON.stringify(name)},code:${JSON.stringify(code)},bubbles:true,cancelable:true,...${JSON.stringify(modifiers)}});(document.activeElement&&document.activeElement!==document.body?document.activeElement:window).dispatchEvent(e);return e.defaultPrevented})()`)
    const escape = async () => { for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Escape' }) }
    const variant = (roomId, value) => ab.until(() => views.state(roomId).variant === value, `room ${roomId} ${value}`)
    const movements = {
      '进入聚焦': async () => { await ui.click(`${ab.slot(201)} .focus-toggle`); await ui.wait('document.querySelector(".app.is-focus")'); await variant(201, 'focus') },
      '退出聚焦': async () => { await ui.click('.focus-exit'); await ui.wait('!document.querySelector(".app.is-focus")'); await variant(201, 'column') },
      '进入监控室': async () => { await key('KeyW', 'w', { altKey: true, metaKey: process.platform === 'darwin' }); await ui.wait('document.querySelector(".app.is-wall")'); await variant(201, 'wall') },
      '监控室换位': async () => { await key('ArrowRight', 'ArrowRight'); await key('ArrowRight', 'ArrowRight', { shiftKey: true }) },
      '退出监控室': async () => { await key('KeyW', 'w', { altKey: true, metaKey: process.platform === 'darwin' }); await ui.wait('!document.querySelector(".app.is-wall")'); await variant(201, 'column') },
      '画面上打开对话框': async () => { await key('Comma', ',', process.platform === 'darwin' ? { metaKey: true } : { ctrlKey: true }); await ui.wait('document.querySelector("dialog[open]")') },
      '关闭对话框': async () => { await escape(); await ui.wait('!document.querySelector("dialog[open]")') },
      '画面上打开抽屉': async () => { await key('KeyD', 'd', process.platform === 'darwin' ? { metaKey: true, shiftKey: true } : { altKey: true }); await ui.wait('document.querySelector(".community-backdrop") && !document.querySelector(".community-backdrop").hidden') },
      '关闭抽屉': async () => { await key('KeyD', 'd', process.platform === 'darwin' ? { metaKey: true, shiftKey: true } : { altKey: true }); await ui.wait('document.querySelector(".community-backdrop").hidden') },
    }
    const names = Object.keys(movements), gaps = Object.fromEntries(names.map(name => [name, []])), hidden = Object.fromEntries(names.map(name => [name, 0]))
    report.observations = {}
    for (let repeat = 0; repeat <= repeats; repeat++) {
      // The last pass is not timed: it takes screenshots while the movement runs (B) and notes what the page shows.
      const timed = repeat < repeats
      for (const name of names) {
        let shots = [], shooting = !timed && mode === 'b' && /聚焦|监控室$/.test(name)
        const capture = shooting ? (async () => { while (shooting && shots.length < 12) shots.push(await win.webContents.capturePage().catch(() => null)) })() : undefined
        if (timed) await ui.evaluate('window.__fr.start();void 0')
        await movements[name]()
        await ab.delay(650)
        if (timed) { const result = await ui.evaluate('(()=>{const fr=window.__fr;fr.on=false;return {gaps:fr.gaps.slice(1),hidden:fr.hidden}})()'); gaps[name].push(...result.gaps); hidden[name] += result.hidden }
        shooting = false; await capture
        shots.filter(Boolean).forEach((shot, index) => { if (index % 2 === 0) writeFileSync(join(output, `${option('name', 'result')}-${name}-${String(index / 2 + 1).padStart(2, '0')}.png`), shot.resize({ width: 800 }).toPNG()) })
        if (!timed && name === '画面上打开对话框') {
          // What is at the middle of the first picture now, and does the picture go on underneath?
          const before = await ab.quality(201); await ab.delay(800); const after = await ab.quality(201)
          report.observations.dialog = { effect: views.state(201).effect, visibleToMain: views.state(201).visible, framesAdvance: after.total > before.total,
            coveredBy: await ui.evaluate(`(()=>{const r=document.querySelector('${ab.slot(201)} .live-player-stage')?.getBoundingClientRect();const el=r&&document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return el?(el.closest('dialog')?'dialog':el.closest('.player-surface')?'picture':el.className):null})()`) }
        }
        await ab.delay(250)
      }
    }
    report.movements = Object.fromEntries(names.map(name => [name, { frames: gaps[name].length, p50: ab.percentile(gaps[name], 0.5), p95: ab.percentile(gaps[name], 0.95), max: gaps[name].length ? Math.max(...gaps[name]) : null,
      over17ms: gaps[name].filter(gap => gap > 17).length, over34ms: gaps[name].filter(gap => gap > 34).length, ...(mode === 'b' ? { sourceNotLaidOutFrames: hidden[name] } : {}) }]))
    report.rawGaps = gaps
    for (const roomId of ids) assert.equal(views.uiState(roomId)?.phase, 'playing', `room ${roomId} still playing`)
    if (mode === 'b') {
      assert.equal(report.observations.dialog.coveredBy, 'dialog', 'the dialog is drawn over the picture')
      assert.ok(report.observations.dialog.framesAdvance && report.observations.dialog.effect === 'clear', 'the picture plays on under the dialog, nothing is concealed')
    }
    save()
    console.log(`E7 ${mode.toUpperCase()}`, JSON.stringify(Object.fromEntries(names.map(name => [name, report.movements[name].p95]))))
  } })
}
