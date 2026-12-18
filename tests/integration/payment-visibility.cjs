const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')

// Exercise native hit testing. An element inside the hidden topbar still exists in the DOM.
module.exports = async ({ ui, send, data, room, reservations }) => {
  const before = data.postCount, cancel = reservations.cancel.bind(reservations), cancelled = []
  const now = Date.now(), countdownAt = now + 10_000
  const item = { id: 'banner-1', revision: 1, action: 'superchat', roomId: room.roomId, anchorUid: room.anchorUid,
    anchorName: '主播', uid: 123, tierId: 30, price: 30, totalGold: 30000, text: '倒计时',
    trigger: { kind: 'time', at: now, requireLive: false }, createdAt: now, expiresAt: now + 60000,
    phase: 'countdown', fireAt: countdownAt, countdownAt }
  const second = { ...item, id: 'banner-2', phase: 'checking' }
  // Waiting for the window to be in front: its banner must be reported too, or its countdown never starts.
  const waiting = { ...item, id: 'banner-3', fireAt: undefined, countdownAt: undefined }
  const visible = async (mode, id = item.id) => {
    const selector = `.reserve-banner button[data-reservation="${id}"]`
    await ui.wait(`document.querySelector('${selector}')?.getClientRects().length`)
    await until(() => data.visibleCountdowns?.includes(id), mode + ' reports a visible cancel button')
    const count = cancelled.length
    await ui.pointerClick(selector)
    await until(() => cancelled.length > count, mode + ' click reached the service')
    assert.deepEqual(cancelled.slice(count), [id])
  }
  reservations.cancel = id => { cancelled.push(id); return [] }
  try {
    send('sc-reservation:changed', [item, second, waiting])
    await visible('normal')
    await visible('queued', second.id)
    assert.equal(await ui.evaluate(`document.querySelector('.reserve-banner button[data-reservation="banner-3"]').parentElement.textContent.startsWith('即将向')`), true)
    await visible('waiting', waiting.id)
    await ui.click('.room-header .focus-toggle')
    await ui.wait('document.querySelector(".app.is-focus")')
    await visible('focus')
    await ui.click('.focus-exit')
    await ui.wait('!document.querySelector(".app.is-focus")')
    await ui.click('.wall-trigger')
    // In 单画面 the button asks first, in its place.
    await ui.wait('document.querySelector(".app.is-wall, .wall-confirm")')
    if (await ui.evaluate('!!document.querySelector(".wall-confirm")')) await ui.button('.wall-confirm', '切换并进入')
    await ui.wait('document.querySelector(".app.is-wall")')
    await visible('monitor')
    await ui.click('.wall-exit')
    await ui.wait('!document.querySelector(".app.is-wall")')
    await ui.click('[aria-label=打开设置]')
    await ui.wait('document.querySelector("dialog:modal .reserve-banner")')
    await visible('settings')
    await ui.button('.settings-modal .modal-actions', '取消')
    await ui.wait('!document.querySelector(".settings-modal")')
    await ui.evaluate("Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));void 0")
    await until(() => data.visibleCountdowns?.length === 0, 'hidden page stops reporting visible countdowns')
    assert.equal(data.postCount, before)
  } finally {
    reservations.cancel = cancel
    send('sc-reservation:changed', [])
    await ui.evaluate("delete document.hidden;void 0")
  }
}
