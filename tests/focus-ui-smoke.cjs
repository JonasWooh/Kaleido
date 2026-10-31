// Development React/Chromium with the real preload; rooms, messages and window full screen are simulated.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const { join } = require('node:path')
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const root = join(__dirname, '..'), results = join(root, 'test-results')
app.setPath('userData', mkdtempSync(join(tmpdir(), 'laplace-focus-')))
app.disableHardwareAcceleration()
process.env.NODE_ENV = 'development'
let win, server
const leaves = [], fullscreen = [], errors = []
const room = id => ({ roomId: id, shortId: 0, anchorUid: id + 1000, anchorName: `主播${id}`, title: `直播标题 ${id}`, liveStatus: 1, historyBefore: 1 })
const handle = (channel, fn) => ipcMain.handle(channel, async (_, ...args) => { try { return { ok: true, data: await fn(...args) } } catch (err) { return { ok: false, error: err.message } } })
handle('live:watch', () => [])
handle('auth:status', () => ({ loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } }))
handle('settings:get', () => ({ saveDanmaku: true, saveIntervalSeconds: 30 }))
handle('history:rooms', () => [])
handle('history:page', () => ({ events: [], before: 1, hasMore: false }))
handle('assets:get', () => ({ wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }))
handle('room:join', input => room(Number(input)))
handle('room:leave', id => { leaves.push(id) })
handle('room:send-config', () => ({ canSend: true, maxLength: 20 }))
handle('auto-send:state', () => null)
handle('sc-reservation:list', () => [])
handle('overlay:state', () => ({ open: false, locked: false, preferences: {}, shortcut: '', shortcutRegistered: false }))
handle('popout:state', () => ({ open: false }))
handle('ledger:get', () => ({ preferences: { enabled: true, monthlyReminderGold: 0 }, entries: [] }))
handle('player:info', () => { throw Error('主播未开播') })
handle('window:fullscreen', on => { fullscreen.push(on); return on })
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const evaluate = code => win.webContents.executeJavaScript(code)
async function waitFor(code, ms = 8000) { const end = Date.now() + ms; while (Date.now() < end) { if (await evaluate(`Boolean(${code})`)) return; await delay(25) } throw Error('Timeout: ' + code) }
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
const fill = (selector, value) => evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
const key = (code, opts = '') => evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{code:'${code}',key:'${code === 'Escape' ? 'Escape' : code.replace('Key', '').toLowerCase()}',bubbles:true${opts}}))`)
const visible = selector => `(()=>{const el=document.querySelector(${JSON.stringify(selector)});return !!el && el.getBoundingClientRect().width > 0})()`
const inFocus = 'document.querySelector(".app.is-focus .room-slot.is-focused .focus-stage")'
async function joinRoom(id) {
  await fill('.join-form input', String(id)); await evaluate('document.querySelector(".join-form").requestSubmit()')
  await waitFor(`document.querySelector('.room-slot[data-room-id="${id}"]') && !document.querySelector('.room-placeholder')`)
}
const timeout = setTimeout(() => { console.error('focus UI timeout'); app.exit(1) }, 60000)

app.whenReady().then(async () => {
  try {
    mkdirSync(results, { recursive: true })
    const { createServer } = await import('vite'), { default: react } = await import('@vitejs/plugin-react')
    server = await createServer({ configFile: false, root: join(root, 'src/renderer'), plugins: [react()], resolve: { alias: { '@shared': join(root, 'src/shared') } }, server: { host: '127.0.0.1', port: 0 } })
    await server.listen()
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => callback({ cancel: new URL(details.url).hostname !== '127.0.0.1' }))
    win = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { preload: join(results, 'focus/preload/index.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false, offscreen: true } })
    win.webContents.on('console-message', event => { if (event.level === 'error' && !event.message.includes('No handler registered')) errors.push(event.message) })
    await win.loadURL(server.resolvedUrls.local[0])
    await waitFor('document.querySelector(".account-name")')
    await evaluate('document.startViewTransition=undefined;void 0')
    await joinRoom(401); await joinRoom(402)
    win.webContents.send('room:events', [{ roomId: 401, events: Array.from({ length: 30 }, (_, i) => ({ kind: 'danmaku', roomId: 401, id: `d${i}`,
      ts: Date.now(), uid: 10 + i, uname: `观众${i}`, text: `第 ${i} 条弹幕`, guardLevel: 0, isAdmin: false })) }])
    await waitFor('document.querySelectorAll(".room-slot[data-room-id=\\"401\\"] .event-list li").length >= 30')
    // Mark the list element: if focus mode remounted the column, the mark would be gone.
    await evaluate('document.querySelector(".room-slot[data-room-id=\\"401\\"] .event-list").dataset.mark = "same"')

    // Enter with the header button: topbar and the other column hide, stage on the left, the same column on the right.
    await click('.room-slot[data-room-id="401"] .focus-toggle')
    await waitFor(inFocus)
    assert.equal(await evaluate(visible('.topbar')), false, 'topbar hidden')
    assert.equal(await evaluate(visible('.room-slot[data-room-id="402"]')), false, 'other column hidden')
    assert.ok(await evaluate('Boolean(document.querySelector(".room-slot[data-room-id=\\"402\\"] .event-list"))'), 'other column still mounted')
    assert.deepEqual(leaves, [], 'no room was closed')
    assert.equal(await evaluate('document.querySelector(".room-slot.is-focused .event-list").dataset.mark'), 'same', 'chat list kept, not remounted')
    // The column's slide-in (column-in) may replay on entering focus; measure once every animation has finished.
    // (Only that column's own animations: the page also has infinite ones, e.g. the live badge pulse.)
    await evaluate('Promise.all(document.querySelector(".room-slot.is-focused .room-column").getAnimations().map(a => a.finished.catch(() => {})))')
    const geometry = await evaluate(`(()=>{const s=document.querySelector('.focus-stage').getBoundingClientRect();const c=document.querySelector('.room-slot.is-focused .room-column').getBoundingClientRect();
      const slot=document.querySelector('.room-slot.is-focused'),col=document.querySelector('.room-slot.is-focused .room-column'),rooms=document.querySelector('.rooms');
      const cs=e=>{const x=getComputedStyle(e);return [x.marginLeft,x.marginRight,x.paddingLeft,x.paddingRight,x.gap,x.columnGap].join('/')};
      return {stage:Math.round(s.width),chat:Math.round(c.width),stageLeft:Math.round(s.left),chatLeft:Math.round(c.left),chatRight:Math.round(c.right),inner:innerWidth,
        slot:cs(slot)+' w'+Math.round(slot.getBoundingClientRect().width),col:cs(col),rooms:cs(rooms)+' w'+Math.round(rooms.getBoundingClientRect().width)+' sw'+rooms.scrollWidth}})()`)
    assert.ok(geometry.stage > geometry.chat * 2 && geometry.chatRight === geometry.inner && geometry.stageLeft === 0, JSON.stringify(geometry))
    assert.ok(await evaluate('Boolean(document.querySelector(".focus-stage .live-player.variant-focus")) && !document.querySelector(".room-slot.is-focused .room-column .live-player")'))
    assert.ok(await evaluate('document.querySelector(".focus-bar").textContent.includes("主播401") && document.querySelector(".focus-bar").textContent.includes("直播标题 401")'))
    assert.ok(await evaluate('Boolean(document.querySelector(".focus-actions .action-sc")) && Boolean(document.querySelector(".focus-actions [aria-label=预约弹幕]"))'))
    await screenshot('focus-mode')

    // Window full screen from the stage, and it is left again together with focus mode.
    await click('.focus-bar [aria-label="窗口全屏"]')
    await waitFor('document.querySelector(".focus-bar [aria-label=\\"退出窗口全屏\\"]")')
    await key('Escape')
    await waitFor(`!${inFocus}`)
    await delay(100)
    assert.deepEqual(fullscreen, [true, false], 'full screen is left with focus')
    assert.equal(await evaluate(visible('.room-slot[data-room-id="402"]')), true)
    assert.equal(await evaluate('document.querySelector(".room-slot[data-room-id=\\"401\\"] .event-list").dataset.mark'), 'same')

    // Double-click the header's empty space, and Alt+F, both toggle.
    await evaluate('document.querySelector(".room-slot[data-room-id=\\"402\\"] .room-meta").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))')
    await waitFor('document.querySelector(".room-slot.is-focused")?.dataset.roomId === "402"')
    await key('KeyF', ',altKey:true')
    await waitFor(`!${inFocus}`)
    await evaluate('document.querySelector(".room-slot[data-room-id=\\"401\\"] .event-list").focus?.()')
    await key('KeyF', ',altKey:true')
    await waitFor(inFocus)

    // Closing the focused room ends focus mode.
    await click('.focus-bar .focus-exit')
    await waitFor(`!${inFocus}`)
    await click('.room-slot[data-room-id="401"] .focus-toggle'); await waitFor(inFocus)
    await evaluate('document.querySelector(".room-slot.is-focused [aria-label=关闭直播间]").click()')
    await waitFor('!document.querySelector(".app.is-focus") && document.querySelectorAll(".room-slot").length === 1', 4000)
    assert.ok(await evaluate(visible('.topbar')))
    assert.deepEqual(errors, [])
    console.log('PASS:', JSON.stringify({ enterButton: true, topbarAndOthersHidden: true, othersStayConnected: true, columnNotRemounted: true,
      stageLeftChatRight: geometry, fullscreenFollowsFocus: fullscreen, doubleClick: true, altF: true, esc: true, closesWithRoom: true }))
    clearTimeout(timeout); win.destroy(); await server.close(); app.exit(0)
  } catch (error) {
    console.error(error); clearTimeout(timeout)
    if (win && !win.isDestroyed()) { await screenshot('focus-failure').catch(() => {}); win.destroy() }
    if (server) await server.close(); app.exit(1)
  }
})

async function screenshot(name) {
  await evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))'); await delay(250)
  writeFileSync(join(results, name + '.png'), (await win.webContents.capturePage()).toPNG())
}
