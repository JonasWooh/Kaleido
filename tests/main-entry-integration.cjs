// Exercise production wiring with a fresh profile, a real renderer and no desktop or Bilibili access.
const { app, globalShortcut, BaseWindow, BrowserWindow, dialog, ipcMain, Notification, safeStorage, session } = require('electron')
const { mkdirSync, writeFileSync, readFileSync, existsSync } = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { page, until } = require('./support/ui.cjs')
const dir = join(process.env.KALEIDO_TEST_DIR, 'main-entry')
mkdirSync(dir)
app.setAppPath(join(__dirname, '..'))
app.setPath('userData', dir)
app.setPath('sessionData', dir)
app.disableHardwareAcceleration()
process.env.ELECTRON_RENDERER_URL = process.env.KALEIDO_SMOKE_URL
process.env.NODE_ENV = 'development'
// No test accelerator is registered with the desktop.
const keys = new Map()
globalShortcut.register = (key, callback) => {
  if (keys.has(key) || key === 'Control+Alt+K') return false
  keys.set(key, callback)
  return true
}
globalShortcut.unregister = key => keys.delete(key)
writeFileSync(join(dir, 'settings.json'), JSON.stringify({ muteShortcut: 'Control+Alt+K', saveIntervalSeconds: 17, playbackMode: 'multi-mix', playbackLimit: 6 }))
// A move to another folder asked for in the last run: the start copies the records there off the main thread while the
// window comes up (storage.ts `stageRecords`), and nothing opens the database before they are in place.
const recordsDir = join(process.env.KALEIDO_TEST_DIR, 'main-entry-records')
{
  const { ArchiveStore } = require(join(__dirname, '../test-results/integration/main/archive.js'))
  const seeded = new ArchiveStore(join(dir, 'history.sqlite'))
  seeded.append([{ roomId: 999, events: [{ kind: 'system', roomId: 999, id: 'moved', ts: Date.now() - 60_000, text: '迁移前的记录' }] }])
  seeded.remember(999, '迁移前的房间')
  seeded.close()
  writeFileSync(join(dir, 'records-location.json'), JSON.stringify({ directory: recordsDir }))
}
writeFileSync(join(dir, 'dynamics.json'), JSON.stringify({ version: 2, account: 99, uids: { 456: 789 }, baseline: '123', readMark: '100',
  followed: { 789: { value: true, at: Date.now() } }, items: [{ id: '123', uid: 789, kind: 'word', name: '测试', publishedAt: Date.now(),
    text: 'previous-account-item', images: [], url: 'https://t.bilibili.com/123' }] }))
// Reveal intent is allowed; no native window may appear or take focus.
for (const Window of [BaseWindow, BrowserWindow]) {
  Window.prototype.show = () => {}
  Window.prototype.showInactive = function () { assert.equal(this.getTitle(), '置顶弹幕') }
  for (const name of ['focus', 'minimize', 'restore', 'setFullScreen']) {
    Window.prototype[name] = () => { throw Error(`Unexpected desktop operation: ${name}`) }
  }
}
const progress = [], setProgressBar = BaseWindow.prototype.setProgressBar
const alerts = []
Notification.isSupported = () => true
Notification.prototype.show = function () { alerts.push(this) }
BaseWindow.prototype.setProgressBar = function (value, ...rest) { progress.push(value); return setProgressBar.call(this, value, ...rest) }
dialog.showSaveDialog = async () => ({ canceled: true })
dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
dialog.showErrorBox = (_title, message) => { throw Error(message) }
const fixtureRoomId = 456, sockets = []
let fixtureLive = 0, fixtureTitle = '收包集成测试'
let offline = false, pins = [], lookups = 0
const joins = []
let signedIn = false, orders = 0, finishOrder, spiReads = 0
safeStorage.isAsyncEncryptionAvailable = async () => false
global.fetch = async input => {
  const path = new URL(input).pathname
  // Mac looks up its own tags. A Windows release must not satisfy this notification check.
  if (process.platform === 'darwin') {
    if (path === '/repos/JonasWooh/Kaleido/git/matching-refs/tags/mac-v') return Response.json([{ ref: 'refs/tags/mac-v99.0.0' }])
    if (path === '/repos/JonasWooh/Kaleido/releases/tags/mac-v99.0.0') return Response.json({ tag_name: 'mac-v99.0.0' })
  } else if (path === '/repos/JonasWooh/Kaleido/releases/latest') return Response.json({ tag_name: 'v99.0.0' })
  if (path.endsWith('/getInfoByRoom') || path.endsWith('/room_init')) {
    lookups++
    if (offline) throw new TypeError('fixture offline')
  }
  // The device id cannot be read at first: the room still opens, and its connection reads it again.
  if (path === '/x/frontend/finger/spi' && spiReads++ === 0) throw new TypeError('fetch failed')
  if (path === '/x/passport-login/web/qrcode/generate') return Response.json({ code: 0, data: { url: 'https://fixture.invalid', qrcode_key: 'fixture' } })
  if (path === '/x/passport-login/web/qrcode/poll') {
    signedIn = true
    return Response.json({ code: 0, data: { code: 0, url: 'https://fixture.invalid/?SESSDATA=mock&bili_jct=mock' } })
  }
  if (path === '/xlive/revenue/v1/order/createOrder') {
    orders++
    await new Promise(resolve => { finishOrder = resolve })
    return Response.json({ code: 0, data: { status: 5, order_id: 'fixture-order' } })
  }
  const data = {
    '/x/frontend/finger/spi': { b_3: 'fixture-buvid' },
    '/x/web-interface/nav': { isLogin: signedIn, mid: 123, uname: '本地测试', wbi_img: { img_url: 'https://fixture.invalid/' + 'a'.repeat(32), sub_url: 'https://fixture.invalid/' + 'b'.repeat(32) } },
    '/xlive/revenue/v1/wallet/myWallet': { gold: 100000 },
    '/av/v1/SuperChat/config': { rate: 1000, price_configs: [{ id: 30, price: 30, limit: 40, second: 60 }] },
    '/xlive/web-room/v1/index/getInfoByRoom': {
      room_info: { room_id: fixtureRoomId, short_id: 0, uid: 789, live_status: fixtureLive, title: fixtureTitle },
      anchor_info: { base_info: { uname: '测试主播' } },
      super_chat_info: { message_list: pins },
    },
    '/xlive/web-room/v1/index/getDanmuInfo': { token: 'fixture-token', host_list: [{ host: 'fixture.invalid', wss_port: 443 }] },
    '/xlive/lottery-interface/v1/lottery/getLotteryInfoWeb': {},
  }
  if (!Object.hasOwn(data, path)) throw Error('Network disabled in main-entry smoke')
  return Response.json({ code: 0, data: data[path] })
}
global.WebSocket = class extends EventTarget {
  readyState = 1
  constructor(address) {
    super()
    assert.equal(address, 'wss://fixture.invalid:443/sub')
    sockets.push(this)
    queueMicrotask(() => this.dispatchEvent(new Event('open')))
  }
  send(packet) {
    if (Buffer.from(packet).readUInt32BE(8) === 7) this.receive({ code: 0 }, 8)
  }
  close() { this.dispatchEvent(new Event('close')) }
  receive(message, operation = 5) {
    const body = Buffer.from(JSON.stringify(message)), header = Buffer.alloc(16)
    header.writeUInt32BE(header.length + body.length)
    header.writeUInt16BE(header.length, 4)
    header.writeUInt32BE(operation, 8)
    this.dispatchEvent(new MessageEvent('message', { data: Buffer.concat([header, body]) }))
  }
}
const channels = new Map(), settingsUpdates = [], register = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (channel, listener) => {
  assert(!channels.has(channel), `Duplicate handler: ${channel}`)
  channels.set(channel, listener)
  register(channel, (event, ...args) => {
    if (channel === 'settings:update') settingsUpdates.push(args[0])
    if (channel === 'room:join') return listener(event, ...args).then(answer => { joins.push(structuredClone(answer)); return answer })
    return listener(event, ...args)
  })
}
let completed = false
const fail = error => { console.error(error); app.exit(1) }
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
const timeout = setTimeout(() => fail(Error('Main-entry smoke timeout')), 20_000)
// All new main modules are reached through this bundle, including the startup and shutdown lifecycle.
require(join(__dirname, '../test-results/integration/main/index.js'))
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
    (request, done) => done({ cancel: !request.url.startsWith(process.env.ELECTRON_RENDERER_URL) }))
  await until(() => BaseWindow.getAllWindows().some(win => win.webContents), 'main window created')
  const win = BaseWindow.getAllWindows().find(win => win.webContents), ui = page(win.webContents)
  await ui.wait('document.querySelector(".join-form")')
  // A fresh profile is logged out, so the real entry shows the whole guide including the login safety statement.
  await ui.wait('document.querySelector(".tour-card h2")?.textContent==="打开直播间"')
  assert.equal(await ui.evaluate('document.querySelector(".tour-progress").textContent'), '第 1 / 4 步')
  await ui.click('.tour')
  await ui.wait('document.querySelector(".tour-card p")?.textContent.includes("发现")')
  await ui.click('.tour')
  await ui.wait('document.querySelector(".tour-card h2")?.textContent==="扫码登录"')
  assert.match(await ui.evaluate('document.querySelector(".tour-card p").textContent'), /B 站官方扫码登录.*不上传给开发者/)
  await ui.click('.tour')
  await ui.wait('document.querySelector(".tour-card h2")?.textContent==="设置"')
  await ui.button('.tour-card', '完成'); await ui.wait('!document.querySelector(".tour")')
  assert.equal((await ui.evaluate('window.api.settings.get()')).saveIntervalSeconds, 17)
  assert.equal((await ui.evaluate('window.api.settings.get()')).blockLotteryDanmaku, true)
  await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=filters]')
  const lotteryToggle = 'document.querySelector("#lottery-filter-hint").previousElementSibling.querySelector("input")'
  await ui.wait(lotteryToggle + '.checked')
  await ui.evaluate(lotteryToggle + '.click()')
  await ui.button('.settings-modal', '保存'); await ui.wait('!document.querySelector(".settings-modal")')
  assert.deepEqual(settingsUpdates.at(-1), { blockLotteryDanmaku: false })
  assert.equal((await ui.evaluate('window.api.settings.get()')).blockLotteryDanmaku, false)

  assert.equal((await ui.evaluate('window.api.settings.get()')).muteShortcutUnavailable, true)
  await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=shortcuts]')
  await ui.wait('document.querySelector(".settings-body .error")?.textContent.includes("保存重试")')
  const chooseKey = key => ui.fill('[aria-label=静音按键]', key, 'HTMLSelectElement')
  await chooseKey('M')
  await ui.button('.settings-modal', '保存'); await ui.wait('!document.querySelector(".settings-modal")')
  assert.deepEqual(settingsUpdates.at(-1), { muteShortcut: 'Control+Alt+M' })
  assert.equal(keys.has('Control+Alt+M'), true)
  keys.get('Control+Alt+M')()
  await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=shortcuts]')
  await chooseKey('K')
  await ui.button('.settings-modal', '保存')
  await ui.wait('document.querySelector(".settings-save-error")?.textContent.includes("不可用")')
  assert.equal((await ui.evaluate('window.api.settings.get()')).muteShortcut, 'Control+Alt+M')
  assert.equal(keys.has('Control+Alt+M'), true)
  await ui.button('.settings-modal', '取消'); await ui.wait('!document.querySelector(".settings-modal")')

  // Use the production IPC and notification object without ever showing a desktop alert.
  const release = await ui.evaluate('window.api.appWindow.checkUpdate("https://github.com/JonasWooh/Kaleido")')
  assert.equal(release.latest, '99.0.0')
  await ui.evaluate('window.api.appWindow.notifyUpdate("99.0.1")')
  assert.equal(alerts.length, 0, 'only the release returned by the checker can be announced')
  await ui.evaluate('window.api.appWindow.notifyUpdate("99.0.0")')
  await ui.evaluate('window.api.appWindow.notifyUpdate("99.0.0")')
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0].silent, true)
  assert.match(alerts[0].title, /99\.0\.0/)
  assert(alerts[0].body.includes(release.current))
  const focus = win.focus
  win.focus = () => {}
  try { alerts[0].emit('click') } finally { win.focus = focus }
  await ui.wait('document.querySelector(".about-update")?.textContent.includes("99.0.0")')
  await ui.button('.settings-modal', '取消'); await ui.wait('!document.querySelector(".settings-modal")')
  const playback = await ui.evaluate('window.api.player.playbackState()')
  assert.equal(playback.mode, 'multi-mix'); assert.equal(playback.limit, 6)
  const timer = (await ui.evaluate('window.api.player.sleep({minutes:15,action:"stop",fade:false},null)')).sleep
  assert.equal(timer.minutes, 15)
  assert.match(await ui.evaluate('window.api.player.sleep(null,null).catch(error => error.message)'), /定时已变化/)
  assert.equal((await ui.evaluate('window.api.player.playbackState()')).sleep.id, timer.id)
  assert.equal((await ui.evaluate('window.api.player.sleep(null,'+timer.id+')')).sleep, undefined)
  await ui.evaluate('window.api.player.setMode("single")')
  await ui.evaluate('window.api.player.setLimit(4)')
  assert.equal((await ui.evaluate('window.api.settings.get()')).playbackLimit, 4)
  await ui.evaluate('window.api.settings.update({saveDanmaku:false,saveIntervalSeconds:19})')
  assert.equal((await ui.evaluate('window.api.settings.get()')).saveDanmaku, false)
  // The records moved at this start: read from the chosen folder, none left behind, no stand-in database.
  assert.deepEqual((await ui.evaluate('window.api.history.rooms()')).map(room => [room.roomId, room.name]), [[999, '迁移前的房间']])
  assert.deepEqual(await ui.evaluate('window.api.history.page(999,{before:Number.MAX_SAFE_INTEGER}).then(page=>page.events.map(event=>event.text))'), ['迁移前的记录'])
  assert(existsSync(join(recordsDir, 'history.sqlite')) && !existsSync(join(dir, 'history.sqlite')) && !existsSync(join(dir, 'history-offline.sqlite')))
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'records-location.json'), 'utf8')), { directory: recordsDir, applied: recordsDir })
  // The taskbar bar shown while copying (only if the window came up before the copy ended) is cleared once it is done.
  assert(!progress.includes(2) || progress.at(-1) === -1, JSON.stringify(progress))
  // 录像 through the real handlers and preload: recordings go under the system's videos folder unless another is
  // chosen, and the automatic list is kept in a file of its own.
  const recorder = await ui.evaluate('window.api.recorder.get()')
  assert.equal(recorder.folder, join(app.getPath('videos'), 'Kaleido'))
  assert.deepEqual([recorder.recordings, recorder.settings.autoRooms, recorder.settings.folder], [[], [], undefined])
  assert.deepEqual((await ui.evaluate('window.api.recorder.auto(456, true)')).settings.autoRooms, [456])
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'recorder.json'), 'utf8')).autoRooms, [456])
  assert.deepEqual((await ui.evaluate('window.api.recorder.auto(456, false)')).settings.autoRooms, [])
  assert.equal(await ui.evaluate('window.api.recorder.chooseFolder()'), null, 'a cancelled folder dialog changes nothing')
  await ui.evaluate('window.api.history.clear(456)')
  await ui.evaluate('window.api.settings.update({saveDanmaku:true,blockLotteryDanmaku:true})')
  await ui.fill('.join-form input', String(fixtureRoomId))
  await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
  await ui.wait('document.querySelector(".room-column")')
  await until(() => sockets.length === 1, 'the production room WebSocket was opened')
  assert.equal(spiReads, 2, 'a failed device id read does not stop the room from opening and is retried by the connection')
  await ui.evaluate('window.api.overlay.open(456)')
  const findOverlay = () => BaseWindow.getAllWindows().find(view => view !== win && view.getTitle() === '置顶弹幕')
  await until(findOverlay, 'the overlay window opened')
  const overlayUi = page(findOverlay().webContents)
  await overlayUi.wait('document.querySelector(".overlay")')
  const danmu = (text, dm_v2) => ({
    cmd: 'DANMU_MSG', dm_v2, info: [[0, 1, 25, 16777215, Date.now(), 0, 0, 0, 0, 0], text, [1, '观众']],
  })
  await ui.evaluate('window.api.live.watch([{roomId:456,name:"测试主播"}])')
  assert.deepEqual(await ui.evaluate('window.api.live.recent(99)'), [], 'existing dynamics are not reminders from this run')
  const cached = await ui.evaluate('window.api.dynamics.state()')
  assert.equal(cached.authors[0].uid, 789)
  assert.equal(cached.authors[0].followed, undefined)
  assert.deepEqual([cached.unread, cached.items, cached.readMark], [0, [], undefined])
  await ui.evaluate('window.api.live.watch([])')
  const socket = sockets[0]
  socket.receive(danmu('过滤用天选口令', 'WAE='))
  socket.receive(danmu('仍应出现的普通弹幕'))
  socket.receive({ cmd: 'ANCHOR_LOT_START', data: { id: 8, time: 60, award_name: '测试奖品' } })
  await ui.wait('document.querySelector(".ev-danmaku")?.textContent.includes("仍应出现的普通弹幕") && document.querySelector(".lottery-badge.kind-anchor")')
  await overlayUi.wait('document.querySelector(".kind-danmaku")?.textContent.includes("仍应出现的普通弹幕")')
  assert.equal(await ui.evaluate('document.querySelectorAll(".ev-danmaku").length'), 1)
  assert.equal(await overlayUi.evaluate('document.querySelectorAll(".kind-danmaku").length'), 1)
  const history = () => ui.evaluate('window.api.history.page(456,{before:Number.MAX_SAFE_INTEGER}).then(page=>page.events.map(event=>event.text))')
  assert.deepEqual(await history(), ['仍应出现的普通弹幕'])
  await ui.evaluate('window.api.settings.update({blockLotteryDanmaku:false})')
  socket.receive(danmu('关闭后收到的口令', 'WAE='))
  await ui.wait('[...document.querySelectorAll(".ev-danmaku")].some(row=>row.textContent.includes("关闭后收到的口令"))')
  await overlayUi.wait('[...document.querySelectorAll(".kind-danmaku")].some(row=>row.textContent.includes("关闭后收到的口令"))')
  assert.deepEqual(await history(), ['仍应出现的普通弹幕', '关闭后收到的口令'])
  assert.equal(sockets.length, 1)
  assert.equal(await overlayUi.evaluate('["ledger","payments","scReservations","revenue"].some(key=>key in window.api)'), false)
  // The overlay gets only what it uses, and the main process answers it only those channels: nothing that speaks for
  // the user, deletes or changes what is kept, whatever the page asks.
  assert.deepEqual(await overlayUi.evaluate('Object.keys(window.api).filter(key=>typeof window.api[key]==="object").sort()'), ['appWindow', 'auth', 'clipboard', 'lottery', 'overlay', 'player', 'popout', 'recorder', 'rooms'])
  // Besides those groups, the one value every page is handed: the platform's name, by which it names its keys.
  assert.deepEqual(await overlayUi.evaluate('Object.entries(window.api).filter(([,value])=>typeof value!=="object")'), [['platform', process.platform]])
  assert.deepEqual(await overlayUi.evaluate('[Object.keys(window.api.rooms), Object.keys(window.api.appWindow).sort(), Object.keys(window.api.clipboard)]'),
    [['onEvents'], ['info', 'onVisibility', 'openRoomPage'], ['copy']])
  const overlayContents = findOverlay().webContents
  const ask = (contents, channel, ...args) => channels.get(channel)({ sender: contents, senderFrame: contents.mainFrame }, ...args)
  for (const [channel, ...args] of [['history:clear', 456], ['room:send-danmaku', 456, '不应发出'], ['auto-send:start', {}], ['settings:update', { saveDanmaku: false }],
    ['app:relaunch'], ['clipboard:read'], ['storage:choose-records'], ['preferences:import'], ['room:leave', 456]]) {
    assert.deepEqual(await ask(overlayContents, channel, ...args), { ok: false, error: '此操作只能在主窗口进行' }, channel)
  }
  assert.equal((await ask(overlayContents, 'overlay:state')).ok, true)
  assert.equal((await ask(win.webContents, 'overlay:state')).ok, true)
  assert.equal((await ask(overlayContents, 'player:diagnostics', 456)).ok, true, 'a handler that reads the event passes the same check')
  assert.deepEqual(await ask(overlayContents, 'player:claim', 'x', 456), { ok: false, error: '此操作只能在主窗口进行' })
  assert.equal((await ui.evaluate('window.api.settings.get()')).saveDanmaku, true, 'the refused update changed nothing')
  // The refused leave closed nothing: the gifts below still reach the room's tally.
  await ui.evaluate('window.api.overlay.close()')
  // HTTP repairs a missed start. The later socket confirmation must not reset the new tally a second time.
  const gift = tid => socket.receive({ cmd: 'SEND_GIFT', data: { tid, uid: 1, uname: '甲', num: 1, giftName: '花', coin_type: 'gold', total_coin: 1000 } })
  const gold = () => ui.evaluate('window.api.community.sessionRank(456).then(result=>result.totalGold)')
  gift('old')
  await until(async () => await gold() === 1000, 'old session gift')
  fixtureLive = 1; fixtureTitle = ''
  await ui.evaluate('window.api.community.room("456",true)')
  await ui.wait('document.querySelector(".room-sub").title===""')
  assert.equal(await gold(), 0)
  gift('new')
  await until(async () => await gold() === 1000, 'new session gift')
  socket.receive({ cmd: 'LIVE' })
  gift('third')
  await until(async () => await gold() === 2000, 'duplicate start keeps new gifts')
  fixtureLive = 0; fixtureTitle = '收包集成测试'
  await ui.evaluate('window.api.community.room("456",true)')
  const backup = { format: 'kaleido-preferences', version: 1, exportedAt: new Date().toISOString(), appVersion: 'test', groups: { favorites: [] } }
  await ui.evaluate(`window.api.preferences.backup(${JSON.stringify(backup)})`)
  assert.deepEqual((await ui.evaluate('window.api.preferences.readBackup()')).groups.favorites, [])
  assert.equal(await ui.evaluate(`window.api.preferences.exportFile(${JSON.stringify(backup)})`), null)
  assert.equal(await ui.evaluate('window.api.preferences.importFile()'), null)
  assert.equal(await ui.evaluate('"onChanged" in window.api.ledger'), false)
  await ui.evaluate('window.ledgerUpdates=[];window.api.ledger.onUpdate(update=>window.ledgerUpdates.push(update));void 0')
  await ui.evaluate('window.api.ledger.preferences({monthlyReminderGold:12000})')
  await ui.wait('window.ledgerUpdates.length===1')
  assert.equal((await ui.evaluate('window.api.ledger.get()')).preferences.monthlyReminderGold, 12000)
  assert.equal(await ui.evaluate('window.ledgerUpdates[0].preferences.monthlyReminderGold'), 12000)
  const signedOut = await ui.evaluate('window.api.ledger.get()')
  assert.equal(signedOut.uid, 0)
  assert.deepEqual(signedOut.entries, [])
  for (const call of ['clear()', 'clear(123)', 'exportCsv({ uid: 123 })']) {
    assert.equal(await ui.evaluate(`window.api.ledger.${call}.then(() => false, () => true)`), true, `signed out: ${call} must fail`)
  }
  assert.equal(await ui.evaluate('window.ledgerUpdates.length'), 1, 'a refused clear sends no update')
  // A reload without a network can still reclaim a column and page back to the messages saved before the reload.
  assert.equal(joins.length, 1)
  assert(lookups > 0, 'a cold join reads the room')
  offline = true
  await new Promise(resolve => { win.webContents.once('did-finish-load', resolve); win.webContents.reload() })
  await ui.wait('document.querySelector(".account > button.primary")')
  await until(() => joins.length === 2, 'reloaded room answered')
  assert.equal(joins[1].ok, true, 'an offline reload must reclaim the open room without a successful HTTP lookup')
  assert.equal(joins[1].data.connectionState, 'connected')
  assert(joins[1].data.historyBefore > joins[0].data.historyBefore, 'the restored boundary includes this run')
  await ui.wait('document.querySelector(".room-sub")?.title==="收包集成测试" && document.querySelector(".history-more button")')
  await ui.click('.history-more button')
  await ui.wait('[...document.querySelectorAll(".ev-danmaku")].some(row=>row.textContent.includes("关闭后收到的口令"))')
  const sc = { id: 77, uid: 1, price: 30, message: '重载后收到', time: 120, user_info: { uname: '甲' } }
  socket.receive({ cmd: 'SUPER_CHAT_MESSAGE', data: sc })
  await ui.wait('document.querySelector(".sc-chip[data-sc-id=sc-77]")')
  fixtureLive = 1; fixtureTitle = '联网后更新'; pins = [sc, { ...sc, id: 78, message: '仅在置顶列表中' }]; offline = false
  await ui.evaluate('window.dispatchEvent(new Event("online"))')
  // Wait for the second pin too: the status push can arrive before the HTTP list has actually been merged.
  await ui.wait('document.querySelector(".room-sub")?.title==="联网后更新" && document.querySelector(".live-badge") && document.querySelector(".sc-chip[data-sc-id=sc-78]")')
  assert.equal(await ui.evaluate('document.querySelectorAll(".sc-chip[data-sc-id=sc-77]").length'), 1)
  assert.equal(joins.length, 2, 'going online refreshes the metadata without another join')
  assert.equal(sockets.length, 1, 'the same connection serves both pages')
  assert.equal(orders, 0)
  assert.deepEqual(await ui.evaluate('window.api.scReservations.list()'), [])
  assert.equal(await ui.evaluate('!!document.querySelector(".tour")'), false, 'the guide appears only once')
  assert.equal((await ui.evaluate('window.api.settings.get()')).saveIntervalSeconds, 19)
  assert.equal((await ui.evaluate('window.api.player.playbackState()')).mode, 'single')
  assert.equal((await ui.evaluate('window.api.ledger.get()')).preferences.monthlyReminderGold, 12000)
  // The real main process: what is on disk by kind, the HTTP cache limit, and clearing what can be fetched again.
  const storage = await ui.evaluate('window.api.appWindow.storage()')
  assert(storage.recordsCustom === true && storage.recordsFolder === recordsDir && !storage.recordsPending && !storage.recordsProblem && storage.otherBytes > 0 && storage.cacheBytes >= 0 && storage.recordsBytes >= 0, JSON.stringify(storage))
  assert.equal(await ui.evaluate('window.api.appWindow.storageProblem()'), undefined)
  assert.equal(require('electron').app.commandLine.getSwitchValue('disk-cache-size'), String(128 * 1024 * 1024))
  const cleared = await ui.evaluate('window.api.appWindow.clearCache()')
  assert(cleared.cacheBytes <= storage.cacheBytes && cleared.recordsBytes === storage.recordsBytes, JSON.stringify([storage, cleared]))
  // Only local fixtures. Hold the mock gateway after submission and exercise the production IPC and exit handlers.
  assert.equal((await ui.evaluate('window.api.auth.startQr().then(ticket=>window.api.auth.pollQr(ticket.key))')).state, 'success')
  await ui.evaluate('window.api.payments.set(123,true)')
  const prepare = () => ui.evaluate('window.api.revenue.prepare({source:"superchat",roomId:456,tierId:30,text:"本地测试"})')
  const old = await prepare()
  await ui.evaluate('window.api.payments.set(123,false).then(()=>window.api.payments.set(123,true))')
  assert.equal((await ui.evaluate(`window.api.revenue.confirm("${old.id}")`)).state, 'failed')
  assert.equal(orders, 0)
  const fresh = await prepare()
  const payment = ui.evaluate(`window.api.revenue.confirm("${fresh.id}")`)
  await until(() => orders === 1, 'one simulated payment submitted')
  assert.match(await ui.evaluate('window.api.auth.logout().then(()=>"unexpected",e=>e.message)'), /付款正在处理/)
  // Scanning in an account is refused the same way, at the moment it would switch; the account stays.
  assert.match(await ui.evaluate('window.api.auth.startQr().then(ticket=>window.api.auth.pollQr(ticket.key)).then(()=>"unexpected",e=>e.message)'), /付款正在处理/)
  assert.equal(await ui.evaluate('window.api.payments.get(123).then(()=>true)'), true)
  let prompt
  dialog.showMessageBox = async (_win, options) => { prompt = options.detail; return { response: 1 } }
  win.close()
  await until(() => !!prompt, 'native exit warning')
  assert.match(prompt, /已提交，无法撤回/)
  assert.doesNotMatch(prompt, /会被取消/)
  finishOrder()
  assert.equal((await payment).orderId, 'fixture-order')
  assert.equal(orders, 1)
  assert.equal((await ui.evaluate('window.api.ledger.get()')).entries[0].orderId, 'fixture-order')
  await ui.evaluate('window.api.payments.set(123,false)')
  completed = true
  win.close() // Uses the real close -> before-quit -> archive close -> ledger close path.
}).catch(fail)
app.on('quit', () => { if (completed) assert.equal(keys.has('Control+Alt+M'), false) })
app.on('will-quit', () => {
  clearTimeout(timeout)
  assert(completed, 'the app must not quit before all checks finish')
  const settings = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))
  assert.equal(settings.saveIntervalSeconds, 19)
  assert.equal(settings.muteShortcut, 'Control+Alt+M')
  assert.equal(settings.blockLotteryDanmaku, false)
  assert(existsSync(join(recordsDir, 'history.sqlite')) && !existsSync(join(dir, 'history.sqlite')))
  assert(existsSync(join(dir, 'ledger.sqlite')))
  assert(existsSync(join(dir, 'window-state.json')))
  console.log('PASS: actual main entry')
})
