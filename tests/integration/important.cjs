const assert = require('node:assert/strict')
const { hoverAudit } = require('../support/hover.cjs')
const shot = require('../support/shots.cjs')

exports.run = async ({ ui, win, send, data, reload, join, settingsStore, room }) => {
  const prefs = { mergeRepeated: true, highlightKeywords: ['联动'], highlightUsers: [{ uid: 90, name: '小鹿' }],
    blockedUsers: [{ uid: 92, name: '不要看' }], blockedKeywords: ['屏蔽词'] }
  await settingsStore.update({ liveMessageLimit: 100 })
  await ui.evaluate(`localStorage.setItem('displayPreferences.v2', JSON.stringify(${JSON.stringify(prefs)}));void 0`)
  await reload()
  win.setSize(920, 680)
  room.danmakuReply = true
  await join(456); await join(457)
  const important = '.important-panel'
  const count = n => ui.wait('document.querySelectorAll(".important-hit").length===' + n)
  const key = name => ui.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(name)},bubbles:true,cancelable:true}));void 0`)
  const close = async () => { await key('Escape'); await ui.wait('!document.querySelector(".important-panel")') }
  const open = async () => { await ui.click('.tools-trigger'); await ui.click('.pop-menu:popover-open [aria-label=打开重要消息]'); await ui.wait('document.activeElement?.dataset.value==="all"') }
  const incoming = (id, lines) => send('room:events', [{ roomId: id, events: lines.map(e => ({ ...e, roomId: id })) }])
  let serial = 0
  const say = (text, uid = 89) => ({ id: 'line' + ++serial, text, kind: 'danmaku', ts: Date.now(), uname: uid === 90 ? '小鹿' : '晚风', uid, guardLevel: 0, isAdmin: false })
  await open()
  await ui.wait('document.querySelector(".important-list .hint")')
  incoming(456, [say('楼上说的时间定了吗'), say('测试账号', 92), say('测试账号 自己', 123), say('联动 屏蔽词'),
    say('我也想知道'), say('测试账号 下次联动是哪天？', 90), say('下周五晚上'), say('太好了'), ...[1, 2, 3].map(() => say('联动！'))])
  const sc = { ...say('测试账号 记得看私信'), kind: 'superchat', price: 30 }
  incoming(457, [say('先在这里集合', 90), { ...say('联动重放'), recent: true }, sc])
  await ui.wait('document.querySelector(".important-refresh").textContent.includes("有新消息")')
  await count(0)
  await ui.click('.important-refresh')
  await count(6)
  assert.equal(await ui.evaluate('document.querySelector(".important-list").textContent.includes("屏蔽词")'), false)
  assert.equal(await ui.evaluate('document.querySelectorAll(".toast").length'), 0)
  await ui.click('.important-panel [data-value=all]')
  await ui.evaluate('document.querySelector(".important-panel [data-value=all]").focus()')
  await key('ArrowRight')
  await count(2)
  await ui.pointerClick('.important-list li:nth-child(2) .important-hit')
  await ui.wait('document.querySelectorAll(".important-context li").length===5')
  assert.deepEqual(await ui.evaluate('[...document.querySelectorAll(".important-context li")].map(el=>el.textContent.slice(el.querySelector("small").textContent.length).trim())'),
    ['测试账号 自己', '我也想知道', '测试账号 下次联动是哪天？', '下周五晚上', '太好了'])
  assert.equal(await ui.evaluate('document.querySelectorAll(".important-context mark").length'), 2)
  const audit = hoverAudit(win.webContents, ui)
  await audit.run(() => audit.check('important messages', '.floating-panel'))
  audit.finish('important messages')
  const fit = async () => {
    await ui.settled(important)
    assert(await ui.evaluate(`['.important-panel','.important-toolbar','.important-list','.important-hit','.important-context','.important-context li'].every(s=>[...document.querySelectorAll(s)].every(el=>el.scrollWidth<=el.clientWidth+1))`))
  }
  await fit()
  if (process.env.KALEIDO_UI_SHOTS) {
    await shot(ui, 'important')
    for (const variant of ['green', 'purple', 'dark']) {
      await ui.evaluate(`document.documentElement.dataset.theme='${variant === 'dark' ? 'dark' : 'light'}'; document.documentElement.dataset.palette='${variant === 'dark' ? 'pink' : variant}';void 0`)
      await shot(ui, 'important-' + variant)
    }
  }
  // A retracted SC must disappear from the context and from further visits.
  incoming(457, [{ id: 'undo', kind: 'superchat-delete', ids: [sc.id], ts: Date.now() }])
  await ui.wait('!document.querySelector(".important-list").textContent.includes("记得看私信")')
  await ui.click('.important-refresh'); await count(1)
  await ui.click('.important-panel [data-value=user]'); await count(2)
  await ui.click('.important-panel [data-value=keyword]'); await count(4)
  await ui.click('.important-panel [data-value=all]'); await count(5)
  await ui.fill('[aria-label=筛选直播间]', '457', 'HTMLSelectElement'); await count(1)
  await ui.click('.important-hit')
  await ui.click('.important-context .history-show')
  await ui.wait('!document.querySelector(".important-panel")')
  assert.deepEqual(data.joins, [456, 457])
  await ui.evaluate('document.querySelector(".room-chip").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));void 0')
  await ui.button('[aria-label=直播间操作]', '重要消息')
  await ui.wait('document.querySelector("[aria-label=筛选直播间]")?.value==="456"')
  await count(4)
  incoming(456, Array.from({ length: 35 }, (_, i) => ({ ...say('联动 第' + i + '条 ' + '很长的内容'.repeat(35)), uname: '很长的名字'.repeat(15), canReply: true, id: 'dm-' + (888888800 + i) })))
  await ui.wait('document.querySelector(".important-refresh").textContent.includes("有新消息")')
  await count(4)
  await ui.click('.important-refresh'); await count(30)
  await ui.click('.important-pages [aria-label=下一页]'); await count(9)
  await ui.click('.important-pages [aria-label=上一页]'); await count(30)
  win.setSize(480, 660); win.webContents.setZoomFactor(1.25)
  await ui.wait('innerWidth<400')
  await ui.click('.important-hit')
  await fit()
  await ui.wait('(()=>{const hit=document.querySelector(".important-context .is-hit")?.getBoundingClientRect(),box=document.querySelector(".important-list").getBoundingClientRect();return hit && hit.top>=box.top-1 && hit.top<box.bottom})()')
  // If the original and its actions fit together, a reader should not need to
  // scroll again to reach Reply. On a shorter screen the original takes priority.
  const placement = await ui.evaluate(`(() => {
    const list = document.querySelector('.important-list').getBoundingClientRect()
    const hit = document.querySelector('.important-context .is-hit').getBoundingClientRect()
    const actions = [...document.querySelectorAll('.important-context .history-show')]
    const bounds = actions.map(button => button.getBoundingClientRect())
    const end = Math.max(...bounds.map(r => r.bottom))
    return { labels: actions.map(b => b.textContent.trim()), fits: end - hit.top <= list.height,
      visible: end <= list.bottom + 1 && actions.every((button, i) => {
        const r = bounds[i]
        return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      }) }
  })()`)
  assert.deepEqual(placement.labels, ['回复', '转到直播间'])
  if (placement.fits) assert.ok(placement.visible, 'show the actions with the original when they fit')
  if (process.env.KALEIDO_UI_SHOTS) await shot(ui, 'important-narrow')
  incoming(456, Array.from({ length: 100 }, () => say('普通消息')))
  await ui.wait('!document.querySelector(".important-context") && document.querySelectorAll(".important-hit:disabled").length===30')
  if (process.env.KALEIDO_UI_SHOTS) await shot(ui, 'important-expired')
  await close()
  win.webContents.setZoomFactor(1); win.setSize(900, 660)
  await ui.click('.follow-trigger')
  await ui.click('.community-tabs [data-tab=recent]')
  await ui.click('.recent-important')
  await count(30)
  send('auth:changed', { loggedIn: true, user: { uid: 987, uname: '新观众', face: '' } })
  await ui.wait('document.querySelector(".important-list .hint")')
  await count(0)
  incoming(456, [say('测试账号 旧'), say('新观众 你好')])
  await ui.wait('document.querySelector(".important-refresh").textContent.includes("有新消息")')
  await ui.click('.important-refresh')
  await count(1)
  assert.equal(await ui.evaluate('JSON.stringify(localStorage).includes("新观众 你好")'), false)
  assert.deepEqual(data.historySearches, [])
  assert.deepEqual(data.sentDanmaku, [])
  await close()
}
