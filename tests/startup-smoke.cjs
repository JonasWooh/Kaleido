// Exercises the actual main process with delayed local-session I/O in a temporary profile.
const { app, session } = require('electron')
const fs = require('node:fs')
const io = require('node:fs/promises')
const path = require('node:path')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')

const root = process.env.LAPLACE_UI_APP_ROOT || path.join(__dirname, '..')
const results = path.join(__dirname, '../test-results')
const profile = fs.mkdtempSync(path.join(tmpdir(), 'laplace-startup-smoke-'))
const sessionFile = path.join(profile, 'session.bin')
const started = performance.now()
const timing = { profile, root }
const liveReminders = { enabled: true, favorites: true, opened: true, system: false, pollSeconds: 60 }
fs.mkdirSync(results, { recursive: true })
app.setPath('userData', profile)
app.disableHardwareAcceleration()

let releaseSession
let readBlocked = false
const sessionGate = new Promise((resolve) => { releaseSession = resolve })
const readFile = io.readFile
io.readFile = async (file, ...args) => {
  if (String(file) === sessionFile) {
    readBlocked = true
    await sessionGate
  }
  return readFile(file, ...args)
}

let done = false
function finish(error) {
  if (done) return
  done = true
  clearTimeout(timeout)
  io.readFile = readFile
  if (error) timing.error = String(error.stack || error)
  fs.writeFileSync(path.join(results, 'startup-smoke.json'), JSON.stringify(timing, null, 2))
  if (error) console.error(error)
  else console.log('PASS: window and React render while session loading is held; IPC waits until local session is ready.', JSON.stringify(timing))
  app.exit(error ? 1 : 0)
}
const timeout = setTimeout(() => finish(new Error('Window was blocked by session loading')), 12000)
process.on('uncaughtException', finish)
process.on('unhandledRejection', finish)

app.once('ready', () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, callback) => callback({ cancel: true }))
})
app.once('browser-window-created', (_event, win) => {
  timing.windowMs = Math.round(performance.now() - started)
  win.hide()
  win.webContents.once('did-finish-load', async () => {
    try {
      assert.equal(readBlocked, true)
      assert.equal(await win.webContents.executeJavaScript('!!document.querySelector(".join-form")'), true)
      timing.domMs = Math.round(performance.now() - started)
      let resolved = false
      const status = win.webContents.executeJavaScript('window.api.auth.status()').then((value) => { resolved = true; return value })
      await new Promise((resolve) => setTimeout(resolve, 100))
      assert.equal(resolved, false, 'IPC must not see an empty cookie jar before persisted login has loaded')
      releaseSession()
      assert.deepEqual(await status, { loggedIn: false })
      assert.equal(await win.webContents.executeJavaScript('window.api.autoSend.state(456)'), null)
      await assert.rejects(win.webContents.executeJavaScript(`window.api.autoSend.start({roomId:456,mode:'repeat',text:'离线检查',intervalMode:'fixed',minSeconds:5,maxSeconds:5,repeatCount:1})`), /请先登录并打开直播间/)
      assert.deepEqual(await win.webContents.executeJavaScript('window.api.settings.get()'), { saveDanmaku: true, saveIntervalSeconds: 30, liveReminders })
      assert.deepEqual(await win.webContents.executeJavaScript('window.api.settings.update({saveIntervalSeconds:45})'), { saveDanmaku: true, saveIntervalSeconds: 45, liveReminders })
      assert.deepEqual(await win.webContents.executeJavaScript('window.api.settings.update({saveDanmaku:false})'), { saveDanmaku: false, saveIntervalSeconds: 45, liveReminders })
      assert.deepEqual(await win.webContents.executeJavaScript('window.api.history.page(456, { before: 1 })'), { events: [], before: 1, hasMore: false })
      await win.webContents.executeJavaScript('window.api.history.clear(456)')
      const { DatabaseSync } = require('node:sqlite')
      const db=new DatabaseSync(path.join(profile,'history.sqlite'))
      db.prepare('INSERT INTO events(room,id,payload) VALUES (?,?,?)').run(456,'clear-probe',JSON.stringify({kind:'system',id:'clear-probe',roomId:456,ts:123,text:'probe'}))
      db.exec("CREATE TRIGGER reject_clear BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'blocked-clear-probe'); END;")
      assert.equal((await win.webContents.executeJavaScript('window.api.history.rooms()'))[0].count,1)
      await assert.rejects(win.webContents.executeJavaScript('window.api.history.clear(456)'),/blocked-clear-probe/)
      assert.equal((await win.webContents.executeJavaScript('window.api.history.rooms()'))[0].count,1,'failed deletion must be reported and leave records intact')
      db.exec('DROP TRIGGER reject_clear');db.close()
      await win.webContents.executeJavaScript('window.api.history.clear(456)')
      assert.deepEqual(await win.webContents.executeJavaScript('window.api.history.rooms()'),[])
      timing.ipcReadyMs = Math.round(performance.now() - started)
      finish()
    } catch (error) { finish(error) }
  })
})
require(path.join(root, 'out/main/index.js'))
