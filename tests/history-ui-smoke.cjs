// Actual archive + React/preload in an isolated profile; all network and sending are mocked.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const { join } = require('node:path')
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const { ArchiveStore } = require('../test-results/archive-test/archive.js')
const root = join(__dirname, '..')
const profile = mkdtempSync(join(tmpdir(), 'laplace-history-ui-'))
app.setPath('userData', profile)
app.disableHardwareAcceleration()
let archive = new ArchiveStore(join(profile, 'history.sqlite'))
let mode = 'online'
let saveDanmaku = true
let copied
let sends = 0
let sendError = ''
let releaseSend
let holdHistory = false
let releaseHistory
let win
const delay = ms => new Promise(r => setTimeout(r, ms))
const handle = (name, fn) => ipcMain.handle(name, async (_, ...args) => {
  try { return { ok: true, data: await fn(...args) } }
  catch (error) { return { ok: false, error: error.message } }
})
handle('live:watch', () => [])
handle('auto-send:state', () => null)
handle('auth:status', () => ({ loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } }))
handle('settings:get', () => ({ saveDanmaku, saveIntervalSeconds: 30 }))
handle('settings:update', (patch) => ({ saveDanmaku: saveDanmaku = patch.saveDanmaku, saveIntervalSeconds: patch.saveIntervalSeconds ?? 30 }))
handle('history:page', async (id, query) => {
  if (holdHistory) await new Promise(resolve => { releaseHistory = resolve })
  return archive.page(id, query)
})
handle('history:clear', id => archive.clear(id))
handle('clipboard:copy', text => { copied = text })
handle('room:join', async input => {
  const roomId = Number(input)
  if (mode === 'offline' || (mode === 'partial' && roomId === 456)) throw Error('offline probe')
  await delay(roomId === 456 ? (mode === 'slow' ? 800 : 120) : 10)
  return { roomId, shortId: 0, anchorUid: 789, anchorName: '历史测试主播', title: '本地记录离线测试', liveStatus: 1, historyBefore: archive.boundary(roomId) }
})
handle('room:leave', () => {})
handle('room:send-config', () => ({ canSend: true, maxLength: 20 }))
handle('room:send-danmaku', async (_id, text) => {
  if (sendError) throw Error(sendError)
  sends++
  assert.equal(text, '短弹幕')
  await new Promise(resolve => { releaseSend = resolve })
  return {}
})
handle('assets:get', () => ({ wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }))
const evaluate = code => win.webContents.executeJavaScript(code).catch(error => { throw new Error(`Renderer failed: ${code}`, { cause: error }) })
async function waitFor(code) {
  const until = Date.now() + 8000
  while (Date.now() < until) { if (await evaluate(code)) return; await delay(25) }
  throw Error('Timeout: ' + code)
}
async function reloadWith(ids) {
  await evaluate(`localStorage.setItem('openRooms', ${JSON.stringify(JSON.stringify(ids))});localStorage.setItem('columnWidths', '{"456":340}')`)
  await win.loadFile(join(root, 'out/renderer/index.html'))
  await delay(400)
  await win.webContents.insertCSS('*, *::before, *::after { animation: none !important; transition: none !important; }')
}
const event = (i, text = '短弹幕', roomId = 456) => ({ kind: 'danmaku', id: 'history-probe-' + i, roomId, ts: Date.now() - (3000 - i) * 1000, uid: i + 1, uname: '测试观众', text, guardLevel: 0, isAdmin: false })
function send(events) {
  const batches = [{ roomId: 456, events }]
  if (saveDanmaku) archive.append(batches)
  win.webContents.send('room:events', batches)
}
const report = {}
const deadline = setTimeout(() => { console.error('history UI timeout'); app.exit(1) }, 35000)
app.whenReady().then(async () => {
  try {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }))
    archive.append([{ roomId: 456, events: Array.from({ length: 205 }, (_, i) => event(i)) }, { roomId: 457, events: [event(9000, '另一房间', 457)] }])
    // Reopening the DB simulates the previous app's storage being closed before a fresh renderer starts.
    archive.close(); archive = new ArchiveStore(join(profile, 'history.sqlite'))
    win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: {
      preload: join(root, 'out/preload/index.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false,
    } })
    await win.loadFile(join(root, 'out/renderer/index.html'))
    await delay(150)
    await reloadWith([456, 457])
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('.room-slot')].map(e => +e.dataset.roomId)`), [456, 457])
    assert.equal(await evaluate(`localStorage.getItem('openRooms')`), '[456,457]')
    // 456 has a saved width and 457 none: 457 takes the same width instead of filling the rest of the row.
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('.room-slot')].map(e => Math.round(e.getBoundingClientRect().width))`), [340, 340])
    // A slow restore keeps its saved slot as a placeholder; the faster room does not jump ahead of it.
    mode = 'slow'
    await evaluate(`localStorage.setItem('openRooms', '[456,457]')`)
    await win.loadFile(join(root, 'out/renderer/index.html'))
    await waitFor(`document.querySelector('.room-slot[data-room-id="457"]') !== null && document.querySelector('.room-placeholder') !== null`)
    assert.deepEqual(await evaluate(`[...document.querySelector('.rooms').children].map(e => e.classList.contains('room-placeholder') ? 'placeholder' : +e.dataset.roomId)`), ['placeholder', 457])
    await waitFor(`document.querySelectorAll('.room-slot').length === 2 && !document.querySelector('.room-placeholder')`)
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('.room-slot')].map(e => +e.dataset.roomId)`), [456, 457])
    mode = 'offline'
    await reloadWith([456, 457])
    assert.equal(await evaluate(`document.querySelector('.room-placeholder')`), null, 'failed restores remove their placeholders')
    assert.equal(await evaluate(`localStorage.getItem('openRooms')`), '[456,457]')
    mode = 'partial'
    await reloadWith([456, 457])
    assert.equal(await evaluate(`localStorage.getItem('openRooms')`), '[456,457]')
    mode = 'online'
    await reloadWith([456])
    send(Array.from({ length: 30 }, (_, i) => event(500 + i, i === 1 ? '这是一条用来检查时间位置的多行弹幕，文字不应该被遮挡。'.repeat(4) : '短弹幕')))
    await waitFor(`document.querySelectorAll('.ev-danmaku').length === 30`)
    assert.equal(await evaluate(`document.querySelector('.history-boundary')`), null)
    // Reaching the top by any user scroll (here a scrollbar-style jump, not a wheel at the very top) loads a page,
    // with a placeholder at the top while it is read.
    holdHistory = true
    await evaluate(`(() => { const l = document.querySelector('.event-list'); l.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); l.scrollTop = 0 })()`)
    for (const until = Date.now() + 3000; !releaseHistory && Date.now() < until;) await delay(20)
    assert.equal(typeof releaseHistory, 'function', 'scrolling to the top starts loading history')
    await waitFor(`document.querySelector('.event-list > .history-skeleton') !== null`)
    const anchorTop = () => evaluate(`document.querySelector('[data-event-id="history-probe-500"]').getBoundingClientRect().top`)
    const topBefore = await anchorTop()
    releaseHistory(); releaseHistory = undefined; holdHistory = false
    await waitFor(`document.querySelectorAll('.ev-danmaku').length === 130`)
    assert.equal(await evaluate(`document.querySelector('.history-skeleton')`), null)
    assert.ok(Math.abs(await anchorTop() - topBefore) < 2, 'prepending history must preserve the visible message position')
    for (const expected of [230, 235]) {
      await evaluate(`document.querySelector('.event-list').scrollTop = 0`)
      await delay(30)
      await evaluate(`document.querySelector('.event-list').dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }))`)
      await waitFor(`document.querySelectorAll('.ev-danmaku').length === ${expected}`)
    }
    assert.equal(await evaluate(`document.querySelectorAll('.history-boundary').length`), 1)
    assert.equal(await evaluate(`new Set([...document.querySelectorAll('.ev-danmaku')].map(e => e.dataset.eventId)).size`), 235)
    // Time occupies flow space on the final line (or following line), never the message's text pixels.
    const layout = await evaluate(`(() => { const row = document.querySelector('[data-event-id="history-probe-501"]'); row.scrollIntoView(); const text = row.querySelector('.text'); const range = document.createRange(); range.selectNodeContents(text); const rects = [...range.getClientRects()].map(r => ({ left:r.left,right:r.right,top:r.top,bottom:r.bottom })); const t = row.querySelector('time').getBoundingClientRect(); return { rects, time: {left:t.left,right:t.right,top:t.top,bottom:t.bottom}, position: getComputedStyle(row.querySelector('time')).position } })()`)
    assert.notEqual(layout.position, 'absolute')
    assert.ok(layout.rects.every(r => Math.min(r.right, layout.time.right) <= Math.max(r.left, layout.time.left) || Math.min(r.bottom, layout.time.bottom) <= Math.max(r.top, layout.time.top)), 'time must not overlap any text rectangle')
    await evaluate(`document.querySelector('[data-event-id="history-probe-500"] [aria-label="复制弹幕"]').focus()`)
    await waitFor(`getComputedStyle(document.querySelector('[data-event-id="history-probe-500"] .message-actions')).opacity === '1'`)
    await evaluate(`document.querySelector('[data-event-id="history-probe-500"] [aria-label="复制弹幕"]').click()`)
    await waitFor(`document.querySelector('[data-event-id="history-probe-500"] .copy-result').textContent === '已复制'`)
    assert.ok(await evaluate(`document.querySelector('[data-event-id="history-probe-500"] [aria-label="复制弹幕"]').classList.contains('is-done')`))
    assert.equal(copied, '短弹幕')
    await waitFor(`document.querySelector('[data-event-id="history-probe-500"] .copy-result').textContent === ''`)
    await evaluate(`(() => { const b = document.querySelector('[data-event-id="history-probe-500"] [aria-label="加一发送相同弹幕"]');b.click();b.click() })()`)
    await delay(60)
    assert.equal(sends, 1)
    releaseSend()
    await waitFor(`document.querySelector('.composer').textContent.includes('已发送 +1 弹幕')`)
    // A +1 starts the room's shared send interval on the composer, and its confirmation fades on its own.
    assert.ok(await evaluate(`document.querySelector('.send-btn').classList.contains('is-cooling')`))
    await waitFor(`!document.querySelector('.composer').textContent.includes('已发送 +1 弹幕')`)
    sendError = '发送太快了，请 2 秒后再试'
    await evaluate(`document.querySelector('[data-event-id="history-probe-500"] [aria-label="加一发送相同弹幕"]').click()`)
    await waitFor(`document.querySelector('.composer').textContent.includes('发送太快了，请 2 秒后再试')`)
    // Capture the layout while focus exposes actions; hidden windows need two compositor frames.
    mkdirSync(join(root, 'test-results'), { recursive: true })
    win.webContents.invalidate(); await win.webContents.capturePage()
    await evaluate('new Promise(resolve => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 250))')
    win.webContents.invalidate()
    writeFileSync(join(root, 'test-results', 'history-actions.png'), (await win.webContents.capturePage()).toPNG())
    win.setSize(720, 850)
    await delay(80)
    assert.ok(await evaluate(`(() => { const a=document.querySelector('.account').getBoundingClientRect(),j=document.querySelector('.join-form').getBoundingClientRect();return a.right <= innerWidth && j.right <= a.left })()`), 'the history switch must not push account controls outside the smallest supported window')
    win.setSize(1100, 850)
    await delay(80)
    await evaluate(`document.querySelector('.jump-latest').click()`)
    send(Array.from({ length: 1000 }, (_, i) => event(10000 + i)))
    await waitFor(`document.querySelectorAll('.ev-danmaku').length === 1000`)
    await delay(200)
    send([event(12000, '新的长弹幕'.repeat(100))])
    await delay(200)
    report.bottomGapAtCap = await evaluate(`(() => { const e = document.querySelector('.event-list'); return e.scrollHeight-e.scrollTop-e.clientHeight })()`)
    assert.ok(report.bottomGapAtCap < 2)
    await evaluate(`(() => { const el = document.querySelector('.event-list');el.dispatchEvent(new WheelEvent('wheel',{deltaY:-10,bubbles:true}));el.scrollTop -= 500;el.dispatchEvent(new Event('scroll')) })()`)
    await delay(50)
    report.beforeUnread = await evaluate(`({ jump: document.querySelector('.jump-latest')?.textContent, count: document.querySelectorAll('.ev-danmaku').length })`)
    send([event(12001)])
    await delay(200)
    await waitFor(`document.querySelector('.jump-latest').textContent.includes('1 条新消息')`)
    assert.equal(await evaluate(`document.querySelectorAll('.ev-danmaku').length`), 1000, 'reading freezes the bounded message window instead of appending displaced lines')
    holdHistory = true
    await evaluate(`document.querySelector('.history-actions button').click()`)
    await delay(60)
    assert.equal(typeof releaseHistory, 'function')
    await evaluate(`document.querySelector('.jump-latest').click()`)
    // The message that arrived while reading is marked by a temporary divider.
    assert.ok(await evaluate(`(() => { const d = document.querySelector('.new-divider'); return d !== null && d.previousElementSibling?.dataset.eventId === 'history-probe-12000' })()`))
    releaseHistory(); holdHistory = false
    await waitFor(`document.querySelector('.history-actions button').disabled === false`)
    assert.equal(await evaluate(`document.querySelector('.history-boundary')`), null, 'returning to latest invalidates an in-flight history page')
    // Clearing is a two-click operation and isolates this room. Pausing changes future writes only.
    await evaluate(`document.querySelectorAll('.history-actions button')[1].click()`)
    assert.ok(archive.page(456, { before: archive.boundary(456) }).events.length > 0)
    await evaluate(`document.querySelectorAll('.history-actions button')[1].click()`)
    await waitFor(`document.querySelector('.history-boundary') === null`)
    assert.equal(archive.page(456, { before: archive.boundary(456) }).events.length, 0)
    assert.equal(archive.page(457, { before: archive.boundary(457) }).events.length, 1)
    await evaluate(`document.querySelector('.history-setting').click()`)
    await waitFor(`document.querySelector('.history-setting').getAttribute('aria-pressed') === 'false'`)
    send([event(13000)])
    assert.equal(archive.page(456, { before: archive.boundary(456) }).events.length, 0)
    report.passed = ['saved order', 'slow restore placeholder', 'offline/partial restore', 'scroll-to-top loading', 'previous session 3-page history', 'dedupe', 'scroll anchor', 'time layout', 'copy', '+1 single send and error', '1000-line scrolling/unread', 'room clear', 'recording pause']
    writeFileSync(join(root, 'test-results', 'history-ui.json'), JSON.stringify(report, null, 2))
    console.log('PASS:', JSON.stringify(report))
    clearTimeout(deadline); archive.close(); app.exit(0)
  } catch (error) { console.error(error); archive.close(); app.exit(1) }
})
