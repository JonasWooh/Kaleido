const assert = require('node:assert/strict')
const { hoverAudit } = require('../support/hover.cjs')
const shots = require('../support/shots.cjs')

exports.run = async ({ ui, data, win, send, reload }) => {
  const tab = '.community-tabs [data-tab=recent]'
  const open = async () => { await ui.click('.follow-trigger'); await ui.click(tab) }
  await ui.click('.tools-trigger')
  await ui.button('.pop-menu:popover-open', '静音与快捷键')
  await ui.wait('document.querySelector(".mute-shortcut")')
  await ui.button('.settings-modal', '取消')
  await ui.wait('!document.querySelector("dialog[open] .settings-modal")')
  await ui.click('.tools-trigger')
  await ui.click('.pop-menu:popover-open [aria-label="最近提醒"]')
  await ui.wait('document.querySelector(".recent-reminders h3")?.textContent==="暂无提醒"')
  await ui.click('.community-heading > .icon-btn')
  const name = '小楼听雨'
  const at = Date.now()
  const card = { id: '12345678901234567890', kind: 'word', uid: 789, name, publishedAt: at - 600000,
    text: '今天晚一点开播，来聊聊新计划。', images: [], url: 'https://t.bilibili.com/12345678901234567890' }
  data.dynamics = { ...data.dynamics, status: 'ok', items: [card], unread: 125 }
  const live = { key: 3, type: 'live', roomId: 456, name: '周末电台', title: '晚上好，来聊聊最近听的歌', at, status: 'live' }
  const list = [live, { ...card, key: 2, type: 'dynamic', title: card.text, at: at - 120000, summary: false },
    { ...live, key: 1, roomId: 457, name: '名字很长'.repeat(12), title: '直播标题'.repeat(20), status: 'ended', at: at - 3600000 },
    { ...card, key: 0, type: 'dynamic', id: '1234', title: '周末旅行记录', kind: 'video', summary: true, at: at - 86400000 }]
  const requests = []
  data.recent = uid => { requests.push(uid); return list }
  await reload()
  await open()
  await ui.wait('document.querySelectorAll(".recent-notice").length===4 && document.querySelector(".community-tab-count")?.textContent==="99+"')
  assert.deepEqual(requests, [123])
  assert.deepEqual(data.dynamicsReads, [])
  assert.equal(data.dynamicsRefreshes, 0)
  assert.equal(await ui.evaluate('document.querySelector("a.recent-notice")?.href'), 'https://t.bilibili.com/1234')
  const fit = async () => {
    await ui.settled('.community-panel')
    assert.deepEqual(await ui.evaluate(`(()=>{
      const tab=document.querySelector('${tab}').getBoundingClientRect(), marker=document.querySelector('.community-tabs-marker').getBoundingClientRect()
      return [Math.abs(tab.left-marker.left)<.6,Math.abs(tab.right-marker.right)<.6,...['.recent-notice','.community-tabs button','.recent-line','.recent-copy'].map(s=>[...document.querySelectorAll(s)].every(el=>el.scrollWidth<=el.clientWidth+1))]
    })()`), [true,true,true,true,true,true])
  }
  await fit()
  const pointer = hoverAudit(win.webContents, ui)
  await pointer.run(() => pointer.check('recent reminders', '.community-panel'))
  pointer.finish('recent reminders')
  win.setSize(480, 660); win.webContents.setZoomFactor(1.25)
  await ui.wait('innerWidth<400')
  await fit()
  if (process.env.KALEIDO_UI_SHOTS) await shots(ui, 'recent-narrow')
  win.webContents.setZoomFactor(1); win.setSize(780, 650)
  await ui.wait('innerWidth===780')
  await fit()
  if (process.env.KALEIDO_UI_SHOTS) await shots(ui, 'recent')
  const target = `button.recent-notice[data-dynamic-id="${card.id}"]`
  await ui.pointerClick(target)
  await ui.wait('document.querySelector(".dynamic-detail .dynamic-card")?.dataset.dynamicId==="' + card.id + '"')
  await ui.wait('document.activeElement?.matches(".dynamic-detail-back")')
  await ui.wait('document.querySelector(".dynamic-detail .reply-empty")?.textContent.includes("无法查看评论") && !document.querySelector(".reply-skeleton")')
  await ui.settled('.dynamic-detail')
  assert.equal(await ui.evaluate('!!document.querySelector(".dynamic-detail .dynamic-action:not(.dynamic-like),.reply-composer")'), false)
  if (process.env.KALEIDO_UI_SHOTS) await shots(ui, 'recent-detail')
  await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));void 0')
  await ui.wait(`!document.querySelector(".dynamic-detail") && document.activeElement?.matches('${target}')`)
  assert.deepEqual(data.dynamicsReads, [])
  assert.deepEqual(data.interactions, [['detail', card.id]])
  live.status = 'ended'
  send('live:rooms', [{ roomId: 456, liveStatus: 0, updatedAt: at + 1 }])
  await ui.wait('document.querySelector(".recent-notice")?.textContent.includes("已下播")')
  assert.equal(data.joins.length, 0)
  await ui.pointerClick('.recent-notice')
  await ui.wait(`document.querySelector('.room-slot[data-room-id="456"]') && document.querySelector(".community-backdrop").hidden`)
  assert.equal(data.joins.length, 1)
}
