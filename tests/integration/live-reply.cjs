const assert = require('node:assert/strict')
const shot = require('../support/shots.cjs')

exports.run = async ({ ui, win, room, send, data, join }) => {
  const sent = []
  data.onSend = (...args) => sent.push(args)
  win.setSize(900, 640)
  room.danmakuReply = true
  await join(456); await join(457)
  const slot = id => `.room-slot[data-room-id="${id}"]`
  const field = id => slot(id) + ' .danmaku-input textarea'
  const fill = (id, text) => ui.fill(field(id), text, 'HTMLTextAreaElement')
  const query = sel => `document.querySelector(${JSON.stringify(sel)})`
  const value = (id, text) => ui.wait(`${query(field(id))}?.value===${JSON.stringify(text)}`)
  const press = (id, key) => ui.evaluate(`${query(field(id))}.dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true,cancelable:true}));void 0`)
  const picture = name => process.env.KALEIDO_UI_SHOTS && shot(ui, 'reply-' + name)
  const say = (id, uid, text, props = {}) => ({ id: 'dm-88888888' + id, text, kind: 'danmaku', ts: Date.now(), uname: '晚风',
    uid, guardLevel: 0, isAdmin: false, canReply: true, ...props })
  const incoming = (id, ...lines) => send('room:events', [{ roomId: id, events: lines.map(e => ({ ...e, roomId: id })) }])
  const line = id => `[data-event-id=dm-88888888${id}]`
  const menu = async id => {
    await ui.evaluate(`${query(line(id))}.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:210,clientY:240}));void 0`)
    await ui.wait('document.querySelector(".message-menu:popover-open")')
  }
  const active = async (id, uid) => {
    await ui.wait(`${query(slot(id) + ' .reply-target')}?.textContent.includes('UID ${uid} · 房间 ${id}')`)
    await ui.wait(`document.activeElement===${query(field(id))}`)
  }
  await fill(456, '原来的草稿'); await fill(457, '另一个房间')
  incoming(456, say(1, 90, '明天也会直播吗？'), say(2, 91, '我记得是周六晚上'), say(3, 123, '我自己的消息'),
    say(4, 92, '不允许回复', { canReply: undefined }), say(5, 789, '主播的弹幕'))
  incoming(457, say(6, 107374182412345, '七点开播，记得来呀', { uname: '晚风和夏天的橘子'.repeat(8), replyTo: { uid: 123, name: '测试账号' } }))
  await ui.wait(`${query(line(6) + ' .reply-recipient')} && ${query(line(5))}`)
  for (const id of [3, 4, 5]) {
    await menu(id)
    assert.equal(await ui.evaluate(`document.querySelector('.message-menu').textContent.includes('回复弹幕')`), false)
    await ui.evaluate('document.querySelector(".message-menu").hidePopover();void 0')
    await ui.wait('!document.querySelector(".message-menu")')
  }
  // A hidden Electron document updates activeElement without receiving a native focusin.
  await ui.evaluate(`(()=>{const name=${query(line(2) + ' .user-link')};name.focus();if(!document.hasFocus())name.dispatchEvent(new FocusEvent('focusin',{bubbles:true}))})()`)
  await ui.wait(query(line(2) + ' [aria-label=回复弹幕]'))
  await ui.evaluate('document.activeElement.blur()')
  await ui.settled(slot(456))
  const point = await ui.evaluate(`(()=>{const r=${query(line(1) + ' .text')}.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`)
  win.webContents.sendInputEvent({ type: 'mouseMove', ...point })
  const reply = line(1) + ' [aria-label=回复弹幕]'
  await ui.wait(query(reply))
  await picture('actions')
  await ui.click(reply); await active(456, 90); await value(456, ''); await value(457, '另一个房间')
  await fill(456, '几点呀')
  await menu(2); await ui.button('.message-menu', '回复弹幕')
  await active(456, 90); await value(456, '几点呀')
  await ui.click('.toast [aria-label=关闭通知]')
  await press(456, 'Escape'); await value(456, '原来的草稿')
  win.setSize(720, 480)
  win.webContents.setZoomFactor(1.25)
  await ui.frames()
  await ui.click(slot(457) + ' .composer-toggle')
  await ui.click('.tools-trigger'); await ui.click('.pop-menu:popover-open [aria-label=打开重要消息]')
  await ui.click('.important-hit')
  await ui.wait('document.querySelector(".important-context .history-show")')
  await picture('context')
  // Start typing while the panel is still fading. Giving focus back to the
  // opener first would put this character in 456's suspended draft.
  await ui.evaluate('document.querySelector(".important-context .history-show").focus()')
  await ui.button('.important-context', '回复')
  win.webContents.sendInputEvent({ type: 'char', keyCode: 'Q' })
  await ui.frames()
  assert.deepEqual(await ui.evaluate(`[${query(field(456))}.value, ${query(field(457))}.value]`), ['原来的草稿', 'Q'])
  await active(457, 107374182412345)
  await ui.wait(`(()=>{const r=${query(slot(457) + ' .reply-target')}.getBoundingClientRect();return r.x>=0 && r.right<=innerWidth && r.bottom<=innerHeight})()`)
  // With no picture, a short column can still overflow. The recipient and
  // input must be visible together, and the viewer can scroll to either end.
  await ui.wait('!document.querySelector(".important-panel")')
  await ui.settled(slot(457))
  const reachable = selector => ui.evaluate(`(()=>{
    const control=${query(slot(457) + ' ' + selector)}, box=control.getBoundingClientRect()
    const col=control.closest('.room-column'), rect=col.getBoundingClientRect()
    return box.top>=rect.top && box.bottom<=rect.bottom && box.left>=0 && box.right<=innerWidth &&
      control.contains(document.elementFromPoint(box.x+box.width/2, box.y+box.height/2))
  })()`)
  assert(await reachable('.reply-target button'))
  assert(await reachable('.send-btn'))
  await picture('short')
  await fill(457, '一行\n'.repeat(8))
  await ui.frames()
  const column = query(slot(457) + ' .room-column')
  assert.ok(await ui.evaluate(`${column}.scrollHeight>${column}.clientHeight && getComputedStyle(${column}).overflowY==='auto'`))
  for (const control of ['.action-sc', '.focus-toggle', '.danmaku-input textarea']) {
    await ui.evaluate(`${query(slot(457) + ' ' + control)}.focus();void 0`)
    await ui.frames()
    assert(await reachable(control), 'keyboard can reach ' + control)
  }
  win.setSize(900, 640)
  await ui.frames()
  await fill(457, '好的，明天见')
  await ui.click(slot(457) + ' .emoticon-toggle')
  await ui.wait('document.querySelector(".emoticon-item[aria-label=房间表情]:disabled")')
  await ui.click('.emoticon-item[aria-label=笑]')
  await ui.wait(`${query(field(457))}.value.includes('[笑]')`)
  assert.deepEqual(sent, [])
  await picture('target')
  await ui.evaluate("document.documentElement.dataset.theme='light'; document.documentElement.dataset.palette='blue';void 0")
  await picture('day')
  await fill(457, '好的，明天见')
  data.sendOutcome = new Error('暂时无法发送')
  await press(457, 'Enter')
  await ui.wait('document.querySelector(".send-feedback.error")')
  await value(457, '好的，明天见')
  assert.equal(sent.length, 1)
  const expected = [457, '好的，明天见', { accountUid: 123, roomId: 457, id: 'dm-888888886', uid: 107374182412345 }]
  assert.deepEqual(sent[0], expected)
  await picture('retry')
  data.sendOutcome = {}
  await ui.click(slot(457) + ' [aria-label=发送弹幕]')
  await value(457, '另一个房间')
  await ui.wait(`!${query(slot(457) + ' .reply-target')} && ${query(slot(457) + ' .send-btn.is-cooling')}`)
  assert.deepEqual(sent, [expected, expected])
  incoming(457, say(7, 123, '好的，明天见', { replyTo: { uid: 107374182412345, name: '晚风' } }))
  win.webContents.setZoomFactor(1)
  const wall = () => ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"w",code:"KeyW",altKey:true,metaKey:window.api.platform==="darwin",bubbles:true,cancelable:true}));void 0')
  await wall()
  await ui.wait('document.querySelectorAll(".wall-tile").length===2')
  await ui.settled('.wall-tile')
  await ui.click('.wall-panel-button[aria-label=直播列表]')
  await ui.click('.community-tabs [data-tab=recent]')
  let allowSend
  data.configGate = new Promise(resolve => { allowSend = resolve })
  await ui.click('.recent-important')
  await ui.click('.important-hit')
  await ui.button('.important-context', '回复')
  const floating = '.wall-send.is-floating'
  // An editable local draft should not wait for the room's permission check. Actual sending must.
  win.webContents.sendInputEvent({ type: 'char', keyCode: 'W' })
  await ui.frames()
  assert.deepEqual(await ui.evaluate(`[${query(floating + ' textarea')}?.value, ${query(floating + ' .send-btn')}?.disabled]`), ['W', true])
  allowSend()
  data.configGate = undefined
  await ui.wait(`${query(floating + ' .reply-target')}?.textContent.includes('房间 457') && document.activeElement===${query(floating + ' textarea')}`)
  await picture('wall')
  await ui.click(floating + ' [aria-label=取消回复]')
  await ui.wait(`${query(floating + ' textarea')}?.value==='另一个房间'`)
  await ui.evaluate(`${query(floating + ' textarea')}.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));void 0`)
  await ui.wait(`!${query(floating)}`)
  await wall(); await ui.wait('!document.querySelector(".app.is-wall")')
  await ui.settled(slot(456))
  await menu(2); await ui.button('.message-menu', '回复弹幕')
  await active(456, 91); await fill(456, '保留普通草稿')
  const login = uid => send('auth:changed', { loggedIn: true, user: { uid, uname: '测试账号', face: '' } })
  login(999)
  await value(456, ''); await value(457, '')
  login(123)
  await value(456, '原来的草稿'); await value(457, '另一个房间')
  assert.equal(await ui.evaluate('document.querySelectorAll(".reply-target").length'), 0)
  assert.equal(sent.length, 2)
}
