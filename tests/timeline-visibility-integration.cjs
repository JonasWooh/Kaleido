const assert = require('node:assert/strict')

module.exports = async ({ ui, send, win }) => {
  const say = (id, text) => ({ kind: 'danmaku', id, roomId: 456, text, uid: 12, uname: '观众', ts: Date.now() })
  const forward = events => send('room:events', [{ roomId: 456, events }])
  const hideWord = async word => {
    await ui.click('.display-filter-trigger')
    await ui.fill('#blocked-keywords', word, 'HTMLTextAreaElement')
    await ui.button('.settings-modal', '保存')
    await ui.wait('!document.querySelector(".settings-modal")')
  }
  const bottom = '(() => { const list = document.querySelector(".event-list"); return list.scrollHeight - list.clientHeight - list.scrollTop < 2 })()'
  const pause = () => ui.evaluate(`(() => {
    const list = document.querySelector('.event-list')
    list.scrollTop = list.scrollHeight - list.clientHeight - 180
    list.dispatchEvent(new WheelEvent('wheel', { deltaY: -20, bubbles: true, cancelable: true }))
  })()`)
  await hideWord('屏蔽样本')
  forward(Array.from({ length: 1000 }, (_, i) => say(`full-${i}`, `填满窗口 ${i}`)))
  await ui.wait('document.querySelectorAll(".event-list [data-event-id]").length === 1000')
  forward([say('blocked-while-following', '屏蔽样本')])
  await ui.wait('!document.querySelector("[data-event-id=full-0]")')
  assert.equal(await ui.evaluate('document.querySelector("[data-event-id=full-999]").classList.contains("ev-new")'), false)
  forward([say('mixed-hidden', '屏蔽样本'), say('mixed-visible', '只出现这一条')])
  await ui.wait('document.querySelector("[data-event-id=mixed-visible].ev-new")')
  assert.equal(await ui.evaluate('document.querySelectorAll(".event-list .ev-new").length'), 1)

  await pause()
  await ui.wait('document.querySelector(".jump-latest")')
  forward([say('invisible-unread', '屏蔽样本')])
  await ui.frames()
  assert.equal(await ui.evaluate('document.querySelector(".jump-latest").textContent.includes("条新消息")'), false)
  forward([say('hidden-unread', '屏蔽样本'), say('visible-unread', '新增一条')])
  await ui.wait('document.querySelector(".jump-latest").textContent.includes("1 条新消息")')
  await hideWord('再次屏蔽')
  await ui.wait('document.querySelector(".jump-latest").textContent.includes("3 条新消息")')
  forward([say('next-filtered', '再次屏蔽'), say('next-visible', '再新增一条')])
  await ui.wait('document.querySelector(".jump-latest").textContent.includes("4 条新消息")')
  await hideWord('屏蔽样本\n再次屏蔽')
  await ui.wait('document.querySelector(".jump-latest").textContent.includes("2 条新消息")')

  const emulation = win.webContents.debugger
  emulation.attach()
  const reduced = value => emulation.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] })
  try {
    await reduced('no-preference')
    await ui.evaluate(`(() => {
      const list = document.querySelector('.event-list')
      const scrollTo = list.scrollTo.bind(list), property = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
      window.smoothProbe = { start: 0, snaps: 0 }
      list.scrollTo = options => {
        if (options.behavior === 'smooth') window.smoothProbe.start = performance.now()
        scrollTo(options)
      }
      Object.defineProperty(list, 'scrollTop', {
        configurable: true,
        get: () => property.get.call(list),
        set: value => {
          if (window.smoothProbe.start && performance.now() - window.smoothProbe.start < 500) window.smoothProbe.snaps++
          property.set.call(list, value)
        },
      })
    })()`)
    await ui.click('.jump-latest')
    await ui.wait('window.smoothProbe.start > 0')
    assert.equal(await ui.evaluate('document.querySelector(".new-divider").nextElementSibling.dataset.eventId'), 'visible-unread')
    forward([say('during-smooth-1', '连续到达一'), say('during-smooth-2', '连续到达二')])
    await ui.wait('document.querySelector("[data-event-id=during-smooth-2]")')
    assert.equal(await ui.evaluate('window.smoothProbe.snaps'), 0, 'incoming rows do not snap a smooth return to the bottom')
    await ui.evaluate(`(() => {
      const list = document.querySelector('.event-list')
      list.dispatchEvent(new WheelEvent('wheel', { deltaY: -30, bubbles: true }))
      list.scrollTo({ top: list.scrollTop - 200, behavior: 'instant' })
    })()`)
    await ui.wait('document.querySelector(".jump-latest")')
    forward([say('after-upward-gesture', '向上阅读期间')])
    await ui.wait('document.querySelector(".jump-latest").textContent.includes("1 条新消息")')
    await ui.evaluate('new Promise(resolve => setTimeout(resolve, 760))')
    assert.equal(await ui.evaluate(bottom), false, 'a cancelled return stays cancelled')

    await reduced('reduce')
    await ui.click('.jump-latest')
    await ui.wait(bottom)
    assert.equal(await ui.evaluate('document.querySelector("[data-event-id=after-upward-gesture]") !== null'), true)
  } finally { emulation.detach() }
}
