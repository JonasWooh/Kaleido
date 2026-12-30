const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')
const { hoverAudit } = require('../support/hover.cjs')
const shot = require('../support/shots.cjs')

// Hold the worker between batches to exercise the actual form and keyboard,
// including reopen and a delayed initial read. storage uses the real worker.
exports.run = async ({ win, data, ui, send }) => {
  const photos = label => process.env.KALEIDO_UI_SHOTS && shot(ui, 'export-' + label)
  const open = async () => {
    await ui.click('.tools-trigger')
    await ui.click('.pop-menu:popover-open [aria-label=打开本地记录工具]')
    await tab('导出')
  }
  const tab = name => ui.button('.history-tools [role=tablist]', name)
  const start = '.history-tools .modal-actions .primary', cancel = '.history-export-running button'
  const query = selector => `document.querySelector(${JSON.stringify(selector)})`
  const ready = () => ui.wait(`${query(start)}?.disabled===false`)
  const total = 5_000_000
  data.archivedRooms = [456, 457].map(roomId => ({ roomId, name: '录播电台🎈'.repeat(50), count: total, contentBytes: 500_000_000, lastTs: 0 }))
  let current = null, resolve, serial = 0, cancelled = 0, dismiss = true
  const publish = next => { current = next; send('history:export-changed', next) }
  const progress = (scanned, count, size) => publish({ ...current, phase: 'writing', progress: { scanned, count, total: size } })
  data.getExport = () => current
  data.exportFile = options => {
    if (dismiss) { dismiss = false; return null }
    publish({ options, id: ++serial, phase: 'writing' })
    return new Promise(done => { resolve = done })
  }
  data.cancelExport = id => {
    assert.equal(id, current.id)
    cancelled++
    publish({ ...current, phase: 'cancelling' })
    return true
  }
  await open()
  await ready()
  await ui.fill('[aria-label=选择直播间]', '457', 'HTMLSelectElement')
  await ui.fill('[aria-label=导出格式]', 'jsonl', 'HTMLSelectElement')
  await ui.click('[aria-label="导出包含 UID"]')
  await ui.fill('[aria-label=开始时间]', '2026-01-01T12:20')
  await ui.fill('[aria-label=结束时间]', '2026-01-01T12:10')
  await ui.wait(`${query(start)}.disabled&&${query('.history-tools [role=alert]')}?.textContent.includes('早于')`)
  await ui.fill('[aria-label=结束时间]', '2026-01-02T12:10')
  await ready()
  await ui.click(start)
  await until(() => !dismiss, 'closed native picker')
  await ready()
  assert.equal(serial, 0)
  await ui.pointerClick(start)
  await ui.wait(`!!${query(cancel)}`)
  assert.equal(current.options.roomId, 457)
  assert.equal(current.options.includeUid, false)
  assert.equal(current.options.format, 'jsonl')
  assert.equal(current.options.from, new Date('2026-01-01T12:20').getTime())
  assert(await ui.evaluate('document.querySelector("[aria-label=导出格式]").matches(":disabled")'))
  progress(100_000, 0)
  await ui.wait(`${query('.history-export-progress')}?.innerText.includes('已写入 0 条')`)
  assert(!await ui.evaluate(`!!${query('.history-tools progress')}`), 'no made-up total')
  progress(1_000_000, 80_000, total)
  await ui.wait(`${query('.history-tools progress')}?.position===0.2`)
  await photos('writing')
  const hover = hoverAudit(win.webContents, ui)
  await hover.run(() => hover.check('cancel export', '.history-export-running'))
  hover.finish('export progress')
  await tab('搜索')
  let read
  data.getExport = () => new Promise(done => { read = done })
  await tab('导出')
  await until(() => !!read, 'return to a busy export')
  progress(2_000_000, 105_000, total)
  await ui.wait(`${query('.history-tools progress')}?.position===0.4`)
  read(null)
  await ui.frames()
  assert.equal(await ui.evaluate(`${query('.history-tools progress')}.position`), 0.4, 'late read cannot undo progress')
  data.getExport = () => current
  await ui.click('.floating-close')
  await ui.wait('!document.querySelector(".history-tools")')
  await open()
  await ui.wait(`${query('.history-tools progress')}?.position===0.4`)
  assert.equal(await ui.evaluate(`${query('[aria-label=开始时间]')}.value`), '2026-01-01T12:20')
  assert.equal(await ui.evaluate(`${query('[aria-label="导出包含 UID"]')}.checked`), false)
  const original = win.webContents.getZoomFactor()
  try {
    win.setSize(720, 480)
    await ui.evaluate('document.documentElement.dataset.theme="light";document.documentElement.dataset.palette="purple";void 0')
    for (const zoom of [1.25, 2]) {
      win.webContents.setZoomFactor(zoom)
      await ui.wait(`Math.abs(innerWidth-${720 / zoom})<3`)
      progress(4_520_000, 2_360_000, total)
      await ui.settled('.history-tools')
      for (const selector of [cancel, '.history-tools progress', '.history-export-progress']) {
        assert(await ui.evaluate(`(()=>{const el=${query(selector)},r=el.getBoundingClientRect(),b=el.closest('.history-tools').getBoundingClientRect()
          return r.top>=b.top-1&&r.bottom<=b.bottom+1&&r.right<=b.right+1&&el.scrollWidth<=el.clientWidth+1
            &&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`), selector)
      }
      await photos('writing-' + zoom)
    }
    await ui.evaluate(`${query(cancel)}.focus()`)
    for (const type of ['keyDown', 'char', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Enter' })
    await ui.wait(`${query(cancel)}.disabled`)
    assert.equal(cancelled, 1)
    publish({ options: current.options, id: current.id, phase: 'cancelled' })
    resolve(null)
    await ready()
    await ui.wait(`${query('.history-tools [role=status]')}?.innerText.includes('已取消导出')`)
    await photos('cancelled')
    await ui.pointerClick(start)
    await ui.wait(`!!${query(cancel)}`)
    assert.equal(current.id, 2)
    assert.equal(current.options.includeUid, false)
    await ui.pointerClick(cancel)
    assert.equal(cancelled, 2)
    const saved = { count: 360_000, path: '/导出/' + '观众记录🎤'.repeat(80) + '.jsonl' }
    // The rename already won when this cancel reached the main process.
    publish({ id: current.id, options: current.options, phase: 'saved', ...saved })
    resolve(saved)
    await ready()
    await ui.wait(`${query('.history-export-result')}?.textContent.includes('360,000')`)
    assert.equal(await ui.evaluate(`${query('.history-export-result span')}.title`), saved.path)
    assert(await ui.evaluate(`${query('.history-tools')}.scrollWidth<=${query('.history-tools')}.clientWidth+1`))
    await photos('long-path')
  } finally { win.webContents.setZoomFactor(original) }
  console.log('PASS: choose and dismiss, invalid range, progress, restore options after reopening, keyboard and pointer cancellation, rename wins, long paths at 200%')
}
