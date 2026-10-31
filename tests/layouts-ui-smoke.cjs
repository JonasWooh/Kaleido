// Development React/Chromium with the real preload; rooms and 独轮车 state are simulated, external network blocked.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const { join } = require('node:path')
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const root = join(__dirname, '..'), results = join(root, 'test-results')
app.setPath('userData', mkdtempSync(join(tmpdir(), 'laplace-layouts-')))
app.disableHardwareAcceleration()
process.env.NODE_ENV = 'development'
let win, server
const joins = [], leaves = [], errors = [], sending = new Set()
const room = id => ({ roomId: id, shortId: 0, anchorUid: id + 1000, anchorName: `主播${id}`, title: `直播 ${id}`, liveStatus: 1, historyBefore: 1 })
const handle = (channel, fn) => ipcMain.handle(channel, async (_, ...args) => { try { return { ok: true, data: await fn(...args) } } catch (err) { return { ok: false, error: err.message } } })
handle('live:watch', () => [])
handle('auth:status', () => ({ loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } }))
handle('settings:get', () => ({ saveDanmaku: true, saveIntervalSeconds: 30 }))
handle('history:rooms', () => [])
handle('history:page', () => ({ events: [], before: 1, hasMore: false }))
handle('assets:get', () => ({ wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }))
handle('room:join', async input => {
  const id = Number(input); joins.push(id); await new Promise(r => setTimeout(r, 30))
  if (id === 999) throw Error('模拟房间不存在')
  return room(id)
})
handle('room:leave', id => { leaves.push(id) })
handle('room:send-config', () => ({ canSend: true, maxLength: 20 }))
handle('auto-send:state', id => sending.has(id) ? { roomId: id, revision: 1, phase: 'running', mode: 'repeat', sentCount: 1, totalCount: null } : null)
handle('sc-reservation:list', () => [])
handle('player:info', () => { throw Error('离线测试不取流') })
handle('ledger:get', () => ({ preferences: { enabled: true, monthlyReminderGold: 0 }, entries: [] }))
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const evaluate = code => win.webContents.executeJavaScript(code)
async function waitFor(code) { const end = Date.now() + 8000; while (Date.now() < end) { if (await evaluate(`Boolean(${code})`)) return; await delay(25) } throw Error('Timeout: ' + code) }
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
const clickText = (scope, text) => evaluate(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('missing '+${JSON.stringify(text)});b.click()})()`)
const fill = (selector, value) => evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
const columns = () => evaluate('[...document.querySelectorAll(".room-slot")].map(s => Number(s.dataset.roomId))')
const chip = () => evaluate('document.querySelector(".layout-chip").textContent')
const toastText = text => `[...document.querySelectorAll(".toast")].some(t => t.textContent.includes(${JSON.stringify(text)}))`
async function joinRoom(id) {
  await fill('.join-form input', String(id)); await evaluate('document.querySelector(".join-form").requestSubmit()')
  await waitFor(`document.querySelector('.room-slot[data-room-id="${id}"]') && !document.querySelector('.room-placeholder')`)
}
async function menu() { if (!await evaluate('Boolean(document.querySelector(".layout-popover"))')) await click('.layout-chip'); await waitFor('document.querySelector(".layout-popover")') }
async function saveAs(name) {
  await menu(); await fill('[aria-label="新方案名称"]', name); await evaluate('document.querySelector(".layout-save").requestSubmit()')
  await waitFor(toastText(`已保存「${name}」`))
}
const shortcut = n => evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{code:'Digit${n}',key:'${n}',ctrlKey:true,shiftKey:true,bubbles:true}))`)
const settle = async () => { await delay(150); await waitFor('!document.querySelector(".room-placeholder")') }
const timeout = setTimeout(() => { console.error('layouts UI timeout'); app.exit(1) }, 60000)

app.whenReady().then(async () => {
  try {
    mkdirSync(results, { recursive: true })
    const { createServer } = await import('vite'), { default: react } = await import('@vitejs/plugin-react')
    server = await createServer({ configFile: false, root: join(root, 'src/renderer'), plugins: [react()], resolve: { alias: { '@shared': join(root, 'src/shared') } }, server: { host: '127.0.0.1', port: 0 } })
    await server.listen()
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => callback({ cancel: new URL(details.url).hostname !== '127.0.0.1' }))
    win = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { preload: join(results, 'layouts/preload/index.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false, offscreen: true } })
    win.webContents.on('console-message', event => { if (event.level === 'error' && !event.message.includes('No handler registered')) errors.push(event.message) })
    await win.loadURL(server.resolvedUrls.local[0])
    await waitFor('document.querySelector(".account-name")')
    await evaluate('document.startViewTransition=undefined;void 0')

    assert.equal(await chip(), '布局')
    await menu()
    assert.ok(await evaluate('document.querySelector(".layout-save button").disabled'), 'nothing to save without rooms')
    await click('.layout-chip')
    await joinRoom(101); await joinRoom(102)
    await saveAs('组A')
    assert.equal(await chip(), '组A', 'the saved layout is current')
    await menu(); await fill('[aria-label="新方案名称"]', '组A'); await evaluate('document.querySelector(".layout-save").requestSubmit()')
    await waitFor(toastText('已有同名方案'))
    assert.equal(await evaluate('document.querySelectorAll(".layout-item").length'), 1)
    await joinRoom(103)
    assert.equal(await chip(), '布局', 'adding a room leaves the layout')
    await saveAs('组B')
    await click('.layout-chip')

    // Ctrl+Shift+1 → 组A: 103 closes; its running 独轮车 asks first; 101/102 stay connected (no rejoin).
    sending.add(103)
    const joinsBefore = joins.length
    await shortcut(1); await waitFor('document.querySelector(".layout-confirm")?.textContent.includes("主播103")')
    assert.deepEqual(await columns(), [101, 102, 103], 'nothing changes before confirming')
    await clickText('.layout-confirm', '继续切换'); await settle()
    assert.deepEqual(await columns(), [101, 102])
    assert.deepEqual(leaves, [103])
    assert.equal(joins.length, joinsBefore, 'rooms kept by the layout are not reconnected')
    assert.equal(await chip(), '组A')
    sending.clear()

    // Clicking 组B reopens 103 in its slot.
    await menu(); await evaluate('[...document.querySelectorAll(".layout-apply")][1].click()'); await settle()
    assert.deepEqual(await columns(), [101, 102, 103])
    assert.deepEqual(joins.slice(joinsBefore), [103])
    await waitFor(toastText('已切换到「组B」'))

    // Rename, then a reload keeps layouts and recognises the current one.
    await menu(); await click('[aria-label="重命名「组A」"]')
    await fill('[aria-label="方案名称"]', '同传组'); await evaluate('document.querySelector(".layout-rename").requestSubmit()')
    await waitFor('[...document.querySelectorAll(".layout-name")].some(n => n.textContent.startsWith("同传组"))')
    await screenshot('layouts-menu')
    // A layout with a room that cannot open: the others still switch, and the failure is reported.
    await evaluate(`(()=>{const list=JSON.parse(localStorage.getItem('layouts.v1'));list.push({id:'bad',name:'含失效房间',rooms:[{roomId:101,label:'主播101'},{roomId:999,label:'失效房间'}],widths:{},updatedAt:1});localStorage.setItem('layouts.v1',JSON.stringify(list))})()`)
    win.webContents.reload(); await waitFor('document.querySelector(".account-name")'); await settle()
    await evaluate('document.startViewTransition=undefined;void 0')
    assert.equal(await chip(), '组B')
    await shortcut(3); await waitFor(toastText('没能打开：失效房间'))
    await settle()
    assert.deepEqual(await columns(), [101])
    await shortcut(9); await waitFor(toastText('没有第 9 个布局方案'))

    // Delete asks once more.
    await menu(); await click('[aria-label="删除「含失效房间」"]')
    assert.equal(await evaluate('document.querySelectorAll(".layout-item").length'), 3)
    await clickText('.layout-tools', '确认删除')
    await waitFor('document.querySelectorAll(".layout-item").length === 2')
    assert.deepEqual(await evaluate('JSON.parse(localStorage.getItem("layouts.v1")).map(l => l.name)'), ['同传组', '组B'])
    assert.deepEqual(errors, [])
    console.log('PASS:', JSON.stringify({ saved: true, duplicateRejected: true, shortcut: true, autoSendConfirm: true, keptConnections: true,
      reopen: true, renamePersisted: true, partialFailureReported: true, deleteConfirm: true, joins: joins.length, leaves }))
    clearTimeout(timeout); win.destroy(); await server.close(); app.exit(0)
  } catch (error) {
    console.error(error); clearTimeout(timeout)
    if (win && !win.isDestroyed()) { await screenshot('layouts-failure').catch(() => {}); win.destroy() }
    if (server) await server.close(); app.exit(1)
  }
})

async function screenshot(name) {
  await evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))'); await delay(250)
  writeFileSync(join(results, name + '.png'), (await win.webContents.capturePage()).toPNG())
}
