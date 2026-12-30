// A fresh React/preload/service fixture per scenario. All Bilibili reads and writes are local fixtures.
const { ipcMain } = require('electron')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { page, trapErrors } = require('./ui.cjs')

// `payments`: whether the fixture account starts with payments switched on. A real install starts locked; most
// scenarios are about something else and begin unlocked, the payment scenario walks through the lock itself.
module.exports = async ({ dir, built, url }, { guide = false, shell = false, payments = true, egg = false } = {}) => {
  const load = name => require(join(built, `main/${name}.js`))
  const room = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: '集成检查', liveStatus: 0, historyBefore: 1, superChats: [] }
  const image = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="pink"/></svg>').toString('base64')
  const sticker = { id: 'room-sticker', name: '房间表情', image, kind: 'standalone', allowed: true, width: 60, height: 60 }
  const catalog = { roomId: 456, uid: 123, packs: Array.from({ length: 18 }, (_, i) => ({ id: 'pack-' + i, name: '表情包' + i, cover: image, recentIds: [],
    emoticons: [sticker, { ...sticker, id: 'inline:[笑]', name: '笑', kind: 'inline', text: '[笑]' }, { ...sticker, id: 'locked', name: '未解锁', allowed: false, unlockText: '需要舰长' }] })) }
  const data = { rooms: new Set(), joins: [], sends: [], stickers: [], sentDanmaku: [], openedPages: [], rankReads: [], historySearches: [], catalogReads: [], emoticonReads: [],
    sendOutcome: {}, emoteOutcome: {}, lotteries: [], lotteryPopup: false, postCount: 0, qualification: 'unknown',
    dictionary: { enabled: true, words: [], disabled: [], allow: [], sources: [] }, archivedRooms: [],
    historyRead: () => ({ events: [], before: 1, hasMore: false }), importPath: null, openPageFails: false,
    // Favorites' dynamics: the scenario pushes states itself; these record what the renderer asked for.
    dynamics: { status: 'off', authors: [], resolving: 0, items: [], authorRead: {}, unread: 0, hasMore: false },
    dynamicsReads: [], dynamicsAuthors: [], dynamicsRefreshes: 0, dynamicsMoreCalls: [], dynamicsMore: { added: 0, hasMore: false },
    // Likes and comments: every call is recorded; the scenario sets what each read returns.
    interactions: [], dynamicDetail: id => data.dynamics.items.find(item => item.id === id),
    replyPage: () => ({ items: [], pinned: [], total: 0, page: 1, hasMore: false }), replyChildren: () => ({ items: [], total: 0, page: 1, hasMore: false }),
    replyPosted: () => null, likeGate: undefined, replyEmotes: { packs: [] }, statsCalls: [],
    // 设置 → 关于 → 存储.
    storage: { cacheBytes: 341 * 1048576, recordsBytes: 174 * 1048576, otherBytes: 600000, recordsFolder: dir, recordsCustom: false }, cacheClears: 0, pickedRecords: null,
    // 录像: the page's side only. What a start, a stop or a change is answered with is this state; the scenario changes
    // it and pushes it the way the main process does while files grow.
    recorder: { settings: { qn: 10000, splitMinutes: 0, autoRooms: [] }, folder: 'C:\\Users\\测试\\Videos\\Kaleido', custom: false, recordings: [], finished: [], preview: { liveStatus: 1, freeBytes: 256 * 1073741824 }, calls: [], refuse: '' } }
  const recorderSnapshot = () => ({ settings: { ...data.recorder.settings, autoRooms: [...data.recorder.settings.autoRooms], ...(data.recorder.custom ? { folder: data.recorder.folder } : {}) },
    folder: data.recorder.folder, defaultFolder: 'C:\\Users\\测试\\Videos\\Kaleido', recordings: data.recorder.recordings.map(item => ({ ...item })), finished: data.recorder.finished.map(item => ({ ...item })),
    ...(data.recorder.space && { space: data.recorder.space }),
    ...(data.recorder.watched ? { watched: data.recorder.watched.map(item => ({ ...item })) } : {}), ...(data.recorder.liveCheck ? { liveCheck: { ...data.recorder.liveCheck } } : {}) })
  data.recorderPush = () => send('recorder:changed', recorderSnapshot())
  const channels = [], checks = [], settingsStore = new (load('settings').SettingsStore)(join(dir, 'settings.json'))
  const { readPreferences, writePreferences } = load('preferences-files')
  const preferenceExportPath = join(dir, 'preferences-export.json'), preferenceBackupPath = join(dir, 'preferences-backup.json')
  let win, picture, releaseMount, mountRequested = false, reveals = 0, expectedEntryFailures = 0
  const send = (channel, value) => win.webContents.send(channel, value)
  const planner = new (load('risk-planner').RiskPlannerService)(join(built, 'main/risk-worker.js'))
  const scheduler = new (load('auto-send').AutoSendService)({ planner, dictionary: () => data.dictionary, uid: () => 123,
    hasRoom: id => data.rooms.has(id), room: () => room, config: async () => ({ canSend: true, maxLength: 20 }), availableIn: () => 0,
    // `data.autoSendError`: how the next 独轮车 sends fail (thrown after the last check, as B 站's refusal would be).
    send: async (_id, text, check) => { check(); if (data.autoSendError) throw data.autoSendError; data.sends.push(text); return {} }, emoticons: async () => catalog,
    sendEmoticon: async (_id, id, check) => { check(); data.stickers.push(id); return {} }, publish: value => send('auto-send:changed', value) })
  const ledger = new (load('ledger').LedgerService)({ getUid: () => 123, db: new (load('ledger-db').SqliteLedgerDb)(join(dir, 'ledger.sqlite')),
    publish: () => {}, publishUpdate: value => send('ledger:update', value), onError: error => { throw error } })
  const revenue = new (load('bili/revenue').RevenueService)({
    room: async () => ({ ...room, anchorUid: data.payeeUid ?? room.anchorUid }), wallet: async () => ({ gold: data.walletGold ?? 100000 }),
    gifts: async () => ({ tabs: [{ id: 'guard', name: '航海', giftIds: [10003] }, { id: 'gift', name: '礼物', giftIds: [35638] }], gifts: [{ id: 10003, name: '舰长', image, unitGold: 198000,
      coinType: 'gold', maxQuantity: 1, disabledReason: '大航海需要独立购买流程，请在 B 站操作', guardDescription: '开通1个月舰长' },
    // A card with sub-options: one dearer, one not unlocked yet.
    { id: 35638, name: '送花花', image, unitGold: data.giftUnitGold ?? 1000, coinType: 'gold', maxQuantity: 5000, presets: [1], variants: [{ giftId: 35640, label: '贴贴' }, { giftId: 35639, label: '摸摸头' }] },
    { id: 35640, name: '贴贴', image, unitGold: 1500, coinType: 'gold', maxQuantity: 5000, presets: [1, 10] },
    { id: 35639, name: '摸摸头', image, unitGold: 1500, coinType: 'gold', maxQuantity: 1, disabledReason: '粉丝团 5 级解锁' }] }), bag: async () => data.bag ?? [],
    // B 站's answer as BiliApiError carries it (an Error with its code): bili/http is not one of the integration build's files.
    tiers: async () => { if (data.tiersError) throw new Error(data.tiersError); if (data.scClosed) throw Object.assign(new Error('该房间未开通留言功能! [100001]'), { code: 100001 }); return tierList() },
    post: async (_room, _path, form, beforePost) => {
      beforePost(); data.postCount++; data.lastPost = form
      if (form.gift_id === undefined) assert.equal(form.pay_gold, data.expectGold ?? 30000)
      await data.postGate
      return { code: 0, data: { status: 5, order_id: 'local-order' } }
    },
  }, async () => ({ uid: 123, csrf: 'fixture' }), Date.now, ledger, uid => paymentConsent.allowed(uid), uid => paymentConsent.confirmations(uid), uid => paymentConsent.revision(uid))
  function tierList() { return load('bili/revenue-api').parseSuperChatConfig({ rate: 1000, price_configs: [
      { id: 2, price: 2, limit: 40, second: 5, type_detail: data.qualification === 'unknown' ? {} : { can_buy: data.qualification === 'available', not_buy_desc: '今日已用' } },
      ...(data.tier30Disabled ? [] : [{ id: 30, price: 30, limit: 40, second: data.tier30Seconds ?? 60 }]) ] }) }
  const paymentConsent = new (load('payment-consent').PaymentConsentStore)(join(dir, 'payment-consent.json'))
  if (payments) await paymentConsent.set(123, true)
  const reservations = new (load('sc-reservations').ScReservationService)({ uid: () => 123, catalog: id => revenue.catalog(id, 'superchat', true),
    roomInfo: async () => room, watch: (_room, status) => { data.watchStatus = status; return () => {} },
    pay: () => assert.fail('cancelled reservation must not pay'), paymentsAllowed: uid => paymentConsent.allowed(uid),
    paymentVersion: uid => paymentConsent.revision(uid), paymentBusy: () => revenue.isAnyPaying(),
    countdownVisible: id => !!data.visibleCountdowns?.includes(id),
    publish: value => send('sc-reservation:changed', value) })
  const overlay = new (load('overlay').OverlayService)({ file: join(dir, 'overlay.json'),
    displays: () => ({ workAreas: [{ x: 0, y: 0, width: 1920, height: 1080 }], primary: { x: 0, y: 0, width: 1920, height: 1080 } }),
    shortcuts: { register: () => true, unregister: () => {} },
    createWindow: bounds => {
      picture = load('overlay-window').createOverlayWindow(bounds, { offscreen: true, preload: join(built, 'preload/index.js'), load: view => { void view.loadURL(url + '#overlay') } })
      checks.push(trapErrors(picture.webContents)); return picture
    }, publish: value => send('overlay:changed', value) })
  const searchPage = (query, seq) => ({ hits: [{ seq, roomId: query.roomId || 456, roomName: '房间' + (query.roomId || 456),
    event: { kind: query.kinds?.[0] || 'danmaku', roomId: query.roomId || 456, id: 'search-' + seq, ts: seq, uid: 6, uname: '搜索观众', text: '搜索内容' } }], hasMore: true, before: seq, indexing: false })
  const settingsView = value => {
    if (!data.legacySettings) return value
    const { blockLotteryDanmaku, ...legacy } = value
    return legacy
  }
  for (const [channel, fn] of Object.entries({
    // `data.auth`: what the next check answers; logging out is counted and answered as the main process does.
    'auth:status': () => data.auth ?? ({ loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } }),
    'auth:logout': () => { data.logouts = (data.logouts ?? 0) + 1 },
    'settings:get': () => settingsView(settingsStore.get()),
    'settings:update': async value => {
      if (data.legacySettings && Object.hasOwn(value, 'blockLotteryDanmaku')) throw Error('旧版主进程拒绝未知设置')
      return settingsView(await settingsStore.update(value))
    },
    'settings:record-room': (roomId, on) => settingsStore.recordRoom(roomId, on),
    'settings:keep-room': (roomId, days) => settingsStore.keepRoom(roomId, days),
    'recorder:get': () => recorderSnapshot(),
    'recorder:start': (roomId, options) => {
      data.recorder.calls.push(options === undefined ? ['start', roomId] : ['start', roomId, options])
      if (data.recorder.refuse) throw Error(data.recorder.refuse)
      data.recorder.recordings.push({ roomId, name: '主播' + roomId, phase: 'connecting', auto: false, startedAt: Date.now(), bytes: 0, ms: 0, files: 0, ...(options ?? {}), ...(data.recorder.startAs ?? {}) })
      return recorderSnapshot()
    },
    'recorder:stop': roomId => { data.recorder.calls.push(['stop', roomId]); data.recorder.recordings = data.recorder.recordings.filter(item => item.roomId !== roomId); return recorderSnapshot() },
    'recorder:auto': (roomId, on, fromNext) => { data.recorder.calls.push(fromNext === undefined ? ['auto', roomId, on] : ['auto', roomId, on, fromNext]); const rooms = data.recorder.settings.autoRooms.filter(id => id !== roomId); data.recorder.settings.autoRooms = on ? [...rooms, roomId] : rooms; return recorderSnapshot() },
    'recorder:configure': patch => { data.recorder.calls.push(['configure', patch]); Object.assign(data.recorder.settings, patch); return recorderSnapshot() },
    'recorder:choose-folder': () => { data.recorder.calls.push(['choose']); data.recorder.folder = 'E:\\直播录像'; data.recorder.custom = true; return recorderSnapshot() },
    'recorder:reset-folder': () => { data.recorder.calls.push(['reset']); data.recorder.folder = 'C:\\Users\\测试\\Videos\\Kaleido'; data.recorder.custom = false; return recorderSnapshot() },
    'recorder:reveal': roomId => { data.recorder.calls.push(['reveal', roomId]) },
    'recorder:preview': () => { if (data.recorder.preview === 'fail') throw Error('读不到'); return { ...data.recorder.preview } },
    'preferences:export': async value => { await writePreferences(preferenceExportPath, value, '0.0.0-test'); return preferenceExportPath },
    'preferences:import': () => data.importPath ? readPreferences(data.importPath) : null,
    'preferences:backup': async value => { await data.backupGate; return writePreferences(preferenceBackupPath, value, '0.0.0-test') },
    'preferences:read-backup': () => readPreferences(preferenceBackupPath),
    'room:emoticons': (id, refresh) => { data.emoticonReads.push({ id, refresh }); return catalog },
    'live:watch': () => [], 'live:recent': uid => data.recent?.(uid) ?? [], 'history:rooms': () => data.archivedRooms,
    'dynamics:state': open => open === false ? data.dynamics.unread : data.dynamics, 'dynamics:read': uid => { data.dynamicsReads.push(uid ?? null) },
    'dynamics:refresh': uid => { data.dynamicsRefreshes++; data.dynamicsRefreshUid = uid },
    'dynamics:more': (...args) => { data.dynamicsMoreCalls.push(args); return data.dynamicsMore },
    'dynamics:author': uid => { data.dynamicsAuthors.push(uid) },
    'dynamics:detail': id => { data.interactions.push(['detail', id]); const item = data.dynamicDetail(id); if (!item) throw Error('这条动态无法显示'); return item },
    'dynamics:like': async (id, liked) => { data.interactions.push(['like', id, liked]); await data.likeGate; return { liked } },
    'dynamics:stats': ids => { data.statsCalls.push(ids) },
    'replies:list': (target, sort, page) => { data.interactions.push(['list', target, sort, page ?? 1]); return data.replyPage(target, sort, page ?? 1) },
    'replies:children': (target, root, page) => { data.interactions.push(['children', target, root, page ?? 1]); return data.replyChildren(target, root, page ?? 1) },
    'replies:like': (target, rpid, liked) => { data.interactions.push(['reply-like', target, rpid, liked]) },
    'replies:post': (target, message, reply) => { data.interactions.push(['post', target, message, reply ?? null]); return data.replyPosted(message, reply) },
    'replies:emotes': refresh => { data.interactions.push(refresh ? ['emotes', 'refresh'] : ['emotes']); return data.replyEmotes },
    'replies:charge-emotes': (up, refresh) => { data.interactions.push(refresh ? ['charge-emotes', up, 'refresh'] : ['charge-emotes', up]); return data.replyChargeEmotes?.(up) ?? null },
    'history:page': (...args) => data.historyRead(...args), 'history:clear': roomId => send('history:cleared', roomId),
    // `data.searchResult(query)`: what the next requests answer instead of one hit each.
    'history:search': async query => { data.historySearches.push(query); const result = data.searchResult?.(query) ?? searchPage(query, 100 - data.historySearches.length); await data.searchGate; return result },
    // `data.expiredCount`: what a keep-for limit would remove now (an Error: the count fails; null: the records'
    // folder is not connected); each request is kept, with everything it passed.
    'history:expired-count': (...asked) => { (data.expiredCounts ??= []).push(asked); if (data.expiredCount instanceof Error) throw data.expiredCount; return data.expiredCount === undefined ? 0 : data.expiredCount },
    'history:context': (id, seq, around) => data.historyContext?.(id, seq, around) ?? { events: [], hitId: '', before: seq },
    'history:export-state': () => data.getExport?.() ?? null,
    'history:export': options => data.exportFile(options),
    'history:export-cancel': id => data.cancelExport(id),
    'history:sessions': roomId => data.historySessions?.(roomId) ?? [],
    'player:attach': () => [], 'player:detach': () => {}, 'player:view-state': () => undefined,
    'player:ui-state': () => undefined, 'popout:state': () => ({ open: false }),
    // These suites stub the players (nothing is ever attached, so nothing plays); the page declares itself the pictures'
    // host as the app's does. player-dom.ts is not here: the picture windows it would allow are refused below.
    'player:host': () => ({ hidden: false }),
    'player:playback-state': () => data.playback ?? ({ mode: 'multi-single', limit: 3, rooms: [], revision: 0 }),
    // `data.assets`: Bilibili's decorations for a scenario that draws them (the hover walk's bubble picture).
    'assets:get': () => data.assets ?? ({ wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }),
    'display:update': value => overlay.setDisplay(value),
    // `data.joinGate(id)`: a scenario holds a join open (and decides how it ends) to act while the room is still opening.
    'room:join': async input => { const id = Number(input); data.joins.push(id); await data.joinGate?.(id); data.rooms.add(id); return { ...room, roomId: id } },
    'room:leave': id => { if (id === data.failLeave) throw Error('模拟退出失败'); if (revenue.isPaying(id)) throw Error('付款正在处理'); data.rooms.delete(id); scheduler.leave(id); overlay.roomClosed(id) },
    // What the page keeps once it has restored its rooms (room-reconcile.ts closes the rest of a reloaded page's rooms).
    'room:reconcile': keep => { (data.reconciled ??= []).push(keep); return [] },
    'room:send-config': async id => { await data.configGate; await data.readConfig?.(id); return { canSend: true, maxLength: 20 } },
    'room:send-danmaku': (id, text, reply) => {
      data.sentDanmaku.push(text)
      data.onSend?.(id, text, reply)
      if (data.sendOutcome instanceof Error) throw data.sendOutcome
      return data.sendOutcome
    },
    'room:send-emoticon': (_id, id) => { data.stickers.push(id); return data.emoteOutcome },
    // `data.autoSendList` / `data.reservationList`: what the lists answer instead, for a step that needs them empty.
    'auto-send:list': () => data.autoSendList ?? scheduler.list(), 'auto-send:state': id => scheduler.state(id),
    'auto-send:start': value => scheduler.start(value), 'auto-send:control': (id, action) => scheduler.control(id, action),
    'risk-dictionary:get': () => data.dictionary, 'risk-dictionary:preview': (text, limit, mode) => planner.preview(text, limit, data.dictionary, mode),
    'risk-dictionary:update': value => { data.dictionary = value; scheduler.dictionaryUpdated(); send('risk-dictionary:changed', value); return value },
    'revenue:catalog': (id, source, fresh) => { data.catalogReads.push({ id, source }); return revenue.catalog(id, source, fresh) },
    'revenue:prepare': value => revenue.prepare(value),
    'revenue:confirm': (id, amount, direct) => {
      data.lastDirect = direct
      return revenue.confirm(id, amount, undefined, direct === true ? 'direct' : 'manual')
        .catch(error => ({ state: 'failed', message: `未发送：${error.message}` }))
    },
    'revenue:cancel': id => revenue.cancel(id),
    'ledger:get': () => data.ledgerRead ? data.ledgerRead() : ledger.snapshot(), 'sc-reservation:list': () => data.reservationList ?? reservations.list(),
    // As in the main process: a report may start a countdown waiting to be seen.
    'sc-reservation:visible': ids => { data.visibleCountdowns = ids; reservations.countdownSeen() },
    'sc-reservation:create': value => reservations.create(value), 'sc-reservation:cancel': id => reservations.cancel(id),
    'payments:get': uid => paymentConsent.enabledAt(uid),
    'payments:set': (uid, on) => { assert.equal(uid, 123); const saved = paymentConsent.set(uid, on); if (on === false) { revenue.invalidateConfirmations(); reservations.cancelPayments(uid) } return saved },
    'payments:confirmations': uid => paymentConsent.confirmations(uid),
    'payments:set-confirmations': (uid, value) => { assert.equal(uid, 123); return paymentConsent.setConfirmations(uid, value) },
    'overlay:state': () => overlay.state(), 'overlay:open': id => overlay.open(id, room.anchorName),
    'overlay:close': () => overlay.close(), 'overlay:lock': locked => overlay.setLocked(locked), 'overlay:update': value => overlay.update(value),
    'overlay:resize': (width, height) => overlay.resize(width, height),
    'overlay:video-preview': position => overlay.previewVideoPosition(position),
    'app:info': () => ({ version: data.update?.current ?? '0.0.0-test', electron: '1', chrome: '2', node: '3', system: 'test', dataPath: dir }),
    'app:notify-update': version => { (data.updateAlerts ??= []).push(version) },
    'storage:problem': () => undefined, 'storage:info': () => data.storage, 'app:check-update': (repository, force) => { data.updateChecks = [...(data.updateChecks ?? []), [repository, force ?? null]]; if (data.updateFailure && force === true) throw new Error(data.updateFailure); return data.update ?? { current: '1.0.0', checkedAt: 0 } },
    // 设置 → 关于 → 下载并更新: the page's side only. The scenario holds the download open, pushes progress and decides how it ends.
    'app:download-update': async (repository, tag) => { data.updateDownloads = [...(data.updateDownloads ?? []), [repository, tag]]; await data.downloadGate; if (data.downloadFailure) throw new Error(data.downloadFailure); return { staged: String(tag).replace(/^v/, '') } },
    'app:cancel-update': () => { data.updateCancels = (data.updateCancels ?? 0) + 1 },
    'app:relaunch': () => { data.relaunches = (data.relaunches ?? 0) + 1 },
    'storage:compact': async () => { await data.compactHold; return (data.storage = { ...data.storage, recordsBytes: data.storage.recordsBytes - 60 * 1048576 }) },
    'storage:clear-cache': () => { data.cacheClears++; return (data.storage = { ...data.storage, cacheBytes: 0 }) },
    'storage:choose-records': () => data.pickedRecords ? (data.storage = { ...data.storage, recordsPending: data.pickedRecords }) : null,
    'storage:reset-records': () => { const { recordsPending, ...rest } = data.storage; return (data.storage = rest) },
    'lottery:state': id => ({ roomId: id, lotteries: data.lotteries, icon: true, popup: data.lotteryPopup }),
    'room:open-page': id => { if (data.openPageFails) throw Error('没有默认浏览器'); data.openedPages.push(id) },
    'community:room': input => ({ ...room, roomId: Number(input) }),
    // As CommunityService.roomStates: the batch read, no avatars. `data.roomStateReads`: each request's rooms.
    'community:room-states': ids => { (data.roomStateReads ??= []).push(ids); return { rooms: ids.map(id => ({ roomId: id, anchorName: room.anchorName, title: room.title, liveStatus: room.liveStatus, fetchedAt: Date.now() })), failed: [] } },
    'clipboard:copy': text => { if (data.copyError) throw Error('剪贴板不可用'); data.copied = text },
    'window:fullscreen': () => false,
    'community:rank': (_id, kind) => { data.rankReads.push(kind); return Promise.resolve(data.readRank?.(kind)).then(() => ({ kind, count: kind === 'today' ? 0 : 7000, fetchedAt: Date.now(),
      ...(kind === 'today' ? { scoresUnavailable: true } : {}), entries: [{ uid: 5, name: '榜一', rank: 1, score: kind === 'today' ? 0 : 300, ...data.rankLeader }, { uid: 123, name: '测试账号', rank: 2, score: kind === 'today' ? 0 : 20 }] })) },
    'session-rank:get': id => ({ roomId: id, startedAt: Date.now(), interrupted: true, totalGold: 30000, entries: [{ key: 'u5', uid: 5, name: '榜一', paidGold: 30000, giftGold: 30000, superChatGold: 0, guardGold: 0, ...data.rankLeader }] }),
  })) {
    channels.push(channel); ipcMain.handle(channel, async (_event, ...args) => {
      try { return { ok: true, data: await fn(...args) } } catch (error) { return { ok: false, error: error.message } }
    })
  }
  let disposal
  const dispose = () => disposal ??= (async () => {
    const contents = [win?.webContents, picture?.webContents].filter(value => value && !value.isDestroyed())
    const closed = contents.map(value => new Promise(resolve => value.once('destroyed', resolve)))
    releaseMount?.(); scheduler.dispose(); planner.dispose(); reservations.dispose(); overlay.dispose(); ledger.close()
    if (win && !win.isDestroyed()) win.destroy()
    // Finish the outgoing renderer and its queued IPC before removing this fixture's handlers.
    await Promise.all(closed); await new Promise(setImmediate)
    for (const channel of channels) ipcMain.removeHandler(channel)
  })()
  try {
    await ledger.ready()
    win = load('layered-window').createLayeredWindow({ show: false, width: 1050, height: 820,
      webPreferences: { preload: join(built, 'preload/index.js'), additionalArguments: ['--kaleido-main-ui'], contextIsolation: true, sandbox: true, offscreen: true, backgroundThrottling: false } })
    const ui = page(win.webContents)
    // As app-window.ts refuses every window but the pictures' own, which nothing here plays.
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    checks.push(trapErrors(win.webContents, message => {
      if (expectedEntryFailures && message.includes('[startup] 界面加载失败') && message.includes('Failed to fetch dynamically imported module')) { expectedEntryFailures--; return true }
      return false
    }))
    win.show = () => { reveals++ }; load('startup').prepareStartup(win)
    win.webContents.on('did-navigate', () => scheduler.reset())
    const localOnly = (request, done) => done({ cancel: !request.url.startsWith(url) })
    if (shell) {
      const gate = new Promise(resolve => { releaseMount = resolve })
      win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => {
        if (new URL(request.url).pathname === '/src/mount.tsx') { mountRequested = true; void gate.then(() => localOnly(request, done)) } else localOnly(request, done)
      })
    }
    await win.loadURL(url)
    // The follow card would pop out over the top-right corner of every scenario; it reads this after the guide closes.
    if (!egg) await win.webContents.executeJavaScript('localStorage.setItem("followEgg.seen.v1","1");void 0')
    const context = { ui, win, dir, url, room, data, image, sticker, catalog, send, scheduler, ledger, overlay, reservations, revenue, settingsStore, paymentConsent, dispose,
      preferenceExportPath, preferenceBackupPath, picture: () => picture, reveals: () => reveals, mountRequested: () => mountRequested,
      releaseMount: () => { releaseMount(); win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, localOnly) },
      entryFailure: value => {
        if (value) expectedEntryFailures++
        win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, value
          ? (request, done) => new URL(request.url).pathname === '/src/mount.tsx' ? done({ cancel: true }) : localOnly(request, done) : localOnly)
      },
      join: async (id = 456) => { await ui.fill('.join-form input', String(id)); await ui.evaluate('document.querySelector(".join-form").requestSubmit()'); await ui.wait(`document.querySelector('.room-slot[data-room-id="${id}"]')`) },
      reload: async () => {
        await new Promise(resolve => { win.webContents.once('did-finish-load', resolve); win.webContents.reload() })
        await ui.wait('document.querySelector(".account-name")')
      },
      assertClean: () => { for (const check of checks) check() },
    }
    if (!shell) await ui.wait('document.querySelector(".account-name")')
    if (!guide) { await ui.click('.tour-skip'); await ui.wait('!document.querySelector(".tour")') }
    if (!shell) await ui.evaluate('document.startViewTransition=undefined;void 0')
    return context
  } catch (error) { await dispose(); throw error }
}
