const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')
exports.run = async ({ ui, join, room, data, ledger, reservations, send }) => {
  await ui.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, value: false }); void 0")
  await join()
  await ui.evaluate('new Promise(resolve => setTimeout(resolve, 950))')
  assert.deepEqual(data.catalogReads, [], 'mounting a visible room does not request payment catalogs')
  await ui.evaluate("document.querySelector('.action-sc').dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); void 0")
  await until(() => data.catalogReads.some(read => read.id === room.roomId && read.source === 'superchat'), 'hover warms the SC catalog')
  await ui.click('.action-sc'); await ui.wait('document.querySelector(".sc-tier[data-tier-id=\\"2\\"]")')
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
}
