// Real development React/Chromium, preload IPC and scheduler, temporary profile and simulated sends only.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const { join } = require('node:path')
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const root = join(__dirname, '..'), results = join(root, 'test-results')
const { AutoSendService } = require(join(results, 'auto-send/main/auto-send.js'))
app.setPath('userData', mkdtempSync(join(tmpdir(), 'laplace-auto-send-')))
app.disableHardwareAcceleration()
process.env.NODE_ENV = 'development'
let win, server, loggedIn = true, opened = false, availableAt = 0, fail = false, starts = 0
const sends = [], errors = []
const room = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: '独轮车离线检查', liveStatus: 1, historyBefore: 1 }
const scheduler = new AutoSendService({ uid: () => loggedIn ? 123 : 0, hasRoom: () => opened,
  config: async () => ({ canSend: loggedIn, maxLength: 8 }), availableIn: () => Math.max(0, availableAt - Date.now()), random: () => 0.5,
  send: async (_id, text, check) => { check(); if (fail) throw Error('模拟网络失败'); sends.push(text); availableAt = Date.now() + 1500; return {} },
  publish: state => { if (win && !win.isDestroyed()) win.webContents.send('auto-send:changed', state) },
})
const handle = (channel, fn) => ipcMain.handle(channel, async (_, ...args) => { try { return { ok: true, data: await fn(...args) } } catch (err) { return { ok: false, error: err.message } } })
handle('live:watch', () => [])
handle('auth:status', () => loggedIn ? { loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } } : { loggedIn: false })
handle('auth:logout', () => { scheduler.reset(); loggedIn = false })
handle('settings:get', () => ({ saveDanmaku: true, saveIntervalSeconds: 30 }))
handle('settings:update', patch => ({ saveDanmaku: true, saveIntervalSeconds: 30, ...patch }))
handle('history:rooms', () => [])
handle('history:page', () => ({ events: [], before: 1, hasMore: false }))
handle('assets:get', () => ({ wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }))
handle('room:join', () => { opened = true; return room })
handle('room:leave', () => { opened = false; scheduler.leave(456) })
handle('room:send-config', () => ({ canSend: loggedIn, maxLength: 8 }))
handle('auto-send:state', id => scheduler.state(id))
handle('auto-send:start', value => { starts++; return scheduler.start(value) })
handle('auto-send:control', (id, action) => scheduler.control(id, action))
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const evaluate = code => win.webContents.executeJavaScript(code)
async function waitFor(code) { const end = Date.now() + 8000; while (Date.now() < end) { if (await evaluate(`Boolean(${code})`)) return; await delay(25) } throw Error('Timeout: ' + code) }
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
const button = text => evaluate(`[...document.querySelectorAll('.auto-send-modal button')].find(b=>b.textContent===${JSON.stringify(text)}).click()`)
const fill = (selector, value, element = 'HTMLInputElement') => evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(${element}.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
const screenshot = async name => {
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))'); await delay(300)
  writeFileSync(join(results, name + '.png'), (await win.webContents.capturePage()).toPNG())
}
async function theme(name) {
  // Hidden-window view-transition snapshots can defer palette commits. This test checks colors/layout;
  // the separate motion suite exercises Chromium's actual transition lifecycle.
  await evaluate('document.startViewTransition=undefined;void 0')
  for (let i = 0; i < 3 && await evaluate('document.documentElement.dataset.theme') !== name; i++) {
    await click('.theme-toggle'); await delay(350)
  }
  assert.equal(await evaluate('document.documentElement.dataset.theme'), name)
}
const timeout = setTimeout(() => { console.error('auto-send UI timeout'); app.exit(1) }, 60000)
app.whenReady().then(async () => {
  try {
    mkdirSync(results, { recursive: true })
    const { createServer } = await import('vite'), { default: react } = await import('@vitejs/plugin-react')
    server = await createServer({ configFile: false, root: join(root, 'src/renderer'), plugins: [react()], resolve: { alias: { '@shared': join(root, 'src/shared') } }, server: { host: '127.0.0.1', port: 0 } })
    await server.listen()
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => callback({ cancel: new URL(details.url).hostname !== '127.0.0.1' }))
    win = new BrowserWindow({ show: false, width: 1050, height: 820, webPreferences: { preload: join(results, 'auto-send/preload/index.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false, offscreen: true } })
    win.webContents.on('did-navigate', () => scheduler.reset())
    win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message) })
    await win.loadURL(server.resolvedUrls.local[0])
    await waitFor('document.querySelector(".account-name")?.textContent==="测试账号"')
    await fill('.join-form input', '456'); await evaluate('document.querySelector(".join-form").requestSubmit()')
    await waitFor('document.querySelector(".room-column") && !document.querySelector("[aria-label=打开独轮车]").disabled')
    await theme('dark')
    win.webContents.send('room:events', [{ roomId: 456, events: [
      { kind: 'danmaku', id: 'self', roomId: 456, ts: Date.now(), uid: 123, uname: '测试账号', text: '我的气泡', guardLevel: 3, isAdmin: false, bubble: { color: '#ff0000' } },
      { kind: 'danmaku', id: 'other', roomId: 456, ts: Date.now(), uid: 456, uname: '其他用户', text: '其他人的气泡', guardLevel: 0, isAdmin: false },
    ] }])
    await waitFor('document.querySelector(".ev.self")')
    for (const [color, foreground] of [['#000000', 'rgb(255, 255, 255)'], ['#ffffff', 'rgb(23, 24, 28)']]) {
      await click('[aria-label=打开设置]'); await waitFor('document.querySelector(".settings-modal")')
      if (!await evaluate('document.querySelector("[aria-label=自定义我的气泡颜色]").checked')) await click('[aria-label=自定义我的气泡颜色]')
      await fill('[aria-label=气泡颜色十六进制]', color)
      await evaluate('[...document.querySelectorAll(".settings-modal .modal-actions button")].find(b=>b.textContent==="保存").click()')
      await waitFor('!document.querySelector(".settings-modal")')
      const style = await evaluate('(()=>{const e=document.querySelector(".ev.self");return{background:getComputedStyle(e).backgroundColor,text:getComputedStyle(e.querySelector(".text")).color,other:getComputedStyle(document.querySelector("[data-event-id=other]")).backgroundColor}})()')
      assert.equal(style.background, color === '#000000' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)')
      assert.equal(style.text, foreground); assert.notEqual(style.other, style.background)
    }
    await screenshot('auto-send-bubble-dark')
    await click('[aria-label=打开独轮车]'); await waitFor('document.querySelector(".auto-send-modal")')
    await fill('[aria-label=独轮车发送内容]', '重复测试', 'HTMLTextAreaElement')
    await fill('[aria-label=独轮车发送次数]', '2'); await fill('[aria-label=独轮车最短间隔]', '1.5')
    await button('开始发送'); await waitFor('document.querySelector(".auto-send-status")?.textContent.includes("已完成")')
    assert.deepEqual(sends, ['重复测试', '重复测试']); assert.equal(starts, 1, 'StrictMode must not duplicate a start')
    await fill('[aria-label=独轮车发送方式]', 'split', 'HTMLSelectElement')
    await fill('[aria-label=独轮车发送内容]', '第一段文字。\n第二段文字。\n最后一段。', 'HTMLTextAreaElement')
    await fill('[aria-label=独轮车间隔模式]', 'random', 'HTMLSelectElement')
    await fill('[aria-label=独轮车最长间隔]', '1')
    assert.equal(await evaluate('document.querySelector(".auto-send-modal .primary").disabled'), true)
    await fill('[aria-label=独轮车最长间隔]', '1.7'); await button('开始发送')
    await waitFor('document.querySelector(".auto-send-status")?.textContent.includes("1 / 3")')
    const randomDelay = scheduler.state(456).nextAt - Date.now()
    assert.ok(randomDelay > 1000 && randomDelay <= 1700)
    await button('暂停'); const paused = sends.length; await delay(1800); assert.equal(sends.length, paused)
    await button('关闭面板'); await waitFor('!document.querySelector(".auto-send-modal")')
    await click('[aria-label=继续独轮车]')
    await waitFor('document.querySelector(".auto-send-trigger")?.textContent.includes("已完成")')
    assert.deepEqual(sends.slice(2), ['第一段文字。', '第二段文字。', '最后一段。'])
    await click('[aria-label=打开独轮车]'); await waitFor('document.querySelector(".auto-send-modal")')
    await fill('[aria-label=独轮车发送方式]', 'repeat', 'HTMLSelectElement')
    await fill('[aria-label=独轮车发送内容]', '失败测试', 'HTMLTextAreaElement')
    await fill('[aria-label=独轮车发送次数]', '0'); fail = true; await button('开始发送')
    await waitFor('document.querySelector(".auto-send-status")?.textContent.includes("模拟网络失败")')
    assert.equal(scheduler.state(456).phase, 'paused'); const failed = sends.length
    await delay(1800); assert.equal(sends.length, failed)
    fail = false; await button('重试当前条并继续')
    await waitFor('document.querySelector(".auto-send-status")?.textContent.includes("已发送 1 条")')
    await button('关闭面板'); await waitFor('!document.querySelector(".auto-send-modal")')
    await click('[aria-label=停止独轮车]'); const stopped = sends.length; await delay(1800); assert.equal(sends.length, stopped)
    await theme('light'); await click('[aria-label=打开独轮车]'); await waitFor('document.querySelector(".auto-send-modal")')
    await screenshot('auto-send-light')
    win.setSize(720, 480); await delay(200); await screenshot('auto-send-minimum')
    assert.ok(await evaluate('(()=>{const r=document.querySelector(".auto-send-modal").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()'))
    await button('关闭面板'); await waitFor('!document.querySelector(".auto-send-modal")')
    await new Promise(resolve => { win.webContents.once('did-finish-load', resolve); win.reload() }); await waitFor('document.querySelector(".room-column")')
    assert.equal(scheduler.state(456), null, 'reload stops tasks and never auto-starts from the saved draft')
    assert.equal(await evaluate('JSON.parse(localStorage.getItem("displayPreferences.v2")).selfBubbleColor'), '#ffffff')
    await click('[aria-label=打开独轮车]'); await waitFor('document.querySelector(".auto-send-modal textarea")')
    assert.equal(await evaluate('document.querySelector("[aria-label=独轮车发送内容]").value'), '失败测试')
    await button('开始发送'); await waitFor('document.querySelector(".auto-send-status")?.textContent.includes("已发送 1 条")')
    await button('关闭面板'); await waitFor('!document.querySelector(".auto-send-modal")')
    await click('[aria-label=退出登录]'); await waitFor('document.querySelector(".account-hint")')
    assert.equal(scheduler.state(456), null)
    assert.equal(await evaluate('document.querySelector("[aria-label=打开独轮车]").disabled'), true)
    assert.deepEqual(errors, [])
    const report = { repeat: true, completeSplit: true, randomInterval: true, pauseResume: true, stop: true, failurePauses: true, reloadStops: true,
      logoutStops: true, localColorPersists: true, darkLightAndMinimum: true, strictMode: true, simulatedSends: sends.length, externalNetworkBlocked: true }
    writeFileSync(join(results, 'auto-send-ui.json'), JSON.stringify(report, null, 2)); console.log('PASS:', JSON.stringify(report))
    clearTimeout(timeout); scheduler.dispose(); win.destroy(); await server.close(); app.exit(0)
  } catch (error) {
    console.error(error); clearTimeout(timeout); scheduler.dispose()
    if (win && !win.isDestroyed()) { await screenshot('auto-send-failure').catch(() => {}); win.destroy() }
    if (server) await server.close(); app.exit(1)
  }
})
