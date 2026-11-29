const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')
// The words agreed with the user (src/shared/payments.ts).
const PAYMENT_UNLOCK = { title: '您确定要启用该功能吗？', points: { length: 4 }, confirm: '启用付款功能' }
// Starts as a new install does: the account has not switched payments on.
exports.options = { payments: false }
exports.run = async ({ ui, join, room, data, ledger, reservations, send, paymentConsent }) => {
  await ui.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, value: false }); void 0")
  await join()
  await ui.evaluate('new Promise(resolve => setTimeout(resolve, 950))')
  assert.deepEqual(data.catalogReads, [], 'mounting a visible room does not request payment catalogs')

  // Locked: grey, with a lock, and nothing reads the wallet or the gift list, not even on hover.
  await ui.wait('document.querySelector(".action-sc[data-locked]") && document.querySelector(".action-gift[data-locked]")')
  await ui.evaluate("document.querySelector('.action-sc').dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); void 0")
  await ui.evaluate('new Promise(resolve => setTimeout(resolve, 300))')
  assert.deepEqual(data.catalogReads, [], 'a locked button does not warm any catalog')
  await ui.click('.action-sc'); await ui.wait('document.querySelector("dialog[open] .payment-unlock")')
  assert.deepEqual(await ui.evaluate(`(() => { const d = document.querySelector('.payment-unlock'), on = [...d.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(PAYMENT_UNLOCK.confirm)})
    return { title: d.querySelector('h2').textContent, points: d.querySelectorAll('li').length, enable: on.disabled, focus: document.activeElement.textContent.trim() } })()`),
  { title: PAYMENT_UNLOCK.title, points: PAYMENT_UNLOCK.points.length, enable: true, focus: '取消' }, 'the words agreed, 启用 waits for the box, focus on 取消')
  await ui.button('.payment-unlock', '取消'); await ui.wait('!document.querySelector(".payment-unlock")')
  assert.equal(paymentConsent.allowed(123), false, 'cancelling switches nothing on')
  assert.equal(await ui.evaluate('!!document.querySelector(".revenue-modal") || !document.querySelector(".action-sc[data-locked]")'), false)
  await ui.click('.action-sc'); await ui.wait('document.querySelector("dialog[open] .payment-unlock")')
  await ui.click('.payment-unlock-agree input'); await ui.button('.payment-unlock', PAYMENT_UNLOCK.confirm)
  // Confirmed: the SC panel that was asked for opens by itself, and both buttons are ordinary again.
  await ui.wait('!document.querySelector(".payment-unlock") && document.querySelector(".revenue-modal") && !document.querySelector("[data-locked]")')
  assert.equal(paymentConsent.allowed(123), true)
  await ui.evaluate("document.querySelector('.action-gift').dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); void 0")
  await until(() => data.catalogReads.some(read => read.id === room.roomId && read.source === 'gold'), 'once unlocked, hover warms the gift catalog')
  await ui.wait('document.querySelector(".sc-tier[data-tier-id=\\"2\\"]")')
  assert.equal(await ui.evaluate('document.querySelector(".sc-tier[data-tier-id=\\"2\\"]").disabled'), true)
  await ui.click('.sc-tier[data-tier-id="30"]'); await ui.fill('.revenue-modal textarea', '本地测试', 'HTMLTextAreaElement')
  await ui.click('.sc-submit'); await ui.wait('document.querySelector("[data-payment=true]")')
  assert.equal(data.postCount, 0, 'review never pays')
  let releasePost
  data.postGate = new Promise(resolve => { releasePost = resolve })
  try {
    await ui.click('[data-payment=true]'); await until(() => data.postCount === 1, 'single simulated order')
    await ui.click('.composer-toggle')
    await ui.wait('document.querySelector(".composer.is-collapsed")')
    assert.equal(await ui.evaluate('document.querySelector(".revenue-modal").closest("[inert]")===null'), true, 'folding leaves the pending payment panel interactive')
    assert.equal(data.postCount, 1)
    await ui.click('.room-slot [aria-label="关闭直播间"]'); await ui.wait('document.querySelector(".toast-error")')
    assert.equal(await ui.evaluate('!!document.querySelector(".room-column")'), true, 'payment keeps its result window')
  } finally { releasePost() }
  await ui.wait('document.querySelector(".receipt-accepted")')
  await ui.button('.revenue-modal', '关闭'); await ui.wait('!document.querySelector(".revenue-modal")')
  await ui.click('.composer-toggle'); await ui.settled('.composer')
  const openLedger = async () => {
    await ui.click('.tools-trigger'); await ui.click('.pop-menu:popover-open [aria-label=打开消费账本]')
  }
  let reads = 0
  const snapshot = ledger.snapshot()
  data.ledgerRead = () => {
    if (++reads <= 2) throw Error('模拟账本读取失败')
    const entry = { ...snapshot.entries[0], item: '模拟增量' }
    send('ledger:update', { revision: snapshot.revision + 1, preferences: snapshot.preferences, entries: [entry] })
    return snapshot
  }
  await openLedger()
  await ui.wait('document.querySelector(".ledger-panel [role=alert]")?.textContent.includes("模拟账本读取失败")')
  await ui.button('.ledger-panel', '重新读取')
  await until(() => reads === 2, 'manual snapshot retry')
  await ui.wait('document.querySelector(".ledger-panel [role=alert]")')
  await ui.click('.floating-close'); await ui.wait('!document.querySelector(".ledger-panel")')
  // Updates between attempts are covered by the next snapshot; updates during the read are merged.
  send('ledger:update', { revision: snapshot.revision, preferences: snapshot.preferences, entries: [] })
  await openLedger()
  await ui.wait('document.querySelector(".ledger-row")?.textContent.includes("模拟增量")')
  assert.equal(reads, 3)
  assert.equal(data.postCount, 1, 'reading never submits another order')
  assert.equal(ledger.snapshot().entries[0].orderId, 'local-order')
  await ui.click('.floating-close'); await ui.wait('!document.querySelector(".floating-panel")')

  await ui.evaluate(`(() => {
    const originals = { setTimeout, setInterval }
    window.reservationClock = { wakes: 0, restore: () => Object.assign(window, originals) }
    for (const name of Object.keys(originals)) window[name] = (task, delay, ...args) =>
      originals[name].call(window, typeof task === 'function' && delay >= 300 && delay <= 1200 ? (...values) => {
        window.reservationClock.wakes++
        task(...values)
      } : task, delay, ...args)
  })()`)
  try {
    const createdAt = Date.now(), at = createdAt + 8240
    send('sc-reservation:changed', [{
      id: 'display-only', revision: 1, action: 'danmaku', roomId: room.roomId, anchorUid: room.anchorUid,
      anchorName: room.anchorName, uid: 123, tierId: 0, price: 0, totalGold: 0, text: '预约显示夹具',
      trigger: { kind: 'time', at, requireLive: false }, createdAt, expiresAt: at, phase: 'waiting',
    }])
    await ui.wait('document.querySelector(".reserve-chip[aria-expanded=false]")')
    await new Promise(resolve => setTimeout(resolve, 1150))
    assert.equal(await ui.evaluate('window.reservationClock.wakes'), 0, 'a closed waiting reservation has no display timer')
    await ui.click('.reserve-chip')
    await ui.wait('document.querySelector(".reserve-status")?.textContent.includes("还有")')
    const shown = await ui.evaluate('Number(document.querySelector(".reserve-status").textContent.match(/还有 (\\d+) 秒/)[1])')
    assert.ok(Math.abs(shown - Math.ceil((at - Date.now()) / 1000)) <= 1)
    await ui.wait('window.reservationClock.wakes > 0')
    await ui.click('.reserve-chip')
    send('sc-reservation:changed', [])
    await ui.wait('!document.querySelector(".reserve-chip")')
  } finally { await ui.evaluate('window.reservationClock.restore();void 0') }

  await ui.click('.action-sc'); await ui.click('.sc-tier[data-tier-id="30"]')
  await ui.fill('.revenue-modal textarea', '预约测试', 'HTMLTextAreaElement'); await ui.click('.sc-reserve')
  await ui.fill('[aria-label="开播后延迟（秒）"]', '0')
  assert.equal(await ui.evaluate('document.querySelector(".sc-reserve-setup .primary").disabled'), true)
  await ui.fill('[aria-label="输入金额以确认预约"]', '30'); await ui.click('.sc-reserve-setup .primary')
  await ui.wait('!document.querySelector(".revenue-modal") && document.querySelector(".reserve-chip")')
  room.liveStatus = 1; data.watchStatus({ roomId: 456, state: 'connected', liveStatus: 1 })
  await ui.click('.reserve-banner .payment-danger')
  await until(() => reservations.list()[0].phase === 'cancelled', 'reservation cancelled before payment')
  assert.equal(data.postCount, 1)

  await ui.click('.action-gift'); await ui.wait('document.querySelector(".gift-card.gift-guard")')
  assert.equal(await ui.evaluate('document.querySelector(".revenue-target.is-payee b").textContent'), room.anchorName)
  assert.deepEqual(await ui.evaluate('(()=>{const p=document.querySelector(".floating-panel").getBoundingClientRect(),b=document.querySelector(".action-gift").getBoundingClientRect();return {above:p.bottom<=b.top,overlaps:p.left<=b.right&&p.right>=b.left}})()'), { above: true, overlaps: true })
  await ui.click('.gift-card.gift-guard'); await until(() => data.openedPages.length === 1, 'guard opens official page')
  await ui.wait('document.querySelector(".guard-notice")')
  assert.equal(await ui.evaluate('!!document.querySelector(".gift-card[aria-pressed=true]")'), false)
  data.openPageFails = true; await ui.click('.gift-card.gift-guard')
  await ui.wait('document.querySelector(".revenue-content .error")?.textContent.includes("无法打开浏览器") && !document.querySelector(".guard-notice")')

  // Settings → 弹幕与礼物: switching off first asks when it would cancel a reserved SC, then locks at once; the open
  // gift panel goes with it.
  const reserved = await reservations.create({ action: 'superchat', roomId: room.roomId, tierId: 30, text: '定时预约', amountText: '30',
    trigger: { kind: 'time', at: Date.now() + 3600_000, requireLive: false } })
  await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=chat]')
  await ui.wait('document.querySelector(".settings-payments input")?.checked && document.querySelector(".settings-payments small").textContent.startsWith("已于")')
  await ui.click('.settings-payments input')
  await ui.wait('document.querySelector(".payment-lock-confirm")?.textContent.includes("1 个预约 SC")')
  assert.equal(paymentConsent.allowed(123), true, 'asking switches nothing off yet')
  await ui.button('.payment-lock-confirm', '关闭并取消预约')
  await until(() => !paymentConsent.allowed(123), 'switched off')
  assert.equal(reservations.list().find(item => item.id === reserved.id).phase, 'cancelled')
  await ui.wait('!document.querySelector(".settings-payments input").checked && document.querySelector(".action-gift[data-locked]") && !document.querySelector(".revenue-modal")')
  await ui.button('.settings-modal .modal-actions', '取消'); await ui.wait('!document.querySelector(".settings-modal")')
  assert.equal(data.postCount, 1, 'switching payments on and off never pays')
}
