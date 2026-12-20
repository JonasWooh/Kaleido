const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')
const { withDebugger } = require('../support/hover.cjs')
// The words agreed with the user (src/shared/payments.ts).
const PAYMENT_UNLOCK = { title: '启用付款功能？', points: { length: 4 }, confirm: '启用付款功能' }
// Starts as a new install does: the account has not switched payments on.
exports.options = { payments: false }
exports.run = async context => {
  const { ui, join, room, data, ledger, reservations, revenue, send, paymentConsent } = context
  data.bag = [{ id: 88, name: '背包花花', bagId: 55, unitGold: 0, sendPrice: 1000, coinType: 'gold', maxQuantity: 3 }]
  await ui.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, value: false }); void 0")
  await join()
  await ui.evaluate('new Promise(resolve => setTimeout(resolve, 950))')
  assert.deepEqual(data.catalogReads, [], 'mounting a visible room does not request payment catalogs')
  // A locked emoticon greys its picture only. The words on it say what unlocks it; the button's disabled fade took them
  // to 1.9:1 in the light schemes.
  await ui.click('.room-slot .emoticon-toggle'); await ui.wait('document.querySelector(".emoticon-picker:not([hidden]) .emoticon-item.locked .emoticon-lock")')
  assert.deepEqual(await ui.evaluate(`(()=>{const d=document.documentElement.dataset,was={theme:d.theme,palette:d.palette};Object.assign(d,{theme:'light',palette:'pink'})
    try{const item=document.querySelector('.emoticon-item.locked'),o=el=>getComputedStyle(el).opacity;return [item.disabled,o(item),o(item.querySelector('.emoticon-lock')),o(item.querySelector('img'))]}
    finally{for(const key of ['theme','palette'])if(was[key]===undefined)delete d[key];else d[key]=was[key]}})()`), [true, '1', '1', '0.4'])
  await ui.click('.room-slot .emoticon-toggle'); await ui.wait(`document.querySelector('.room-slot .emoticon-toggle').getAttribute('aria-expanded')==='false'`)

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
    send('ledger:update', { uid: snapshot.uid, revision: snapshot.revision + 1, preferences: snapshot.preferences, entries: [entry] })
    return snapshot
  }
  await openLedger()
  await ui.wait('document.querySelector(".ledger-panel [role=alert]")?.textContent.includes("模拟账本读取失败")')
  await ui.button('.ledger-panel', '重新读取')
  await until(() => reads === 2, 'manual snapshot retry')
  await ui.wait('document.querySelector(".ledger-panel [role=alert]")')
  await ui.click('.floating-close'); await ui.wait('!document.querySelector(".ledger-panel")')
  // Updates between attempts are covered by the next snapshot; updates during the read are merged.
  send('ledger:update', { uid: snapshot.uid, revision: snapshot.revision, preferences: snapshot.preferences, entries: [] })
  await openLedger()
  await ui.wait('document.querySelector(".ledger-row")?.textContent.includes("模拟增量")')
  await ui.click('.ledger-clear')
  await ui.wait('document.querySelector(".ledger-clear-confirm")?.textContent.includes("确认清空") && document.activeElement.textContent==="取消"')
  await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));void 0')
  await ui.wait('document.querySelector(".ledger-clear") && !document.querySelector(".ledger-clear-confirm")')
  assert.equal(reads, 3)
  assert.equal(data.postCount, 1, 'reading never submits another order')
  assert.equal(ledger.snapshot().entries[0].orderId, 'local-order')
  await ui.click('.floating-close'); await ui.wait('!document.querySelector(".floating-panel")')
  // Under the pointer 待核实 keeps its amber and the chosen card its accent edge (the cards' hover rule replaced both with
  // grey); the pointer's tint is laid over them. The copy button is a row's 26 px tool, not 24 × 30.
  data.ledgerRead = () => ({ ...snapshot, entries: [{ ...snapshot.entries[0], id: 'unknown-entry', orderId: 'unknown-order', state: 'unknown', verdict: undefined }, ...snapshot.entries] })
  await openLedger(); await ui.wait('document.querySelector(".ledger-card-unknown")')
  await withDebugger(context.win.webContents, ui, async () => {
    const send = (method, params) => context.win.webContents.debugger.sendCommand(method, params)
    const look = selector => ui.evaluate(`(()=>{const s=getComputedStyle(document.querySelector(${JSON.stringify(selector)}));return {fill:s.backgroundColor,edge:s.borderTopColor,tint:s.backgroundImage!=='none'}})()`)
    const hovered = async selector => {
      const { root } = await send('DOM.getDocument', { depth: 0 })
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector })
      await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] })
      try { await ui.frames(); return await look(selector) } finally { await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] }) }
    }
    const unknownCard = '.ledger-card-unknown', chosen = '.ledger-cards button.ledger-card[aria-pressed=true]'
    assert.deepEqual(await hovered(unknownCard), { ...await look(unknownCard), tint: true }, '待核实 keeps its fill and edge under the pointer')
    await ui.click('.ledger-cards button.ledger-card:not(.ledger-card-unknown)'); await ui.wait(`document.querySelector('${chosen}')`)
    assert.deepEqual(await hovered(chosen), { ...await look(chosen), tint: true }, 'the chosen card keeps its accent edge under the pointer')
  })
  await ui.click('.ledger-row-main'); await ui.wait('document.querySelector(".ledger-detail [aria-label=复制订单号]")')
  assert.deepEqual(await ui.evaluate('(()=>{const b=document.querySelector(".ledger-detail [aria-label=复制订单号]");return [b.offsetWidth,b.offsetHeight]})()'), [26, 26])
  delete data.ledgerRead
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

  // A Windows contrast theme takes away the tint and the accent that said which line of 最近发送 is picked, which
  // 表情包 tab is chosen, which rooms the strip's chips have in view and that 预约 has danmaku waiting: each takes the
  // system's Highlight instead, at rest and under the pointer. The scheme is emulated; read after the 900 ms that any
  // colour change could take. The history line (and a chip, if the strip is not shown for one room) is put in for it.
  send('sc-reservation:changed', [{ id: 'forced-danmaku', revision: 1, action: 'danmaku', roomId: room.roomId, anchorUid: room.anchorUid,
    anchorName: room.anchorName, uid: 123, tierId: 0, price: 0, totalGold: 0, text: '对比度主题', trigger: { kind: 'time', at: Date.now() + 3600_000, requireLive: false },
    createdAt: Date.now(), expiresAt: Date.now() + 3600_000, phase: 'waiting' }])
  await ui.wait('document.querySelector(".room-slot .reserve-danmaku-trigger.is-active")')
  await ui.click('.room-slot .emoticon-toggle'); await ui.wait('document.querySelector(".emoticon-picker:not([hidden]) .emoticon-tabs button[aria-selected=true]")')
  const chosen = ['#forced-history [aria-selected=true]', '.emoticon-picker:not([hidden]) .emoticon-tabs button[aria-selected=true]', '.room-chip.is-visible', '.room-slot .reserve-danmaku-trigger.is-active']
  const forced = await withDebugger(context.win.webContents, ui, async () => {
    const send = (method, params) => context.win.webContents.debugger.sendCommand(method, params)
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] })
    await ui.evaluate(`(()=>{const history=document.createElement('div');history.className='sent-history-picker';history.id='forced-history';history.popover='manual'
      history.innerHTML='<ul role="listbox"><li><button type="button" role="option" aria-selected="true">甲</button></li><li><button type="button" role="option" aria-selected="false">乙</button></li></ul>'
      document.body.append(history);history.showPopover()
      if(!document.querySelector('.room-chip.is-visible')){const chip=document.createElement('button');chip.type='button';chip.className='room-chip is-visible';chip.id='forced-chip';chip.textContent='主播';document.body.append(chip)}
      const system=document.createElement('i');system.id='forced-system';system.style.cssText='position:fixed;forced-color-adjust:none;background:Highlight;color:HighlightText';document.body.append(system)})()`)
    try {
      await new Promise(resolve => setTimeout(resolve, 900))
      const states = []
      for (const hover of [[], ['hover']]) {
        const { root } = await send('DOM.getDocument', { depth: 0 })
        const nodes = await Promise.all(chosen.map(selector => send('DOM.querySelector', { nodeId: root.nodeId, selector })))
        await Promise.all(nodes.map(({ nodeId }) => send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: hover })))
        await ui.frames()
        states.push(await ui.evaluate(`(()=>{const look=el=>{const s=getComputedStyle(el);return [s.backgroundColor,s.color]}
          return {system:look(document.getElementById('forced-system')),chosen:${JSON.stringify(chosen)}.map(selector=>look(document.querySelector(selector))),
            other:look(document.querySelector('#forced-history [aria-selected=false]'))}})()`))
        await Promise.all(nodes.map(({ nodeId }) => send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })))
      }
      return states
    } finally {
      await ui.evaluate('for(const id of ["forced-history","forced-chip","forced-system"])document.getElementById(id)?.remove();void 0')
      await send('Emulation.setEmulatedMedia', { features: [] })
    }
  })
  for (const [index, { system: [highlight, highlightText], chosen: states, other }] of forced.entries()) {
    assert.notEqual(highlight, highlightText)
    assert.deepEqual(states, chosen.map(() => [highlight, highlightText]), index ? 'under the pointer' : 'at rest')
    if (!index) assert.notEqual(other[0], highlight, 'a line not picked stays plain')
  }
  await ui.click('.room-slot .emoticon-toggle'); await ui.wait(`document.querySelector('.room-slot .emoticon-toggle').getAttribute('aria-expanded')==='false'`)
  send('sc-reservation:changed', [])
  await ui.wait('!document.querySelector(".reserve-chip")')

  await require('./reservation-setup.cjs')({ ui, data, room, reservations })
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

  // A room that has not opened SC: the panel says so as a plain state. Nothing red, nothing to fill in, retry or pay.
  data.scClosed = true
  await ui.click('.action-sc'); await ui.wait('document.querySelector(".revenue-closed")')
  assert.deepEqual(await ui.evaluate(`(() => { const modal = document.querySelector('.revenue-modal'); return { text: document.querySelector('.revenue-closed strong').textContent,
    error: !!modal.querySelector('.error,[role=alert]'), fields: modal.querySelectorAll('textarea,input,.sc-tier-grid,.sc-wallet').length,
    actions: [...modal.querySelectorAll('.modal-actions button')].map(b => b.textContent).join(',') } })()`),
    { text: '该直播间未开通醒目留言 SC', error: false, fields: 0, actions: '取消' })
  await assert.rejects(revenue.prepare({ source: 'superchat', roomId: room.roomId, tierId: 30, text: '不该发出' }), /未开通醒目留言/, 'and the main process refuses an order for it')
  assert.equal(data.postCount, 1)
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
  assert.equal(data.postCount, 1)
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
  // The ring that flashes round 赠送对象 on opening (8 px) is drawn whole: nothing between it and the panel's edge clips it.
  assert.deepEqual(await ui.evaluate(`(()=>{const pill=document.querySelector('.revenue-target.is-payee'),r=pill.getBoundingClientRect(),out=[]
    for(let el=pill.parentElement;el&&el!==document.body;el=el.parentElement){const s=getComputedStyle(el);if(s.overflowX==='visible'&&s.overflowY==='visible')continue
      const b=el.getBoundingClientRect();if(r.left-8<b.left||r.top-8<b.top||r.right+8>b.right||r.bottom+8>b.bottom)out.push(el.tagName.toLowerCase()+'.'+el.className)}
    return out})()`), [], 'the payee ring has room')
  // Its small words (赠送对象, the room number) read at 4.5:1 on the pill in each scheme: faded to 0.8 they were 3.2–3.8:1.
  // Read 900 ms after each switch, past any colour change.
  const payeeContrast = [], scheme = await ui.evaluate('({theme:document.documentElement.dataset.theme,palette:document.documentElement.dataset.palette})')
  for (const [theme, palette] of [['dark', 'pink'], ['light', 'green'], ['light', 'pink'], ['light', 'purple']]) {
    await ui.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.dataset.palette=${JSON.stringify(palette)};void 0`)
    await new Promise(resolve => setTimeout(resolve, 900))
    payeeContrast.push(await ui.evaluate(`(()=>{
      const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const g=canvas.getContext('2d',{willReadFrequently:true})
      const paint=layers=>{g.clearRect(0,0,1,1);for(const [fill,alpha] of layers){g.globalAlpha=alpha;g.fillStyle=fill;g.fillRect(0,0,1,1)}g.globalAlpha=1;return [...g.getImageData(0,0,1,1).data].slice(0,3)}
      const luminance=rgb=>rgb.map(v=>{v/=255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4}).reduce((sum,v,i)=>sum+v*[0.2126,0.7152,0.0722][i],0)
      const ratio=(a,b)=>{const [hi,lo]=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (hi+0.05)/(lo+0.05)}
      const small=document.querySelector('.revenue-target.is-payee small'),backs=[]
      for(let el=small;el;el=el.parentElement){const c=getComputedStyle(el).backgroundColor;if(c==='rgba(0, 0, 0, 0)')continue;backs.unshift([c,1]);if(!/rgba/.test(c))break}
      const back=paint(backs),ink=paint([...backs,[getComputedStyle(small).color,Number(getComputedStyle(small).opacity)]])
      return ${JSON.stringify(theme + '/' + palette)}+' '+ratio(ink,back).toFixed(2)})()`))
  }
  await ui.evaluate(`(()=>{const d=document.documentElement.dataset,was=${JSON.stringify(scheme)};for(const key of ['theme','palette'])if(was[key]===undefined)delete d[key];else d[key]=was[key]})()`)
  assert.deepEqual(payeeContrast.filter(entry => Number(entry.split(' ')[1]) < 4.5), [], `payee words: ${payeeContrast.join(', ')}`)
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
  // Under the pointer the chosen card stays as it is (its picture at 1.1, no lift); another card still lifts and grows.
  await withDebugger(context.win.webContents, ui, async () => {
    const send = (method, params) => context.win.webContents.debugger.sendCommand(method, params)
    const hovered = async selector => {
      const { root } = await send('DOM.getDocument', { depth: 0 })
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector })
      await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] })
      try {
        await ui.frames()
        return await ui.evaluate(`(()=>{const card=document.querySelector(${JSON.stringify(selector)});return [getComputedStyle(card).transform,getComputedStyle(card.querySelector('img,.gift-img-placeholder')).transform]})()`)
      } finally { await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] }) }
    }
    assert.deepEqual(await hovered('.gift-grid .gift-card[aria-pressed=true]'), ['none', 'matrix(1.1, 0, 0, 1.1, 0, 0)'])
    // The same card not chosen (the only one on this tab; its state put back at once, before anything renders again).
    await ui.evaluate('document.querySelector(".gift-grid .gift-card[aria-pressed=true]").id="gift-probe";document.getElementById("gift-probe").setAttribute("aria-pressed","false");void 0')
    try { assert.deepEqual(await hovered('#gift-probe'), ['matrix(1, 0, 0, 1, 0, -2)', 'matrix(1.08, 0, 0, 1.08, 0, 0)']) }
    finally { await ui.evaluate('(()=>{const probe=document.getElementById("gift-probe");probe.setAttribute("aria-pressed","true");probe.removeAttribute("id")})()') }
  })
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'gift-variants')
  await ui.button('.revenue-modal .modal-actions', '下一步：核对订单'); await ui.wait('document.querySelector("[data-payment=true]")')
  assert.equal(await ui.evaluate(`(() => { const text = document.querySelector('.revenue-summary').textContent; return text.includes('贴贴 ×2') && text.includes('15 电池') && document.querySelector('[data-payment=true]').textContent.includes('¥3') })()`), true, 'the review names the sub-option and its price')
  await ui.button('.revenue-modal', '返回修改'); await ui.wait('document.querySelector(".gift-variants [data-gift-id=\\"35640\\"][aria-pressed=true]") && !document.querySelector("[data-payment=true]")')
  // Choosing the card again goes back to its own gift.
  await ui.click('.gift-variants [data-gift-id="35638"]')
  assert.equal((await variants()).amount, '本次扣除：10 电池（¥1）')
  assert.equal(data.postCount, 1, 'looking at a sub-option never pays')
  await ui.button('.revenue-tabs', '航海'); await ui.wait('document.querySelector(".gift-card.gift-guard") && !document.querySelector(".gift-variants")')
  await ui.click('.gift-card.gift-guard'); await until(() => data.openedPages.length === 1, 'guard opens official page')
  await ui.wait('document.querySelector(".guard-notice")')
  assert.equal(await ui.evaluate('!!document.querySelector(".gift-card[aria-pressed=true]")'), false)
  data.openPageFails = true; await ui.click('.gift-card.gift-guard')
  await ui.wait('document.querySelector(".revenue-content .error")?.textContent.includes("无法打开浏览器") && !document.querySelector(".guard-notice")')
  await ui.button('.revenue-modal .modal-actions', '取消'); await ui.wait('!document.querySelector(".revenue-modal")')

  await checkConfirmations(ui, data, paymentConsent)
  const orders = data.postCount
  await ui.click('.action-gift'); await ui.wait('document.querySelector(".gift-card")')

  // Settings → 弹幕与礼物: switching off first asks when it would cancel a reserved SC, then locks at once; the open
  // gift panel goes with it.
  const reserved = await reservations.create({ action: 'superchat', roomId: room.roomId, tierId: 30, text: '定时预约', amountText: '30',
    confirmation: { id: 'test-manual-reservation', uid: 123, anchorUid: room.anchorUid, tier: { id: 30, price: 30, maxLength: 40, seconds: 60 } },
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
  assert.deepEqual(paymentConsent.confirmations(123), { review: true, highValue: true }, 'locking forgets both opt-outs')
  await ui.click('.settings-payments input'); await ui.click('.payment-unlock-agree input'); await ui.button('.payment-unlock', PAYMENT_UNLOCK.confirm)
  await ui.wait('!document.querySelector(".payment-unlock") && document.querySelector(".settings-payments input").checked')
  await ui.wait(`document.querySelector('${reviewSwitch}:enabled:checked') && document.querySelector('${amountSwitch}:enabled:checked')`)
  await ui.button('.settings-modal .modal-actions', '取消'); await ui.wait('!document.querySelector(".settings-modal")')
  assert.equal(data.postCount, orders, 'switching payments on and off never pays')
  await require('./payment-safety.cjs')(context)
  await require('./payment-visibility.cjs')(context)
}

const reviewSwitch = '.settings-payments input[aria-label="赠送前核对订单"]'
const amountSwitch = '.settings-payments input[aria-label="大额付款时输入金额"]'

async function checkConfirmations(ui, data, consent) {
  const change = async (review, highValue) => {
    const desired = { review, highValue }
    await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=chat]')
    for (const [selector, key] of [[reviewSwitch, 'review'], [amountSwitch, 'highValue']]) {
      await ui.wait(`document.querySelector('${selector}:enabled')`)
      const checked = await ui.evaluate(`document.querySelector('${selector}').checked`)
      assert.equal(checked, consent.confirmations(123)[key], 'reopening shows the saved preference')
      if (checked !== desired[key]) {
        await ui.click(selector)
        await until(() => consent.confirmations(123)[key] !== checked, 'preference saved without pressing 保存')
      }
    }
    if (process.env.KALEIDO_UI_SHOTS && !review && highValue) {
      await ui.evaluate('document.querySelector(".settings-payments").scrollIntoView({ block: "center" })')
      await require('../support/shots.cjs')(ui, 'payment-confirmations')
    }
    await ui.button('.settings-modal .modal-actions', '取消'); await ui.wait('!document.querySelector(".settings-modal")')
    assert.deepEqual(consent.confirmations(123), desired)
  }
  const gift = async count => {
    await ui.click('.action-gift'); await ui.button('.revenue-tabs', '礼物')
    await ui.click('.gift-grid[aria-label=礼物] .gift-card')
    await ui.fill('.revenue-field input[type=number]', String(count))
  }
  const close = async label => {
    await ui.button('.revenue-modal .modal-actions', label)
    await ui.wait('!document.querySelector(".revenue-modal")')
  }
  const pay = '.revenue-modal .modal-actions [data-payment=true]'
  const reviewHundred = async input => {
    const before = data.postCount
    await gift(100)
    await ui.click('.revenue-modal .modal-actions button:last-child')
    await ui.wait('document.querySelector(".revenue-summary")')
    assert.equal(await ui.evaluate('!!document.querySelector(".revenue-field input[inputmode=decimal]")'), input)
    assert.equal(await ui.evaluate(`document.querySelector('${pay}').disabled`), input)
    if (input) {
      await ui.fill('.revenue-field input', '99'); assert.equal(await ui.evaluate(`document.querySelector('${pay}').disabled`), true)
      await ui.fill('.revenue-field input', '100'); await ui.wait(`document.querySelector('${pay}:enabled')`)
    }
    await close('取消')
    assert.equal(data.postCount, before, 'the review page never submits an order')
  }
  const direct = async (expectedGift, amount) => {
    const before = data.postCount
    await ui.wait(`document.querySelector('${pay}:enabled')`)
    const label = await ui.evaluate(`document.querySelector('${pay}').textContent`)
    if (amount) assert.ok(label.includes('¥' + amount), label)
    if (process.env.KALEIDO_UI_SHOTS && amount === 99) await require('../support/shots.cjs')(ui, 'payment-direct')
    assert.equal(await ui.evaluate(`document.querySelector('${pay}').dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true}))`), false, 'Enter is cancelled on a direct payment')
    await ui.evaluate(`{ const button = document.querySelector('${pay}'); button.click(); button.click() }`)
    await ui.wait('document.querySelector(".receipt-accepted")')
    assert.equal(data.postCount, before + 1, 'double click submits a single order')
    assert.equal(data.lastDirect, true, 'the main process is told that no review was shown')
    const form = data.lastPost
    if (expectedGift) assert.deepEqual([form.gift_id, form.gift_num, form.price, form.bag_id], expectedGift)
    else assert.equal(form.pay_gold, amount * 1000)
    await close('关闭')
  }

  assert.deepEqual(consent.confirmations(123), { review: true, highValue: true })
  await reviewHundred(true)
  await change(true, false); await reviewHundred(false)
  await change(false, true); await reviewHundred(true)
  await gift(99); await direct([35638, 99, 1000, 0], 99)
  await change(false, false)

  // Only change the stand-in server after the choice and the price are visible.
  const before = data.postCount
  for (const [key, value] of [['giftUnitGold', 900], ['payeeUid', 987], ['walletGold', 99000]]) {
    await gift(1)
    await ui.wait(`document.querySelector('.revenue-content[aria-busy=false]') && document.querySelector('${pay}:enabled')?.textContent.includes('¥1')`)
    data[key] = value
    try {
      await ui.click(pay)
      if (key === 'giftUnitGold') await ui.wait('document.querySelector(".revenue-summary .revenue-amount")?.textContent.includes("¥0.9")')
      // The balance read at payment differs from the one shown: the review page comes up and says why.
      else if (key === 'walletGold') await ui.wait('document.querySelector(".revenue-summary") && document.querySelector(".revenue-content .error")?.textContent.includes("余额已变化")')
      else await ui.wait('document.querySelector(".revenue-content .error")?.textContent.includes("收件主播") && !document.querySelector(".revenue-summary")')
      assert.equal(data.postCount, before, 'a changed price or payee cannot be paid directly')
    } finally { delete data[key] }
    await close('取消')
  }
  await gift(100); await direct([35638, 100, 1000, 0], 100)
  await ui.click('.action-gift'); await ui.button('.revenue-tabs', '包裹'); await ui.click('.gift-grid[aria-label=包裹] .gift-card')
  await direct([88, 1, 1000, 55])

  // Opting out cannot enable a non-multiple of ten or skip the reservation amount.
  await ui.click('.action-sc'); await ui.fill('.revenue-modal textarea', '金额测试', 'HTMLTextAreaElement')
  // Do not turn pasted decimals, negative numbers or long amounts into a different payable amount.
  const input = '[aria-label="自定义 SC 金额（电池）"]'
  for (const invalid of ['30.0', '-300', '3e00', '10000000']) {
    await ui.fill(input, invalid)
    assert.equal(await ui.evaluate(`document.querySelector('${input}').value`), invalid)
    await ui.wait('document.querySelector(".sc-custom-note.is-error") && document.querySelector(".sc-submit:disabled")')
  }
  assert.equal(await ui.evaluate(`document.querySelector('${input}').maxLength`), -1, 'pasting a long amount cannot truncate it to a payable prefix')
  await ui.fill(input, '301')
  await ui.wait('document.querySelector(".sc-custom-note.is-error")?.textContent.includes("整十") && document.querySelector(".sc-submit:disabled")')
  await ui.click('.sc-tier[data-tier-id="30"]'); await ui.click('.sc-reserve')
  await ui.wait('document.querySelector(".sc-reserve-setup input[aria-label=输入金额以确认预约]") && document.querySelector(".sc-reserve-setup [data-payment=true]:disabled")')
  await ui.button('.sc-reserve-setup', '返回修改')
  await direct(undefined, 30)
  await ui.click('.action-sc'); await ui.fill('.revenue-modal textarea', '整十电池', 'HTMLTextAreaElement')
  await ui.fill('[aria-label="自定义 SC 金额（电池）"]', '310')
  data.expectGold = 31000
  try { await direct(undefined, 31) } finally { delete data.expectGold }
  assert.equal(JSON.parse(data.lastPost.biz_extra).biz_id, 30, 'the custom amount uses its matching tier')
}
