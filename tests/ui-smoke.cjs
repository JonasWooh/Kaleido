// Hidden Electron smoke test with a fake IPC backend. No Bilibili traffic or real payments.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const { join } = require('node:path')
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')

app.setPath('userData', mkdtempSync(join(tmpdir(), 'laplace-ui-smoke-')))
app.disableHardwareAcceleration()
const workspaceRoot = join(__dirname, '..')
const root = process.env.LAPLACE_UI_APP_ROOT || workspaceRoot
const results = join(workspaceRoot, 'test-results')
mkdirSync(results, { recursive: true })
const room = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: '离线测试直播间', liveStatus: 0 }
let confirms = 0
let prepares = 0
let wallet = 128000
let catalogError = false
let catalogReads = 0
let assetRequests = 0
let qrStarts = 0
let emoticonRequests = 0
let textSends = 0
let emoticonSends = 0
let emoticonError = false
let emoticonSendError = false
let win
const quotes = new Map()
const gifts = [
  { id: 10, name: '柠檬冰淇淋茶', unitGold: 28000, maxQuantity: 99, coinType: 'gold', presets: [1, 10, 100] },
  { id: 11, name: '豪华礼物', unitGold: 198000, maxQuantity: 10, coinType: 'gold', presets: [1] },
  { id: 12, name: '舰长一号', unitGold: 198000, maxQuantity: 1, coinType: 'gold', guardDescription: '会为你开通 1 个月舰长', disabledReason: '请在 B 站独立购买' },
  { id: 13, name: '亲密之旅', unitGold: 50000, maxQuantity: 1, coinType: 'gold', corner: '亲密度', disabledReason: '收集亲密度，解锁赠送权益' },
  { id: 14, name: '九秋飞仙', unitGold: 3000000, maxQuantity: 10, coinType: 'gold', corner: '秋日', warning: '金风雅会活动限定礼物' },
]
const tabs = [
  { id: 'gift', name: '礼物', giftIds: [10, 11, 12] },
  { id: 'tab-9', name: '粉丝团', giftIds: [13, 10, 14] },
  { id: 'tab-2', name: '航海', giftIds: [12] },
]
const bag = { id: 20, name: '背包礼物', unitGold: 0, maxQuantity: 3, availableQuantity: 3, bagId: 30, coinType: 'silver', presets: [1] }
const tiers = [{ id: 40, price: 30, level: 1, maxLength: 20, seconds: 60 }]

// The test blocks all network traffic, so decoration assets are inline SVGs standing in for the hdslb images.
const svg = (w, h, body) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`)}`
const bubbleArt = (fill) => svg(114, 84, `<rect width="114" height="84" rx="26" fill="${fill}"/>`)
const styleAssets = {
  wealthMedals: Object.fromEntries([12, 29, 41].map((lv) => [lv, svg(36, 16,
    `<rect width="36" height="16" rx="8" fill="${lv > 40 ? '#f2a516' : '#6c7cf5'}"/><text x="22" y="12" font-size="11" font-family="Arial" font-weight="700" fill="#fff">${lv}</text>`)])),
  bubbles: {
    42: { title: '提督专属气泡框', light: { url: bubbleArt('#e4d6ff'), width: 114, height: 84 }, dark: { url: bubbleArt('#3b2d5c'), width: 114, height: 84 } },
    43: { title: '舰长专属气泡框', light: { url: bubbleArt('#d6e6ff'), width: 114, height: 84 }, dark: { url: bubbleArt('#22395e'), width: 114, height: 84 } },
  },
  guardIcons: Object.fromEntries([[1, '#ff9d2e'], [2, '#b07bff'], [3, '#47a6ff']].map(([lv, c]) => [lv,
    svg(40, 40, `<circle cx="20" cy="20" r="18" fill="${c}" stroke="#fff" stroke-width="3"/>`)])),
  rankIcons: {},
}
const medal = (name, level, start, extra = {}) => ({ name, level, lighted: true, guardLevel: 0,
  colors: { start: `${start}99`, end: `${start}99`, border: `${start}99`, level: `${start}E6`, text: '#FFFFFF' }, ...extra })
const chatEvents = (() => {
  let n = 0
  const base = (kind, extra) => ({ kind, id: `style-${n++}`, roomId: 456, ts: Date.UTC(2026, 9, 24, 12, 30, n), ...extra })
  return [
    base('system', { text: '直播开始了' }),
    base('danmaku', { uid: 1, uname: '路过的观众', text: '来了来了', guardLevel: 0, isAdmin: false, wealthLevel: 12, medal: medal('小粉螺', 13, '#3FB4F6') }),
    base('danmaku', { uid: 2, uname: '尾白狐', text: '舰长专属气泡！', guardLevel: 3, isAdmin: false, wealthLevel: 29, onlineRank: 1,
      bubble: { id: 43, color: '#1453BAFF' }, medal: medal('小粉螺', 27, '#4C7DFF', { guardLevel: 3, colors: { start: '#4C7DFF99', end: '#4C7DFF99', border: '#58A1F8', level: '#4C7DFFE6', text: '#FFFFFF' } }) }),
    base('danmaku', { uid: 3, uname: '_smrm_', text: '我决定表现出自己的歉意与反省。', guardLevel: 2, isAdmin: false, wealthLevel: 41,
      bubble: { id: 42, color: '#6A1FB8FF' }, medal: medal('小粉螺', 41, '#9660E5', { guardLevel: 2 }) }),
    base('danmaku', { uid: 4, uname: '房管小助手', text: '注意弹幕礼仪哦', guardLevel: 0, isAdmin: true, medal: { ...medal('大母鹅', 28, '#919298'), lighted: false } }),
    base('danmaku', { uid: 10, uname: '总督大人', text: '这条没有气泡数据', guardLevel: 1, isAdmin: false }),
    base('danmaku', { uid: 123, uname: '测试账号', text: '这是我自己发的弹幕', guardLevel: 0, isAdmin: false, wealthLevel: 12 }),
    base('gift', { uid: 5, uname: '投喂者', action: '投喂', giftName: '小花花', num: 1, coinType: 'gold', totalCoin: 100, medal: medal('小粉螺', 9, '#5FC7F4'),
      giftImage: svg(48, 48, '<circle cx="24" cy="24" r="16" fill="#ff8fb3"/>') }),
    base('gift', { uid: 6, uname: '甜滋滋爱好者', action: '投喂', giftName: '甜滋滋', num: 10, coinType: 'gold', totalCoin: 50000,
      giftImage: svg(48, 48, '<rect x="10" y="10" width="28" height="28" rx="8" fill="#ffc94d"/>') }),
    base('gift', { uid: 7, uname: '大佬', action: '投喂', giftName: '梦幻游乐园', num: 1, coinType: 'gold', totalCoin: 3000000, medal: medal('小粉螺', 51, '#E85A4F', { guardLevel: 1 }),
      giftImage: svg(48, 48, '<path d="M24 6l6 12 13 2-9 9 2 13-12-6-12 6 2-13-9-9 13-2z" fill="#ffb027"/>') }),
    base('superchat', { uid: 8, uname: '天使之吻', text: '主播今天的歌太好听了！', price: 100, colors: { header: '#FFF1C5', body: '#E2B52B', price: '#ECCF75', text: '#FFFFFF' }, medal: medal('小粉螺', 44, '#E85A4F') }),
    base('guard', { uid: 9, uname: '新舰长', guardLevel: 3, num: 1, unit: '月', price: 198000 }),
  ]
})()

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try { return { ok: true, data: await fn(...args) } }
    catch (error) { return { ok: false, error: error.message } }
  })
}
handle('live:watch', () => [])
handle('auto-send:state', () => null)
handle('auth:status', () => ({ loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } }))
let saveDanmaku = true
let saveIntervalSeconds = 30
handle('settings:get', () => ({ saveDanmaku, saveIntervalSeconds }))
handle('settings:update', (patch) => {
  saveDanmaku = patch.saveDanmaku ?? saveDanmaku
  saveIntervalSeconds = patch.saveIntervalSeconds ?? saveIntervalSeconds
  return { saveDanmaku, saveIntervalSeconds }
})
handle('history:page', () => ({ events: [], before: 1, hasMore: false }))
handle('history:clear', () => {})
handle('history:rooms', () => [])
handle('clipboard:copy', () => {})
handle('auth:logout', () => {})
handle('auth:start-qr', () => { qrStarts++; return { url: 'https://example.invalid/startup-test', key: 'offline-test' } })
handle('auth:poll-qr', () => ({ state: 'waiting' }))
// SCs already pinned when the room opens: expected order is ¥100, ¥50, then the two ¥30 newest first.
const activeSuperChats = () => {
  const now = Date.now()
  const sc = (id, uname, price, agoSeconds) => ({ kind: 'superchat', id: `sc-${id}`, roomId: 456, ts: now - agoSeconds * 1000,
    uid: id, uname, text: `${uname} 的醒目留言`, price, seconds: 3600, endsAt: now - agoSeconds * 1000 + 3_600_000 })
  return [sc(901, '早来的三十', 30, 40), sc(902, '一百块', 100, 30), sc(903, '后来的三十', 30, 10), sc(904, '五十块', 50, 20)]
}
handle('room:join', async (input) => {
  // The second room resolves slowly enough to observe its placeholder column.
  if (Number(input) === 457) await new Promise((resolve) => setTimeout(resolve, 300))
  return Number(input) === 457
    ? { ...room, roomId: 457, anchorName: '第二个直播间', title: '多直播间布局测试' }
    : { ...room, superChats: activeSuperChats() }
})
handle('room:leave', () => {})
let refreshes = 0
handle('room:refresh', (roomId) => {
  refreshes++
  const now = Date.now()
  return { ...room, roomId, title: '刷新后的标题', superChats: [{ kind: 'superchat', id: 'sc-905', roomId, ts: now, uid: 905,
    uname: '刷新后出现的五百', text: '刷新时房间信息里带回的 SC', price: 500, seconds: 1800, endsAt: now + 1_800_000 }] }
})
handle('room:send-config', () => ({ canSend: true, maxLength: 20 }))
handle('room:send-danmaku', async () => { textSends++; await new Promise(resolve => setTimeout(resolve, 40)); return {} })
const emoteImage = svg(64, 64, '<circle cx="32" cy="32" r="28" fill="#ffbf49"/><circle cx="23" cy="26" r="3"/><circle cx="41" cy="26" r="3"/><path d="M20 39q12 12 24 0" fill="none" stroke="#222" stroke-width="3"/>')
const inlineEmote = { id: 'inline:smile', name: '通用笑脸', image: emoteImage, kind: 'inline', text: '[笑]', allowed: true, width: 60, height: 60 }
const decorationEmote = { id: 'decoration_owned_123', name: '装扮招手', image: emoteImage, kind: 'standalone', allowed: true, width: 100, height: 100 }
handle('room:emoticons', async () => {
  emoticonRequests++
  await new Promise(resolve => setTimeout(resolve, 50))
  if (emoticonError) throw new Error('获取表情失败 [-101]')
  return { roomId: 456, uid: 123, packs: [
    { id: 'common', name: '通用表情', cover: emoteImage, emoticons: [inlineEmote], recentIds: ['inline:smile'] },
    { id: 'decoration', name: '我的装扮', cover: emoteImage, emoticons: [decorationEmote, { ...decorationEmote, id: 'locked', name: '舰长专属', allowed: false, unlockText: '需要舰长资格' }], recentIds: [] },
  ] }
})
handle('room:send-emoticon', async (roomId, unique) => {
  assert.equal(roomId, 456); assert.equal(unique, decorationEmote.id)
  emoticonSends++
  await new Promise(resolve => setTimeout(resolve, 40))
  if (emoticonSendError) throw new Error('表情权限已失效 [10031]')
  return {}
})
handle('assets:get', () => { assetRequests++; return styleAssets })
handle('revenue:catalog', (_id, source) => {
  catalogReads++
  if (catalogError) throw new Error('无法获取余额')
  return { room, source, wallet: { gold: wallet }, gifts: source === 'gold' ? gifts : source === 'bag' ? [bag] : [],
    tabs: source === 'gold' ? tabs : [], tiers: source === 'superchat' ? tiers : [] }
})
handle('revenue:prepare', (request) => {
  prepares++
  const gift = request.source === 'bag' ? bag : gifts.find((item) => item.id === request.giftId)
  const totalGold = request.source === 'superchat' ? 30000 : request.source === 'bag' ? 0 : gift.unitGold * request.quantity
  const q = { id: String(prepares), expiresAt: Date.now() + 60000, uid: 123, room, source: request.source,
    description: request.source === 'superchat' ? '醒目留言 SC · ¥30' : gift.name, quantity: request.quantity ?? 1,
    totalGold, unitGold: request.source === 'superchat' ? totalGold : gift.unitGold, wallet: { gold: wallet },
    requiresAmountInput: totalGold >= 100000, sessionSpentGold: 12000, unsettledGold: 0,
    bagRemaining: request.source === 'bag' ? 3 : undefined, text: request.text }
  quotes.set(q.id, q)
  return q
})
handle('revenue:cancel', (id) => quotes.delete(id))
handle('revenue:confirm', (id, amount) => {
  const q = quotes.get(id)
  assert.ok(q)
  if (q.requiresAmountInput) assert.equal(amount, String(q.totalGold / 1000))
  quotes.delete(id)
  confirms++
  return { state: 'accepted', message: '模拟赠送已受理', wallet: { gold: wallet - q.totalGold }, sessionSpentGold: 12000 + q.totalGold }
})

const evaluate = async (code) => {
  try { return await win.webContents.executeJavaScript(code) }
  catch (error) { throw new Error(`Renderer execution failed: ${code}`, { cause: error }) }
}
async function waitFor(code) {
  const deadline = Date.now() + 6000
  while (Date.now() < deadline) {
    if (await evaluate(code)) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`Timed out: ${code}\n${await evaluate('document.body.innerText')}`)
}
async function click(text) {
  await evaluate(`(() => { const el = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!el) throw Error('Button missing'); el.click() })()`)
}
async function setValue(selector, value) {
  await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) })()`)
}
async function screenshot(name) {
  // Hidden windows paint lazily; force a fresh frame so captures match the DOM.
  // A throwaway capture makes the compositor produce a frame; the second one reflects the current DOM.
  win.webContents.invalidate()
  await win.webContents.capturePage()
  await evaluate('new Promise(resolve => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 250))')
  win.webContents.invalidate()
  writeFileSync(join(results, `${name}.png`), (await win.webContents.capturePage()).toPNG())
}
async function openGift() { await click('赠送礼物'); await waitFor('document.querySelectorAll(".gift-card").length === 3') }

app.whenReady().then(async () => {
  try {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, callback) => callback({ cancel: true }))
    win = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: {
      preload: join(root, 'out/preload/index.js'), sandbox: true, contextIsolation: true,
      nodeIntegration: false, backgroundThrottling: false,
    } })
    win.webContents.on('console-message', (event) => {
      if (event.level === 'error') console.error('Renderer:', event.message)
    })
    await win.loadFile(join(root, 'out/renderer/index.html'))
    // Screenshots should show settled layouts, not frames from entry animations or the theme crossfade.
    await win.webContents.insertCSS('*, *::before, *::after { transition: none !important; animation: none !important; }')
    await waitFor('document.querySelector(".account-name") !== null')
    assert.equal(await evaluate('document.querySelector(".topbar").firstElementChild.className'), 'follow-trigger', 'live directory is left of room links')
    assert.equal(await evaluate('document.querySelector(".brand")'), null)
    assert.equal(assetRequests, 0, 'an empty room list must not fetch chat decorations')
    assert.equal(qrStarts, 0, 'startup must not request a QR code')
    await screenshot('empty-state')
    await evaluate('document.querySelector("[aria-label=打开设置]").click()')
    await waitFor('document.querySelector(".settings-modal") !== null')
    assert.equal(await evaluate('document.querySelector(".settings-recording input[type=number]").value'), '30')
    assert.equal(await evaluate('document.activeElement.textContent'), '取消')
    assert.ok(await evaluate('document.querySelector(".shortcut-list").textContent.includes("Ctrl+L")'), 'settings list the shortcuts')
    await setValue('[aria-label="自动保存间隔（秒）"]', '1')
    assert.equal(await evaluate('document.querySelector(".settings-modal button.primary").disabled'), true)
    await setValue('[aria-label="自动保存间隔（秒）"]', '45')
    await screenshot('settings-dialog')
    await evaluate('document.querySelector(".settings-modal button.primary").click()')
    await waitFor('!document.querySelector(".settings-modal")')
    assert.equal(saveIntervalSeconds, 45)
    await evaluate('document.querySelector("[aria-label=打开设置]").click()')
    await waitFor('document.querySelector(".settings-modal") !== null')
    assert.equal(await evaluate('document.querySelector(".settings-recording input[type=number]").value'), '45')
    // Settings is a native modal dialog: the page behind it is inert while open.
    assert.ok(await evaluate('document.querySelector("dialog.modal-dialog").open && document.querySelector("dialog.modal-dialog").matches(":modal")'))
    await setValue('[aria-label="自动保存间隔（秒）"]', '80')
    await evaluate('document.querySelector(".settings-modal .modal-actions button").click()')
    assert.equal(saveIntervalSeconds, 45, 'cancelling settings must not change the interval')
    // It closes at once (the page is usable again) and stays mounted only for its exit transition.
    assert.ok(await evaluate('(() => { const d = document.querySelector("dialog.modal-dialog"); return d !== null && !d.open })()'))
    await waitFor('!document.querySelector(".settings-modal")')
    // Esc (the dialog's cancel event) closes it the same way.
    await evaluate('document.querySelector("[aria-label=打开设置]").click()')
    await waitFor('document.querySelector("dialog.modal-dialog")?.open === true')
    await evaluate('document.querySelector("dialog.modal-dialog").dispatchEvent(new Event("cancel", { cancelable: true }))')
    await waitFor('!document.querySelector(".settings-modal")')
    await setValue('.join-form input', '456')
    await click('添加直播间')
    await waitFor('document.querySelector(".room-column") !== null')
    await waitFor('document.querySelector(".room-column") !== null && !!document.querySelector(".event-list")')
    assert.ok(assetRequests > 0)

    // Pinned SC strip like the web: amount chips only (larger first, newer first within an amount), two-tone
    // background as the countdown; clicking a chip opens that SC with its send time and remaining time.
    await waitFor('document.querySelectorAll(".sc-chips .sc-chip").length === 4')
    assert.deepEqual(await evaluate('[...document.querySelectorAll(".sc-chip")].map(e => e.textContent)'), ['¥100', '¥50', '¥30', '¥30'])
    assert.deepEqual(await evaluate('[...document.querySelectorAll(".sc-chip")].map(e => e.title.split("：")[0])'),
      ['一百块', '五十块', '后来的三十', '早来的三十'])
    assert.equal(await evaluate('document.querySelector(".sc-detail")'), null, 'no SC is expanded by default')
    assert.ok(await evaluate('getComputedStyle(document.querySelector(".sc-chip")).backgroundImage.startsWith("linear-gradient")'))
    await evaluate('document.querySelector(".sc-chip").click()')
    await waitFor('document.querySelector(".sc-detail .ev-sc .uname")?.textContent === "一百块"')
    assert.match(await evaluate('document.querySelector(".sc-detail .sc-remaining").textContent'), /^59:\d\d$/)
    assert.ok(await evaluate('document.querySelector(".sc-detail .sc-sent-time") !== null'))
    await screenshot('sc-chip-open')
    await evaluate('document.querySelector(".sc-chip").click()')
    await waitFor('document.querySelector(".sc-detail") === null')

    // Styled chat: official-style badges, guard bubbles (border-image art), gifts by value, SC and guard cards.
    win.webContents.send('room:events', [{ roomId: 456, events: chatEvents }])
    await waitFor(`document.querySelectorAll(".event-list .ev").length === ${chatEvents.length}`)
    // A deleted SC leaves the board; it and the already-expired inline SC are kept in this run's history.
    win.webContents.send('room:events', [{ roomId: 456, events: [{ kind: 'superchat-delete', id: 'del-1', roomId: 456, ts: Date.now(), ids: ['sc-904'] }] }])
    await waitFor('document.querySelectorAll(".sc-chips .sc-chip").length === 3')
    assert.equal(await evaluate('document.querySelector(".sc-history-toggle .sc-count").textContent'), '2')
    assert.equal(await evaluate('document.querySelector(".sc-history-list")'), null, 'history starts collapsed')
    await evaluate('document.querySelector(".sc-history-toggle").click()')
    await waitFor('document.querySelectorAll(".sc-history-list .ev-sc").length === 2')
    // Opening the history shrinks the chat list; it must stay on the latest message instead of losing follow.
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    assert.ok(await evaluate('(() => { const l = document.querySelector(".event-list"); return l.scrollHeight - l.scrollTop - l.clientHeight < 4 })()'), 'chat stays at the bottom')
    assert.equal(await evaluate('document.querySelector(".jump-latest")'), null)
    assert.equal(await evaluate('document.querySelector(".sc-history-list .is-deleted .sc-status").textContent'), '已删除')
    assert.equal(await evaluate('document.querySelectorAll(".sc-history-list .sc-status").length'), 2)
    // Even with history open the board leaves room for the chat and keeps the composer buttons visible.
    assert.ok(await evaluate('document.querySelector(".event-list").clientHeight >= 120'))
    assert.ok(await evaluate('(() => { const c = document.querySelector(".room-column").getBoundingClientRect(), b = document.querySelector(".revenue-actions").getBoundingClientRect(); return b.bottom <= c.bottom + 1 })()'))
    await evaluate('new Promise(resolve => setTimeout(resolve, 400))')
    await screenshot('sc-board')
    await evaluate('document.querySelector(".sc-history-toggle").click()')
    await waitFor('document.querySelector(".sc-history-list") === null')
    // Official bubble art is applied once the image has loaded; guard members without bubble data still get a tint.
    await waitFor('document.querySelectorAll(".ev-danmaku.has-bubble").length === 2')
    assert.ok(await evaluate('getComputedStyle(document.querySelector(".ev-danmaku.guard-3")).borderImageSource.startsWith("url(")'))
    assert.ok(await evaluate('document.querySelector(".ev-danmaku.guard-1.has-color-bubble") !== null'), 'guard danmaku without bubble data gets a background')
    assert.notEqual(await evaluate('getComputedStyle(document.querySelector(".ev-danmaku.guard-1")).backgroundColor'), 'rgba(0, 0, 0, 0)')

    // Force refresh: reconnect via IPC and merge the re-read room info (title, newly pinned SCs).
    assert.equal(await evaluate('document.querySelector(".drag-grip")'), null, 'no reorder grip with a single room')
    await evaluate('document.querySelector("[aria-label=\'刷新直播间连接\']").click()')
    await waitFor('document.querySelector(".room-sub").textContent === "刷新后的标题"')
    assert.equal(refreshes, 1)
    await waitFor('document.querySelectorAll(".sc-chips .sc-chip").length === 4')
    assert.equal(await evaluate('document.querySelector(".sc-chip").textContent'), '¥500')
    await waitFor('!document.querySelector("[aria-label=\'刷新直播间连接\']").disabled')

    // Several rooms share the row; below the minimum width the row scrolls horizontally instead of squeezing.
    await setValue('.join-form input', '457')
    await click('添加直播间')
    // The new room holds its place at the end while it opens, then the real column replaces the placeholder.
    await waitFor('document.querySelector(".rooms > .room-placeholder:last-child") !== null')
    assert.ok(await evaluate('document.querySelector(".room-placeholder").textContent.includes("457")'))
    await waitFor('document.querySelectorAll(".room-column").length === 2 && !document.querySelector(".room-placeholder")')
    win.setSize(1000, 900)
    await waitFor('window.innerWidth < 1100')
    // Wide enough: the two columns split the row and nothing scrolls.
    assert.ok(await evaluate('(() => { const r = document.querySelector(".rooms"); return r.scrollWidth <= r.clientWidth + 1 })()'))
    assert.ok(await evaluate('(() => { const [a, b] = document.querySelectorAll(".room-column"); return Math.abs(a.getBoundingClientRect().width - b.getBoundingClientRect().width) < 2 })()'))
    win.setSize(600, 900)
    await waitFor('window.innerWidth < 700')
    assert.ok(await evaluate('[...document.querySelectorAll(".room-column")].every(c => c.getBoundingClientRect().width >= 339)'))
    assert.ok(await evaluate('(() => { const r = document.querySelector(".rooms"); return r.scrollWidth > r.clientWidth })()'))
    await screenshot('two-rooms-narrow')
    win.setSize(1280, 900)
    await waitFor('window.innerWidth > 1000')
    // The handle lives in the gap right of the column (clear of its scrollbars) and is invisible until hovered.
    assert.ok(await evaluate('(() => { const c = document.querySelector(".room-column").getBoundingClientRect(), h = document.querySelector(".col-resizer").getBoundingClientRect(); return h.left >= c.right - 0.5 })()'))
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".col-resizer"), "::after").opacity'), '0')
    // The handle resizes the column (keyboard here; dragging uses the same handle); Home returns to automatic width.
    const firstWidth = await evaluate('document.querySelector(".room-slot").getBoundingClientRect().width')
    await evaluate('document.querySelector(".col-resizer").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }))')
    await waitFor(`document.querySelector(".room-slot").style.width === "${Math.min(1400, Math.round(firstWidth) + 40)}px" || Math.abs(parseFloat(document.querySelector(".room-slot").style.width) - ${firstWidth + 40}) < 1`)
    await evaluate('document.querySelector(".col-resizer").dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }))')
    // Resizing recorded both widths; a reset column takes the others' width instead of stretching over the rest.
    await waitFor('(() => { const [a, b] = document.querySelectorAll(".room-slot"); return a.style.width !== "" && a.style.width === b.style.width })()')

    // Resizing a later column must keep its left edge AND the preceding column still.
    const secondWidth = await evaluate('document.querySelectorAll(".room-slot")[1].getBoundingClientRect().width')
    await evaluate('document.querySelectorAll(".col-resizer")[1].dispatchEvent(new KeyboardEvent("keydown", {key:"ArrowLeft",bubbles:true}))')
    await waitFor(`Math.abs(document.querySelectorAll('.room-slot')[1].getBoundingClientRect().width-${secondWidth-40})<1`)
    const beforeResize = await evaluate('[...document.querySelectorAll(".room-slot")].map(s => ({x:s.getBoundingClientRect().x,width:s.getBoundingClientRect().width}))')
    const resizeHandle = await evaluate('(() => {const r=document.querySelectorAll(".col-resizer")[1].getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+50)}})()')
    win.webContents.sendInputEvent({type:'mouseDown',x:resizeHandle.x,y:resizeHandle.y,button:'left',clickCount:1})
    for (let i=1;i<=8;i++) {
      win.webContents.sendInputEvent({type:'mouseMove',x:resizeHandle.x+i*5,y:resizeHandle.y,modifiers:['leftButtonDown']})
      win.webContents.invalidate();await win.webContents.capturePage()
    }
    win.webContents.sendInputEvent({type:'mouseUp',x:resizeHandle.x+40,y:resizeHandle.y,button:'left',clickCount:1})
    await waitFor('!document.querySelector(".rooms.resizing")')
    const afterResize = await evaluate('[...document.querySelectorAll(".room-slot")].map(s => ({x:s.getBoundingClientRect().x,width:s.getBoundingClientRect().width}))')
    assert.ok(Math.abs(afterResize[0].width-beforeResize[0].width)<1, 'left neighbour must not shrink')
    assert.ok(Math.abs(afterResize[1].x-beforeResize[1].x)<1, 'chosen column stays anchored at its left edge')
    assert.ok(Math.abs(afterResize[1].width-beforeResize[1].width-40)<2, 'rightward drag extends the chosen right edge')
    await evaluate('document.querySelectorAll(".col-resizer")[1].dispatchEvent(new KeyboardEvent("keydown", {key:"Home",bubbles:true}))')
    await evaluate('document.querySelector(".col-resizer").dispatchEvent(new KeyboardEvent("keydown", {key:"Home",bubbles:true}))')

    // Reorder by keyboard: ←/→ on a column's grip; the saved room list follows the new order.
    const order = () => evaluate('[...document.querySelectorAll(".room-slot")].map(s => Number(s.dataset.roomId))')
    assert.deepEqual(await order(), [456, 457])
    await evaluate('document.querySelector(".drag-grip").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }))')
    await waitFor('document.querySelector(".room-slot").dataset.roomId === "457"')
    await waitFor('localStorage.getItem("openRooms") === "[457,456]"')
    // Reorder by dragging the grip with real mouse input past the neighbour's midpoint (once the slide has settled).
    await evaluate('Promise.all(document.getAnimations().map(a => a.finished))')
    const grip = await evaluate('(() => { const r = document.querySelector(".drag-grip").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()')
    const target = await evaluate('(() => { const r = document.querySelectorAll(".room-slot")[1].getBoundingClientRect(); return Math.round(r.left + r.width * 0.75) })()')
    win.webContents.sendInputEvent({ type: 'mouseDown', x: grip.x, y: grip.y, button: 'left', clickCount: 1 })
    for (let i = 1; i <= 8; i++) {
      win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(grip.x + ((target - grip.x) * i) / 8), y: grip.y, modifiers: ['leftButtonDown'] })
      // Pointer moves are frame-aligned and the hidden window rarely paints; force a frame per step.
      win.webContents.invalidate()
      await win.webContents.capturePage()
    }
    await waitFor('document.querySelector(".room-slot.is-dragging") !== null')
    await screenshot('reorder-dragging')
    win.webContents.sendInputEvent({ type: 'mouseUp', x: target, y: grip.y, button: 'left', clickCount: 1 })
    await waitFor('document.querySelector(".room-slot").dataset.roomId === "456" && !document.querySelector(".room-slot.is-dragging")')
    await waitFor('localStorage.getItem("openRooms") === "[456,457]"')
    await evaluate('[...document.querySelectorAll("[aria-label=\'关闭直播间\']")][1].click()')
    // Closing folds the slot away first (inert meanwhile), then removes the room.
    assert.ok(await evaluate('(() => { const s = document.querySelector(".room-slot.is-leaving"); return s !== null && s.inert && s.dataset.roomId === "457" })()'))
    await waitFor('document.querySelectorAll(".room-column").length === 1 && !document.querySelector(".is-leaving")')
    assert.equal(await evaluate('document.querySelectorAll(".fans-medal").length'), 7)
    assert.equal(await evaluate('document.querySelectorAll(".fans-medal.has-guard").length'), 3)
    assert.equal(await evaluate('document.querySelectorAll(".badge-wealth").length'), 4)
    assert.equal(await evaluate('document.querySelector(".badge-rank").textContent'), '榜1')
    assert.ok(await evaluate('document.querySelector(".ev-danmaku.self") !== null'))
    assert.ok(await evaluate('document.querySelector(".ev-gift.tier-high") !== null && document.querySelector(".ev-gift.tier-mid") !== null'))
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".event-list .ev-sc .sc-head")).backgroundColor'), 'rgb(255, 241, 197)')
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".event-list .ev-sc .sc-body")).backgroundColor'), 'rgb(226, 181, 43)')
    assert.ok(await evaluate('document.querySelector(".event-list .ev-sc .sc-sent-time").offsetParent !== null'), 'inline SC shows its send time')
    const cycleTheme = () => evaluate('document.querySelector(".theme-toggle").click()')
    await cycleTheme() // system → dark
    await waitFor('document.documentElement.dataset.theme === "dark"')
    await evaluate('new Promise(resolve => setTimeout(resolve, 400))')
    await screenshot('chat-dark')
    await cycleTheme() // dark → light
    await waitFor('document.documentElement.dataset.theme === "light"')
    // The light theme swaps in the light bubble artwork.
    await waitFor(`getComputedStyle(document.querySelector(".ev-danmaku.guard-3")).borderImageSource.includes(${JSON.stringify(encodeURIComponent('#d6e6ff'))})`)
    await evaluate('new Promise(resolve => setTimeout(resolve, 400))')
    await screenshot('chat-light')
    await cycleTheme() // back to system

    assert.equal(emoticonRequests, 0, 'emoticons must not load at startup or just because a room opens')
    const shortComposer = await evaluate('document.querySelector(".send-row").getBoundingClientRect().toJSON()')
    await setValue('.danmaku-input textarea', '这里是一段很长的弹幕草稿，需要自动折行并向上展开。'.repeat(50))
    await waitFor('document.querySelector(".danmaku-input textarea").clientHeight > 40')
    assert.ok(await evaluate('(() => {const t=document.querySelector(".danmaku-input textarea");return t.scrollWidth<=t.clientWidth+1 && t.scrollHeight>t.clientHeight && t.clientHeight<=136})()'), 'long drafts wrap, then scroll vertically at the height cap')
    assert.equal(await evaluate('document.querySelector(".send-btn").disabled'), true, 'growing the draft does not bypass the server length limit')
    assert.ok(await evaluate(`document.querySelector('.send-row').getBoundingClientRect().top < ${shortComposer.top} && Math.abs(document.querySelector('.send-row').getBoundingClientRect().bottom-${shortComposer.bottom})<2`), 'composer grows upward')
    await screenshot('multiline-draft')
    await setValue('.danmaku-input textarea', '你好')
    await waitFor(`document.querySelector('.send-row').getBoundingClientRect().height <= ${shortComposer.height+1}`)
    await evaluate('document.querySelector(".danmaku-input textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",shiftKey:true,bubbles:true,cancelable:true}))')
    await evaluate('document.querySelector(".danmaku-input textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true,bubbles:true,cancelable:true}))')
    assert.equal(textSends, 0, 'Shift+Enter and IME confirmation must not send')
    await evaluate('document.querySelector(".danmaku-input textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))')
    await waitFor('document.querySelector(".danmaku-input textarea").value === ""')
    assert.equal(textSends, 1, 'Enter sends once and clears the draft')
    // The shared send interval shows on the button; Enter during it does not reach the main process.
    assert.ok(await evaluate('document.querySelector(".send-btn.is-cooling .cooldown-ring") !== null'))
    await setValue('.danmaku-input textarea', '冷却中')
    assert.equal(await evaluate('document.querySelector(".send-btn").disabled'), true)
    await evaluate('document.querySelector(".danmaku-input textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))')
    assert.equal(textSends, 1, 'a send during the interval is not attempted')
    await waitFor('!document.querySelector(".send-btn.is-cooling") && !document.querySelector(".send-btn").disabled')
    await setValue('.danmaku-input textarea', 'AB')
    await evaluate('document.querySelector(".danmaku-input textarea").setSelectionRange(1, 1)')
    // A hidden window updates activeElement without emitting focusin; supply that event explicitly.
    await evaluate('(() => {const b=document.querySelector(".emoticon-toggle");b.focus();b.dispatchEvent(new FocusEvent("focusin",{bubbles:true}))})()')
    await waitFor('document.querySelectorAll(".emoticon-tabs [role=tab]").length === 2')
    assert.equal(await evaluate('document.querySelector(".emoticon-picker").hidden'), true, 'keyboard intent prefetches without opening the panel')
    assert.equal(await evaluate('document.activeElement.classList.contains("emoticon-toggle")'), true, 'prefetch must not steal focus')
    await evaluate('document.querySelector(".emoticon-toggle").click()')
    await waitFor('document.querySelectorAll(".emoticon-tabs [role=tab]").length === 2')
    await evaluate('document.querySelector(".emoticon-grid [aria-label=通用笑脸]").click()')
    await waitFor('document.querySelector(".danmaku-input textarea").value === "A[笑]B" && document.querySelector(".emoticon-picker").hidden')
    assert.equal(emoticonSends, 0, 'inline emoticons only edit the draft')
    await evaluate('document.querySelector(".emoticon-toggle").click()')
    await waitFor('document.querySelectorAll(".emoticon-tabs [role=tab]").length === 2')
    assert.equal(emoticonRequests, 1, 'reopening reuses the loaded account catalog')
    await evaluate('document.querySelector(".emoticon-tabs [aria-label=我的装扮]").click()')
    await waitFor('document.querySelector(".emoticon-item.locked") !== null')
    assert.equal(await evaluate('document.querySelector(".emoticon-item.locked").disabled'), true)
    assert.ok(await evaluate('document.querySelector(".emoticon-item.locked").title.includes("需要舰长资格")'))
    await screenshot('emoticon-decoration')
    const oldSize = win.getSize()
    win.setSize(720, 480)
    await evaluate('new Promise(resolve => setTimeout(resolve, 80))')
    assert.ok(await evaluate('(() => {const p=document.querySelector(".emoticon-picker").getBoundingClientRect(),c=document.querySelector(".room-column").getBoundingClientRect();return p.top>=c.top && p.bottom<=c.bottom && p.right<=c.right})()'), 'emoticon panel stays inside the smallest room window')
    win.setSize(...oldSize)
    await evaluate('new Promise(resolve => setTimeout(resolve, 80))')
    await evaluate('(() => {const b=document.querySelector(".emoticon-grid [aria-label=装扮招手]");b.click();b.click()})()')
    await waitFor('document.querySelector(".danmaku-input").textContent.includes("已发送表情：装扮招手")')
    assert.equal(emoticonSends, 1)
    // Stickers share the interval; inline emoticons (draft edits) stay usable during it.
    assert.equal(await evaluate('document.querySelector(".emoticon-grid [aria-label=装扮招手]").disabled'), true)
    await waitFor('!document.querySelector(".send-btn.is-cooling")')
    assert.equal(await evaluate('document.querySelector(".danmaku-input textarea").value'), 'A[笑]B', 'standalone sending preserves the text draft')
    emoticonSendError = true
    await evaluate('document.querySelector(".emoticon-toggle").click()')
    await waitFor('document.querySelectorAll(".emoticon-tabs [role=tab]").length === 2')
    await evaluate('document.querySelector(".emoticon-tabs [aria-label=我的装扮]").click()')
    await evaluate('document.querySelector(".emoticon-grid [aria-label=装扮招手]").click()')
    await waitFor('document.querySelector(".danmaku-input").textContent.includes("表情权限已失效 [10031]")')
    assert.equal(emoticonSends, 2, 'failed sends must not automatically retry')
    emoticonError = true
    await evaluate('document.querySelector(".emoticon-toggle").click()')
    assert.equal(emoticonRequests, 1)
    await evaluate('document.querySelector("[aria-label=刷新表情]").click()')
    await waitFor('document.querySelector(".emoticon-picker [role=alert]") !== null')
    assert.equal(await evaluate('document.querySelectorAll(".emoticon-tabs [role=tab]").length'), 2, 'a refresh failure preserves the cached panel')
    emoticonError = false
    await evaluate('document.querySelector(".emoticon-picker [role=alert] button").click()')
    await waitFor('document.querySelectorAll(".emoticon-tabs [role=tab]").length === 2')
    await evaluate('document.querySelector(".emoticon-picker").dispatchEvent(new KeyboardEvent("keydown", {key:"Escape",bubbles:true}))')
    await waitFor('document.querySelector(".emoticon-picker").hidden')
    assert.equal(await evaluate('document.activeElement.classList.contains("emoticon-toggle")'), true)
    const requestsBeforeStale = emoticonRequests
    await evaluate('window.originalNow=Date.now;Date.now=()=>window.originalNow()+6*60000;document.querySelector(".emoticon-toggle").click()')
    for (let i=0;i<200 && emoticonRequests===requestsBeforeStale;i++) await new Promise(resolve => setTimeout(resolve, 25))
    assert.equal(await evaluate('document.querySelectorAll(".emoticon-tabs [role=tab]").length'), 2, 'stale refresh keeps the cached grid visible')
    await waitFor('!document.querySelector("[aria-label=刷新表情]").disabled')
    assert.equal(emoticonRequests, requestsBeforeStale+1, 'a stale reopen refreshes once in the background')
    await evaluate('Date.now=window.originalNow;document.querySelector("[aria-label=关闭表情面板]").click()')
    const normalTimeColor = await evaluate('getComputedStyle(document.querySelector(".ev-danmaku.self .ev-time")).color')
    await evaluate('document.querySelector(".ev-danmaku.self [aria-label=复制弹幕]").focus()')
    assert.notEqual(await evaluate('getComputedStyle(document.querySelector(".ev-danmaku.self .ev-time")).color'), normalTimeColor)

    await openGift()
    assert.equal(await evaluate('document.querySelector(".revenue-modal input[type=number]")'), null, 'unselected gifts must not show a quantity field')
    assert.equal(await evaluate('document.querySelector(".revenue-amount")'), null, 'unselected gifts must not imply a charge')
    await screenshot('gift-panel')
    assert.equal(await evaluate('document.querySelector(".gift-guard").disabled'), true)
    // Web-like pages: switching between 礼物 / 粉丝团 / 航海 reuses the loaded catalog and keeps locked gifts visible.
    await click('粉丝团')
    await waitFor('document.querySelectorAll(".gift-card").length === 3')
    assert.equal(await evaluate('document.querySelector(".gift-card.gift-locked").disabled'), true)
    assert.ok(await evaluate('document.querySelector(".gift-card.gift-locked").textContent.includes("收集亲密度")'))
    assert.ok(await evaluate('document.querySelector(".gift-corner").textContent === "亲密度"'))
    // A lock with a Bilibili tip (not 亲密之旅) stays selectable, like the web; the tip is shown as a warning.
    assert.equal(await evaluate('document.querySelector(".gift-card.gift-flagged").disabled'), false)
    await evaluate('document.querySelector(".gift-card.gift-flagged").click()')
    await waitFor('document.querySelector(".revenue-modal").innerText.includes("B 站提示：金风雅会活动限定礼物")')
    assert.ok(await evaluate('document.querySelector(".revenue-modal input[type=number]") !== null && document.querySelector(".revenue-amount") !== null'))
    await screenshot('gift-fans-tab')
    await click('航海')
    await waitFor('document.querySelectorAll(".gift-card").length === 1')
    assert.equal(await evaluate('document.querySelector(".revenue-modal input[type=number]")'), null, 'changing tabs clears quantity and charge details')
    assert.equal(await evaluate('document.querySelector(".revenue-amount")'), null)
    await click('礼物')
    await waitFor('document.querySelectorAll(".gift-card").length === 3')
    await evaluate('[...document.querySelectorAll(".gift-card")].find(b => b.textContent.includes("柠檬冰淇淋茶")).click()')
    await setValue('.revenue-modal input[type="number"]', '2')
    await click('下一步：核对赠送信息')
    await waitFor('document.querySelector("[data-payment]") !== null')
    assert.equal(confirms, 0)
    assert.equal(await evaluate('document.activeElement.textContent'), '取消')
    assert.equal(await evaluate('document.querySelector("[data-payment]").textContent'), '确认支付 ¥56')
    assert.ok(await evaluate('document.querySelector(".revenue-modal").innerText.includes("主播当前未开播")'))
    await screenshot('gift-confirm')
    await evaluate('document.querySelector("[data-payment]").focus()')
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' })
    await evaluate('new Promise(resolve => setTimeout(resolve, 50))')
    assert.equal(confirms, 0, 'Enter must not pay')
    await click('确认支付 ¥56')
    await waitFor('document.querySelector(".revenue-receipt") !== null')
    assert.equal(confirms, 1)
    await click('关闭')

    wallet = 300000
    await openGift()
    await evaluate('[...document.querySelectorAll(".gift-card")].find(b => b.textContent.includes("豪华礼物")).click()')
    await click('下一步：核对赠送信息')
    await waitFor('document.querySelector(".payment-danger") !== null')
    assert.equal(await evaluate('document.querySelector("[data-payment]").disabled'), true)
    await setValue('.revenue-modal input[inputmode="decimal"]', '197')
    assert.equal(await evaluate('document.querySelector("[data-payment]").disabled'), true)
    await setValue('.revenue-modal input[inputmode="decimal"]', '198')
    assert.equal(await evaluate('document.querySelector("[data-payment]").disabled'), false)
    await screenshot('high-value-confirm')
    win.setSize(800, 600)
    await waitFor('window.innerWidth < 900')
    assert.ok(await evaluate('document.querySelector(".revenue-modal").getBoundingClientRect().width <= window.innerWidth'))
    assert.ok(await evaluate('document.querySelector(".revenue-modal").scrollWidth <= document.querySelector(".revenue-modal").clientWidth'))
    win.setSize(1280, 900)
    await waitFor('window.innerWidth > 1000')
    await click('取消')
    assert.equal(confirms, 1)

    // Opening reads the visible tab, then prefetches the other two; switching tabs then reuses them without a reload.
    const readsBefore = catalogReads
    await openGift()
    // The panel floats without a modal backdrop, so the room stays usable; its title bar drags it with real mouse input.
    assert.equal(await evaluate('document.querySelector(".floating-panel").getAttribute("aria-modal")'), 'false')
    assert.equal(await evaluate('document.querySelector(":modal")'), null)
    const panelAt = () => evaluate('(() => { const r = document.querySelector(".floating-panel").getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top) } })()')
    const startAt = await panelAt()
    const head = await evaluate('(() => { const r = document.querySelector(".floating-head h2").getBoundingClientRect(); return { x: Math.round(r.left + 10), y: Math.round(r.top + r.height / 2) } })()')
    win.webContents.sendInputEvent({ type: 'mouseDown', x: head.x, y: head.y, button: 'left', clickCount: 1 })
    for (let i = 1; i <= 6; i++) {
      win.webContents.sendInputEvent({ type: 'mouseMove', x: head.x - i * 20, y: head.y + i * 10, modifiers: ['leftButtonDown'] })
      win.webContents.invalidate(); await win.webContents.capturePage()
    }
    win.webContents.sendInputEvent({ type: 'mouseUp', x: head.x - 120, y: head.y + 60, button: 'left', clickCount: 1 })
    await waitFor(`(() => { const r = document.querySelector(".floating-panel").getBoundingClientRect(); return Math.abs(r.left - ${startAt.x - 120}) <= 1 && Math.abs(r.top - ${startAt.y + 60}) <= 1 })()`)
    assert.ok(await evaluate('JSON.parse(localStorage.getItem("laplace.revenuePanel.position")).x > 0'), 'the dropped position is remembered')
    await screenshot('gift-floating')
    for (let end = Date.now() + 3000; catalogReads < readsBefore + 3 && Date.now() < end;) await new Promise(r => setTimeout(r, 20))
    await evaluate('new Promise(r => setTimeout(r, 50))')
    assert.equal(catalogReads, readsBefore + 3, 'one read per tab when the dialog opens')
    await click('醒目留言 SC')
    assert.ok(await evaluate('document.querySelector(".sc-tier") !== null && !document.querySelector(".revenue-modal").innerText.includes("加载中")'), 'cached SC tab shows at once')
    await click('包裹')
    assert.equal(await evaluate('document.querySelectorAll(".gift-card").length'), 1, 'cached bag tab shows at once')
    assert.equal(catalogReads, readsBefore + 3, 'switching fresh tabs does not reload them')
    assert.equal(await evaluate('document.querySelector(".revenue-amount")'), null)
    await evaluate('document.querySelector(".gift-card").click()')
    await waitFor('document.querySelector(".revenue-amount")?.textContent.includes("不扣电池")')
    await click('下一步：核对赠送信息')
    await waitFor('document.querySelector("[data-payment]") !== null')
    assert.equal(await evaluate('document.querySelector("[data-payment]").textContent'), '确认使用背包礼物')
    assert.equal(await evaluate('document.querySelector("input[inputmode=decimal]")'), null)
    await screenshot('bag-confirm')
    await click('取消')

    await click('发送 SC')
    await waitFor(`document.querySelector('.sc-tier[data-tier-id="40"]') !== null`)
    assert.ok(await evaluate('document.querySelector(".sc-submit").disabled && !document.querySelector(".sc-submit").textContent.includes("电池")'), 'an unselected SC tier must not show a charge')
    await evaluate(`document.querySelector('.sc-tier[data-tier-id="40"]').click()`)
    await setValue('.revenue-modal textarea', '测试醒目留言，只用于离线界面验证。')
    await screenshot('sc-compose')
    await evaluate('document.querySelector(".sc-submit").click()')
    await waitFor('document.querySelector(".sc-preview") !== null')
    await screenshot('sc-confirm')
    assert.equal(confirms, 1)
    await click('取消')

    catalogError = true
    await click('赠送礼物')
    await waitFor('document.querySelector(".revenue-modal [role=alert]") !== null')
    assert.equal(await evaluate('[...document.querySelectorAll(".revenue-modal button")].find(b => b.textContent.includes("下一步")).disabled'), true)
    assert.equal(confirms, 1)
    await click('取消')

    // Keyboard: Ctrl+L focuses the add box, Alt+1 the first composer, Alt+R reconnects the focused column.
    const press = (init) => evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', ${JSON.stringify({ bubbles: true, cancelable: true, ...init })}))`)
    await press({ code: 'KeyL', key: 'l', ctrlKey: true })
    assert.ok(await evaluate('document.activeElement === document.querySelector(".join-form input")'))
    await press({ code: 'Digit1', key: '1', altKey: true })
    assert.ok(await evaluate('document.activeElement === document.querySelector(".danmaku-input textarea")'))
    const refreshesBefore = refreshes
    await press({ code: 'KeyR', key: 'r', altKey: true })
    for (const until = Date.now() + 3000; refreshes === refreshesBefore && Date.now() < until;) await new Promise((r) => setTimeout(r, 25))
    assert.equal(refreshes, refreshesBefore + 1)
    // App-wide errors are toasts that stay until closed.
    win.webContents.send('archive:error', '模拟的保存失败')
    await waitFor('document.querySelector(".toast-error")?.textContent.includes("模拟的保存失败")')
    await evaluate('document.querySelector(".toast-error [aria-label=关闭通知]").click()')
    await waitFor('!document.querySelector(".toast")')

    await evaluate('document.querySelector("[aria-label=退出登录]").click()')
    await waitFor('document.querySelector(".account-hint") !== null')
    assert.equal(await evaluate('document.querySelector(".emoticon-picker")'), null, 'logging out discards the previous account catalog')
    await click('扫码登录')
    await waitFor('document.querySelector(".qr-box img")?.src.startsWith("data:image/png") === true')
    assert.equal(qrStarts, 1)
    await screenshot('lazy-qr-login')
    await click('取消')
    console.log(`PASS: SC board, gift tabs, chat styles, themes, anchored second-column pointer resize, multiline composer and IME, account-scoped cached emoticons and stale refresh, inline cursor insertion, standalone single sends, permission errors, payment confirmation and startup deferrals; ${confirms} simulated payment, ${emoticonSends} simulated emoticon submissions, external network blocked. Screenshots: ${results}`)
    win.destroy(); app.exit(0)
  } catch (error) {
    console.error(error)
    if (win) win.destroy()
    app.exit(1)
  }
})
