// The packaged app's own code, started the way the package starts it: boot.js inside dist/win-unpacked's app.asar, the
// minified rollup build, the page from file:// under its CSP, both workers from inside the archive. The integration
// checks use a Bun build and the Vite dev server instead, so this is the only place those are exercised.
//
// Run through `bun run release smoke` after `bun run package` (scripts/release.mts). Electron's own binary of the same
// version starts this file (scripts/runtime-id.mts checks the two agree); a fresh profile in a temporary folder; no window
// is shown, focused or put on top; the main process's `fetch` and every page request are blocked (nothing on the start-up
// path of a fresh profile opens a Node socket of its own).
const { app, BaseWindow, BrowserWindow, dialog, session } = require('electron')
const { existsSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { page, until } = require('./support/ui.cjs')

const asar = process.env.KALEIDO_SMOKE_ASAR, dir = process.env.KALEIDO_SMOKE_DIR, version = process.env.KALEIDO_SMOKE_VERSION
assert(asar && dir && version, 'started by bun run release smoke')
app.setPath('userData', dir)
app.setPath('sessionData', dir)
app.disableHardwareAcceleration()
for (const Window of [BaseWindow, BrowserWindow]) {
  for (const name of ['show', 'showInactive', 'focus', 'moveTop', 'setAlwaysOnTop', 'setFullScreen', 'maximize', 'restore']) Window.prototype[name] = () => {}
}
dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false })
dialog.showErrorBox = (_title, message) => fail(Error(`error box: ${message}`))
global.fetch = async input => { throw TypeError(`network disabled in the smoke check: ${input}`) }

const problems = [], notes = []
let completed = false, failed = false
function fail(error) {
  if (failed) return
  failed = true
  console.error('FAIL: packaged smoke:', error?.stack ?? error)
  app.exit(1)
}
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
const timeout = setTimeout(() => fail(Error('timed out')), 45_000)

app.on('web-contents-created', (_event, contents) => {
  // Electron 45 passes one event object; older versions passed (event, level, message).
  contents.on('console-message', (event, level, message) => {
    const text = event?.message ?? message, kind = event?.level ?? level
    if (kind !== 'error' && kind !== 3) return
    // A blocked policy, a script that threw or a module that failed to load is what only a production build shows.
    if (/Content.Security.Policy|Uncaught|Failed to (load|fetch dynamically imported) module/i.test(text)) problems.push(text)
    else notes.push(text)
  })
  contents.on('render-process-gone', (_event, details) => problems.push(`renderer gone: ${details.reason}`))
  contents.on('preload-error', (_event, path, error) => problems.push(`preload ${path}: ${error.message}`))
})

// What the package runs: its start-up entry, which loads index.js next to it.
require(join(asar, 'out', 'main', 'boot.js'))

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_request, done) => done({ cancel: true }))
  await until(() => BaseWindow.getAllWindows().some(win => win.webContents), 'main window created', 15_000)
  const win = BaseWindow.getAllWindows().find(win => win.webContents), ui = page(win.webContents)
  const started = performance.now()
  await ui.wait('document.querySelector(".join-form")')
  const url = win.webContents.getURL()
  assert(url.startsWith('file://') && url.includes('app.asar'), `the page is the packaged one: ${url}`)
  const info = await ui.evaluate('window.api.appWindow.info()')
  assert.equal(info.version, version)
  assert.equal(info.dataPath, dir)
  // The archive worker (records) and the risk worker (outgoing text), both loaded from inside app.asar.
  assert.deepEqual(await ui.evaluate('window.api.history.rooms()'), [])
  const plan = await ui.evaluate('window.api.riskDictionary.preview("你好。今天天气很好。", 6, "split")')
  assert(Array.isArray(plan.chunks) && plan.chunks.length > 1, JSON.stringify(plan))
  await ui.evaluate('window.api.settings.update({saveIntervalSeconds:23})')
  assert.deepEqual(problems, [])
  console.log(`page ${Math.round(performance.now() - started)} ms after the window, ${url.replace(/^.*app\.asar/, 'app.asar')}`)
  if (notes.length) console.log(`console errors (not failing):\n${notes.join('\n')}`)
  completed = true
  win.close() // The real close -> before-quit -> archive and ledger close path.
}).catch(fail)

app.on('will-quit', () => {
  clearTimeout(timeout)
  if (!completed || problems.length) return fail(Error(problems.join('\n') || 'quit before the checks finished'))
  try {
    assert.equal(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).saveIntervalSeconds, 23)
    assert(existsSync(join(dir, 'window-state.json')), 'window state saved on exit')
  } catch (error) { return fail(error) }
  console.log(`PASS: packaged app ${version} starts from app.asar, loads its page under the CSP, runs both workers and saves on exit`)
})
