const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')
// The words agreed with the user (src/shared/payments.ts).
const PAYMENT_UNLOCK = { title: '启用付款功能？', points: { length: 4 }, confirm: '启用付款功能' }
// Starts as a new install does: the account has not switched payments on.
exports.options = { payments: false }
exports.run = async ({ ui, join, room, data, ledger, reservations, revenue, send, paymentConsent, settingsStore }) => {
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
  // 其他金额: an amount typed in by hand, in 电池, takes the place of a tier. As on the official page it must be a
  // multiple of ten, at least the cheapest tier, and it is sent as the dearest tier that costs no more.
  const customInput = '[aria-label="自定义 SC 金额（电池）"]'
  const customState = () => ui.evaluate(`(() => { const box = document.querySelector('.sc-custom'); return { note: [...box.querySelectorAll('.sc-custom-note')].map(e => e.textContent).join(' | '),
    submit: document.querySelector('.sc-submit').disabled, reserve: document.querySelector('.sc-reserve').disabled, pressed: document.querySelectorAll('.sc-tier[aria-pressed=true]').length,
    price: document.querySelector('.sc-composer-price')?.textContent ?? '' } })()`)
  await ui.click('.sc-tier[data-tier-id="30"]'); await ui.fill('.revenue-modal textarea', '本地测试', 'HTMLTextAreaElement')
  await ui.fill(customInput, '305')
  assert.deepEqual(await customState(), { note: '请输入整十的电池数量', submit: true, reserve: true, pressed: 0, price: '' }, 'not a multiple of ten: refused, and no tier stays chosen')
  await ui.fill(customInput, '10')
  assert.equal((await customState()).note, '最少 20 电池')
  await ui.fill(customInput, '2000000')
  assert.equal((await customState()).note, '单次最多 100 万电池')
  await ui.fill(customInput, '450')
  assert.deepEqual(await customState(), { note: '¥45 · 按 ¥30 档位发送：1 分钟 · 40 字', submit: false, reserve: true, pressed: 0, price: '¥45' }, 'a valid amount: its price, the tier it is sent as, and no reservation')
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'sc-custom-amount')
  await ui.click('.sc-submit'); await ui.wait('document.querySelector("[data-payment=true]")')
  assert.equal(await ui.evaluate(`(() => { const text = document.querySelector('.revenue-modal').textContent; return text.includes('自定义 450 电池') && text.includes('按 ¥30 档位发送（最多') && document.querySelector('[data-payment=true]').textContent.includes('¥45') })()`), true, 'the review names the amount and the tier')
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'sc-custom-review')
  await ui.button('.revenue-modal', '返回修改'); await ui.wait('document.querySelector(".sc-custom") && !document.querySelector("[data-payment=true]")')
  assert.equal(data.postCount, 0, 'looking at a custom amount never pays')
  // Choosing a tier empties the box again.
  await ui.click('.sc-tier[data-tier-id="30"]')
  assert.equal(await ui.evaluate(`document.querySelector('[aria-label="自定义 SC 金额（电池）"]').value`), '')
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

  // The experiment (设置 → 弹幕与礼物): with it on, an amount that is not a multiple of ten goes through to the review,
  // which says so and always asks for the amount to be typed in. The order below goes to this test's stand-in server.
  await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=chat]')
  const experiment = '[aria-label="实验：SC 自定义金额不限整十"]'
  await ui.wait(`document.querySelector('${experiment}') && !document.querySelector('${experiment}').disabled`)
  assert.equal(await ui.evaluate(`document.querySelector('${experiment}').checked`), false, 'off unless switched on')
  if (process.env.KALEIDO_UI_SHOTS) { await ui.evaluate(`document.querySelector('${experiment}').scrollIntoView({ block: 'center' });void 0`); await require('../support/shots.cjs')(ui, 'sc-experiment-setting') }
  await ui.click(experiment); await until(() => settingsStore.get().scAnyAmount === true, 'the experiment is saved at once')
  await ui.button('.settings-modal .modal-actions', '取消'); await ui.wait('!document.querySelector(".settings-modal")')
  assert.equal(settingsStore.get().scAnyAmount, true, 'and stays on when the dialog is cancelled')
  await ui.click('.action-sc'); await ui.wait(`document.querySelector('[aria-label="自定义 SC 金额（电池）"]')`)
  await ui.fill('.revenue-modal textarea', '实验金额', 'HTMLTextAreaElement'); await ui.fill('[aria-label="自定义 SC 金额（电池）"]', '301')
  await ui.wait('document.querySelector(".sc-custom-note.is-experimental") && !document.querySelector(".sc-submit").disabled')
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'sc-custom-experimental')
  await ui.click('.sc-submit'); await ui.wait('document.querySelector("[data-payment=true]")')
  assert.equal(await ui.evaluate(`document.querySelector('.revenue-modal').textContent.includes('实验功能：非整十电池') && document.querySelector('[data-payment=true]').disabled`), true, 'the review warns and waits for the amount')
  await ui.fill('.revenue-modal .revenue-field input', '30.1')
  data.expectGold = 30100
  await ui.click('[data-payment=true]'); await until(() => data.postCount === 2, 'the stand-in server got the order')
  assert.deepEqual([data.lastPost.pay_gold, JSON.parse(data.lastPost.biz_extra).biz_id, JSON.parse(data.lastPost.biz_extra).msg], [30100, 30, '实验金额'], 'the amount as typed, sent as the ¥30 tier')
  data.expectGold = undefined
  await ui.wait('document.querySelector(".receipt-accepted")')
  await ui.button('.revenue-modal', '关闭'); await ui.wait('!document.querySelector(".revenue-modal")')
  await settingsStore.update({ scAnyAmount: false })

  // A room that has not opened SC: the panel says so as a plain state. Nothing red, nothing to fill in, retry or pay.
  data.scClosed = true
  await ui.click('.action-sc'); await ui.wait('document.querySelector(".revenue-closed")')
  assert.deepEqual(await ui.evaluate(`(() => { const modal = document.querySelector('.revenue-modal'); return { text: document.querySelector('.revenue-closed strong').textContent,
    error: !!modal.querySelector('.error,[role=alert]'), fields: modal.querySelectorAll('textarea,input,.sc-tier-grid,.sc-wallet').length,
    actions: [...modal.querySelectorAll('.modal-actions button')].map(b => b.textContent).join(',') } })()`),
    { text: '这个直播间没有开通醒目留言 SC', error: false, fields: 0, actions: '取消' })
  await assert.rejects(revenue.prepare({ source: 'superchat', roomId: room.roomId, tierId: 30, text: '不该发出' }), /没有开通醒目留言/, 'and the main process refuses an order for it')
  assert.equal(data.postCount, 2)
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'sc-closed')
  // The other pages of the same panel are as usual, and SC is back once the room has it.
  const closedPage = `(() => { const modal = document.querySelector('.revenue-modal'); return { closed: !!modal.querySelector('.revenue-closed'),
    error: !!modal.querySelector('.error,[role=alert]'), notice: [...modal.querySelectorAll('.hint[role=status]')].map(n => n.textContent).join(' '),
    actions: [...modal.querySelectorAll('.modal-actions button')].map(b => b.textContent).join(',') } })()`
  const toBag = async () => { await ui.button('.revenue-tabs', '包裹'); await ui.wait('!document.querySelector(".revenue-closed") && [...document.querySelectorAll(".modal-actions button")].some(b => b.textContent === "重新加载")') }
  await toBag()
  // Coming back to a closed SC page asks again, however new the answer. If that read fails, the page stays plain and its
  // note says the answer shown is the last one and does not point at a 刷新 it does not have (the user's wording of
  // 2026-12-12 no longer says that reopening the panel asks again).
  data.tiersError = '网络不通'
  await ui.button('.revenue-tabs', '醒目留言 SC'); await ui.wait('document.querySelector(".revenue-closed") && document.querySelector(".revenue-modal").textContent.includes("网络不通")')
  const failedAgain = await ui.evaluate(closedPage)
  assert.deepEqual([failedAgain.error, failedAgain.actions, /刷新后/.test(failedAgain.notice), failedAgain.notice.includes('当前显示上次结果')], [false, '取消', false, true], failedAgain.notice)
  data.tiersError = undefined; data.scClosed = false
  await toBag()
  await ui.button('.revenue-tabs', '醒目留言 SC'); await ui.wait('document.querySelector(".sc-tier-grid button") && !document.querySelector(".revenue-closed")')
  // Closed between the read and 下一步: the page ends as the plain closed notice, with no red error left over it.
  data.scClosed = true
  await ui.click('.sc-tier[data-tier-id="30"]'); await ui.fill('.revenue-modal textarea', '刚刚关了', 'HTMLTextAreaElement')
  await ui.click('.sc-submit'); await ui.wait('document.querySelector(".revenue-closed") && document.querySelector(".revenue-modal .revenue-content").getAttribute("aria-busy") === "false"')
  assert.deepEqual(await ui.evaluate(closedPage), { closed: true, error: false, notice: '', actions: '取消' })
  assert.equal(data.postCount, 2)
  // The same for a reservation: refused in those words, the setup gives way to the plain closed notice, not a red error.
  data.scClosed = false
  await toBag()
  await ui.button('.revenue-tabs', '醒目留言 SC'); await ui.wait('document.querySelector(".sc-tier-grid button") && !document.querySelector(".revenue-closed")')
  await ui.click('.sc-tier[data-tier-id="30"]'); await ui.fill('.revenue-modal textarea', '预约时关了', 'HTMLTextAreaElement'); await ui.click('.sc-reserve')
  await ui.fill('[aria-label="输入金额以确认预约"]', '30'); await ui.wait('!document.querySelector(".sc-reserve-setup .primary").disabled')
  const reservedBefore = reservations.list().length
  data.scClosed = true
  await ui.click('.sc-reserve-setup .primary')
  await ui.wait('!document.querySelector(".sc-reserve-setup") && document.querySelector(".revenue-closed") && document.querySelector(".revenue-modal .revenue-content").getAttribute("aria-busy") === "false"')
  assert.deepEqual(await ui.evaluate(closedPage), { closed: true, error: false, notice: '', actions: '取消' })
  assert.equal(reservations.list().length, reservedBefore, 'nothing was reserved')
  data.scClosed = false
  await ui.button('.revenue-modal .modal-actions', '取消'); await ui.wait('!document.querySelector(".revenue-modal")')
  await ui.click('.action-sc'); await ui.wait('document.querySelector(".sc-tier-grid button") && !document.querySelector(".revenue-closed")')
  await ui.button('.revenue-modal .modal-actions', '取消'); await ui.wait('!document.querySelector(".revenue-modal")')

  await ui.click('.action-gift'); await ui.wait('document.querySelector(".gift-card.gift-guard")')
  assert.equal(await ui.evaluate('document.querySelector(".revenue-target.is-payee b").textContent'), room.anchorName)
  assert.deepEqual(await ui.evaluate('(()=>{const p=document.querySelector(".floating-panel").getBoundingClientRect(),b=document.querySelector(".action-gift").getBoundingClientRect();return {above:p.bottom<=b.top,overlaps:p.left<=b.right&&p.right>=b.left}})()'), { above: true, overlaps: true })
  // A card with sub-options: they appear under the grid once it is chosen, the card's own gift first. The one chosen
  // is what is priced and reviewed; one that is not unlocked cannot be chosen.
  await ui.button('.revenue-tabs', '礼物'); await ui.wait('document.querySelector(".gift-card .gift-more")')
  assert.equal(await ui.evaluate('document.querySelector(".gift-card .gift-more").textContent + "|" + !!document.querySelector(".gift-variants")'), '3 款可选|false')
  await ui.click('.gift-card'); await ui.wait('document.querySelector(".gift-variants")')
  const variants = () => ui.evaluate(`(() => ({ items: [...document.querySelectorAll('.gift-variants button')].map(b => [b.querySelector('span:not(.gift-img-placeholder)').textContent, b.querySelector('small').textContent, b.getAttribute('aria-pressed'), b.disabled].join('/')),
    amount: document.querySelector('.revenue-amount').textContent, presets: [...document.querySelectorAll('.gift-presets button')].map(b => b.textContent).join(','), card: document.querySelector('.gift-card').getAttribute('aria-pressed') }))()`)
  assert.deepEqual(await variants(), { items: ['送花花/默认 · 10 电池/true/false', '贴贴/15 电池/false/false', '摸摸头/粉丝团 5 级解锁/false/true'],
    amount: '本次扣除：10 电池（¥1）', presets: '1', card: 'true' })
  await ui.click('.gift-variants [data-gift-id="35640"]'); await ui.fill('.revenue-field input', '2')
  assert.deepEqual(await variants(), { items: ['送花花/默认 · 10 电池/false/false', '贴贴/15 电池/true/false', '摸摸头/粉丝团 5 级解锁/false/true'],
    amount: '本次扣除：30 电池（¥3）', presets: '1,10', card: 'true' })
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'gift-variants')
  await ui.button('.revenue-modal .modal-actions', '下一步：核对订单'); await ui.wait('document.querySelector("[data-payment=true]")')
  assert.equal(await ui.evaluate(`(() => { const text = document.querySelector('.revenue-summary').textContent; return text.includes('贴贴 ×2') && text.includes('15 电池') && document.querySelector('[data-payment=true]').textContent.includes('¥3') })()`), true, 'the review names the sub-option and its price')
  await ui.button('.revenue-modal', '返回修改'); await ui.wait('document.querySelector(".gift-variants [data-gift-id=\\"35640\\"][aria-pressed=true]") && !document.querySelector("[data-payment=true]")')
  // Choosing the card again goes back to its own gift.
  await ui.click('.gift-variants [data-gift-id="35638"]')
  assert.equal((await variants()).amount, '本次扣除：10 电池（¥1）')
  assert.equal(data.postCount, 2, 'looking at a sub-option never pays')
  await ui.button('.revenue-tabs', '航海'); await ui.wait('document.querySelector(".gift-card.gift-guard") && !document.querySelector(".gift-variants")')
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
  assert.equal(data.postCount, 2, 'switching payments on and off never pays')
}
