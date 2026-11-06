// Exercise production wiring with a fresh profile, a real renderer and no desktop or Bilibili access.
const { app, BaseWindow, BrowserWindow, dialog, ipcMain, session } = require('electron')
const { mkdirSync, writeFileSync, readFileSync, existsSync } = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { page, until } = require('./support/ui.cjs')
const dir = join(process.env.LAPLACE_TEST_DIR, 'main-entry')
mkdirSync(dir)
app.setPath('userData', dir)
app.setPath('sessionData', dir)
app.disableHardwareAcceleration()
process.env.ELECTRON_RENDERER_URL = process.env.LAPLACE_SMOKE_URL
process.env.NODE_ENV = 'development'
writeFileSync(join(dir, 'settings.json'), JSON.stringify({ saveIntervalSeconds: 17, playbackMode: 'multi-mix', playbackLimit: 6 }))
// Reveal intent is allowed; no native window may appear or take focus.
for (const Window of [BaseWindow, BrowserWindow]) {
  Window.prototype.show = () => {}
  for (const name of ['showInactive', 'focus', 'minimize', 'restore', 'setFullScreen']) {
    Window.prototype[name] = () => { throw Error(`Unexpected desktop operation: ${name}`) }
  }
}
dialog.showSaveDialog = async () => ({ canceled: true })
dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
dialog.showErrorBox = (_title, message) => { throw Error(message) }
global.fetch = async () => { throw Error('Network disabled in main-entry smoke') }
const channels = new Set(), register = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (channel, listener) => {
  assert(!channels.has(channel), `Duplicate handler: ${channel}`)
  channels.add(channel); register(channel, listener)
}
let completed = false
const fail = error => { console.error(error); app.exit(1) }
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
const timeout = setTimeout(() => fail(Error('Main-entry smoke timeout')), 20_000)
// All new main modules are reached through this bundle, including the startup and shutdown lifecycle.
require(join(__dirname, '../test-results/integration/main/index.js'))
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
    (request, done) => done({ cancel: !request.url.startsWith(process.env.ELECTRON_RENDERER_URL) }))
  await until(() => BaseWindow.getAllWindows().some(win => win.webContents), 'main window created')
  const win = BaseWindow.getAllWindows().find(win => win.webContents), ui = page(win.webContents)
  await ui.wait('document.querySelector(".join-form")')
  assert.equal((await ui.evaluate('window.api.settings.get()')).saveIntervalSeconds, 17)
  const playback = await ui.evaluate('window.api.player.playbackState()')
  assert.equal(playback.mode, 'multi-mix'); assert.equal(playback.limit, 6)
  await ui.evaluate('window.api.player.setMode("single")')
  await ui.evaluate('window.api.player.setLimit(4)')
  assert.equal((await ui.evaluate('window.api.settings.get()')).playbackLimit, 4)
  await ui.evaluate('window.api.settings.update({saveDanmaku:false,saveIntervalSeconds:19})')
  assert.equal((await ui.evaluate('window.api.settings.get()')).saveDanmaku, false)
  assert.deepEqual(await ui.evaluate('window.api.history.rooms()'), [])
  await ui.evaluate('window.api.history.clear(456)')
  const backup = { format: 'lapchat-nexus-preferences', version: 1, exportedAt: new Date().toISOString(), appVersion: 'test', groups: { favorites: [] } }
  await ui.evaluate(`window.api.preferences.backup(${JSON.stringify(backup)})`)
  assert.deepEqual((await ui.evaluate('window.api.preferences.readBackup()')).groups.favorites, [])
  assert.equal(await ui.evaluate(`window.api.preferences.exportFile(${JSON.stringify(backup)})`), null)
  assert.equal(await ui.evaluate('window.api.preferences.importFile()'), null)
  assert.equal(await ui.evaluate('"onChanged" in window.api.ledger'), false)
  await ui.evaluate('window.ledgerUpdates=[];window.api.ledger.onUpdate(update=>window.ledgerUpdates.push(update));void 0')
  await ui.evaluate('window.api.ledger.preferences({monthlyReminderGold:12000})')
  await ui.wait('window.ledgerUpdates.length===1')
  assert.equal((await ui.evaluate('window.api.ledger.get()')).preferences.monthlyReminderGold, 12000)
  assert.equal(await ui.evaluate('window.ledgerUpdates[0].preferences.monthlyReminderGold'), 12000)
  await ui.evaluate('window.api.ledger.clear()')
  await ui.wait('window.ledgerUpdates.length===2 && window.ledgerUpdates[1].clear')
  // Reload keeps the same window and reuses the registered IPC handlers.
  await new Promise(resolve => { win.webContents.once('did-finish-load', resolve); win.webContents.reload() })
  await ui.wait('document.querySelector(".join-form")')
  assert.equal((await ui.evaluate('window.api.settings.get()')).saveIntervalSeconds, 19)
  assert.equal((await ui.evaluate('window.api.player.playbackState()')).mode, 'single')
  assert.equal((await ui.evaluate('window.api.ledger.get()')).preferences.monthlyReminderGold, 12000)
  completed = true
  win.close() // Uses the real close -> before-quit -> archive close -> ledger close path.
}).catch(fail)
app.on('will-quit', () => {
  clearTimeout(timeout)
  assert(completed, 'the app must not quit before all checks finish')
  assert.equal(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).saveIntervalSeconds, 19)
  assert(existsSync(join(dir, 'history.sqlite')))
  assert(existsSync(join(dir, 'ledger.sqlite')))
  assert(existsSync(join(dir, 'window-state.json')))
  console.log('PASS: actual main entry')
})
