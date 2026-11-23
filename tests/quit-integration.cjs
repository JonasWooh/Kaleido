// Exercise Electron's real before-quit and close events with an outstanding local fixture reservation.
const { app, BrowserWindow, dialog } = require('electron')
const assert = require('node:assert/strict')
const { installAppLifecycle } = require('../test-results/integration/main/app-lifecycle.js')

app.setPath('userData', process.env.LAPLACE_TEST_DIR)
app.on('window-all-closed', () => app.quit())
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false })
  const reservation = { action: 'danmaku', phase: 'waiting' }
  const reservations = [reservation], prompts = [], cleaned = []
  let answer
  dialog.showMessageBox = async (_win, options) => {
    assert.equal(_win, win)
    prompts.push(options)
    return new Promise(resolve => { answer = response => resolve({ response }) })
  }
  const empty = { dispose() {}, reset() {} }
  installAppLifecycle({
    mainWindow: win, onClosed() {}, manualSendRooms: new Map(), autoSend: empty,
    reservations: { list: () => reservations, dispose() { cleaned.push('tasks'); reservations.length = 0 } },
    revenue: { isAnyPaying: () => false, reset() {} },
    playerView: empty, streams: empty, overlay: empty, popout: empty, lottery: empty, liveMonitor: empty,
    rooms: empty, riskPlanner: empty, notifications: new Set(),
    archive: { async close() { cleaned.push('history') } }, archiveClient: { async terminate() {} },
    ledger: { close() { cleaned.push('ledger') } },
  })
  app.quit()
  assert.match(prompts[0].detail, /1 个预约弹幕/)
  app.quit()
  assert.equal(prompts.length, 1, 'repeat quit shares one outstanding decision')
  answer(1)
  await new Promise(setImmediate)
  assert.deepEqual(reservations, [reservation])
  assert.deepEqual(cleaned, [])
  assert.equal(win.isDestroyed(), false)
  win.close()
  assert.match(prompts[1].message, /关闭窗口/)
  answer(1)
  await new Promise(setImmediate)
  assert.equal(win.isDestroyed(), false)
  assert.deepEqual(reservations, [reservation])
  app.quit()
  assert.match(prompts[2].message, /退出应用/)
  app.once('will-quit', () => {
    assert.deepEqual(cleaned, ['tasks', 'history', 'ledger'])
    assert.equal(prompts.length, 3, 'confirmed quit also closes the window without asking again')
    console.log('PASS: guarded quit preserves cancelled work and saves before exiting')
  })
  answer(0)
}).catch(error => { console.error(error); app.exit(1) })
