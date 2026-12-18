const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')

// Stall the IPC handler while trying to close the setup. The room changes hands before the catalog is read.
module.exports = async ({ ui, data, room, reservations }) => {
  const before = reservations.list()
  const original = reservations.create
  let release, calls = 0
  const pending = new Promise(resolve => { release = resolve })
  reservations.create = async function (input) {
    calls++
    await pending
    return original.call(this, input)
  }
  try {
    await ui.click('.action-sc')
    await ui.click('.sc-tier[data-tier-id="30"]')
    await ui.fill('.revenue-modal textarea', '收件人核验', 'HTMLTextAreaElement')
    await ui.click('.sc-reserve')
    await ui.fill('[aria-label="输入金额以确认预约"]', '30')
    const summary = await ui.evaluate('document.querySelector(".sc-reserve-setup .revenue-summary").textContent')
    assert(summary.includes('UID ' + room.anchorUid) && summary.includes('UID 123'))
    data.payeeUid = 999
    await ui.click('.sc-reserve-setup .primary')
    await until(() => calls === 1, 'one reservation request')
    await ui.wait('document.querySelector(".sc-reserve-setup .primary:disabled")')
    await ui.evaluate(`(() => {
      const setup = document.querySelector('.sc-reserve-setup')
      setup.querySelector('.primary').click()
      setup.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      document.querySelector('.floating-close').click()
    })()`)
    await ui.settled('.revenue-modal')
    assert(await ui.evaluate('!!document.querySelector(".sc-reserve-setup .primary:disabled")'), 'cannot dismiss while setting up')
    release()
    await ui.wait('document.querySelector(".sc-reserve-setup [role=alert]")?.textContent.includes("主播已变化")')
    assert.equal(calls, 1)
    assert.deepEqual(reservations.list(), before)
    await ui.click('.floating-close')
    await ui.wait('!document.querySelector(".revenue-modal")')
  } finally {
    release()
    reservations.create = original
    delete data.payeeUid
  }
}
