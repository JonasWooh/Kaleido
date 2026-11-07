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
  const settingsStore = new (load('settings').SettingsStore)(join(dir, 'ui-settings.json'))
  const { readPreferences, writePreferences } = load('preferences-files')
  let preferenceImportPath = null
  let preferenceBackupGate, releasePreferenceBackup
  const preferenceExportPath = join(dir, 'preferences-export.json'), preferenceBackupPath = join(dir, 'preferences-backup.json')
  const room = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: '集成检查', liveStatus: 0, historyBefore: 200 }
  const channels = [], sends = [], shortcuts = new Map(), openedPages = [], rankReads = []
  let lotteryState = [], lotteryPopup = false
  const sentDanmaku = []
  let sendOutcome = {}, emoteOutcome = {}
  let archivedRooms = [], searchGate = false, releaseSearch
  const historySearches = []
  let historyRead = () => ({ events: [], before: 1, hasMore: false })
  const searchPage = (query, seq) => ({ hits: [{ seq, roomId: query.roomId || 456, roomName: '房间' + (query.roomId || 456), event: { kind: query.kinds?.[0] || 'danmaku', roomId: query.roomId || 456, id: 'search-' + seq, ts: seq, uid: 6, uname: '搜索观众', text: '搜索内容' } }], hasMore: true, before: seq, indexing: false })
  const stickerSends = []
  const image = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="pink"/></svg>').toString('base64')
  const sticker = { id: 'room-sticker', name: '房间表情', image, kind: 'standalone', allowed: true, width: 60, height: 60 }
  const inline = { ...sticker, id: 'inline:[笑]', name: '笑', kind: 'inline', text: '[笑]' }
  const catalog = { roomId: 456, uid: 123, packs: Array.from({ length: 18 }, (_, i) => ({ id: 'pack-' + i, name: '表情包' + i, cover: image, recentIds: [],
    emoticons: [sticker, inline, { ...sticker, id: 'locked', name: '未解锁', allowed: false, unlockText: '需要舰长' }] })) }
  let openPageFails = false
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
    gifts: async () => ({ tabs: [{ id: 'guard', name: '航海', giftIds: [10003] }], gifts: [{ id: 10003, name: '舰长', image, unitGold: 198000, coinType: 'gold', maxQuantity: 1,
      disabledReason: '大航海需要独立购买流程，请在 B 站操作', guardDescription: '开通1个月舰长' }] }), bag: async () => [],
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
    'settings:get': () => settingsStore.get(),
    'settings:update': value => settingsStore.update(value),
    'preferences:export': async value => { await writePreferences(preferenceExportPath, value, '0.0.0-test'); return preferenceExportPath },
    'preferences:import': () => preferenceImportPath ? readPreferences(preferenceImportPath) : null,
    'preferences:backup': async value => { await preferenceBackupGate; return writePreferences(preferenceBackupPath, value, '0.0.0-test') },
    'preferences:read-backup': () => readPreferences(preferenceBackupPath),
    'room:emoticons': () => catalog,
    'live:watch': () => [], 'history:rooms': () => archivedRooms, 'history:page': (...args) => historyRead(...args),
    'history:clear': roomId => send('history:cleared', roomId),
    'history:search': query => {
      historySearches.push(query)
      const result = searchPage(query, 100 - historySearches.length)
      return searchGate ? new Promise(resolve => { releaseSearch = () => resolve(result) }) : result
    },
    'history:context': () => ({ events: [], hitId: '' }),
    'player:playback-state': () => ({ mode: 'multi-single', limit: 3, rooms: [], revision: 0 }),
    'assets:get': () => ({ wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }),
    'display:update': value => overlay.setDisplay(value),
    'room:join': input => { opened = true; return { ...room, roomId: Number(input) } },
    'room:leave': id => { if (revenue.isPaying(id)) throw Error('付款正在处理'); opened = false; scheduler.leave(id); overlay.roomClosed(id) },
    'room:send-config': () => ({ canSend: true, maxLength: 20 }),
    'room:send-danmaku': (_id, text) => { sentDanmaku.push(text); if (sendOutcome instanceof Error) throw sendOutcome; return sendOutcome },
    'room:send-emoticon': (_id, id) => { stickerSends.push(id); return emoteOutcome },
    'auto-send:list': () => scheduler.list(),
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
    'overlay:update': patch => overlay.update(patch),
    'app:info': () => ({ version: '0.0.0-test', electron: '1', chrome: '2', node: '3', system: 'test', dataPath: dir }),
    'lottery:state': id => ({ roomId: id, lotteries: lotteryState, icon: true, popup: lotteryPopup }),
    'room:open-page': id => { if (openPageFails) throw Error('没有默认浏览器'); openedPages.push(id) },
    'community:room': input => ({ ...room, roomId: Number(input) }),
    'community:rank': (id, kind) => { rankReads.push(kind); return { kind, count: 7000, fetchedAt: Date.now(), entries: [{ uid: 5, name: '榜一', rank: 1, score: 300 }, { uid: 123, name: '测试账号', rank: 2, score: 20 }] } },
    'session-rank:get': id => ({ roomId: id, startedAt: Date.now(), interrupted: true, totalGold: 30000, entries: [{ key: 'u5', uid: 5, name: '榜一', paidGold: 30000, giftGold: 30000, superChatGold: 0, guardGold: 0 }] }),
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

    // First launch: a logged-in account gets the guide without the login step.
    const tourTitle = 'document.querySelector(".tour-card h2")?.textContent'
    await ui.wait(`${tourTitle}==="打开直播间"`)
    assert.equal(await ui.evaluate('document.querySelector(".tour-progress").textContent'), '第 1 / 5 步')
    assert.equal(await ui.evaluate('localStorage.getItem("onboarding.seen.v1")'), '1', 'closing the window halfway must not bring it back')
    const litControl = `(()=>{const r=document.querySelector(".join-form").getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2).closest(".tour")!==null})()`
    assert.equal(await ui.evaluate(litControl), true, 'a click on the lit control reaches the guide, not the control')
    const tourKey = (key, extra = '') => ui.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:${JSON.stringify(key)},bubbles:true,cancelable:true${extra}}));void 0`)
    await tourKey('l', ',code:"KeyL",ctrlKey:true')
    assert.equal(await ui.evaluate('document.activeElement===document.querySelector(".join-form input")'), false, 'window shortcuts stay quiet behind the guide')
    await ui.click('.tour'); await ui.wait(`${tourTitle}==="直播列表"`)
    await tourKey('Enter'); await ui.wait(`${tourTitle}==="布局方案"`)
    await ui.click('.tour-card'); await ui.wait(`${tourTitle}==="工具"`)
    await tourKey('Escape'); await ui.wait('!document.querySelector(".tour")')

    // The usage page repeats the guide, adds the room basics, and can replay it to the end.
    await ui.click('[aria-label=打开设置]'); await ui.wait('document.querySelector(".settings-modal")')
    await ui.click('[data-settings-tab=guide]'); await ui.wait('document.querySelector(".guide-list")')
    const guideText = await ui.evaluate('document.querySelector(".settings-body").textContent')
    for (const part of ['打开直播间', '扫码登录', '不会上传给开发者或其他第三方', '直播间按钮', '礼物和 SC']) assert(guideText.includes(part), part)
    await ui.button('.guide-replay', '重新查看引导')
    await ui.wait(`!document.querySelector(".settings-modal") && ${tourTitle}==="打开直播间"`)
    for (const title of ['直播列表', '布局方案', '工具', '设置']) { await ui.click('.tour'); await ui.wait(`${tourTitle}===${JSON.stringify(title)}`) }
    assert.equal(await ui.evaluate('document.querySelector(".tour-hint").textContent'), '点击任意位置完成')
    await ui.click('.tour'); await ui.wait('!document.querySelector(".tour")')

    await ui.fill('.join-form input', '456'); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    await ui.wait('document.querySelector(".room-column")')

    await require('./room-timeline-integration.cjs')({ ui, send, setHistoryRead: read => { historyRead = read } })
    room.historyBefore = 1 // Subsequent reloads start with no earlier saved records.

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
    await ui.wait('[...document.querySelectorAll(".auto-send-modal button")].some(b=>b.textContent.trim()==="暂停"&&!b.disabled)')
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
    await ui.click('[data-settings-tab=chat]'); await ui.wait('document.querySelector("[aria-label=合并重复弹幕与表情]")')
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
    // Once open, the same button offers choices instead of closing the window on a stray click.
    await ui.wait('document.querySelector(".overlay-toggle").getAttribute("aria-label")==="置顶弹幕窗选项"')
    await ui.click('.overlay-toggle'); await ui.wait('document.querySelector(".pop-menu:popover-open [aria-label=关闭置顶弹幕窗]")')
    assert.equal(overlay.state().open, true)
    await ui.evaluate('document.querySelector(".pop-menu:popover-open").hidePopover()')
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

    // Gifts: other viewers' float briefly and never become rows; the account's own stay as confirmation.
    const giftEvent = (id, extra = {}) => ({ roomId: 456, id, ts: Date.now(), kind: 'gift', uid: 5, uname: '送礼的观众', action: '投喂', giftName: '小花花', num: 1, coinType: 'gold', totalCoin: 100, paidGold: 100, comboId: id, ...extra })
    const column = '.room-slot[data-room-id="456"]'
    const lines = `document.querySelectorAll('${column} .gift-ticker-line')`
    send('room:events', [{ roomId: 456, events: [giftEvent('g1', { num: 3 })] }])
    await ui.wait(`${lines}.length===1`)
    const line = `${lines}[0]`
    assert.equal(await ui.evaluate(`${line}.textContent`), '送礼的观众赠送了 小花花 ×3')
    await ui.wait(`Number(getComputedStyle(${line}).opacity) > 0.8`)
    assert.equal(await ui.evaluate(`${line}.dataset.priceTier`), 'cyan')
    assert.equal(await ui.evaluate(`!!document.querySelector('${column} [data-event-id=g1]')`), false, 'gift is not a chat row')
    assert.equal((await memory()).currentMessages, 1, 'other viewers\' gifts do not use the message buffer')
    const metrics = JSON.parse(await ui.evaluate(`JSON.stringify((()=>{const t=document.querySelector('${column} .gift-ticker'),row=document.querySelector('${column} .event-list .ev');const s=getComputedStyle(t);return {height:t.getBoundingClientRect().height,rowHeight:row.getBoundingClientRect().height,pointer:s.pointerEvents,lineSize:parseFloat(getComputedStyle(${line}).fontSize),rowSize:parseFloat(getComputedStyle(row).fontSize)}})())`))
    assert.ok(metrics.height <= metrics.rowHeight * 1.35, `hint stays near 1.3 rows: ${metrics.height} vs ${metrics.rowHeight}`)
    assert.equal(metrics.pointer, 'none')
    assert.ok(metrics.lineSize < metrics.rowSize, 'smaller than danmaku')
    // A combo updates its line; a burst pushes but stays capped.
    send('room:events', [{ roomId: 456, events: [giftEvent('g1b', { comboId: 'g1', num: 2 })] }])
    await ui.wait(`${line}.textContent.endsWith("×5")`)
    assert.equal(await ui.evaluate(`${line}.dataset.priceTier`), 'cyan', 'combo keeps its unit-price color')
    send('room:events', [{ roomId: 456, events: ['g2', 'g3', 'g4', 'g5', 'g6', 'g7'].map(id => giftEvent(id)) }])
    await ui.wait(`${lines}.length===3`)
    assert.ok(await ui.evaluate(`${lines}.length<=3`))
    // Free gifts are off by default; own gifts are rows, not hints.
    const beforeFree = await ui.evaluate(`[...${lines}].map(l=>l.textContent).join()`)
    send('room:events', [{ roomId: 456, events: [giftEvent('free', { coinType: 'silver', giftName: '辣条', paidGold: 0 }), giftEvent('mine', { uid: 123, uname: '测试账号', giftName: '我的礼物' })] }])
    await ui.wait(`document.querySelector('${column} [data-event-id=mine]')`)
    assert.equal(await ui.evaluate(`[...${lines}].some(l=>l.textContent.includes("辣条")||l.textContent.includes("我的礼物"))`), false, beforeFree)
    // The switch applies at once to every column, and survives through preferences.
    await ui.click(`${column} .gift-ticker-toggle`)
    await ui.wait(`!document.querySelector('${column} .gift-ticker')`)
    send('room:events', [{ roomId: 456, events: [giftEvent('while-off')] }])
    await new Promise(resolve => setTimeout(resolve, 80))
    assert.equal(await ui.evaluate(`!!document.querySelector('${column} .gift-ticker')`), false)
    assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("displayPreferences.v2")).giftTicker'), false)
    await ui.click(`${column} .gift-ticker-toggle`)

    // Real Chromium styles: all paid tiers have different accents, with readable light/dark variants.
    send('room:events', [{ roomId: 456, events: [
      giftEvent('tier-rose', { giftName: '千元礼物', totalCoin: 1_000_000 }),
      giftEvent('tier-gold', { giftName: '百元礼物', totalCoin: 100_000 }),
      giftEvent('tier-purple', { giftName: '十元礼物', totalCoin: 10_000 }),
    ] }])
    await ui.wait(`${lines}.length===3 && [...${lines}].every(l=>l.dataset.priceTier!=='cyan')`)
    const originalTheme = await ui.evaluate('document.documentElement.dataset.theme')
    const tierColors = {}
    for (const theme of ['dark', 'light']) {
      await ui.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`)
      tierColors[theme] = JSON.parse(await ui.evaluate(`JSON.stringify([...${lines}].map(l=>({tier:l.dataset.priceTier,border:getComputedStyle(l).borderLeftColor,gift:getComputedStyle(l.querySelector('b')).color,count:getComputedStyle(l.querySelector('.gift-ticker-count')).color})))`))
      assert.equal(new Set(tierColors[theme].map(l=>l.gift)).size, 3)
      for (const style of tierColors[theme]) { assert.equal(style.gift, style.border); assert.equal(style.gift, style.count) }
      await ui.wait(`![...${lines}].some(l=>l.getAnimations({subtree:true}).some(a=>a.playState==='running'))`)
      await ui.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
      const bounds = JSON.parse(await ui.evaluate(`JSON.stringify((()=>{const r=document.querySelector('${column} .gift-ticker').getBoundingClientRect();return {x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})())`))
      require('node:fs').writeFileSync(join(__dirname, `../test-results/ui/gift-tiers-${theme}.png`), (await win.webContents.capturePage(bounds)).toPNG())
    }
    assert.notDeepEqual(tierColors.dark, tierColors.light, 'light mode uses darker readable accents')
    await ui.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(originalTheme)}`)
    await ui.click(`${column} .gift-ticker-toggle`)
    await ui.wait(`!document.querySelector('${column} .gift-ticker')`)
    await ui.click(`${column} .gift-ticker-toggle`)

    // A line goes away on its own after the chosen time rather than staying over the chat.
    await ui.click('[aria-label=打开设置]'); await ui.wait('document.querySelector(".settings-modal")')
    // Reopening returns to the last category; a problem elsewhere is marked in the sidebar and blocks saving.
    assert.equal(await ui.evaluate('document.querySelector("[data-settings-tab=chat]").getAttribute("aria-selected")'), 'true')
    await ui.fill('[aria-label="礼物提示消隐时间（秒）"]', '99')
    await ui.click('[data-settings-tab=about]'); await ui.wait('document.querySelector(".about-head")?.textContent.includes("0.0.0-test")')
    assert.equal(await ui.evaluate('!!document.querySelector("[data-settings-tab=chat] .settings-nav-alert") && [...document.querySelectorAll(".settings-modal .modal-actions button")].find(b=>b.textContent==="保存").disabled'), true)
    await ui.click('[data-settings-tab=appearance]'); await ui.wait('document.querySelector(".theme-choices")')
    await ui.click('[aria-label="浅色"]'); await ui.wait('document.documentElement.dataset.theme==="light"')
    assert.equal(await ui.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--brand").trim()'), '#fb5a90')
    // Palettes apply at once, are remembered, and leave the dark theme alone.
    const brand = 'getComputedStyle(document.documentElement).getPropertyValue("--brand").trim()'
    await ui.click('[aria-label="粉白"]'); await ui.wait(`document.documentElement.dataset.palette==="pink" && ${brand}==="#fb5a90"`)
    await ui.click('[aria-label="丁香紫"]'); await ui.wait(`document.documentElement.dataset.palette==="purple" && ${brand}==="#b49bff"`)
    assert.equal(await ui.evaluate('localStorage.getItem("themePalette")'), 'purple')
    await ui.click('[aria-label="深色"]'); await ui.wait(`document.documentElement.dataset.theme==="dark" && ${brand}==="#ff6699"`)
    await ui.click('[aria-label="浅色"]'); await ui.wait(`document.documentElement.dataset.theme==="light" && ${brand}==="#b49bff"`)
    await ui.click('[aria-label="嫩绿"]'); await ui.wait(`document.documentElement.dataset.palette==="green" && ${brand}==="#a3d977"`)
    await ui.click('[aria-label="深色"]'); await ui.wait('document.documentElement.dataset.theme==="dark"')
    await ui.click('[data-settings-tab=chat]'); await ui.wait('document.querySelector("[aria-label=\\"礼物提示消隐时间（秒）\\"]")')
    assert.equal(await ui.evaluate('document.querySelector("[aria-label=\\"礼物提示消隐时间（秒）\\"]").value'), '99', 'switching category keeps unsaved input')
    await ui.fill('[aria-label="礼物提示消隐时间（秒）"]', '2')
    await ui.button('.settings-modal', '保存'); await ui.wait('!document.querySelector(".settings-modal")')
    await ui.wait(`!document.querySelector('${column} .gift-ticker')`)
    send('room:events', [{ roomId: 456, events: [giftEvent('short')] }])
    await ui.wait(`${lines}.length===1`)
    const shownAt = Date.now()
    await ui.wait(`!document.querySelector('${column} .gift-ticker')`)
    const onScreen = Date.now() - shownAt
    assert.ok(onScreen > 1500 && onScreen < 4000, `hint fades after its time, took ${onScreen}ms`)

    // Own danmaku are never merged, even with merging on.
    await ui.click('[aria-label=打开设置]'); await ui.wait('document.querySelector(".settings-modal")')
    await ui.evaluate(`(()=>{const box=document.querySelector('[aria-label="合并重复弹幕与表情"]');if(!box.checked)box.click()})()`)
    await ui.button('.settings-modal', '保存'); await ui.wait('!document.querySelector(".settings-modal")')
    const said = (id, uid) => ({ roomId: 456, id, ts: Date.now(), kind: 'danmaku', uid, uname: uid === 123 ? '测试账号' : '别人', text: '重复内容', guardLevel: 0, isAdmin: false })
    send('room:events', [{ roomId: 456, events: [said('me1', 123), said('me2', 123), said('me3', 123)] }])
    await ui.wait(`document.querySelector('${column} [data-event-id=me3]')`)
    assert.equal(await ui.evaluate(`document.querySelectorAll('${column} .ev-danmaku.self').length`), 3)
    send('room:events', [{ roomId: 456, events: [said('o1', 9), said('o2', 9), said('o3', 9)] }])
    await ui.wait(`document.querySelector('${column} [data-event-id=o1] .repeat-count')?.textContent==="×3"`)

    // Rankings read nothing until opened, and the official list comes first.
    assert.equal(rankReads.length, 0, 'collapsed by default')
    const foldToggles = `document.querySelectorAll('${column} .room-fold-toggle')`
    const foldTops = await ui.evaluate(`[...${foldToggles}].map(b=>b.getBoundingClientRect().top)`)
    assert.equal(foldTops.length, 2); assert.equal(foldTops[0], foldTops[1], 'local records and rankings share one row')
    await ui.evaluate(`${foldToggles}[1].click();void 0`)
    // StrictMode mounts twice in development; the real service merges these reads.
    await until(() => rankReads.length >= 1, 'official rank read')
    assert.equal(rankReads[0], 'online')
    await ui.wait(`document.querySelector('${column} .rank-row')?.textContent.includes("榜一")`)
    assert.equal(await ui.evaluate(`document.querySelector('${column} .rank-row.is-self .rank-name').textContent`), '测试账号')
    await ui.evaluate(`[...document.querySelectorAll('${column} .rank-tabs [role=tab]')].find(b=>b.textContent==="本机累计").click();void 0`)
    await ui.wait(`document.querySelector('${column} .rank-value')?.textContent==="¥30"`)
    assert.ok(await ui.evaluate(`document.querySelector('${column} .session-rank .hint').textContent.includes("可能不完整")`))
    // Only one fold opens at a time, in the same panel.
    await ui.evaluate(`${foldToggles}[0].click();void 0`)
    await ui.wait(`document.querySelector('${column} .history-actions') && !document.querySelector('${column} .session-rank')`)
    await ui.evaluate(`${foldToggles}[0].click();void 0`)
    await ui.wait(`!document.querySelector('${column} .room-fold-panel')`)

    // Lottery: a small icon with a countdown; opt-in popup; nothing is joined from here.
    const lottery = { kind: 'anchor', id: 77, roomId: 456, endsAt: Date.now() + 90_000, title: '天选时刻：人气票', requirement: '关注主播', icon: image }
    lotteryState = [lottery]
    send('lottery:changed', { roomId: 456, lotteries: [lottery], icon: true, popup: false })
    const badge = `${column} .lottery-badge`
    await ui.wait(`document.querySelector('${badge} .lottery-time')?.textContent.startsWith("1:")`)
    assert.equal(await ui.evaluate(`document.querySelector('${badge}').classList.contains("is-new")`), true, 'ring animation on arrival')
    assert.equal(await ui.evaluate(`!!document.querySelector('${column} .lottery-popup')`), false, 'popup is opt-in')
    await ui.click(badge); await until(() => openedPages.includes(456), 'opens Bilibili page')
    const second = { ...lottery, id: 78, endsAt: Date.now() + 30_000 }
    send('lottery:changed', { roomId: 456, lotteries: [second], icon: true, popup: true })
    await ui.wait(`document.querySelector('${column} .lottery-popup')?.textContent==="当前有一个新的抽奖可以参与"`)
    send('lottery:changed', { roomId: 456, lotteries: [second], icon: false, popup: true })
    await ui.wait(`!document.querySelector('${badge}')`)
    lotteryState = []
    send('lottery:changed', { roomId: 456, lotteries: [], icon: true, popup: false })

    // Highlight rules apply to rows that are shown.
    await ui.click('.room-slot[data-room-id="456"] .display-filter-trigger'); await ui.wait('document.querySelector("#highlight-keywords")')
    await ui.fill('#highlight-keywords', '关注词', 'HTMLTextAreaElement')
    await ui.fill('#blocked-keywords', '不想看到的词', 'HTMLTextAreaElement')
    await ui.button('.settings-modal .modal-actions', '保存'); await ui.wait('!document.querySelector(".settings-modal")')
    assert.equal(await ui.evaluate(`document.querySelector('${column} .display-filter-trigger').textContent`), '屏蔽')
    assert.equal(await ui.evaluate(`document.querySelector('${column} .display-filter-trigger').hasAttribute('aria-pressed')`), false, 'settings entry is not a pressed toggle when rules exist')
    const { mkdir: makeDir, writeFile: saveImage } = require('node:fs/promises')
    const imageDir = require('node:path').resolve('test-results/ui'); await makeDir(imageDir, { recursive: true })
    const filterBounds = await ui.evaluate(`(()=>{const r=document.querySelector('${column} .display-filter-trigger').getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`)
    await saveImage(join(imageDir, 'filter-button.png'), (await win.webContents.capturePage(filterBounds)).toPNG())
    send('room:events', [{ roomId: 456, events: [{ ...said('hl', 9), text: '这句有关注词在里面' }] }])
    await ui.wait(`document.querySelector('${column} [data-event-id=hl].ev-highlight .text-mark')?.textContent==="关注词"`)

    // A send reports its echo, and ↑ / ↓ walk through what was sent without losing the draft.
    const field = `${column} .danmaku-input textarea`, press = key => `document.querySelector('${field}').dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true,cancelable:true}));void 0`
    await ui.fill(field, '回显测试', 'HTMLTextAreaElement')
    await ui.evaluate(`document.querySelector('${column} .danmaku-input').requestSubmit();void 0`)
    await ui.wait(`document.querySelector('${column} .send-feedback.pending')`)
    assert.deepEqual(sentDanmaku, ['回显测试'])
    send('room:events', [{ roomId: 456, events: [{ ...said('echo', 123), text: '回显测试' }] }])
    await ui.wait(`document.querySelector('${column} .send-feedback.ok')?.textContent==="已出现在直播间"`)
    assert.equal(await ui.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>{const row=document.querySelector('${column} [data-event-id=echo]');resolve(row?.classList.contains('self') && Number(getComputedStyle(row).opacity)===1)}))`),true,'a real self echo is fully readable on its first frame, without waiting for the highlight animation')
    await ui.fill(field, '', 'HTMLTextAreaElement')
    await ui.evaluate(press('ArrowUp')); await ui.wait(`document.querySelector('${field}').value==="回显测试"`)
    await ui.evaluate(press('ArrowDown')); await ui.wait(`document.querySelector('${field}').value===""`)

    // Configurable sent history: three consecutive recalls open the scrollable list, without sending anything.
    const sentLimit = '[aria-label="最近发送保留条数"]'
    await ui.click('[aria-label=打开设置]'); await ui.wait('document.querySelector(".settings-modal")')
    await ui.click('[data-settings-tab=chat]'); await ui.wait(`document.querySelector('${sentLimit}')`)
    assert.equal(await ui.evaluate(`document.querySelector('${sentLimit}').value`), '100')
    const freeGift='[aria-label="礼物提示包含免费礼物"]'
    assert.equal(await ui.evaluate(`document.querySelector('${freeGift}').checked`),false,'free gifts start disabled')
    await ui.evaluate(`document.querySelector('${freeGift}').closest('label').click()`)
    await ui.wait(`document.querySelector('${freeGift}').checked`)
    await ui.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`)
    await ui.evaluate(`Promise.allSettled(document.querySelector('${freeGift}').getAnimations({subtree:true}).map(a=>a.finished))`)
    assert.equal(await ui.evaluate(`(()=>{const input=document.querySelector('${freeGift}'),r=input.getBoundingClientRect(),s=getComputedStyle(input),knob=getComputedStyle(input,'::after'),x=new DOMMatrixReadOnly(knob.transform).m41,left=r.left+parseFloat(s.borderLeftWidth)+parseFloat(knob.left)+x,right=left+parseFloat(knob.width);const text=[...input.parentElement.childNodes].find(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim()),range=new Range();range.selectNodeContents(text);return left>=r.left && right<=r.right && range.getBoundingClientRect().left>=r.right+6})()`),true,'the switch thumb stays inside its track and clear of the label text')
    const giftToggleBounds=await ui.evaluate(`(()=>{const r=document.querySelector('${freeGift}').closest('.merge-options').getBoundingClientRect();return {x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`)
    await saveImage(join(imageDir,'gift-free-toggle.png'),(await win.webContents.capturePage(giftToggleBounds)).toPNG())
    await ui.fill(sentLimit, '1001')
    assert.equal(await ui.evaluate('[...document.querySelectorAll(".settings-modal .modal-actions button")].find(b=>b.textContent==="保存").disabled'), true)
    await ui.fill(sentLimit, '120'); await ui.button('.settings-modal', '保存'); await ui.wait('!document.querySelector(".settings-modal")')
    await ui.wait('JSON.parse(localStorage.getItem("displayPreferences.v2")).sentHistoryLimit===120')
    assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("displayPreferences.v2")).giftTickerFree'),true,'saving retains the free-gift choice')
    await ui.evaluate(`(async()=>{const h=await import('/src/sentHistory.ts');for(let i=0;i<130;i++)h.rememberSent(456,'历史弹幕 '+i)})()`)
    const openSentHistory = async draft => {
      await ui.fill(field, draft, 'HTMLTextAreaElement')
      await ui.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
      await ui.evaluate(`document.querySelector('${field}').focus();document.querySelector('${field}').setSelectionRange(0,0);void 0`)
      await ui.evaluate(press('ArrowUp'));await ui.wait(`document.querySelector('${field}').value==="历史弹幕 129"`)
      await ui.evaluate(press('ArrowUp'));await ui.wait(`document.querySelector('${field}').value==="历史弹幕 128"`)
      assert.equal(await ui.evaluate('!!document.querySelector(".sent-history-picker")'), false)
      await ui.evaluate(press('ArrowUp')); await ui.wait('document.querySelector(".sent-history-picker:popover-open")')
    }
    await openSentHistory('保留原草稿')
    await ui.wait(`document.querySelector('${field}').value==="历史弹幕 127"`)
    assert.equal(await ui.evaluate('document.querySelectorAll(".sent-history-picker [role=option]").length'), 120)
    await ui.wait('document.querySelector(".sent-history-picker ul").scrollTop>0')
    await ui.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
    const scrollBefore = await ui.evaluate('document.querySelector(".sent-history-picker ul").scrollTop')
    const historyPoint = await ui.evaluate('(()=>{const r=document.querySelector(".sent-history-picker ul").getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()')
    win.webContents.sendInputEvent({type:'mouseMove',...historyPoint})
    await ui.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
    win.webContents.sendInputEvent({type:'mouseWheel',...historyPoint,deltaY:120,canScroll:true})
    await ui.wait(`document.querySelector('.sent-history-picker ul').scrollTop<${scrollBefore}`)
    const historyBounds = await ui.evaluate('(()=>{const r=document.querySelector(".sent-history-picker").getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()')
    require('node:fs').writeFileSync(join(__dirname, '../test-results/ui/sent-history.png'), (await win.webContents.capturePage(historyBounds)).toPNG())
    const sendsBeforeHistory = sentDanmaku.length
    await ui.evaluate(press('Escape')); await ui.wait('!document.querySelector(".sent-history-picker")')
    assert.equal(await ui.evaluate(`document.querySelector('${field}').value`), '保留原草稿')
    await openSentHistory('第二份草稿')
    await ui.evaluate(press('Enter')); await ui.wait('!document.querySelector(".sent-history-picker")')
    assert.equal(sentDanmaku.length, sendsBeforeHistory, 'Enter in history only fills, never posts')
    await openSentHistory('第三份草稿')
    await ui.click('.sent-history-picker [role=option]')
    await ui.wait('!document.querySelector(".sent-history-picker")')
    assert.equal(await ui.evaluate(`document.querySelector('${field}').value`), '历史弹幕 10')
    await ui.click('[aria-label=打开设置]'); await ui.wait('document.querySelector(".settings-modal")')
    await ui.click('[data-settings-tab=chat]'); await ui.wait(`document.querySelector('${sentLimit}')`)
    assert.equal(await ui.evaluate(`document.querySelector('${freeGift}').checked`),true)
    await ui.click(freeGift);await ui.button('.settings-modal','取消');await ui.wait('!document.querySelector(".settings-modal")')
    assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("displayPreferences.v2")).giftTickerFree'),true,'cancel leaves the saved choice intact')
    await ui.click('[aria-label=打开设置]');await ui.wait('document.querySelector(".settings-modal")')
    await ui.click('[data-settings-tab=chat]');await ui.wait(`document.querySelector('${freeGift}').checked`)
    await ui.click(freeGift)
    await ui.fill(sentLimit, '3'); await ui.button('.settings-modal', '保存'); await ui.wait('!document.querySelector(".settings-modal")')
    assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("displayPreferences.v2")).giftTickerFree'),false,'the off choice also saves correctly')
    assert.equal(await ui.evaluate(`(async()=>{const h=await import('/src/sentHistory.ts');return h.sentHistory(456).length})()`), 3)
    await ui.fill(field, '', 'HTMLTextAreaElement')

    // SC selection stays within the button; actual pointer clicks reach its visible left/top/right edge.
    send('room:events', [{roomId:456,events:[{kind:'superchat',roomId:456,id:'sc-hit-edge',ts:Date.now(),uid:100,uname:'测试观众',text:'SC 边缘点击测试',price:100,seconds:600}]}])
    const edgeChip = `${column} [data-sc-id="sc-hit-edge"]`
    await ui.wait(`document.querySelector('${edgeChip}') && !document.querySelector('${edgeChip}').getAnimations().some(a=>a.playState==='running' && a.animationName!=='sc-drain')`)
    for (const edge of ['left','top','right']) {
      const point = await ui.evaluate(`(()=>{const b=document.querySelector('${edgeChip}'),r=b.getBoundingClientRect();return {x:Math.round(${edge==='left'?'r.left+2':edge==='right'?'r.right-2':'r.left+r.width/2'}),y:Math.round(${edge==='top'?'r.top+2':'r.top+r.height/2'})}})()`)
      win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point})
      win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point})
      await ui.wait(`document.querySelector('${edgeChip}').getAttribute('aria-pressed')==='true'`)
      assert.equal(await ui.evaluate(`getComputedStyle(document.querySelector('${edgeChip}')).boxShadow.includes('inset')`), true)
      if (edge === 'left') {
        const bounds = await ui.evaluate(`(()=>{const r=document.querySelector('${edgeChip}').getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`)
        require('node:fs').writeFileSync(join(__dirname, '../test-results/ui/sc-chip-border.png'), (await win.webContents.capturePage(bounds)).toPNG())
      }
      win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point})
      win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point})
      await ui.wait(`document.querySelector('${edgeChip}').getAttribute('aria-pressed')==='false'`)
    }

    // Starting any new send invalidates an older echo, even when the new send warns or fails.
    await ui.fill(field, '晚到的文字回显', 'HTMLTextAreaElement')
    await ui.wait(`!document.querySelector('${column} [aria-label=发送弹幕]').disabled`)
    await ui.evaluate(`document.querySelector('${column} .danmaku-input').requestSubmit()`)
    await ui.wait(`document.querySelector('${column} .danmaku-input .send-feedback.pending')`)
    emoteOutcome = { warning: '本次表情被屏蔽' }
    await ui.click(`${column} [aria-label=打开直播表情]`)
    await ui.wait(`document.querySelector('${column} .emoticon-grid [aria-label=房间表情]')?.disabled===false`)
    await ui.click(`${column} .emoticon-grid [aria-label=房间表情]`)
    await ui.wait(`document.querySelector('${column} .danmaku-input .send-feedback.warn')?.textContent==="本次表情被屏蔽"`)
    send('room:events', [{ roomId: 456, events: [{ ...said('late-text', 123), text: '晚到的文字回显' }] }])
    await ui.wait(`document.querySelector('${column} [data-event-id=late-text]')`)
    assert.equal(await ui.evaluate(`document.querySelector('${column} .danmaku-input .send-feedback').textContent`), '本次表情被屏蔽')
    emoteOutcome = {}
    await ui.click(`${column} [aria-label=打开直播表情]`)
    await ui.wait(`document.querySelector('${column} .emoticon-grid [aria-label=房间表情]').disabled===false`)
    await ui.click(`${column} .emoticon-grid [aria-label=房间表情]`)
    await ui.wait(`document.querySelector('${column} .danmaku-input .send-feedback.pending')`)
    sendOutcome = new Error('本次发送失败')
    await ui.fill(field, '发送失败的文字', 'HTMLTextAreaElement')
    await ui.wait(`!document.querySelector('${column} [aria-label=发送弹幕]').disabled`)
    await ui.evaluate(`document.querySelector('${column} .danmaku-input').requestSubmit()`)
    await ui.wait(`document.querySelector('${column} .danmaku-input .send-feedback.error')?.textContent==="本次发送失败"`)
    send('room:events', [{ roomId: 456, events: [{ ...said('late-sticker', 123), text: '房间表情', emoteId: sticker.id, emoteUrl: image }] }])
    await ui.wait(`document.querySelector('${column} [data-event-id=late-sticker]')`)
    assert.equal(await ui.evaluate(`document.querySelector('${column} .danmaku-input .send-feedback').textContent`), '本次发送失败')
    sendOutcome = {}

    // Everything for one message is under the right mouse button, and blocking can be undone.
    // Wait for the preceding appended row's follow-scroll before opening a menu that dismisses on scroll.
    const rightClick = id => `new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{document.querySelector('${column} [data-event-id=${id}]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:300,clientY:300}));resolve()})))`
    await ui.evaluate(rightClick('hl')); await ui.wait('document.querySelector(".message-menu:popover-open")')
    await ui.evaluate('[...document.querySelectorAll(".message-menu button")].find(b=>b.textContent==="屏蔽此人").click();void 0')
    await ui.wait(`!document.querySelector('${column} [data-event-id=hl]') && !document.querySelector(".message-menu")`)
    await ui.evaluate('window.undoFirstBlock=document.querySelector(".toast-action");void 0')
    const tickerBeforeUndo = await ui.evaluate('JSON.parse(localStorage.getItem("displayPreferences.v2")).giftTicker')
    await ui.click(`${column} .gift-ticker-toggle`)
    send('room:events', [{ roomId: 456, events: [{ ...said('second-block', 901), uname: '第二位观众', text: '第二位观众的内容' }] }])
    await ui.wait(`document.querySelector('${column} [data-event-id=second-block]')`)
    await ui.evaluate(rightClick('second-block')); await ui.wait('document.querySelector(".message-menu:popover-open")')
    await ui.evaluate('[...document.querySelectorAll(".message-menu button")].find(b=>b.textContent==="屏蔽此人").click();void 0')
    await ui.wait(`!document.querySelector('${column} [data-event-id=second-block]')`)
    await ui.wait('!document.querySelector(".message-menu")')
    await ui.evaluate('window.undoFirstBlock.click()'); await ui.wait(`document.querySelector('${column} [data-event-id=hl]')`)
    assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("displayPreferences.v2")).giftTicker'), !tickerBeforeUndo, 'undo keeps newer settings')
    assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("displayPreferences.v2")).blockedUsers.some(user=>user.uid===901)'), true, 'undo keeps other blocked users')

    // +1 has its own feedback area and must also discard the previous send's echo.
    await ui.click(`${column} [data-event-id=hl] [aria-label=加一发送相同弹幕]`)
    await ui.wait(`document.querySelector('${column} .composer > .send-feedback')?.textContent.includes("等待回显")`)
    sendOutcome = { warning: '本次加一被屏蔽' }
    await ui.click(`${column} [data-event-id=hl] [aria-label=加一发送相同弹幕]`)
    await ui.wait(`document.querySelector('${column} .composer > .send-feedback')?.textContent==="本次加一被屏蔽"`)
    send('room:events', [{ roomId: 456, events: [{ ...said('late-repeat', 123), text: '这句有关注词在里面' }] }])
    await ui.wait(`document.querySelector('${column} [data-event-id=late-repeat]')`)
    assert.equal(await ui.evaluate(`document.querySelector('${column} .composer > .send-feedback').textContent`), '本次加一被屏蔽')

    // Warnings and errors are about one past send: they stay long enough to read, then leave by themselves.
    // One of each runs at once in the two feedback areas, because each wait costs the full 8 s.
    sendOutcome = new Error('本次加一失败')
    await ui.click(`${column} [data-event-id=hl] [aria-label=加一发送相同弹幕]`)
    await ui.wait(`document.querySelector('${column} .composer > .send-feedback.error')?.textContent==="本次加一失败"`)
    sendOutcome = { warning: '本次文字被屏蔽' }
    await ui.fill(field, '被屏蔽的文字', 'HTMLTextAreaElement')
    await ui.wait(`!document.querySelector('${column} [aria-label=发送弹幕]').disabled`)
    await ui.evaluate(`document.querySelector('${column} .danmaku-input').requestSubmit()`)
    await ui.wait(`document.querySelector('${column} .danmaku-input .send-feedback.warn')?.textContent==="本次文字被屏蔽"`)
    sendOutcome = {}
    await new Promise(resolve => setTimeout(resolve, 3000)) // Longer than a 2.4 s confirmation.
    assert.equal(await ui.evaluate(`!!document.querySelector('${column} .danmaku-input .send-feedback.warn') && !!document.querySelector('${column} .composer > .send-feedback.error')`), true, 'problems outlast confirmations')
    await ui.wait(`!document.querySelector('${column} .danmaku-input .send-feedback') && !document.querySelector('${column} .composer > .send-feedback')`)

    await ui.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
    await ui.evaluate(rightClick('me1')); await ui.wait('document.querySelector(".message-menu:popover-open")')
    assert.equal(await ui.evaluate('[...document.querySelectorAll(".message-menu button")].some(b=>b.textContent==="屏蔽此人"||b.textContent.includes("+1"))'), false, 'no blocking or +1 for your own message')
    await ui.evaluate('document.querySelector(".message-menu").hidePopover()'); await ui.wait('!document.querySelector(".message-menu")')

    // Asking for a room that is already open shows it.
    await ui.fill('.join-form input', '456'); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    await ui.wait(`document.querySelector('${column}').classList.contains("is-spotlight")`)

    // Density settings, the tools menu, and Esc closing what is on top wherever focus is.
    await ui.click('[aria-label=打开设置]'); await ui.wait('document.querySelector(".settings-modal")')
    await ui.click('[data-settings-tab=chat]'); await ui.wait('document.querySelector("[aria-label=紧凑模式]")')
    await ui.click('[aria-label=紧凑模式]'); await ui.click('[aria-label=显示消息时间]')
    await ui.button('.settings-modal .modal-actions', '保存'); await ui.wait('!document.querySelector(".settings-modal")')
    await ui.wait(`document.querySelector('${column} .room-column').classList.contains("density-compact")`)
    assert.equal(await ui.evaluate(`getComputedStyle(document.querySelector('${column} .room-sub')).display`), 'none')
    assert.equal(await ui.evaluate(`!!document.querySelector('${column} .chip.conn')`), true, 'trouble is shown')
    send('room:status', { roomId: 456, state: 'connected' })
    await ui.wait(`!document.querySelector('${column} .chip.conn')`) // Being connected takes no room.
    const panels = () => ui.evaluate('document.querySelectorAll(".floating-panel:not(.closing)").length')
    const before = await panels()
    archivedRooms = [456, 457].map(roomId => ({ roomId, name: '房间' + roomId, count: 100, contentBytes: 100, lastTs: 0 }))
    await ui.click('.tools-trigger'); await ui.wait('document.querySelector(".pop-menu:popover-open [aria-label=打开本地记录工具]")')
    await ui.click('.pop-menu:popover-open [aria-label=打开本地记录工具]')
    await ui.wait(`document.querySelectorAll(".floating-panel:not(.closing)").length===${before + 1} && !document.querySelector(".pop-menu:popover-open")`)
    await ui.wait('document.querySelector(".history-tools [aria-label=搜索内容]")')
    await ui.fill('[aria-label=搜索内容]', '搜索内容')
    await ui.evaluate('document.querySelector(".history-search").requestSubmit()')
    await ui.wait('document.querySelector(".history-hit")')
    await ui.fill('[aria-label=选择直播间]', '457', 'HTMLSelectElement')
    await ui.fill('[aria-label=消息类型]', 'superchat', 'HTMLSelectElement')
    assert.equal(await ui.evaluate('!!document.querySelector(".history-hit, .history-tools .community-more")'), false, 'new filters discard old results and cursor')
    await ui.evaluate('document.querySelector(".history-search").requestSubmit()')
    await ui.wait('document.querySelector(".history-hit")')
    assert.deepEqual(historySearches[1], { text: '搜索内容', roomId: 457, kinds: ['superchat'] })
    await ui.click('.history-tools .community-more')
    await ui.wait('document.querySelectorAll(".history-hit").length===2')
    assert.deepEqual(historySearches[2], { text: '搜索内容', roomId: 457, kinds: ['superchat'], before: 98 })
    searchGate = true
    await ui.click('.history-tools .community-more')
    await until(() => historySearches.length === 4, 'old page held in flight')
    await ui.fill('[aria-label=选择直播间]', '456', 'HTMLSelectElement')
    searchGate = false
    await ui.evaluate('document.querySelector(".history-search").requestSubmit()')
    await ui.wait('document.querySelectorAll(".history-hit").length===1 && document.querySelector(".history-hit")?.textContent.includes("房间456")')
    releaseSearch()
    await ui.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
    assert.equal(await ui.evaluate('document.querySelectorAll(".history-hit").length'), 1, 'late old page cannot replace the current query')
    await ui.evaluate('document.activeElement?.blur();window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));void 0')
    await ui.wait(`document.querySelectorAll(".floating-panel:not(.closing)").length===${before}`)

    // A real press closes an open menu before `click` fires; the trigger must not reopen it.
    const mouseClick = async selector => {
      const point = await ui.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`)
      for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 })
      await new Promise(resolve => setTimeout(resolve, 120))
    }
    await mouseClick('.tools-trigger'); await ui.wait('document.querySelector(".pop-menu:popover-open")')
    await mouseClick('.tools-trigger'); await ui.wait('!document.querySelector(".pop-menu:popover-open")')
    await new Promise(resolve => setTimeout(resolve, 150))
    assert.equal(await ui.evaluate('!!document.querySelector(".pop-menu:popover-open")'), false, 'second click leaves the menu shut')
    // A press dragged off the button produces no click; the next keyboard activation must still open the menu.
    await mouseClick('.tools-trigger'); await ui.wait('document.querySelector(".pop-menu:popover-open")')
    await ui.evaluate(`document.querySelector('.tools-trigger').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));document.querySelector('.pop-menu:popover-open').hidePopover();void 0`)
    await ui.click('.tools-trigger'); await ui.wait('document.querySelector(".pop-menu:popover-open")')
    await ui.evaluate(`document.querySelector('.pop-menu:popover-open').hidePopover();void 0`)

    // Moving from a button to its own SVG retains the tooltip and its pending show timer.
    await ui.evaluate(`window.tipTarget=document.querySelector('${column} .player-toggle');window.tipText=tipTarget.getAttribute('title')||tipTarget.dataset.tipTitle;tipTarget.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}))`)
    await ui.wait('document.querySelector("[role=tooltip]").textContent===window.tipText')
    await ui.evaluate('tipTarget.querySelector("svg").dispatchEvent(new PointerEvent("pointerover",{bubbles:true,pointerType:"mouse",relatedTarget:tipTarget}))')
    await ui.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
    assert.equal(await ui.evaluate('document.querySelector("[role=tooltip]").textContent'), await ui.evaluate('window.tipText'))
    await ui.evaluate('document.body.dispatchEvent(new PointerEvent("pointerover",{bubbles:true,pointerType:"mouse"}))')
    await ui.wait('!document.querySelector("[role=tooltip]:popover-open")')

    // The payment panel opens at the button of the room it belongs to, names who gets the money,
    // and a 大航海 card goes to the official page instead of being selectable.
    await ui.click(`${column} .action-gift`); await ui.wait('document.querySelector(".gift-card.gift-guard")')
    const placed = await ui.evaluate(`(()=>{const p=document.querySelector(".floating-panel").getBoundingClientRect(),b=document.querySelector('${column} .action-gift').getBoundingClientRect();return {above:p.bottom<=b.top,overlaps:p.left<=b.right&&p.right>=b.left}})()`)
    assert.deepEqual(placed, { above: true, overlaps: true })
    assert.equal(await ui.evaluate('document.querySelector(".revenue-target.is-payee b").textContent'), room.anchorName)
    assert.equal(await ui.evaluate('!!document.querySelector(".guard-official")||document.querySelector(".gift-card.gift-guard").disabled'), false)
    const pagesBefore = openedPages.length
    await ui.click('.gift-card.gift-guard'); await until(() => openedPages.length === pagesBefore + 1, 'guard card opens the official page')
    await ui.wait('document.querySelector(".guard-notice")')
    assert.equal(await ui.evaluate('!!document.querySelector(".gift-card[aria-pressed=true]")'), false)
    // If the browser could not be opened, the panel says so instead of claiming it was.
    openPageFails = true
    await ui.click('.gift-card.gift-guard')
    await ui.wait('document.querySelector(".revenue-content .error")?.textContent.includes("无法打开浏览器") && !document.querySelector(".guard-notice")')
    openPageFails = false
    await ui.click('.floating-close'); await ui.wait('!document.querySelector(".floating-panel")')

    // The expanded SC history switches between amount and time order, and the choice is remembered.
    const endedSc = (id, price, minutes) => ({ roomId: 456, id, ts: Date.now() - minutes * 60_000, kind: 'superchat', uid: 500, uname: '观众', price, seconds: 60, endsAt: Date.now() - minutes * 60_000 + 60_000, text: id })
    send('room:events', [{ roomId: 456, events: [endedSc('sc-sort-dear', 500, 30), endedSc('sc-sort-recent', 30, 5)] }])
    await ui.wait(`document.querySelector('${column} .sc-history-toggle')`)
    await ui.click(`${column} .sc-history-toggle`); await ui.wait(`document.querySelector('${column} .sc-sort')`)
    await ui.wait(`!document.querySelector('${column} .sc-history-panel').getAnimations().some(animation=>animation.playState==='running')`)
    const historyOrder = `[...document.querySelectorAll('${column} .sc-history-list [data-event-id^=sc-sort-]')].map(e=>e.dataset.eventId).join()`
    assert.equal(await ui.evaluate(historyOrder), 'sc-sort-dear,sc-sort-recent')
    await ui.evaluate(`window.scReorders=[];window.scAnimateBefore=Element.prototype.animate;Element.prototype.animate=function(...args){if(this.matches('.sc-history-list > .ev-sc'))window.scReorders.push(this.dataset.eventId);return Reflect.apply(window.scAnimateBefore,this,args)};void 0`)
    await ui.click(`${column} .sc-sort button:nth-of-type(2)`); await ui.wait(`${historyOrder}==="sc-sort-recent,sc-sort-dear"`)
    if (await ui.evaluate('!matchMedia("(prefers-reduced-motion: reduce)").matches')) assert.equal(await ui.evaluate('window.scReorders.length>=2'), true, 'the very first history sort has positions to animate from')
    await ui.wait('JSON.parse(localStorage.getItem("displayPreferences.v2")).scHistorySort==="time"')
    await ui.click(`${column} .sc-sort button:nth-of-type(1)`); await ui.wait(`${historyOrder}==="sc-sort-dear,sc-sort-recent"`)
    await ui.click(`${column} .sc-history-toggle`)
    await ui.wait(`!document.querySelector('${column} .sc-history-list')`)
    await ui.click(`${column} .sc-history-toggle`); await ui.wait(`document.querySelector('${column} .sc-history-list')`)
    await ui.wait(`!document.querySelector('${column} .sc-history-panel').getAnimations().some(animation=>animation.playState==='running')`)
    await ui.evaluate('window.scReorders=[];void 0')
    await ui.click(`${column} .sc-sort button:nth-of-type(2)`); await ui.wait(`${historyOrder}==="sc-sort-recent,sc-sort-dear"`)
    if (await ui.evaluate('!matchMedia("(prefers-reduced-motion: reduce)").matches')) assert.equal(await ui.evaluate('window.scReorders.length>=2'), true, 'reopening history records fresh row positions')
    await ui.evaluate('Element.prototype.animate=window.scAnimateBefore;delete window.scAnimateBefore;delete window.scReorders;void 0')
    await ui.click(`${column} .sc-history-toggle`)

    // Live list: a long list keeps a way back to the top, and an opened room's card toggles it shut.
    const favorites = Array.from({ length: 30 }, (_, i) => ({ roomId: 98000 + i, name: '收藏' + i }))
    await ui.evaluate(`localStorage.setItem("favoriteRooms.v1",${JSON.stringify(JSON.stringify(favorites))});void 0`)
    await ui.click('.follow-trigger'); await ui.wait('document.querySelectorAll(".following-card").length===30')
    await ui.wait('document.querySelector(".directory-footer button")?.disabled===true')
    await ui.evaluate('document.querySelector(".community-body").scrollTop=400;void 0')
    await ui.wait('document.querySelector(".directory-footer button")?.disabled===false')
    assert.equal(await ui.evaluate('(()=>{const f=document.querySelector(".directory-footer").getBoundingClientRect(),s=document.querySelector(".community-body").getBoundingClientRect();return Math.abs(f.bottom-s.bottom)<2})()'), true, 'stays pinned while scrolling')
    await ui.click('.directory-footer button'); await ui.wait('document.querySelector(".community-body").scrollTop===0')
    await ui.click('.following-card'); await ui.wait(`document.querySelector('.room-slot[data-room-id="98000"]') && document.querySelector('.following-card.is-opened')`)
    assert.equal(await ui.evaluate(`document.querySelector('.following-card.is-opened').disabled`), false)
    await ui.click('.following-card.is-opened'); await ui.wait(`!document.querySelector('.room-slot[data-room-id="98000"]') && !document.querySelector('.following-card.is-opened')`)
    await ui.evaluate('localStorage.removeItem("favoriteRooms.v1");void 0')
    await ui.click('.community-heading .icon-btn'); await ui.wait('!document.querySelector(".community-backdrop:not([hidden])")')

    await require('./preferences-ui.cjs')({ ui, win, dir, preferenceExportPath, preferenceBackupPath,
      chooseFile: path => { preferenceImportPath = path }, holdBackup: () => {
        preferenceBackupGate = new Promise(resolve => { releasePreferenceBackup = resolve })
        return () => { releasePreferenceBackup(); preferenceBackupGate = undefined }
      }, settingsStore })

    // Reloading while a task runs is the main process's question; the renderer only has to survive the answer.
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
    releasePreferenceBackup?.()
    releaseSearch?.()
    releaseMount?.()
    releasePost?.(); scheduler.dispose(); planner.dispose(); reservations.dispose(); overlay.dispose(); ledger.close()
    if (win && !win.isDestroyed()) win.destroy()
    for (const channel of channels) ipcMain.removeHandler(channel)
  }
}
