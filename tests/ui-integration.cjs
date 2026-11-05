// Real React + preload + services; one hidden app, simulated Bilibili reads/writes.
const { ipcMain } = require('electron')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { page, until, trapErrors } = require('./support/ui.cjs')
module.exports = async ({ dir, built, url }) => {
  const load = name => require(join(built, `main/${name}.js`))
  const { AutoSendService } = load('auto-send'), { RiskPlannerService } = load('risk-planner')
  const { RevenueService } = load('bili/revenue'), { parseSuperChatConfig } = load('bili/revenue-api')
  const { LedgerService } = load('ledger'), { SqliteLedgerDb } = load('ledger-db')
  const { ScReservationService } = load('sc-reservations')
  const { OverlayService } = load('overlay'), { createOverlayWindow } = load('overlay-window')
  const { prepareStartup } = load('startup')
  const { createLayeredWindow } = load('layered-window')
  const room = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: '集成检查', liveStatus: 0, historyBefore: 1 }
  const channels = [], sends = [], shortcuts = new Map()
  const stickerSends = []
  const image = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="pink"/></svg>').toString('base64')
  const sticker = { id: 'room-sticker', name: '房间表情', image, kind: 'standalone', allowed: true, width: 60, height: 60 }
  const inline = { ...sticker, id: 'inline:[笑]', name: '笑', kind: 'inline', text: '[笑]' }
  const catalog = { roomId: 456, uid: 123, packs: Array.from({ length: 18 }, (_, i) => ({ id: 'pack-' + i, name: '表情包' + i, cover: image, recentIds: [],
    emoticons: [sticker, inline, { ...sticker, id: 'locked', name: '未解锁', allowed: false, unlockText: '需要舰长' }] })) }
  let win, picture, opened = false, qualification = 'unknown', postCount = 0, releasePost, postGate, releaseMount
  let dictionary = { enabled: true, words: [], disabled: [], allow: [], sources: [] }
  const send = (channel, value) => win.webContents.send(channel, value)
  const planner = new RiskPlannerService(join(built, 'main/risk-worker.js'))
  const scheduler = new AutoSendService({ planner, dictionary: () => dictionary, uid: () => 123, hasRoom: () => opened,
    room: () => room, config: async () => ({ canSend: true, maxLength: 20 }), availableIn: () => 0,
    send: async (_id, text, check) => { check(); sends.push(text); return {} },
    emoticons: async () => catalog, sendEmoticon: async (_id, id, check) => { check(); stickerSends.push(id); return {} },
    publish: state => send('auto-send:changed', state) })
  const ledger = new LedgerService({ db: new SqliteLedgerDb(join(dir, 'ui-ledger.sqlite')),
    publish: () => {}, publishUpdate: update => send('ledger:update', update), onError: error => { throw error } })
  const revenue = new RevenueService({ room: async () => room, wallet: async () => ({ gold: 100000 }),
    gifts: async () => ({ gifts: [], tabs: [] }), bag: async () => [],
    tiers: async () => parseSuperChatConfig({ rate: 1000, price_configs: [
      { id: 2, price: 2, limit: 40, second: 5, type_detail: qualification === 'unknown' ? {} : { can_buy: qualification === 'available', not_buy_desc: '今日已用' } },
      { id: 30, price: 30, limit: 40, second: 60 },
    ] }),
    post: async (_room, _path, form, beforePost) => {
      beforePost(); postCount++; assert.equal(form.pay_gold, 30000)
      await postGate
      return { code: 0, data: { status: 5, order_id: 'local-order' } }
    },
  }, async () => ({ uid: 123, csrf: 'fixture' }), Date.now, ledger)
  let watchStatus
  const reservations = new ScReservationService({ uid: () => 123, catalog: id => revenue.catalog(id, 'superchat', true),
    roomInfo: async () => room, watch: (_room, status) => { watchStatus = status; return () => {} },
    pay: () => assert.fail('cancelled reservation must not pay'), publish: list => send('sc-reservation:changed', list) })
  let assertPicture = () => {}
  const overlay = new OverlayService({ file: join(dir, 'ui-overlay.json'),
    displays: () => ({ workAreas: [{ x: 0, y: 0, width: 1920, height: 1080 }], primary: { x: 0, y: 0, width: 1920, height: 1080 } }),
    shortcuts: { register: (key, run) => { shortcuts.set(key, run); return true }, unregister: key => shortcuts.delete(key) },
    createWindow: bounds => {
      picture = createOverlayWindow(bounds, { offscreen: true, preload: join(built, 'preload/index.js'), load: view => { void view.loadURL(url + '#overlay') } })
      assertPicture = trapErrors(picture.webContents)
      return picture
    }, publish: state => send('overlay:changed', state) })
  const handle = (channel, fn) => {
    channels.push(channel)
    ipcMain.handle(channel, async (_event, ...args) => {
      try { return { ok: true, data: await fn(...args) } }
      catch (error) { return { ok: false, error: error.message } }
    })
  }
  for (const [channel, fn] of Object.entries({
    'auth:status': () => ({ loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } }),
    'settings:get': () => ({ saveDanmaku: true, saveIntervalSeconds: 30, liveMessageLimit: 5000 }),
    'settings:update': value => value,
    'room:emoticons': () => catalog,
    'live:watch': () => [], 'history:rooms': () => [], 'history:page': () => ({ events: [], before: 1, hasMore: false }),
    'player:playback-state': () => ({ mode: 'multi-single', limit: 3, rooms: [], revision: 0 }),
    'assets:get': () => ({ wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }),
    'display:update': value => overlay.setDisplay(value),
    'room:join': input => { opened = true; return { ...room, roomId: Number(input) } },
    'room:leave': id => { if (revenue.isPaying(id)) throw Error('付款正在处理'); opened = false; scheduler.leave(id); overlay.roomClosed(id) },
    'room:send-config': () => ({ canSend: true, maxLength: 20 }),
    'auto-send:state': id => scheduler.state(id), 'auto-send:start': value => scheduler.start(value),
    'auto-send:control': (id, action) => scheduler.control(id, action),
    'risk-dictionary:get': () => dictionary, 'risk-dictionary:preview': (text, limit, mode) => planner.preview(text, limit, dictionary, mode),
    'risk-dictionary:update': value => { dictionary = value; scheduler.dictionaryUpdated(); send('risk-dictionary:changed', value); return value },
    'revenue:catalog': (id, source, fresh) => revenue.catalog(id, source, fresh),
    'revenue:prepare': value => revenue.prepare(value), 'revenue:confirm': (id, amount) => revenue.confirm(id, amount), 'revenue:cancel': id => revenue.cancel(id),
    'ledger:get': () => ledger.snapshot(),
    'sc-reservation:list': () => reservations.list(), 'sc-reservation:create': value => reservations.create(value),
    'sc-reservation:cancel': id => reservations.cancel(id),
    'overlay:state': () => overlay.state(), 'overlay:open': id => overlay.open(id, room.anchorName),
    'overlay:close': () => overlay.close(), 'overlay:lock': locked => overlay.setLocked(locked),
  })) handle(channel, fn)
  try {
    await ledger.ready()
    win = createLayeredWindow({ show: false, width: 1050, height: 820, webPreferences: {
      preload: join(built, 'preload/index.js'), contextIsolation: true, sandbox: true, offscreen: true, backgroundThrottling: false,
    } })
    const assertUi = trapErrors(win.webContents), ui = page(win.webContents)
    win.webContents.on('did-navigate', () => scheduler.reset())
    // Hold the heavy entry: HTML and the main-window reveal must work without React or the icon bundle.
    let reveals = 0, mountRequested = false
    win.show = () => { reveals++ } // Record intent only; never touch the user's desktop.
    prepareStartup(win)
    const mountGate = new Promise(resolve => { releaseMount = resolve })
    const localOnly = (request, done) => done({ cancel: !request.url.startsWith(url) })
    win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => {
      if (new URL(request.url).pathname === '/src/mount.tsx') {
        mountRequested = true
        void mountGate.then(() => localOnly(request, done))
      } else localOnly(request, done)
    })
    await win.loadURL(url)
    await until(() => mountRequested, 'deferred React entry requested')
    await ui.wait('performance.getEntriesByName("startup-shell").length===1')
    assert.equal(reveals, 1)
    assert.equal(await ui.evaluate('!document.querySelector(".startup-shell").hidden && !document.querySelector(".join-form")'), true)
    assert.equal(await ui.evaluate('performance.getEntriesByType("resource").some(e=>/react-dom|icons\\.js/.test(e.name))'), false)
    releaseMount()
    win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, localOnly)
    await ui.wait('document.querySelector(".account-name")?.textContent==="测试账号"')
    assert.equal(await ui.evaluate('performance.getEntriesByName("startup-ready").length'), 1, 'StrictMode reports readiness once')
    assert.equal(await ui.evaluate('!!document.querySelector(".startup-shell")'), false)
    const iconResources = await ui.evaluate('performance.getEntriesByType("resource").filter(e=>/icons\\.js|lucide-react/.test(e.name)).map(e=>({name:e.name,size:e.decodedBodySize}))')
    assert.equal(iconResources.length, 1, 'one curated development icon bundle')
    assert(iconResources[0].size > 0 && iconResources[0].size < 300_000, 'avoid shipping the entire development icon catalog')
    console.log(`startup: shell precedes React; icons ${iconResources[0].size} bytes`)
    await ui.evaluate('document.startViewTransition=undefined;void 0')
    await ui.fill('.join-form input', '456'); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    await ui.wait('document.querySelector(".room-column")')

    // One sender wiring path; timer/failure/Unicode/rule combinations live in Bun tests.
    await ui.click('[aria-label=打开独轮车]'); await ui.wait('document.querySelector(".auto-send-modal")')
    await ui.fill('[aria-label=独轮车发送内容]', '美国 assistant 傻逼', 'HTMLTextAreaElement')
    await ui.fill('[aria-label=独轮车发送次数]', '0')
    await ui.wait('document.querySelector(".risk-matches")?.textContent.includes("核心词表")')
    await ui.click('[aria-label="停用过滤词 傻逼"]')
    await ui.wait('!document.querySelector(".risk-matches") && document.querySelector(".auto-send-preview li")?.textContent==="美国 assistant 傻逼"')
    assert.equal(await ui.evaluate('document.querySelector("[aria-label=独轮车发送内容]").value'), '美国 assistant 傻逼')
    await ui.fill('[aria-label=独轮车发送内容]', '美国 assistant 刷单返利', 'HTMLTextAreaElement')
    await ui.wait('document.querySelector(".risk-matches")?.textContent.includes("刷单返利 → ***")')
    await ui.wait('[...document.querySelectorAll(".auto-send-modal button")].some(b=>b.textContent==="开始发送"&&!b.disabled)')
    await ui.button('.auto-send-modal', '开始发送')
    await until(() => sends.length === 1, 'first simulated danmaku')
    await ui.button('.auto-send-modal', '暂停'); await ui.wait('document.querySelector(".auto-send-status").textContent.includes("已暂停")')
    await ui.button('.auto-send-modal', '停止'); await ui.wait('document.querySelector(".auto-send-status").textContent.includes("已停止")')
    await ui.button('.auto-send-modal', '关闭面板'); await ui.wait('!document.querySelector(".auto-send-modal")')
    await new Promise(resolve => { win.webContents.once('did-finish-load', resolve); win.webContents.reload() })
    await ui.wait('document.querySelector(".room-column")')
    assert.equal(reveals, 1, 'reload must not show or refocus an existing window')
    assert.equal(scheduler.state(456), null)
    assert.deepEqual(sends, ['美国 assistant ***'])
    assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("autoSendDraft.v1:456")).text'), '美国 assistant 刷单返利')

    // Native wheel input scrolls pack covers horizontally; selecting a scheduled emote never sends it early.
    await ui.click('[aria-label=打开直播表情]')
    await ui.wait('document.querySelectorAll(".emoticon-picker:not([hidden]) [role=tab]").length===18')
    const wheelAt = async () => {
      const point = await ui.evaluate('(()=>{const el=document.querySelector(".emoticon-picker:not([hidden]) .emoticon-tabs");el.scrollIntoView({block:"nearest"});const r=el.getBoundingClientRect();return{x:Math.round(r.left+20),y:Math.round(r.top+20)}})()')
      win.webContents.sendInputEvent({ type: 'mouseWheel', ...point, deltaX: 0, deltaY: -120, canScroll: true })
      await ui.wait('document.querySelector(".emoticon-picker:not([hidden]) .emoticon-tabs").scrollLeft>0')
    }
    await wheelAt()
    assert.equal(await ui.evaluate('(()=>{const el=document.querySelector(".emoticon-picker:not([hidden]) .emoticon-tabs");el.scrollLeft=el.scrollWidth;const event=new WheelEvent("wheel",{deltaY:120,cancelable:true,bubbles:true});el.dispatchEvent(event);return event.defaultPrevented})()'), false, 'wheel at edge can reach parent')
    await ui.click('[aria-label=关闭表情面板]')
    await ui.click('[aria-label=打开独轮车]')
    await ui.fill('[aria-label=独轮车发送方式]', 'emoticon', 'HTMLSelectElement')
    await ui.click('[aria-label=选择独轮车表情]')
    await ui.wait('document.querySelector(".auto-send-emoticon .emoticon-grid [aria-label=房间表情]")')
    assert.equal(await ui.evaluate('document.querySelector(".auto-send-emoticon [aria-label=未解锁]").disabled'), true)
    await wheelAt()
    await ui.click('.auto-send-emoticon .emoticon-grid [aria-label=房间表情]')
    assert.deepEqual(stickerSends, [], 'selection is not a send')
    await ui.fill('[aria-label=独轮车发送次数]', '1')
    await ui.button('.auto-send-modal', '开始发送')
    await until(() => stickerSends.length === 1, 'one scheduled sticker')
    await ui.wait('document.querySelector(".auto-send-status").textContent.includes("已完成")')
    assert.deepEqual(stickerSends, ['room-sticker'])
    await ui.click('[aria-label=选择独轮车表情]')
    await ui.click('.auto-send-emoticon .emoticon-grid [aria-label=笑]')
    await ui.button('.auto-send-modal', '开始发送')
    await until(() => sends.at(-1) === '[笑]', 'inline emoticon uses text sender')
    await ui.wait('document.querySelector(".auto-send-status").textContent.includes("已完成")')
    await ui.button('.auto-send-modal', '关闭面板')
    await ui.click('[aria-label=打开独轮车]')
    await ui.wait('document.querySelector(".auto-send-emoticon-select")?.textContent.includes("笑")')
    assert.equal(await ui.evaluate('document.querySelector("[aria-label=独轮车发送方式]").value'), 'emoticon', 'draft retains mode and selected emote')
    await ui.button('.auto-send-modal', '关闭面板')

    // Save gap settings through the real dialog, then fold image and text groups without losing interleaving chat.
    await ui.click('[aria-label=打开设置]')
    await ui.wait('document.querySelector(".settings-modal")')
    await ui.click('[aria-label=合并重复弹幕与表情]')
    await ui.fill('[aria-label=重复弹幕允许间隔条数]', '1')
    await ui.button('.settings-modal .modal-actions', '保存')
    await ui.wait('!document.querySelector(".settings-modal")')
    assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("displayPreferences.v2")).mergeMaxGap'), 1)
    const burst = Array.from({ length: 10 }, (_, i) => ({ roomId: 456, id: 'fold-' + i, ts: Date.now() + i * 10, kind: 'danmaku', uid: i + 10, uname: '观众', guardLevel: 0, isAdmin: false,
      ...(i < 5 ? i % 2 ? { text: '保留聊天' + i } : { text: '表情' + i, emoteId: 'same-sticker', emoteUrl: image + '#' + i } : i % 2 ? { text: '重复文字' } : { text: '保留聊天' + i }) }))
    send('room:events', [{ roomId: 456, events: burst }])
    await ui.wait('document.querySelectorAll(".repeat-count").length===2')
    assert.equal(await ui.evaluate('document.querySelector("[data-event-id=fold-0] .repeat-count").textContent'), '×3')
    assert.equal(await ui.evaluate('document.querySelector("[data-event-id=fold-5] .repeat-count").textContent'), '×3')
    assert.equal(await ui.evaluate('[1,3,6,8].every(i=>document.querySelector(`[data-event-id="fold-${i}"]`))'), true)

    // Real quotation/confirmation/SQLite ledger, with a held simulated POST.
    await ui.click('.action-sc'); await ui.wait('document.querySelector(".sc-tier[data-tier-id=\\"2\\"]")')
    assert.equal(await ui.evaluate('document.querySelector(".sc-tier[data-tier-id=\\"2\\"]").disabled'), true)
    await ui.click('.sc-tier[data-tier-id="30"]'); await ui.fill('.revenue-modal textarea', '本地测试', 'HTMLTextAreaElement')
    await ui.click('.sc-submit'); await ui.wait('document.querySelector("[data-payment=true]")')
    assert.equal(postCount, 0, 'review never pays')
    postGate = new Promise(resolve => { releasePost = resolve })
    await ui.click('[data-payment=true]'); await until(() => postCount === 1, 'single simulated order')
    await ui.click('.room-slot [aria-label="关闭直播间"]')
    await ui.wait('document.querySelector(".toast-error")')
    assert.equal(await ui.evaluate('!!document.querySelector(".room-column")'), true)
    releasePost(); await ui.wait('document.querySelector(".receipt-accepted")')
    await ui.button('.revenue-modal', '关闭'); await ui.wait('!document.querySelector(".revenue-modal")')
    await ui.click('[aria-label=打开消费账本]'); await ui.wait('document.querySelector(".ledger-row")?.textContent.includes("¥30")')
    assert.equal(ledger.snapshot().entries[0].orderId, 'local-order')
    await ui.click('.floating-close'); await ui.wait('!document.querySelector(".floating-panel")')

    // UI amount entry + real countdown cancellation. No sleeping through the countdown.
    await ui.click('.action-sc'); await ui.wait('document.querySelector(".sc-tier[data-tier-id=\\"30\\"]")')
    await ui.click('.sc-tier[data-tier-id="30"]'); await ui.fill('.revenue-modal textarea', '预约测试', 'HTMLTextAreaElement')
    await ui.click('.sc-reserve'); await ui.wait('document.querySelector(".sc-reserve-setup")')
    await ui.fill('[aria-label="开播后延迟（秒）"]', '0')
    assert.equal(await ui.evaluate('document.querySelector(".sc-reserve-setup .primary").disabled'), true)
    await ui.fill('[aria-label="输入金额以确认预约"]', '30'); await ui.click('.sc-reserve-setup .primary')
    await ui.wait('!document.querySelector(".revenue-modal") && document.querySelector(".reserve-chip")')
    room.liveStatus = 1; watchStatus({ roomId: 456, state: 'connected', liveStatus: 1 })
    await ui.wait('document.querySelector(".reserve-banner .payment-danger")'); await ui.click('.reserve-banner .payment-danger')
    await until(() => reservations.list()[0].phase === 'cancelled', 'reservation cancelled')
    assert.equal(postCount, 1)

    // One cross-window route, including existing-message filtering and SC deletion.
    await ui.click('.overlay-toggle'); await until(() => picture && !picture.isDestroyed(), 'hidden overlay')
    const view = page(picture.webContents)
    await view.wait('document.querySelector(".overlay-bar")')
    const base = { roomId: 456, ts: Date.now() }
    overlay.forward([{ roomId: 456, events: [
      { ...base, id: 'd', kind: 'danmaku', uid: 1, uname: '观众', text: '你好', guardLevel: 0, isAdmin: false },
      { ...base, id: 's', kind: 'superchat', uid: 2, uname: '观众', text: 'SC', price: 30 },
    ] }])
    await view.wait('document.querySelectorAll(".overlay-line").length===2')
    overlay.forward([{ roomId: 456, events: [{ ...base, id: 'delete', kind: 'superchat-delete', ids: ['s'] }] }])
    await view.wait('document.querySelectorAll(".overlay-line").length===1')
    overlay.setDisplay({ blockedUsers: [{ uid: 1, name: '' }], blockedKeywords: [] })
    await view.wait('document.querySelectorAll(".overlay-line").length===0')
    await view.click('.overlay-lock'); await ui.wait('document.querySelector(".overlay-toggle").getAttribute("aria-label")==="解锁置顶弹幕窗"')
    await ui.click('.overlay-toggle'); await until(() => !overlay.state().locked, 'column unlocks overlay')
    assertPicture()
    await ui.click('.room-slot [aria-label="关闭直播间"]'); await until(() => !overlay.state().open, 'room closes overlay')
    assert.equal(shortcuts.size, 0)

    // Layout removal must free snapshots; retained rooms keep theirs, reopened rooms start fresh.
    await ui.fill('.join-form input', '456'); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    await ui.wait('document.querySelector(".room-slot")?.dataset.roomId==="456"')
    const chat = (roomId, id) => ({ roomId, id, ts: Date.now(), kind: 'danmaku', uid: 3, uname: '观众', text: id, guardLevel: 0, isAdmin: false })
    send('room:events', [{ roomId: 456, events: [chat(456, 'keep-layout')] }])
    await ui.wait('document.querySelector("[data-event-id=keep-layout]")')
    await ui.click('[aria-label=布局方案]'); await ui.wait('document.querySelector(".layout-save")')
    await ui.fill('[aria-label=新方案名称]', '只保留原房间')
    await ui.evaluate('document.querySelector(".layout-save").requestSubmit()')
    await ui.wait('document.querySelector(".layout-apply")'); await ui.click('[aria-label=布局方案]')
    await ui.fill('.join-form input', '457'); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    await ui.wait('document.querySelectorAll(".room-slot").length===2')
    send('room:events', [{ roomId: 457, events: [chat(457, 'remove-layout'),
      { roomId: 457, id: 'sc-layout', kind: 'superchat', ts: Date.now(), uid: 4, uname: '观众', text: '旧 SC', price: 30 },
    ] }])
    await ui.wait('document.querySelector("[data-event-id=remove-layout]")')
    const memory = () => ui.evaluate('import("/src/useRooms.ts").then(m=>m.liveMemorySample())')
    assert.equal((await memory()).roomCount, 2)
    await ui.click('[aria-label=布局方案]'); await ui.wait('document.querySelector(".layout-apply")')
    await ui.click('.layout-apply')
    await ui.wait('document.querySelectorAll(".room-slot").length===1 && document.querySelector(".room-slot").dataset.roomId==="456"')
    assert.equal((await memory()).roomCount, 1, 'layout releases the removed room snapshot')
    assert.equal((await memory()).currentMessages, 1, 'only retained room messages remain')
    assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=keep-layout]")'), true)
    await ui.fill('.join-form input', '457'); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    await ui.wait('document.querySelectorAll(".room-slot").length===2')
    assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=remove-layout], [data-event-id=sc-layout]")'), false, 'reopen never resurrects live messages or SC')
    assert.equal((await memory()).currentMessages, 1)
    assertUi()
    // A failed lazy entry gives a usable retry instead of leaving an endless startup indicator.
    win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => {
      if (new URL(request.url).pathname === '/src/mount.tsx') done({ cancel: true })
      else localOnly(request, done)
    })
    await win.loadURL(url)
    await ui.wait('document.querySelector(".startup-error button")')
    assert.equal(await ui.evaluate('!!document.querySelector(".startup-shell")'), false)
    assert.equal(reveals, 1)
    const assertRecovered = trapErrors(win.webContents)
    win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, localOnly)
    await ui.click('.startup-error button')
    await ui.wait('document.querySelector(".account-name")?.textContent==="测试账号" && document.querySelectorAll(".room-column").length===2')
    assert.equal(await ui.evaluate('!!document.querySelector(".startup-error, .startup-shell")'), false)
    assertRecovered()
  } finally {
    releaseMount?.()
    releasePost?.(); scheduler.dispose(); planner.dispose(); reservations.dispose(); overlay.dispose(); ledger.close()
    if (win && !win.isDestroyed()) win.destroy()
    for (const channel of channels) ipcMain.removeHandler(channel)
  }
}
