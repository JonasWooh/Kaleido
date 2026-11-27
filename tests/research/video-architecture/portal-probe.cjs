// Run from the repo root: node_modules/electron/dist/electron.exe tests/research/video-architecture/portal-probe.cjs
// React 19 portal into a same-process about:blank child: do real input events in the child reach React handlers?
// Bundles portal-entry.jsx with Bun first (classic JSX runtime, production React).
const { app, BrowserWindow } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const results = join(__dirname, '../../../test-results/video-architecture')
require('node:fs').mkdirSync(results, { recursive: true })
const built = require('node:child_process').spawnSync('bun', ['build', join(__dirname, 'portal-entry.jsx'), '--outfile', join(results, 'portal-bundle.js'), '--format', 'iife', '--minify', '--define', 'process.env.NODE_ENV="production"'], { stdio: 'inherit', env: process.env })
if (built.status !== 0) { console.error('bundle failed'); process.exit(1) }
app.setPath('userData', join(results, 'portal-profile'))
app.on('window-all-closed', () => {})
const deadline = setTimeout(() => { console.error('deadline'); app.exit(1) }, 60000)
app.whenReady().then(async () => {
  const result = {}
  try {
    const html = join(results, 'portal.html')
    writeFileSync(html, '<!doctype html><meta charset="utf-8"><div id="root"></div><script src="portal-bundle.js"></script>')
    const win = new BrowserWindow({ x: 20, y: 20, width: 400, height: 300, show: true, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } })
    let child
    win.webContents.on('console-message', e => console.log('console:', e.message))
    win.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { x: 460, y: 40, width: 320, height: 200, frame: false, alwaysOnTop: true, show: true } }))
    win.webContents.on('did-create-window', w => { child = w })
    await win.loadFile(html)
    await win.webContents.executeJavaScript('mount()')
    await new Promise(r => setTimeout(r, 800))
    child.focus(); await new Promise(r => setTimeout(r, 200))
    const c = child.webContents
    for (const type of ['mouseDown', 'mouseUp']) c.sendInputEvent({ type, x: 60, y: 30, button: 'left', clickCount: 1 })
    await new Promise(r => setTimeout(r, 300))
    for (const type of ['mouseDown', 'mouseUp']) c.sendInputEvent({ type, x: 60, y: 85, button: 'left', clickCount: 1 })
    await new Promise(r => setTimeout(r, 200))
    for (const ch of 'hi') { c.sendInputEvent({ type: 'keyDown', keyCode: ch }); c.sendInputEvent({ type: 'char', keyCode: ch }); c.sendInputEvent({ type: 'keyUp', keyCode: ch }) }
    await new Promise(r => setTimeout(r, 300))
    result.state = await win.webContents.executeJavaScript('window.__state')
    result.childDom = await win.webContents.executeJavaScript('window.open("", "portal").document.getElementById("b").textContent')
    console.log(JSON.stringify(result))
  } catch (e) { console.error(e); result.failure = String(e && e.stack || e) }
  finally { clearTimeout(deadline); writeFileSync(join(results, 'portal.json'), JSON.stringify(result, null, 2)); for (const w of BrowserWindow.getAllWindows()) w.destroy(); app.exit(0) }
})

