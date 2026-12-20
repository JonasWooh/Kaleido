// Runs page code on small HTML pages in a hidden offscreen window and writes what it returned, for the unit tests of the
// checks that run inside the scenarios' pages (cover.cjs, hover.cjs). They need real layout: where a box is, what a
// press reaches, what a colour computes to; a stand-in document has none of it.
//
//   electron page-probe.cjs <cases.json> <results.json>
// cases.json: [{ html, code, width?, height? }]; `code` is a page expression (a promise is awaited). results.json:
// [{ ok, value } | { ok: false, error }], one per case, in order. The window is never shown.
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { dirname, join } = require('node:path')
const [input, output] = process.argv.slice(-2)
// A profile of its own next to the cases, never the shared Electron one another run may hold.
app.setPath('userData', join(dirname(input), 'profile')); app.setPath('sessionData', join(dirname(input), 'profile'))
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
        // Two frames: layout and the first paint are done before anything is measured.
        await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
        results.push({ ok: true, value: await win.webContents.executeJavaScript(item.code) })
      } catch (error) { results.push({ ok: false, error: String(error && error.stack || error) }) }
    }
  } catch (error) { code = 1; results.push({ ok: false, error: String(error && error.stack || error) }) }
  finally { win?.destroy(); writeFileSync(output, JSON.stringify(results)); app.exit(code) }
})
