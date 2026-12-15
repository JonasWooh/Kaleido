// A design review, on request only: `bun run test:integration -- --suite=tour` with KALEIDO_UI_SHOTS=<folder> walks through
// the dialogs, panels and menus, writes a PNG of each and lists what looks out of line on it (tour.txt in that folder):
// controls that share a row without sharing a centre line, labels broken over two lines, text cut without an ellipsis.
// The list is a prompt for looking, not a verdict: a text field with a button at its bottom edge is listed too.
// It asserts nothing about the pictures; a step that cannot be reached is skipped and named in the list.
const { ipcMain } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join: path } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

// Runs in the page. `scope` is the surface under review (a dialog, a panel); the page itself when it is not there.
const AUDIT = scope => `(()=>{
  const root=document.querySelector(${JSON.stringify(scope)})||document.body
  const seen=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>1&&r.height>1&&s.visibility!=='hidden'&&Number(s.opacity)>0.05&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth&&!el.closest('[inert],[hidden]')}
  const name=el=>((el.getAttribute('aria-label')||el.getAttribute('placeholder')||el.textContent.trim()||String(el.className)||el.tagName).replace(/\\s+/g,' ').slice(0,18)||el.tagName)
  const out=[]
  // Labels broken over lines.
  for(const el of root.querySelectorAll('button,[role=tab],.chip')){
    if(!seen(el))continue
    const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let node
    while((node=walker.nextNode())){
      if(!node.textContent.trim()||node.parentElement.closest('small,p'))continue
      const range=document.createRange();range.selectNodeContents(node)
      const lines=new Set([...range.getClientRects()].filter(r=>r.width>1).map(r=>Math.round(r.top/6)))
      if(lines.size>1){out.push('wrapped: '+name(el));break}
    }
  }
  // Controls on one row whose centre lines differ.
  const controls=[...root.querySelectorAll('button,input,select,textarea,a[href]')].filter(seen).map(el=>{const r=el.getBoundingClientRect();return{el,top:r.top,bottom:r.bottom,left:r.left,mid:(r.top+r.bottom)/2,height:r.height}})
  const depth=(a,b)=>{let n=0;for(let p=a;p&&!p.contains(b);p=p.parentElement)n++;return n}
  const done=new Set()
  for(const a of controls){
    if(done.has(a.el))continue
    const row=controls.filter(b=>{const overlap=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);return overlap>=0.4*Math.min(a.height,b.height)&&depth(a.el,b.el)<=4&&depth(b.el,a.el)<=4})
    for(const item of row)done.add(item.el)
    if(row.length<2)continue
    const mids=row.map(item=>item.mid),spread=Math.max(...mids)-Math.min(...mids)
    if(spread>1.5)out.push('row off by '+spread.toFixed(1)+'px: '+row.sort((x,y)=>x.left-y.left).map(item=>name(item.el)+'@'+item.mid.toFixed(1)+'/h'+Math.round(item.height)).join(' | '))
  }
  // Text cut off with nothing to say so.
  for(const el of root.querySelectorAll('button,label,strong,span,small,p,h2,h3,dt,dd,li')){
    if(!seen(el)||el.children.length||!el.textContent.trim())continue
    const s=getComputedStyle(el)
    if(s.overflow!=='visible'&&s.textOverflow!=='ellipsis'&&el.scrollWidth>el.clientWidth+1&&s.whiteSpace==='nowrap')out.push('cut: '+name(el))
  }
  return out
})()`

exports.run = async ({ ui, win, data, send, join, reservations, room }) => {
  const folder = process.env.KALEIDO_UI_SHOTS
  if (!folder) { console.log('tour: set KALEIDO_UI_SHOTS=<folder> to write the pictures'); return }
  mkdirSync(folder, { recursive: true })
  const notes = [], extra = []
  const handle = (channel, fn) => { ipcMain.handle(channel, async (_event, ...args) => ({ ok: true, data: await fn(...args) })); extra.push(channel) }
  const shot = async (name, scope = 'body') => {
    await ui.frames(); await delay(260)
    writeFileSync(path(folder, `tour-${name}.png`), (await ui.capture()).toPNG())
    const found = await ui.evaluate(AUDIT(scope))
    // The top bar is in every picture: say so when it runs past the window.
    const bar = await ui.evaluate('(()=>{const bar=document.querySelector(".topbar"),last=bar?.querySelector(".account")?.lastElementChild;return bar&&last&&bar.offsetParent?Math.round(last.getBoundingClientRect().right-innerWidth):-1})()')
    if (bar > 0) found.push(`top bar runs ${bar}px past the window`)
    notes.push(`## ${name}`, ...(found.length ? found.map(line => '  ' + line) : ['  (nothing listed)']))
  }
  const step = async (name, run) => { try { await run() } catch (error) { notes.push(`## ${name}`, '  SKIPPED: ' + String(error.message).split('\n')[0].slice(0, 200)) } }
  const escape = async (times = 1) => { for (let i = 0; i < times; i++) { await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));for(const open of document.querySelectorAll("[popover]:popover-open"))try{open.hidePopover()}catch{};void 0'); await delay(220) } }
  // A control that is not there skips its step; it must not raise an error in the page.
  const press = async selector => { if (!await ui.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el?.click();return Boolean(el)})()`)) throw Error('not found: ' + selector) }
  const theme = process.env.KALEIDO_TOUR_THEME || 'dark'
  await ui.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)};void 0`)
  const column = '.room-slot[data-room-id="456"]'
  const now = Date.now()
  const said = (id, uid, text, more = {}) => ({ roomId: 456, id, ts: now, kind: 'danmaku', uid, uname: uid === 123 ? '测试账号' : `观众${uid}`, text, guardLevel: 0, isAdmin: false, ...more })

  try {
    handle('community:user', (_room, uid) => ({ uid, name: `观众${uid}`, description: '这是一段个人简介，用来看资料卡里的排版。', mystery: false, followers: 1234, following: 56, wealthLevel: 21, guardLevel: 3, medal: { name: '小粉蝾', level: 19 } }))
    handle('community:following', () => ({ fetchedAt: Date.now(), notLiveCount: 12, rooms: Array.from({ length: 5 }, (_, i) => ({ roomId: 97000 + i, uid: 1 + i, name: '关注主播' + i, title: '今天也在直播', liveStatus: i === 3 ? 2 : 1, area: '虚拟主播' })) }))
    handle('community:following-page', page => ({ page, hasMore: page < 9, rooms: Array.from({ length: 6 }, (_, i) => ({ roomId: 96000 + page * 10 + i, uid: 50 + i, name: `没播的关注${page}-${i}`, title: '', liveStatus: 0, area: '' })) }))
    handle('community:discover', () => ({ cards: [], hasMore: false, areas: [], total: 0 })); handle('community:cancel-discovery', () => undefined)
    handle('community:medals', () => ({ page: 1, hasMore: false, total: 3, items: [1, 2, 3].map(i => ({ id: i, name: '牌子' + i, level: 10 + i, anchorUid: 700 + i, anchorName: '主播' + i, roomId: 900 + i, wearing: i === 1, color: '#5199ee' })) }))

    await join(456)
    send('room:events', [{ roomId: 456, events: [
      said('t1', 9, '第一条弹幕'), said('t2', 10, '带粉丝牌的弹幕', { medal: { name: '小粉蝾', level: 23, anchorUid: 789, color: '#5199ee' }, guardLevel: 3 }),
      said('t3', 123, '我自己发的一条'), said('t4', 11, '一条比较长的弹幕，用来看换行以后时间和按钮的位置是不是还对得上，再长一点再长一点再长一点'),
      { roomId: 456, id: 'g1', ts: now, kind: 'gift', uid: 5, uname: '送礼的观众', action: '投喂', giftName: '小花花', num: 3, coinType: 'gold', totalCoin: 300, paidGold: 300, comboId: 'g1' },
      { roomId: 456, id: 'sc1', ts: now, kind: 'superchat', uid: 4, uname: '氢化氢氧根', text: '一条醒目留言', price: 30, seconds: 600 },
      { roomId: 456, id: 'sc2', ts: now, kind: 'superchat', uid: 6, uname: '第二位', text: '金额大一些的醒目留言，字数也多一些', price: 100, seconds: 600 },
      { roomId: 456, id: 'gd1', ts: now, kind: 'guard', uid: 3, uname: '上舰的观众', guardLevel: 3, num: 1, unit: '月' }] }])
    await ui.wait(`document.querySelector('${column} [data-event-id="t4"]')`)
    await shot('main')

    // The composer: its tool row, the list behind 常用语, the emoticon picker.
    await step('composer-history', async () => {
      data.sendOutcome = {}
      await press('.sent-history-toggle'); await ui.wait('document.querySelector(".sent-history-picker:popover-open")'); await shot('composer-history', '.sent-history-picker')
      const covered = await ui.evaluate('(()=>{const list=document.querySelector(".sent-history-picker").getBoundingClientRect(),tools=document.querySelector(".auto-send-toolbar").getBoundingClientRect();return Math.round(list.bottom-tools.top)})()')
      if (covered > 0) notes.push(`  the list covers ${covered}px of the row its button is in`)
      await press('.sent-history-toggle'); await ui.wait('!document.querySelector(".sent-history-picker")')
    })
    await step('composer-emoticons', async () => {
      await press(`${column} .emoticon-toggle`); await ui.wait('document.querySelector(".emoticon-picker:not([hidden]) .emoticon-grid")'); await shot('composer-emoticons', '.emoticon-picker')
      await escape()
    })

    // 预约弹幕, one picture per trigger.
    await step('reserve-danmaku', async () => {
      await press('.reserve-danmaku-trigger'); await ui.wait('document.querySelector(".danmaku-reserve .sc-trigger-tabs")')
      for (const [index, kind] of ['live', 'title', 'anchor', 'time'].entries()) {
        await press(`.danmaku-reserve .sc-trigger-tabs button:nth-of-type(${index + 1})`); await shot('reserve-danmaku-' + kind, '.danmaku-reserve')
      }
      await escape(); await ui.wait('!document.querySelector(".danmaku-reserve")')
    })

    await step('auto-send', async () => {
      await press('[aria-label=打开独轮车]'); await ui.wait('document.querySelector(".auto-send-modal")'); await shot('auto-send-text', '.auto-send-modal')
      await press('[aria-label=独轮车发送方式] [data-value=emoticon]'); await shot('auto-send-emoticon', '.auto-send-modal')
      await ui.button('.auto-send-modal', '关闭面板'); await ui.wait('!document.querySelector(".auto-send-modal")')
    })

    // 赠送礼物 and SC, with the reservation set-up of an SC.
    await step('revenue', async () => {
      await press('.action-gift'); await ui.wait('document.querySelector(".revenue-modal .gift-card")'); await shot('gift', '.revenue-modal')
      await ui.button('.revenue-tabs', '醒目留言 SC'); await ui.wait('document.querySelector(".sc-tier")'); await shot('sc', '.revenue-modal')
      await press('.sc-tier[data-tier-id="30"]'); await ui.fill('.revenue-modal textarea', '预约的一条 SC', 'HTMLTextAreaElement')
      await ui.click('.sc-reserve'); await ui.wait('document.querySelector(".sc-reserve-setup .sc-trigger-tabs")')
      for (const [index, kind] of ['live', 'title', 'anchor', 'time'].entries()) {
        await press(`.sc-reserve-setup .sc-trigger-tabs button:nth-of-type(${index + 1})`); await shot('reserve-sc-' + kind, '.revenue-modal')
      }
      await escape(2)
    })
    await escape(2)

    // A waiting reservation: the chip in the top bar and its list.
    await step('reserve-center', async () => {
      await reservations.create({ action: 'superchat', roomId: room.roomId, tierId: 30, text: '到点发的一条 SC', amountText: '30',
        confirmation: { id: 'test-tour-reservation', uid: 123, anchorUid: room.anchorUid, tier: { id: 30, price: 30, maxLength: 40, seconds: 60 } },
        trigger: { kind: 'time', at: Date.now() + 3600_000, requireLive: false } })
      await ui.wait('document.querySelector(".reserve-chip")'); await press('.reserve-chip'); await delay(300); await shot('reserve-center')
      await press('.reserve-chip')
    })

    // The message list's own pieces.
    await step('message-menu', async () => {
      await ui.evaluate(`document.querySelector('${column} [data-event-id="t2"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:260,clientY:300}));void 0`)
      await ui.wait('document.querySelector(".message-menu")'); await shot('message-menu', '.message-menu'); await escape()
    })
    await step('user-card', async () => {
      await press(`${column} [data-event-id="t2"] [data-user-uid]`); await ui.wait('document.querySelector(".user-card, .profile-stats")'); await delay(300); await shot('user-card'); await escape()
    })
    await step('rank', async () => {
      await press(`${column} .room-fold-toggle`); await ui.wait(`document.querySelector('${column} .rank-tabs')`); await delay(300); await shot('rank', column)
      await ui.button(`${column} .rank-tabs`, '本机累计'); await shot('rank-local', column)
      await press(`${column} .room-fold-toggle`)
    })
    await step('sc-history', async () => {
      send('room:events', [{ roomId: 456, events: [{ roomId: 456, kind: 'superchat-delete', id: 'del', ts: Date.now(), ids: ['sc1'] }] }])
      await ui.wait(`document.querySelector('${column} .sc-history-toggle')`); await press(`${column} .sc-history-toggle`); await shot('sc-history', column)
      await press(`${column} .sc-history-toggle`)
    })

    // Top bar menus.
    await step('tools-menu', async () => { await press('.tools-trigger'); await ui.wait('document.querySelector(".pop-menu:popover-open")'); await shot('tools-menu', '.pop-menu:popover-open'); await escape() })
    await step('layout-menu', async () => {
      await press('.layout-chip'); await delay(350); await shot('layout-menu'); await press('.layout-chip'); await escape()
    })
    await step('playback-menu', async () => { await press('.playback-menu-trigger'); await delay(350); await shot('playback-menu'); await escape() })

    // 设置, every page; a page longer than the dialog is photographed again further down.
    await step('settings', async () => {
      await press('[aria-label=打开设置]'); await ui.wait('document.querySelector(".settings-modal [data-settings-tab=about]")')
      for (const tab of ['appearance', 'chat', 'filters', 'player', 'reminders', 'storage', 'transfer', 'guide', 'shortcuts', 'about']) {
        await press(`[data-settings-tab=${tab}]`); await delay(250); await shot('settings-' + tab, '.settings-modal')
        for (let page = 2; page <= 5; page++) {
          const moved = await ui.evaluate(`(()=>{const box=[...document.querySelectorAll('.settings-modal *')].find(el=>el.scrollHeight>el.clientHeight+60&&/auto|scroll/.test(getComputedStyle(el).overflowY));if(!box)return false;const before=box.scrollTop;box.scrollTop+=box.clientHeight-90;return box.scrollTop>before+20})()`)
          if (!moved) break
          await shot(`settings-${tab}-${page}`, '.settings-modal')
        }
      }
      await ui.button('.settings-modal .modal-actions', '取消').catch(() => escape())
      await escape()
    })
    await escape(2)

    // Tools: local records and the ledger.
    await step('history-tools', async () => {
      await press('.tools-trigger'); await ui.click('.pop-menu:popover-open [aria-label=打开本地记录工具]'); await ui.wait('document.querySelector(".history-tools")')
      const tabs = await ui.evaluate('[...document.querySelectorAll(".history-tools [role=tablist] button")].map(b=>b.textContent.trim())')
      for (const [index, label] of tabs.entries()) { await ui.button('.history-tools [role=tablist]', label); await delay(250); await shot('history-tools-' + (index + 1), '.history-tools') }
      await escape()
    })
    await escape(2)
    await step('ledger', async () => {
      await press('.tools-trigger'); await ui.click('.pop-menu:popover-open [aria-label=打开消费账本]'); await ui.wait('document.querySelector(".ledger-panel")'); await delay(300); await shot('ledger', '.ledger-panel')
      await escape()
    })
    await escape(2)

    // The drawer: favourites with its editor, B 站关注 with the rooms that are not live, 发现, 粉丝牌, 动态.
    await step('directory', async () => {
      await ui.evaluate(`localStorage.setItem('favoriteRooms.v1',${JSON.stringify(JSON.stringify(Array.from({ length: 5 }, (_, i) => ({ roomId: 98000 + i, name: '收藏的主播' + i, ...(i === 1 ? { dynamics: false } : {}) }))))});void 0`)
      await press('.follow-trigger'); await ui.wait('document.querySelectorAll(".following-card").length===5'); await shot('directory-favorites', '.community-panel')
      await ui.button('.directory-caption', '添加收藏'); await shot('directory-favorite-editor', '.community-panel'); await press('[aria-label=取消编辑收藏]')
      await ui.button('.directory-modes', 'B 站关注'); await ui.wait('document.querySelector(".directory-offline input")'); await press('.directory-offline input')
      await ui.wait('document.querySelectorAll(".following-card").length>5'); await shot('directory-following', '.community-panel')
      await ui.wait('document.querySelector(".directory-more")'); await ui.evaluate('(()=>{let box=document.querySelector(".directory-more").parentElement;while(box&&!(box.scrollHeight>box.clientHeight+4&&/auto|scroll/.test(getComputedStyle(box).overflowY)))box=box.parentElement;if(box)box.scrollTop=box.scrollHeight})()'); await shot('directory-following-end', '.community-panel')
      await ui.button('.directory-modes', '发现'); await delay(500); await shot('directory-discover', '.community-panel')
    })
    await step('medals', async () => { await press('.community-tabs [data-tab=medals]'); await delay(500); await shot('medals', '.community-panel') })
    await step('dynamics', async () => { await press('.community-tabs [data-tab=dynamics]'); await delay(500); await shot('dynamics', '.community-panel') })
    await escape(2)

    // Several columns: the narrowest the composer and the room header get.
    await step('narrow-columns', async () => {
      for (const id of [457, 458, 459]) await join(id)
      await delay(900)
      // The keyboard way of dragging a column's edge, down to the narrowest a column goes.
      for (const id of [456, 457]) for (let i = 0; i < 80; i++) {
        const at = await ui.evaluate(`(()=>{const edge=document.querySelector('.room-slot[data-room-id="${id}"] .col-resizer');edge.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));return Number(edge.getAttribute('aria-valuenow'))})()`)
        if (at <= 340) break
      }
      await delay(400); await shot('narrow-columns')
      await step('narrow-history', async () => { await press(`${column} .sent-history-toggle`); await ui.wait('document.querySelector(".sent-history-picker:popover-open")'); await shot('narrow-history'); await press(`${column} .sent-history-toggle`) })
      const crowded = await ui.evaluate(`[...document.querySelectorAll('.auto-send-toolbar')].map(bar=>{const right=bar.querySelector('.auto-send-actions'),left=bar.querySelector('.auto-send-trigger');return Math.round(bar.getBoundingClientRect().width)+':'+(right.scrollWidth>right.clientWidth+1||left.getBoundingClientRect().right>right.getBoundingClientRect().left-50?'crowded':'ok')}).join(' ')`)
      notes.push('  tool rows (width:state): ' + crowded)
    })
  } finally {
    for (const channel of extra) ipcMain.removeHandler(channel)
    writeFileSync(path(folder, 'tour.txt'), notes.join('\n') + '\n')
    win.webContents.removeAllListeners('console-message')
  }
}
