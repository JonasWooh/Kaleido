// Development React + actual preload/RevenueService/parser; all Bili reads and payments are simulated.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const { join } = require('node:path')
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const root = join(__dirname, '..'), results = join(root, 'test-results'), built = join(results, 'sc-eligibility')
const { RevenueService } = require(join(built, 'main/revenue.js'))
const { parseSuperChatConfig } = require(join(built, 'main/revenue-api.js'))
app.setPath('userData', mkdtempSync(join(tmpdir(), 'laplace-sc-eligibility-')))
app.disableHardwareAcceleration()
process.env.NODE_ENV = 'development'
let win, server, qualification = 'used', readError = false, postCount = 0, tierReads = 0
const errors = []
const room = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: 'SC 资格离线检查', liveStatus: 1, historyBefore: 1 }
const gateway = {
  room: async () => room, wallet: async () => ({ gold: 100000 }), gifts: async () => ({ gifts: [], tabs: [] }), bag: async () => [],
  tiers: async () => {
    tierReads++; if (readError) throw Error('模拟资格查询失败')
    const type_detail = qualification === 'unknown' ? undefined : { can_buy: qualification === 'available',
      button_text: qualification === 'used' ? '今日已用' : '每天限1次', desc: '粉丝团用户每天可发送一次',
      not_buy_desc: qualification === 'fan' ? '加入粉丝团后可购买' : '今日次数已用完' }
    return parseSuperChatConfig({ rate: 1000, price_configs: [
      { id: 2, price: 2, level: 0, limit: 40, second: 5, type_detail },
      { id: 30, price: 30, level: 1, limit: 40, second: 60 },
    ] })
  },
  post: async (_room, path, form, beforeSend) => {
    beforeSend(); postCount++
    // ¥2 from the daily-tier checks, ¥30 from the reservation checks.
    assert.equal(path, '/xlive/revenue/v1/order/createOrder'); assert.ok([2000, 30000].includes(form.pay_gold))
    qualification = 'used'
    return { code: 0, message: 'OK', data: { status: 5, order_id: 'simulated-order' } }
  },
}
// Real ledger on a throwaway SQLite file, fed by the real payment service.
const { LedgerService } = require(join(built, 'ledger/main/ledger.js'))
const { SqliteLedgerDb } = require(join(built, 'ledger/main/ledger-db.js'))
const { filterLedger, ledgerCsv, normalizeLedgerFilter } = require(join(built, 'ledger/shared/ledger.js'))
const ledger = new LedgerService({ db: new SqliteLedgerDb(join(app.getPath('userData'), 'ledger.sqlite')),
  publish: snapshot => { if (win && !win.isDestroyed()) win.webContents.send('ledger:changed', snapshot) },
  onError: error => errors.push(String(error)) })
const revenue = new RevenueService(gateway, async () => ({ uid: 123, csrf: 'offline-test-csrf' }), Date.now, ledger)
// Real reservation scheduler and payment path; only the live push is simulated and timers can be sped up.
const { ScReservationService } = require(join(built, 'reservations/sc-reservations.js'))
let timeScale = 1, watchStatus
const sentDanmaku = []
const reservations = new ScReservationService({
  uid: () => 123,
  catalog: id => revenue.catalog(id, 'superchat'),
  roomInfo: async () => ({ roomId: room.roomId, anchorUid: room.anchorUid, liveStatus: room.liveStatus, title: room.title, anchorName: room.anchorName }),
  watch: (_room, status) => { watchStatus = status; return () => { if (watchStatus === status) watchStatus = undefined } },
  // Reserved danmaku: simulated sends (the real DanmakuSender is covered by its own tests).
  danmakuConfig: async () => ({ canSend: true, maxLength: 20 }),
  sendDanmaku: async (_roomId, text, beforePost) => { beforePost(); sentDanmaku.push(text); return {} },
  availableIn: () => 0,
  pay: async (payment, beforeSubmit) => {
    const quote = await revenue.prepare({ source: 'superchat', roomId: payment.roomId, tierId: payment.tierId, text: payment.text })
    return revenue.confirm(quote.id, payment.amountText, fresh => {
      if (payment.requireLive && fresh.room.liveStatus !== 1) throw Error('付款前主播未在直播')
      beforeSubmit()
    }, 'reservation')
  },
  publish: list => { if (win && !win.isDestroyed()) win.webContents.send('sc-reservation:changed', list) },
  setTimer: (run, ms) => setTimeout(run, ms * timeScale),
})
const handle = (channel, fn) => ipcMain.handle(channel, async (_, ...args) => { try { return { ok: true, data: await fn(...args) } } catch (err) { return { ok: false, error: err.message } } })
handle('live:watch', () => [])
handle('auto-send:state', () => null)
handle('auth:status', () => ({ loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } }))
handle('settings:get', () => ({ saveDanmaku: true, saveIntervalSeconds: 30 }))
handle('assets:get', () => ({ wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }))
handle('room:join', () => room)
handle('room:send-config', () => ({ canSend: true, maxLength: 20 }))
handle('revenue:catalog', (id, source) => revenue.catalog(id, source))
handle('revenue:prepare', value => revenue.prepare(value))
handle('revenue:cancel', id => revenue.cancel(id))
handle('sc-reservation:list', () => reservations.list())
handle('sc-reservation:create', value => reservations.create(value))
handle('sc-reservation:cancel', id => reservations.cancel(id))
handle('sc-reservation:dismiss', id => reservations.dismiss(id))
handle('ledger:get', () => ledger.snapshot())
handle('ledger:preferences', patch => ledger.setPreferences(patch))
handle('ledger:mark', (id, verdict, note) => ledger.mark(id, verdict, note))
handle('ledger:clear', () => ledger.clear())
// The save dialog is skipped offline; the same CSV is written into test-results.
const exported = join(results, 'ledger-export.csv')
handle('ledger:export', filter => { writeFileSync(exported, ledgerCsv(filterLedger(ledger.snapshot().entries, normalizeLedgerFilter(filter)))); return exported })
handle('revenue:confirm', async (...args) => { try { return await revenue.confirm(...args) } catch (err) { return { state: 'failed', message: '未发送：' + err.message } } })
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const evaluate = async code => {
  try { return await win.webContents.executeJavaScript(code) }
  catch (err) { throw new Error(`Renderer execution failed: ${code}`, { cause: err }) }
}
async function waitFor(code) { const end = Date.now() + 8000; while (Date.now() < end) { if (await evaluate(`Boolean(${code})`)) return; await delay(20) } throw Error('Timeout: ' + code) }
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
const button = text => evaluate(`(()=>{const b=[...document.querySelectorAll('.revenue-modal button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('Button missing: '+${JSON.stringify(text)});b.click()})()`)
const fill = (selector, value, kind = 'HTMLInputElement') => evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(${kind}.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
const tile = id => `document.querySelector('.sc-tier[data-tier-id="${id}"]')`
async function open() { await click('.action-sc'); await waitFor(`${tile(30)} && !${tile(30)}.disabled`) }
async function close() { await button(await evaluate('document.querySelector(".revenue-receipt") ? "关闭" : "取消"')); await waitFor('!document.querySelector(".revenue-modal")') }
async function selectDaily() { await click('.sc-tier[data-tier-id="2"]'); await fill('.revenue-modal textarea', '测试留言', 'HTMLTextAreaElement') }
async function screenshot(name) { await evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))'); await delay(250); writeFileSync(join(results, name + '.png'), (await win.webContents.capturePage()).toPNG()) }
const timeout = setTimeout(() => { console.error('SC eligibility UI timeout'); app.exit(1) }, 90000)
app.whenReady().then(async () => {
  try {
    mkdirSync(results, { recursive: true })
    const { createServer } = await import('vite'), { default: react } = await import('@vitejs/plugin-react')
    server = await createServer({ configFile: false, root: join(root, 'src/renderer'), plugins: [react()], resolve: { alias: { '@shared': join(root, 'src/shared') } }, server: { host: '127.0.0.1', port: 0 } })
    await server.listen()
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => callback({ cancel: new URL(details.url).hostname !== '127.0.0.1' }))
    win = new BrowserWindow({ show: false, width: 1050, height: 820, webPreferences: { preload: join(built, 'preload/index.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false, offscreen: true } })
    win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message) })
    await win.loadURL(server.resolvedUrls.local[0]); await waitFor('document.querySelector(".account-name")')
    await fill('.join-form input', '456'); await evaluate('document.querySelector(".join-form").requestSubmit()'); await waitFor('document.querySelector(".action-sc") && !document.querySelector(".action-sc").disabled')
    await evaluate('document.startViewTransition=undefined;void 0')
    await open()
    assert.ok(await evaluate(`${tile(2)}.disabled`))
    assert.ok(await evaluate(`${tile(2)}.textContent.includes("今日已用") && ${tile(2)}.textContent.includes("今日次数已用完")`))
    assert.equal(await evaluate(`${tile(30)}.disabled`), false)
    assert.ok(await evaluate('document.querySelector(".sc-submit").disabled'), 'no tier is preselected')
    await click('.sc-tier[data-tier-id="30"]'); await fill('.revenue-modal textarea', '常规档位不受影响', 'HTMLTextAreaElement')
    assert.equal(await evaluate('document.querySelector(".sc-submit").disabled'), false)
    assert.ok(await evaluate('document.querySelector(".sc-submit").textContent.includes("300 电池 · ¥30")'))
    assert.ok(await evaluate('document.querySelector(".sc-wallet").textContent.includes("发送后剩余 700 电池")'))
    await screenshot('sc-eligibility-used'); await close()
    qualification = 'fan'; await open()
    assert.ok(await evaluate(`${tile(2)}.textContent.includes("加入粉丝团后可购买")`)); await close()
    qualification = 'unknown'; await open()
    assert.ok(await evaluate(`${tile(2)}.textContent.includes("资格待确认")`))
    assert.ok(await evaluate(`${tile(2)}.disabled`)); await close()
    qualification = 'available'; await open(); await selectDaily()
    assert.equal(await evaluate('document.querySelector(".sc-submit").disabled'), false)
    assert.ok(await evaluate('document.querySelector(".sc-tier-note").textContent.includes("粉丝团用户每天可发送一次")'))
    qualification = 'used'; await click('.sc-submit')
    await waitFor(`document.querySelector(".revenue-modal [role=alert]")?.textContent.includes("今日次数已用完") && ${tile(2)}.disabled`)
    assert.equal(postCount, 0); await close()
    qualification = 'available'; await open(); await selectDaily(); await click('.sc-submit')
    await waitFor('document.querySelector("[data-payment=true]")')
    assert.ok(await evaluate('document.querySelector(".revenue-summary").textContent.includes("本月已支出¥0（账本）")'), 'the confirmation shows the ledger month')
    qualification = 'used'; await click('[data-payment=true]')
    await waitFor('document.querySelector(".receipt-failed .sc-eligibility.eligibility-unavailable")')
    assert.equal(postCount, 0); await close()
    qualification = 'available'; await open(); await selectDaily(); await click('.sc-submit')
    await waitFor('document.querySelector("[data-payment=true]")'); await click('[data-payment=true]')
    await waitFor('document.querySelector(".receipt-accepted .sc-eligibility.eligibility-unavailable")')
    assert.equal(postCount, 1)
    readError = true; await click('[aria-label="刷新 SC 资格"]')
    await waitFor('document.querySelector(".receipt-accepted .revenue-warning")?.textContent.includes("资格查询失败")')
    assert.equal(postCount, 1)
    readError = false; qualification = 'available'; await click('[aria-label="刷新 SC 资格"]')
    await waitFor('document.querySelector(".receipt-accepted .sc-eligibility.eligibility-available")')
    assert.equal(postCount, 1); await close()
    await open(); await screenshot('sc-eligibility-available')
    win.setSize(720, 480); await screenshot('sc-eligibility-minimum')
    assert.ok(await evaluate('(()=>{const r=document.querySelector(".revenue-modal").getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()'))
    await close(); win.setSize(1050, 820)
    for (let i = 0; i < 3 && await evaluate('document.documentElement.dataset.theme') !== 'dark'; i++) { await click('.theme-toggle'); await delay(50) }
    await open(); await click('.sc-tier[data-tier-id="30"]'); await fill('.revenue-modal textarea', '深色主题预览', 'HTMLTextAreaElement')
    await screenshot('sc-eligibility-dark'); await close()
    // Switch to light explicitly (the host's system preference can differ).
    for (let i = 0; i < 3 && await evaluate('document.documentElement.dataset.theme') !== 'light'; i++) { await click('.theme-toggle'); await delay(50) }
    qualification = 'used'; await open(); await screenshot('sc-eligibility-light'); await close()

    // Reservations: set up in the SC panel (amount typed), watched in the background, last-chance countdown.
    room.liveStatus = 0
    async function reserve() {
      await open(); await click('.sc-tier[data-tier-id="30"]'); await fill('.revenue-modal textarea', '预约测试', 'HTMLTextAreaElement')
      await click('.sc-reserve'); await waitFor('document.querySelector(".sc-reserve-setup")')
      assert.equal(await evaluate('document.querySelector(".sc-trigger-tabs [aria-pressed=true]").textContent'), '开播时')
      assert.ok(await evaluate('[...document.querySelectorAll(".sc-trigger-tabs button")].some(b => b.textContent === "改标题时")'), 'SC can wait for a title change too')
      await fill('[aria-label="开播后延迟（秒）"]', '0')
      assert.ok(await evaluate('document.querySelector(".sc-reserve-setup .primary").disabled'), 'the amount must be typed')
      await fill('[aria-label="输入金额以确认预约"]', '3')
      assert.ok(await evaluate('document.querySelector(".sc-reserve-setup .primary").disabled'), 'a wrong amount is rejected')
      await fill('[aria-label="输入金额以确认预约"]', '30')
      await waitFor('!document.querySelector(".sc-reserve-setup .primary").disabled')
    }
    const ordersBefore = postCount
    await reserve(); await screenshot('sc-reservation-setup')
    await click('.sc-reserve-setup .primary')
    await waitFor('!document.querySelector(".revenue-modal") && document.querySelector(".reserve-chip")?.textContent.includes("预约 1")')
    assert.ok(watchStatus, 'a background connection watches the room')
    watchStatus({ roomId: room.roomId, state: 'connected' })
    await click('.reserve-chip'); await waitFor('document.querySelector(".reserve-popover")?.textContent.includes("实时连接已连上")')
    await screenshot('sc-reservation-list'); await click('.reserve-chip')
    // A live push is rechecked, then counts down; cancelling there never pays.
    room.liveStatus = 1; watchStatus({ roomId: room.roomId, state: 'connected', liveStatus: 1 })
    await waitFor('document.querySelector(".reserve-banner")?.textContent.includes("秒后")')
    await screenshot('sc-reservation-countdown')
    await click('.reserve-banner .payment-danger')
    await waitFor('!document.querySelector(".reserve-banner") && document.querySelector(".reserve-chip")?.textContent.includes("预约 0")')
    await delay(300); assert.equal(postCount, ordersBefore, 'a cancelled countdown never pays')
    // A second reservation runs to the end (timers 20× faster) and pays exactly once.
    room.liveStatus = 0; timeScale = 0.05
    await reserve(); await click('.sc-reserve-setup .primary')
    await waitFor('document.querySelector(".reserve-chip")?.textContent.includes("预约 1")')
    room.liveStatus = 1; watchStatus({ roomId: room.roomId, state: 'connected', liveStatus: 1 })
    await waitFor('[...document.querySelectorAll(".toast")].some(t => t.textContent.includes("预约 SC（"))')
    assert.equal(postCount, ordersBefore + 1)
    await click('.reserve-chip'); await waitFor('document.querySelector(".reserve-popover .phase-sent")')
    await screenshot('sc-reservation-sent')
    await delay(1500); assert.equal(postCount, ordersBefore + 1, 'never retried')
    await click('.reserve-chip')

    // Ledger: both real orders were recorded (manual ¥2, reserved ¥30); the rejected attempts were not.
    await click('[aria-label="打开消费账本"]'); await waitFor('document.querySelectorAll(".ledger-row").length === 2')
    const rows = await evaluate('[...document.querySelectorAll(".ledger-row")].map(r => r.textContent)')
    assert.ok(rows[0].includes('¥30') && rows[0].includes('预约') && rows[0].includes('已发送'), rows[0])
    assert.ok(rows[1].includes('¥2') && !rows[1].includes('预约'), rows[1])
    assert.ok(await evaluate('[...document.querySelectorAll(".ledger-card")].some(c => c.textContent.startsWith("本月") && c.textContent.includes("¥32") && c.textContent.includes("2 笔"))'))
    await click('.ledger-row .ledger-row-main'); await waitFor('document.querySelector(".ledger-detail")?.textContent.includes("simulated-order")')
    assert.ok(await evaluate('document.querySelector(".ledger-detail .sc-preview").textContent.includes("预约测试")'))
    await fill('[aria-label="按类型筛选"]', 'gold', 'HTMLSelectElement')
    await waitFor('document.querySelector(".ledger-empty")?.textContent.includes("没有符合")')
    await click('.ledger-reset'); await waitFor('document.querySelectorAll(".ledger-row").length === 2')
    await fill('[aria-label="月度提醒线（元）"]', '40'); await click('.ledger-reminder-form button[type=submit]')
    await waitFor('document.querySelector("[aria-label=\\"月度提醒线（元）\\"]").value === "40" && [...document.querySelectorAll(".toast")].some(t => t.textContent.includes("提醒线 ¥40"))')
    await screenshot('ledger-panel')
    await click('.ledger-actions button'); await waitFor('[...document.querySelectorAll(".toast")].some(t => t.textContent.includes("已导出 2 条"))')
    const csv = require('node:fs').readFileSync(exported, 'utf8')
    assert.ok(csv.startsWith('﻿') && csv.includes('预约 SC') && csv.includes('simulated-order') && csv.split('\r\n').length === 4, csv)
    // Reminder: ¥32 spent + ¥30 reaches ¥40, so the confirmation page warns without blocking.
    const ordersBeforeReminder = postCount
    await open(); await click('.sc-tier[data-tier-id="30"]'); await fill('.revenue-modal textarea', '提醒线检查', 'HTMLTextAreaElement')
    await click('.sc-submit'); await waitFor('document.querySelector(".ledger-reminder")')
    assert.ok(await evaluate('document.querySelector(".ledger-reminder").textContent.includes("¥62") && !document.querySelector("[data-payment=true]").disabled'))
    await close(); assert.equal(postCount, ordersBeforeReminder)

    // Reserved danmaku on a title change (the room is live, so the form starts on "改标题时"); keywords filter changes.
    room.title = '日常杂谈'
    await click('[aria-label="预约弹幕"]'); await waitFor('document.querySelector(".danmaku-reserve")')
    assert.equal(await evaluate('document.querySelector(".danmaku-reserve .sc-trigger-tabs [aria-pressed=true]").textContent'), '改标题时')
    await fill('[aria-label="预约弹幕内容"]', '标题变了', 'HTMLTextAreaElement')
    await fill('[aria-label="新标题包含"]', '开播，测试')
    await fill('[aria-label="检测到后延迟（秒）"]', '0')
    await waitFor('!document.querySelector(".danmaku-reserve .primary").disabled')
    await screenshot('danmaku-reservation-setup')
    await click('.danmaku-reserve .primary')
    await waitFor('!document.querySelector(".danmaku-reserve") && document.querySelector("[aria-label=预约弹幕]").textContent.includes("预约 1")')
    watchStatus({ roomId: room.roomId, state: 'connected', title: '杂谈第二弹' })
    await delay(300); assert.deepEqual(sentDanmaku, [], 'a change without a keyword does not send')
    room.title = '今晚开播测试'
    watchStatus({ roomId: room.roomId, state: 'connected', title: '今晚开播测试' })
    await waitFor('[...document.querySelectorAll(".toast")].some(t => t.textContent.includes("预约弹幕（") && t.textContent.includes("弹幕已发送"))')
    assert.deepEqual(sentDanmaku, ['标题变了'])
    await click('.reserve-chip'); await waitFor('document.querySelector(".reserve-popover .action-danmaku.phase-sent")')
    // The list opens above floating panels (the ledger panel is still open here).
    assert.ok(await evaluate(`(()=>{const p=document.querySelector('.reserve-popover').getBoundingClientRect();const top=document.elementFromPoint(p.left+p.width/2,p.top+40);return !!top?.closest('.reserve-popover')})()`), 'popover above floating panels')
    await screenshot('reservation-list-mixed'); await click('.reserve-chip')
    assert.equal(postCount, ordersBeforeReminder, 'a danmaku reservation never pays')
    assert.deepEqual(errors, [])
    const report = { usedDisabled: true, regularTierUsable: true, fanReasonPreserved: true, unknownBlocked: true,
      prepareRechecks: true, confirmRechecks: true, postRefresh: true, refreshFailurePreservesPayment: true,
      serverRestoredEligibility: true, minimumWindow: true, reservationCountdownCancel: true, reservationPaidOnce: true, ledgerRecorded: true, ledgerExport: true, ledgerReminder: true, danmakuOnTitle: true, simulatedOrders: postCount, tierReads, errors, externalNetworkBlocked: true }
    writeFileSync(join(results, 'sc-eligibility-ui.json'), JSON.stringify(report, null, 2)); console.log('PASS:', JSON.stringify(report))
    clearTimeout(timeout); win.destroy(); await server.close(); app.exit(0)
  } catch (error) {
    console.error(error); clearTimeout(timeout)
    if (win && !win.isDestroyed()) { await screenshot('sc-eligibility-failure').catch(() => {}); win.destroy() }
    if (server) await server.close(); app.exit(1)
  }
})
