// Runs page code on small HTML pages in a hidden offscreen window and writes what it returned, for the unit tests of the
// checks that run inside the scenarios' pages (cover.cjs, hover.cjs). They need real layout: where a box is, what a
// press reaches, what a colour computes to; a stand-in document has none of it.
//
//   node tests/support/page-probe.cjs <cases.json> <results.json>
// cases.json: [{ html, code, width?, height?, zoom?, hover?, capture? }]; `code` is a page expression (a promise is awaited). results.json:
// [{ ok, value } | { ok: false, error }], one per case, in order. The window is never shown.
const { appendFileSync, closeSync, mkdtempSync, openSync, readFileSync, writeFileSync } = require('node:fs')
const { basename, dirname, join } = require('node:path')
const [input, output] = process.argv.slice(process.versions.electron ? -2 : 2)
// A GUI executable launched directly from PowerShell can outlive its output pipes. Wait here and give the
// child real file handles so late writes cannot cause repeated Electron EPIPE dialogs.
if (!process.versions.electron) {
  if (!input || !output) throw Error('Expected cases.json and results.json')
  const profile = mkdtempSync(join(require('node:os').tmpdir(), 'kaleido-page-probe-'))
  let log
  try {
    log = openSync(output + '.log', 'w')
    const run = require('node:child_process').spawnSync(require('electron'), [__filename, input, output],
      { windowsHide: true, timeout: 90000, stdio: ['ignore', log, log], env: { ...process.env, KALEIDO_TEST_DIR: profile } })
    if (run.error) throw run.error
    process.exitCode = run.status ?? 1
  } finally {
    if (log !== undefined) closeSync(log)
    require('./temp-dir.cjs').removeNow(profile)
  }
  return
}
const { app, BrowserWindow, dialog } = require('electron')
function fail(error) {
  try { appendFileSync(output + '.log', String(error?.stack || error) + '\n') }
  finally { app.exit(1) }
}
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
dialog.showErrorBox = (title, message) => fail(Error(title + ': ' + message))
app.setPath('userData', process.env.KALEIDO_TEST_DIR)
app.setPath('sessionData', process.env.KALEIDO_TEST_DIR)
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('mute-audio')
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  const results = []
  let code = 0, win
  try {
    const cases = JSON.parse(readFileSync(input, 'utf8'))
    win = new BrowserWindow({ show: false, useContentSize: true, width: 800, height: 600,
      webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, backgroundThrottling: false } })
    for (const item of cases) {
      try {
        win.setContentSize(item.width || 800, item.height || 600)
        await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(item.html))
        win.webContents.setZoomFactor(item.zoom ?? 1)
        if (item.hover) {
          const debug = win.webContents.debugger
          debug.attach('1.3')
          await debug.sendCommand('DOM.enable')
          await debug.sendCommand('CSS.enable')
          const { root } = await debug.sendCommand('DOM.getDocument')
          const { nodeIds } = await debug.sendCommand('DOM.querySelectorAll', { nodeId: root.nodeId, selector: item.hover })
          if (!nodeIds.length) throw Error('No hover target: ' + item.hover)
          for (const nodeId of nodeIds) await debug.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] })
        }
        // Two frames: layout and the first paint are done before anything is measured.
        await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
        const value = await win.webContents.executeJavaScript(item.code)
        if (item.capture) {
          if (basename(item.capture) !== item.capture || !item.capture.endsWith('.png')) throw Error('Expected a PNG filename')
          writeFileSync(join(dirname(output), item.capture), (await win.webContents.capturePage()).toPNG())
        }
        results.push({ ok: true, value })
      } catch (error) { results.push({ ok: false, error: String(error && error.stack || error) }) }
      finally { if (win.webContents.debugger.isAttached()) win.webContents.debugger.detach() }
    }
  } catch (error) { code = 1; results.push({ ok: false, error: String(error && error.stack || error) }) }
  finally { win?.destroy(); writeFileSync(output, JSON.stringify(results)); app.exit(code || Number(results.some(r => !r.ok))) }
}).catch(fail)
