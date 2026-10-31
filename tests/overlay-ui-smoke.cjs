// Development React/Chromium with the real preload, the real OverlayService and the real overlay window factory
// (offscreen so it never appears on the desktop). Rooms and messages are simulated; external network blocked.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const { join } = require('node:path')
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const root = join(__dirname, '..'), results = join(root, 'test-results'), built = join(results, 'overlay')
const { OverlayService } = require(join(built, 'main/overlay.js'))
const { createOverlayWindow } = require(join(built, 'main/overlay-window.js'))
app.setPath('userData', mkdtempSync(join(tmpdir(), 'laplace-overlay-')))
app.disableHardwareAcceleration()
process.env.NODE_ENV = 'development'

let win, server, url, lastFrame
const errors = [], shortcuts = new Map(), openRooms = new Set()
const settingsFile = join(app.getPath('userData'), 'overlay.json')
const overlay = new OverlayService({
  file: settingsFile,
  createWindow: bounds => createOverlayWindow(bounds, { preload: join(built, 'preload/index.js'), offscreen: true, load: w => {
    w.webContents.on('console-message', event => { if (event.level === 'error') errors.push(`overlay: ${event.message}`) })
    // capturePage() fails on offscreen transparent windows without GPU; keep the last painted frame instead.
    w.webContents.on('paint', (_event, _dirty, image) => { lastFrame = image })
    void w.loadURL(`${url}#overlay`)
  } }),
  displays: () => ({ workAreas: [{ x: 0, y: 0, width: 1920, height: 1040 }], primary: { x: 0, y: 0, width: 1920, height: 1040 } }),
  shortcuts: { register: (key, run) => { shortcuts.set(key, run); return true }, unregister: key => shortcuts.delete(key) },
  publish: state => { if (win && !win.isDestroyed()) win.webContents.send('overlay:changed', state) },
})
const room = id => ({ roomId: id, shortId: 0, anchorUid: id + 1000, anchorName: `主播${id}`, title: `直播 ${id}`, liveStatus: 1, historyBefore: 1 })
const handle = (channel, fn) => ipcMain.handle(channel, async (_, ...args) => { try { return { ok: true, data: await fn(...args) } } catch (err) { return { ok: false, error: err.message } } })
handle('live:watch', () => [])
handle('auth:status', () => ({ loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } }))
handle('settings:get', () => ({ saveDanmaku: true, saveIntervalSeconds: 30 }))
handle('history:rooms', () => [])
handle('history:page', () => ({ events: [], before: 1, hasMore: false }))
handle('assets:get', () => ({ wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }))
handle('room:join', input => { const id = Number(input); openRooms.add(id); return room(id) })
handle('room:leave', id => { openRooms.delete(id); overlay.roomClosed(id) })
handle('room:send-config', () => ({ canSend: true, maxLength: 20 }))
handle('auto-send:state', () => null)
handle('sc-reservation:list', () => [])
handle('ledger:get', () => ({ preferences: { enabled: true, monthlyReminderGold: 0 }, entries: [] }))
// Same rule as production: only a room open in the main window.
handle('overlay:state', () => overlay.state())
handle('overlay:open', id => { if (!openRooms.has(id)) throw Error('请先在主窗口打开这个直播间'); return overlay.open(id, `主播${id}`) })
handle('overlay:close', () => overlay.close())
handle('overlay:lock', locked => overlay.setLocked(locked))
handle('overlay:update', patch => overlay.update(patch))
handle('overlay:resize', (w, h) => overlay.resize(w, h))

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const overlayWindow = () => BrowserWindow.getAllWindows().find(w => w !== win && !w.isDestroyed())
const inMain = code => win.webContents.executeJavaScript(code)
const inOverlay = code => overlayWindow().webContents.executeJavaScript(code)
async function until(check, label, ms = 8000) { const end = Date.now() + ms; while (Date.now() < end) { try { if (await check()) return } catch { /* not ready */ } await delay(25) } throw Error('Timeout: ' + label) }
const mainButton = () => inMain('document.querySelector(".room-slot[data-room-id=\\"301\\"] .overlay-toggle")?.getAttribute("aria-label")')
const fill = (selector, value) => inMain(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
const base = { roomId: 301, ts: Date.now() }
const sample = n => [
  { ...base, kind: 'danmaku', id: `d${n}`, uid: 1, uname: '观众甲', text: `第${n}条弹幕`, guardLevel: 0, isAdmin: false },
  { ...base, kind: 'gift', id: `g${n}`, uid: 2, uname: '观众乙', action: '投喂', giftName: '辣条', num: 1, coinType: 'silver', totalCoin: 100 },
  { ...base, kind: 'gift', id: `p${n}`, uid: 3, uname: '观众丙', action: '投喂', giftName: '小花花', num: 2, coinType: 'gold', totalCoin: 200 },
  { ...base, kind: 'superchat', id: `s${n}`, uid: 4, uname: '观众丁', text: '主播辛苦了', price: 30 },
]
const timeout = setTimeout(() => { console.error('overlay UI timeout'); app.exit(1) }, 60000)

app.whenReady().then(async () => {
  try {
    mkdirSync(results, { recursive: true })
    const vite = await import('vite'), { default: react } = await import('@vitejs/plugin-react')
    server = await vite.createServer({ configFile: false, root: join(root, 'src/renderer'), plugins: [react()], resolve: { alias: { '@shared': join(root, 'src/shared') } }, server: { host: '127.0.0.1', port: 0 } })
    await server.listen(); url = server.resolvedUrls.local[0]
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => callback({ cancel: new URL(details.url).hostname !== '127.0.0.1' }))
    win = new BrowserWindow({ show: false, width: 1100, height: 760, webPreferences: { preload: join(built, 'preload/index.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false, offscreen: true } })
    win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message) })
    await win.loadURL(url)
    await until(() => inMain('Boolean(document.querySelector(".account-name"))'), 'main window')
    await inMain('document.startViewTransition=undefined;void 0')
    await fill('.join-form input', '301'); await inMain('document.querySelector(".join-form").requestSubmit()')
    await until(async () => await mainButton() === '打开置顶弹幕窗', 'room column')

    // Open from the column: a second, transparent window that starts unlocked with its toolbar.
    await inMain('document.querySelector(".room-slot .overlay-toggle").click()')
    await until(() => overlayWindow() && inOverlay('Boolean(document.querySelector(".overlay-bar"))'), 'overlay page')
    assert.equal(overlayWindow().isAlwaysOnTop(), true)
    assert.equal(await mainButton(), '关闭置顶弹幕窗')
    assert.ok(await inOverlay('document.querySelector(".overlay-title").textContent === "主播301"'))

    // Messages of the room arrive filtered: the free gift is left out.
    overlay.forward([{ roomId: 301, events: sample(1) }, { roomId: 999, events: sample(9) }])
    await until(() => inOverlay('document.querySelectorAll(".overlay-line").length === 3'), 'three lines')
    assert.equal(await inOverlay('document.body.textContent.includes("辣条") || document.body.textContent.includes("第9条")'), false)
    await frame('overlay-edit')

    // Toolbar changes are shared state and saved.
    await inOverlay('document.querySelector("[aria-label=放大字号]").click()')
    await until(() => overlay.state().preferences.fontSize === 20, 'font size')
    await inOverlay('document.querySelector("[aria-label=切换为飞过模式]").click()')
    await until(() => inOverlay('Boolean(document.querySelector(".overlay.mode-scroll"))'), 'scroll mode')
    overlay.forward([{ roomId: 301, events: sample(2) }])
    await until(() => inOverlay('document.querySelectorAll(".overlay-fly").length === 3'), 'flying lines')

    // Lock: click-through, toolbar gone, a hint names the shortcut; the column button now unlocks.
    await inOverlay('document.querySelector(".overlay-lock").click()')
    await until(() => inOverlay('!document.querySelector(".overlay-bar") && document.querySelector(".overlay-hint")?.textContent.includes("Ctrl+Alt+L")'), 'locked')
    assert.equal(overlay.state().locked, true)
    assert.equal(await mainButton(), '解锁置顶弹幕窗')
    await frame('overlay-locked')
    shortcuts.get('CommandOrControl+Alt+L')()
    await until(() => inOverlay('Boolean(document.querySelector(".overlay-bar"))'), 'shortcut unlocks')
    await inOverlay('window.api.overlay.resize(500, 300)')
    await until(() => overlayWindow().getBounds().width === 500 && overlayWindow().getBounds().height === 300, 'resized')
    await inOverlay('document.querySelector(".overlay-lock").click()')
    await until(async () => await mainButton() === '解锁置顶弹幕窗', 'locked again')
    await inMain('document.querySelector(".room-slot .overlay-toggle").click()')
    await until(() => !overlay.state().locked, 'column button unlocks')

    // Closing the column closes the overlay; reopening keeps size and style.
    overlayWindow().emit('resized')
    await inMain('document.querySelector(".room-slot [aria-label=关闭直播间]").click()')
    await until(() => !overlayWindow() && !overlay.state().open, 'overlay closed with the room')
    await delay(600)
    assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')).bounds.width, 500)
    await fill('.join-form input', '301'); await inMain('document.querySelector(".join-form").requestSubmit()')
    await until(async () => await mainButton() === '打开置顶弹幕窗', 'room reopened')
    await inMain('document.querySelector(".room-slot .overlay-toggle").click()')
    await until(() => overlayWindow() && inOverlay('Boolean(document.querySelector(".overlay.mode-scroll .overlay-bar"))'), 'reopened with saved style')
    assert.equal(overlayWindow().getBounds().width, 500)
    await inOverlay('document.querySelector("[aria-label=关闭置顶弹幕窗]").click()')
    await until(() => !overlayWindow(), 'closed from its own button')
    assert.equal(shortcuts.size, 0, 'the global shortcut is released')
    assert.deepEqual(errors.filter(e => !e.includes('No handler registered')), [])
    console.log('PASS:', JSON.stringify({ opensUnlocked: true, alwaysOnTop: true, filtered: true, sharedPrefs: true, scrollMode: true,
      lockHint: true, shortcutUnlock: true, resize: true, columnUnlock: true, closesWithRoom: true, rememberedBounds: true, shortcutReleased: true }))
    clearTimeout(timeout); overlay.dispose(); win.destroy(); await server.close(); app.exit(0)
  } catch (error) {
    console.error(error); clearTimeout(timeout)
    try { if (win && !win.isDestroyed()) writeFileSync(join(results, 'overlay-failure.png'), (await win.webContents.capturePage()).toPNG()) } catch { /* best effort */ }
    overlay.dispose(); if (server) await server.close().catch(() => {}); app.exit(1)
  }
})

async function frame(name) {
  lastFrame = undefined
  overlayWindow().webContents.invalidate()
  await until(() => lastFrame && !lastFrame.isEmpty(), `painted frame for ${name}`)
  await delay(250); overlayWindow().webContents.invalidate(); await delay(100)
  writeFileSync(join(results, name + '.png'), lastFrame.toPNG())
}
