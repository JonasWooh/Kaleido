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

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try { return { ok: true, data: await fn(...args) } }
    catch (error) { return { ok: false, error: error.message } }
  })
}
handle('auth:status', () => ({ loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } }))
handle('room:join', () => room)
handle('room:leave', () => {})
handle('room:send-config', () => ({ canSend: true, maxLength: 20 }))
handle('revenue:catalog', (_id, source) => {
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
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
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
    await waitFor('document.querySelector(".account-name") !== null')
    await setValue('.join-form input', '456')
    await click('添加直播间')
    await waitFor('document.querySelector(".room-column") !== null')

    await openGift()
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
    await screenshot('gift-fans-tab')
    await click('航海')
    await waitFor('document.querySelectorAll(".gift-card").length === 1')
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

    await openGift(); await click('包裹')
    await waitFor('document.querySelectorAll(".gift-card").length === 1')
    await evaluate('document.querySelector(".gift-card").click()')
    await click('下一步：核对赠送信息')
    await waitFor('document.querySelector("[data-payment]") !== null')
    assert.equal(await evaluate('document.querySelector("[data-payment]").textContent'), '确认使用背包礼物')
    assert.equal(await evaluate('document.querySelector("input[inputmode=decimal]")'), null)
    await screenshot('bag-confirm')
    await click('取消')

    await click('发送 SC')
    await waitFor(`document.querySelector('.revenue-modal select option[value="40"]') !== null`)
    await setValue('.revenue-modal select', '40')
    await setValue('.revenue-modal textarea', '测试醒目留言，只用于离线界面验证。')
    await click('下一步：核对赠送信息')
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
    console.log(`PASS: gift tabs, locked gifts, gift, bag, SC, typed amount, cancel focus, Enter guard, offline warning, unavailable balance, small-window layout; ${confirms} simulated payment, external network blocked. Screenshots: ${results}`)
    win.destroy(); app.exit(0)
  } catch (error) {
    console.error(error)
    if (win) win.destroy()
    app.exit(1)
  }
})
