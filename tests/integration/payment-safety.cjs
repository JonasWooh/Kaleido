const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')
const { until } = require('../support/ui.cjs')

// Pause only the simulated API. Never poll or replay a UI action that could have sent an order.
function pause(target, method) {
  const original = target[method]
  let release, entered = false
  const gate = new Promise(resolve => { release = resolve })
  target[method] = async function (...args) {
    entered = true
    await gate
    return original.apply(this, args)
  }
  return {
    started: () => until(() => entered, 'paused ' + method),
    resume: () => { target[method] = original; release() },
  }
}

module.exports = async ({ ui, win, data, revenue, paymentConsent }) => {
  const ready = () => ui.wait('document.querySelector(".revenue-content[aria-busy=false]")')
  const chooseGift = async () => {
    await ui.click('.action-gift'); await ui.button('.revenue-tabs', '礼物')
    await ui.click('.gift-grid[aria-label=礼物] .gift-card')
  }
  const chooseSC = async () => {
    await ui.click('.action-sc'); await ui.click('.sc-tier[data-tier-id="30"]')
    await ui.fill('.revenue-modal textarea', '本地核对', 'HTMLTextAreaElement')
  }
  const close = async () => {
    await ui.click('.floating-close')
    await ui.wait('!document.querySelector(".revenue-modal")')
  }
  const settings = async () => {
    await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=chat]')
    await ui.wait('document.querySelector(".settings-payments small")')
  }
  const closeSettings = async () => {
    await ui.button('.settings-modal .modal-actions', '取消')
    await ui.wait('!document.querySelector(".settings-modal")')
  }
  const toggleReview = async review => {
    await settings()
    await ui.click('.settings-payments input[aria-label="赠送前核对订单"]')
    await until(() => paymentConsent.confirmations(123).review === review, 'saved review setting')
    await closeSettings()
  }
  const switchOn = async () => {
    await ui.click('.settings-payments input')
    await ui.click('.payment-unlock-agree input')
    await ui.button('.payment-unlock', '启用付款功能')
    await ui.wait('!document.querySelector(".payment-unlock") && document.querySelector(".settings-payments input:checked")')
  }
  const next = '.revenue-modal .modal-actions .primary'
  const pay = '.revenue-review-actions [data-payment=true]'
  const point = async selector => {
    await ui.wait(`document.querySelector('${selector}:enabled')`)
    await ui.evaluate(`document.querySelector('${selector}').scrollIntoView({ block: 'nearest' })`)
    await ui.settled('.floating-panel')
    return ui.evaluate(`(() => {
      const el = document.querySelector('${selector}'), r = el.getBoundingClientRect()
      const x = Math.round(r.right - 24), y = Math.round(r.top + r.height / 2)
      if (!el.contains(document.elementFromPoint(x, y))) throw Error('button not under test pointer')
      return { x, y }
    })()`)
  }
  const mouse = (coordinates, types, clickCount = 1) => {
    for (const type of types) win.webContents.sendInputEvent({ type, ...coordinates, button: 'left', clickCount })
  }
  const click = (coordinates, count) => mouse(coordinates, ['mouseMove', 'mouseDown', 'mouseUp'], count)

  // Same coordinates and timing as a real double-click. The second click must leave the order on review.
  for (const choose of [chooseGift, chooseSC]) {
    const before = data.postCount
    await choose(); await ready()
    const pos = await point(next)
    click(pos, 1)
    await delay(190)
    click(pos, 2)
    await ui.wait('document.querySelector(".revenue-summary")')
    await ui.frames()
    assert.equal(await ui.evaluate(`document.querySelector('${pay}:enabled')?.contains(document.elementFromPoint(${pos.x}, ${pos.y}))`), false)
    assert.equal(data.postCount, before)
    assert.equal(await ui.evaluate(`document.querySelector('${pay}').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`), false)
    await delay(520)
    await ui.pointerClick(pay)
    await ui.wait('document.querySelector(".receipt-accepted")')
    assert.equal(data.postCount, before + 1, 'only an independent confirmation sends the order')
    await close()
  }

  const before = data.postCount
  // Hold a fresh SC lookup after confirm, revoke and grant again, then let it finish.
  await chooseSC(); await ready(); await ui.click(next)
  await ui.wait('document.querySelector(".revenue-summary")')
  const checking = pause(revenue.api, 'tiers')
  try {
    await ui.click(pay); await checking.started()
    await settings(); await ui.click('.settings-payments input')
    await ui.wait('document.querySelector(".settings-payments input:not(:checked):enabled")')
    await switchOn(); await closeSettings()
  } finally { checking.resume() }
  await ui.wait('document.querySelector(".receipt-failed")?.textContent.includes("未发送")')
  assert.equal(data.postCount, before, 'a new grant cannot revive a pending confirmation')
  // Nothing was charged: 返回修改 goes back to the choice with the tier and the message kept, and pays nothing by itself.
  await ui.button('.revenue-modal .modal-actions', '返回修改')
  await ui.wait(`!document.querySelector(".revenue-receipt") && document.querySelector(".revenue-modal textarea")?.value === "本地核对" &&
    document.querySelector('.sc-tier[data-tier-id="30"][aria-pressed=true]')`)
  assert.equal(data.postCount, before)
  await close()

  await toggleReview(false)
  await chooseGift(); await ready(); await close()
  const reading = pause(revenue, 'catalog')
  try {
    await chooseGift(); await reading.started()
    const pos = await point(next)
    assert.ok(await ui.evaluate(`document.querySelector('${next}[data-payment=true]').textContent.includes('¥1')`))
    mouse(pos, ['mouseMove', 'mouseDown'])
    await ui.wait(`document.querySelector('${next}:active')`)
    data.giftUnitGold = 9000
    reading.resume()
    await ui.wait('document.querySelector(".revenue-amount")?.textContent.includes("¥9")')
    mouse(pos, ['mouseUp'])
    await ui.wait('document.querySelector(".revenue-summary .revenue-amount")?.textContent.includes("¥9")')
    assert.equal(data.postCount, before, 'a price change while held can only enter review')
  } finally { reading.resume(); delete data.giftUnitGold }
  await close()

  // The total stays ¥45, but a shorter or lower tier is not what the user selected.
  data.qualification = 'available'
  for (const [key, value, detail] of [['tier30Disabled', true, '¥2 · 5 秒'], ['tier30Seconds', 10, '¥30 · 10 秒']]) {
    await chooseSC(); await ready()
    await ui.fill('[aria-label="自定义 SC 金额（电池）"]', '450')
    await ui.wait('document.querySelector(".sc-custom-note")?.textContent.includes("¥30 档位发送：1 分钟")')
    data[key] = value
    try {
      await ui.click('.sc-submit[data-payment=true]')
      await ui.wait(`document.querySelector(".revenue-summary")?.textContent.includes("${detail}")`)
      assert.equal(data.postCount, before, 'direct SC must preserve the displayed tier and duration')
    } finally { delete data[key] }
    await close()
  }
  delete data.qualification
  await toggleReview(true)

  // A failure before the setting changed must not show "off". If even the re-read fails, offer an explicit retry.
  const set = paymentConsent.set, get = paymentConsent.enabledAt
  try {
    paymentConsent.set = async () => { throw new Error('模拟登录状态错误') }
    await settings(); await ui.click('.settings-payments input')
    await ui.wait('document.querySelector(".settings-payments .error")?.textContent.includes("模拟登录状态错误")')
    await closeSettings(); await settings()
    await ui.wait('document.querySelector(".settings-payments input:checked:enabled")')
    paymentConsent.enabledAt = () => { throw new Error('模拟状态读取失败') }
    await ui.click('.settings-payments input')
    await ui.wait('document.querySelector(".settings-payments small")?.textContent.includes("状态未知")')
    assert.equal(await ui.evaluate('document.querySelector(".settings-payments input:disabled").indeterminate'), true)
    await closeSettings(); await settings()
    paymentConsent.enabledAt = get
    await ui.button('.settings-payments', '重新读取')
    await ui.wait('document.querySelector(".settings-payments input:checked:enabled")')
    assert.equal(paymentConsent.allowed(123), true)
    paymentConsent.set = async function (...args) {
      await set.apply(this, args)
      throw new Error('本次运行已关闭付款，但保存失败')
    }
    await ui.click('.settings-payments input')
    await ui.wait('document.querySelector(".settings-payments .error")?.textContent.includes("保存失败") && document.querySelector(".settings-payments input:not(:checked):enabled")')
    assert.equal(paymentConsent.allowed(123), false)
  } finally { paymentConsent.set = set; paymentConsent.enabledAt = get }
  await switchOn(); await closeSettings()
  assert.equal(data.postCount, before)
}
