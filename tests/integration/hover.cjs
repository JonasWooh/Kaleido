// Every control keeps a readable label and a visible body with the pointer over it, in each of the four colour schemes.
// Found on 2026-12-12: the monitor wall's 退出 kept its near-black label while a general hover rule swapped its pink
// fill for a faint white one, so in the light schemes it vanished under the pointer. Nothing looked at hover states
// before: screenshots are taken at rest. See tests/support/hover.cjs for how a hover state is measured.
// KALEIDO_HOVER_NOTES=1 also prints the controls that do not react to the pointer at all.
const assert = require('node:assert/strict')
const { ipcMain } = require('electron')
const { setTimeout: delay } = require('node:timers/promises')
const { hoverAudit } = require('../support/hover.cjs')

exports.run = async ({ ui, win, send, join, reservations, room, data }) => {
  const extra = []
  const handle = (channel, fn) => { ipcMain.handle(channel, async (_event, ...args) => ({ ok: true, data: await fn(...args) })); extra.push(channel) }
  const audit = hoverAudit(win.webContents, ui), check = audit.check
  const escape = async (times = 1) => { for (let i = 0; i < times; i++) { await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));for(const open of document.querySelectorAll("[popover]:popover-open"))try{open.hidePopover()}catch{};void 0'); await delay(200) } }
  const column = '.room-slot[data-room-id="456"]'
  const now = Date.now()
  const said = (id, uid, text, more = {}) => ({ roomId: 456, id, ts: now, kind: 'danmaku', uid, uname: uid === 123 ? '测试账号' : `观众${uid}`, text, guardLevel: 0, isAdmin: false, ...more })

  try {
    handle('community:user', (_room, uid) => ({ uid, name: `观众${uid}`, description: '个人简介', mystery: false, followers: 1234, following: 56, wealthLevel: 21, guardLevel: 3, medal: { name: '小粉蝾', level: 19 } }))
    handle('community:following', () => ({ fetchedAt: Date.now(), notLiveCount: 12, rooms: Array.from({ length: 5 }, (_, i) => ({ roomId: 97000 + i, uid: 1 + i, name: '关注主播' + i, title: '今天也在直播', liveStatus: i === 3 ? 2 : 1, area: '虚拟主播' })) }))
    handle('community:following-page', page => ({ page, hasMore: false, rooms: Array.from({ length: 3 }, (_, i) => ({ roomId: 96000 + i, uid: 50 + i, name: `没播的关注${i}`, title: '', liveStatus: 0, area: '' })) }))
    handle('community:discover', () => ({ cards: [], hasMore: false, areas: [], total: 0 })); handle('community:cancel-discovery', () => undefined)
    handle('community:medals', () => ({ page: 1, hasMore: false, total: 3, items: [1, 2, 3].map(i => ({ id: i, name: '牌子' + i, level: 10 + i, anchorUid: 700 + i, anchorName: '主播' + i, roomId: 900 + i, wearing: i === 1, color: '#5199ee' })) }))
    // A bubble of Bilibili's own picture (read while a room is open), pale as most of them are.
    const art = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect x="1" y="1" width="58" height="38" rx="12" fill="#ffe3ef" stroke="#ff8fb8" stroke-width="2"/></svg>').toString('base64')
    data.assets = { wealthMedals: {}, bubbles: { 5: { title: '粉色气泡', dark: { url: art, width: 60, height: 40 }, light: { url: art, width: 60, height: 40 } } }, guardIcons: {}, rankIcons: {} }

    await join(456)
    send('room:events', [{ roomId: 456, events: [
      said('t1', 9, '第一条弹幕'), said('t2', 10, '带粉丝牌的弹幕', { medal: { name: '小粉蝾', level: 23, anchorUid: 789, color: '#5199ee' }, guardLevel: 3 }), said('t3', 123, '我自己发的一条'),
      { roomId: 456, id: 'sc1', ts: now, kind: 'superchat', uid: 4, uname: '氢化氢氧根', text: '一条醒目留言', price: 30, seconds: 600 },
      { roomId: 456, id: 'sc2', ts: now, kind: 'superchat', uid: 6, uname: '第二位', text: '另一条', price: 100, seconds: 600 },
      // Most of its time used: the amount stands on what the chip's fill leaves behind.
      { roomId: 456, id: 'sc3', ts: now - 540_000, kind: 'superchat', uid: 7, uname: '快到时间的', text: '快结束的一条', price: 500, seconds: 600 },
      // Rows in colours of their own: each guard level's name, a 房管, a bubble colour, a guard card, a combo.
      said('g1', 11, '总督的弹幕', { guardLevel: 1 }), said('g2', 12, '提督的弹幕', { guardLevel: 2 }), said('adm', 13, '房管的弹幕', { isAdmin: true }),
      { ...said('bub', 14, '气泡色里的弹幕'), bubble: { color: '#3355aa' } },
      { roomId: 456, id: 'gd1', ts: now, kind: 'guard', uid: 15, uname: '上舰的观众', guardLevel: 3, num: 1, unit: '月' }] }])
    await ui.wait(`document.querySelector('${column} [data-event-id="gd1"]')`)

    await audit.run(async () => {
      await check('main window')
      // A message row with the pointer on it shows its copy and +1 buttons.
      await ui.hover(`${column} [data-event-id="t1"]`); await ui.frames(); await check('message row', `${column} [data-event-id="t1"]`)
      // The time on the neighbouring, unhovered row must be as legible as the separator (--text-3).
      assert.equal(await ui.evaluate(`(() => {
        const row = document.querySelector('${column} [data-event-id="t2"]')
        return getComputedStyle(row.querySelector('.ev-time')).color === getComputedStyle(row.querySelector('.sep')).color
      })()`), true, 'ordinary timestamps use the full secondary text colour')
      // The viewer's own row has the copy button alone. Its plate is the row's colour and the button the row's text
      // colour, so each colour a row can have is a case of its own: a pale bubble of the user's choosing once put a dark
      // button on a dark plate (2026-12-18), which no walk over other people's rows could see.
      await ui.hover(`${column} [data-event-id="t3"]`); await ui.frames(); await check('own message row', `${column} [data-event-id="t3"]`)
      await ui.evaluate(`(()=>{const c=document.querySelector('${column} .room-column');c.setAttribute('data-custom-self-bubble','');c.style.setProperty('--self-bubble-bg','#b5e61d');c.style.setProperty('--self-bubble-fg','#17181c')})()`)
      await ui.hover(`${column} [data-event-id="t3"]`); await ui.frames(); await check('own message row (pale bubble)', `${column} [data-event-id="t3"]`)
      await ui.evaluate(`(()=>{const c=document.querySelector('${column} .room-column');c.setAttribute('data-custom-self-bubble','');c.style.setProperty('--self-bubble-bg','#1c2030');c.style.setProperty('--self-bubble-fg','#f4f5f7')})()`)
      await ui.hover(`${column} [data-event-id="t3"]`); await ui.frames(); await check('own message row (dark bubble)', `${column} [data-event-id="t3"]`)
      await ui.evaluate(`(()=>{const c=document.querySelector('${column} .room-column');c.removeAttribute('data-custom-self-bubble');c.style.removeProperty('--self-bubble-bg');c.style.removeProperty('--self-bubble-fg')})()`)
      await ui.hover(`${column} [data-event-id="bub"]`); await ui.frames(); await check('message row in a bubble colour', `${column} [data-event-id="bub"]`)

      // Rows the walk had not reached (#116): one with a watched word, one by a 房管 and 提督 with it, one in a bubble of
      // Bilibili's picture; then the list compact and without times, where a row's buttons sit closer to its words.
      // Both set where a viewer sets them: 显示设置 and 设置 → 聊天.
      const chatToggles = async () => {
        await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=chat]'); await ui.wait('document.querySelector("[data-settings-tab=chat]").getAttribute("aria-selected")==="true"')
        await ui.click('.settings-modal [aria-label=紧凑模式]'); await ui.click('.settings-modal [aria-label=显示消息时间]')
        await ui.button('.settings-modal', '保存'); await ui.wait('!document.querySelector(".settings-modal")')
      }
      await ui.click(`${column} .display-filter-trigger`); await ui.fill('#highlight-keywords', '关注词', 'HTMLTextAreaElement')
      await ui.button('.settings-modal', '保存'); await ui.wait('!document.querySelector(".settings-modal")')
      send('room:events', [{ roomId: 456, events: [said('hl', 16, '这句有关注词'), said('hl-adm', 18, '房管说关注词', { isAdmin: true, guardLevel: 2 }),
        { ...said('art', 17, '图片气泡里的弹幕'), bubble: { id: 5, color: '#ff8fb8' } }] }])
      await ui.wait(`document.querySelector('${column} [data-event-id="hl-adm"].ev-highlight')`)
      await ui.wait(`document.querySelector('${column} [data-event-id="art"].has-bubble')`)
      for (const [id, label] of [['hl', 'highlighted row'], ['hl-adm', 'highlighted row by a 房管'], ['art', 'message row in a bubble picture']]) {
        await ui.hover(`${column} [data-event-id="${id}"]`); await ui.frames(); await check(label, `${column} [data-event-id="${id}"]`)
      }
      await chatToggles(); await ui.wait(`document.querySelector('${column} .room-column.density-compact.hide-message-time')`)
      for (const id of ['t1', 't3', 'hl', 'art']) {
        await ui.hover(`${column} [data-event-id="${id}"]`); await ui.frames(); await check(`compact row without times (${id})`, `${column} [data-event-id="${id}"]`)
      }
      await chatToggles(); await ui.wait(`!document.querySelector('${column} .room-column.density-compact')`)

      await ui.click(`${column} .sent-history-toggle`); await ui.wait('document.querySelector(".sent-history-picker:popover-open")'); await check('sent history', '.sent-history-picker')
      await ui.click(`${column} .sent-history-toggle`); await ui.wait('!document.querySelector(".sent-history-picker")')
      await ui.click(`${column} .emoticon-toggle`); await ui.wait('document.querySelector(".emoticon-picker:not([hidden]) .emoticon-grid")'); await check('emoticon picker', '.emoticon-picker:not([hidden])')
      await ui.click(`${column} .emoticon-toggle`); await ui.wait(`document.querySelector('${column} .emoticon-toggle').getAttribute('aria-expanded')==='false'`)

      await ui.click('.reserve-danmaku-trigger'); await ui.wait('document.querySelector(".danmaku-reserve .sc-trigger-tabs")'); await check('reserve danmaku', '.danmaku-reserve')
      await escape(); await ui.wait('!document.querySelector(".danmaku-reserve")')
      await ui.click('[aria-label=打开独轮车]'); await ui.wait('document.querySelector(".auto-send-modal")'); await check('auto send', '.auto-send-modal')
      await ui.button('.auto-send-modal', '关闭面板'); await ui.wait('!document.querySelector(".auto-send-modal")')

      await ui.click('.action-gift'); await ui.wait('document.querySelector(".revenue-modal .gift-card")'); await check('gift panel', '.revenue-modal')
      await ui.button('.revenue-tabs', '礼物'); await ui.frames(); await check('gift panel (gifts)', '.revenue-modal')
      await ui.button('.revenue-tabs', '醒目留言 SC'); await ui.wait('document.querySelector(".sc-tier")'); await check('SC panel', '.revenue-modal')
      await ui.click('.sc-tier[data-tier-id="30"]'); await ui.frames(); await check('SC panel (tier chosen)', '.revenue-modal')
      await escape(2)

      await reservations.create({ action: 'superchat', roomId: room.roomId, tierId: 30, text: '到点发的一条 SC', amountText: '30',
        confirmation: { id: 'test-hover-reservation', uid: 123, anchorUid: room.anchorUid, tier: { id: 30, price: 30, maxLength: 40, seconds: 60 } },
        trigger: { kind: 'time', at: Date.now() + 3600_000, requireLive: false } })
      await ui.wait('document.querySelector(".reserve-chip")'); await ui.click('.reserve-chip'); await ui.wait('document.querySelector(".reserve-popover")'); await check('reservations', '.topbar')
      await ui.click('.reserve-chip')

      await ui.evaluate(`document.querySelector('${column} [data-event-id="t2"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:260,clientY:300}));void 0`)
      await ui.wait('document.querySelector(".message-menu:popover-open")'); await check('message menu', '.message-menu:popover-open'); await escape()
      await ui.click(`${column} [data-event-id="t2"] [data-user-uid]`); await ui.wait('document.querySelector(".profile-stats")'); await check('user card', 'dialog[open]'); await escape()
      await ui.click(`${column} .room-fold-toggle`); await ui.wait(`document.querySelector('${column} .rank-tabs')`); await check('rank', column); await ui.click(`${column} .room-fold-toggle`)

      await ui.click('.tools-trigger'); await ui.wait('document.querySelector(".pop-menu:popover-open")'); await check('tools menu', '.pop-menu:popover-open'); await escape()
      await ui.click('.layout-chip'); await ui.wait('document.querySelector(".layout-popover")')
      // An empty menu has nothing enabled in it: one saved layout gives it its row, its tools and the delete question.
      await ui.fill('.layout-save input', '悬停'); await ui.evaluate('document.querySelector(".layout-save").requestSubmit()'); await ui.wait('document.querySelector(".layout-item .layout-apply")')
      // The save leaves a toast; focus inside holds it while its close button is measured, without a click outside the menu.
      // Marks this save's toast, not an earlier one still on screen or leaving.
      const savedToast = '[...document.querySelectorAll(".toast-ok:not(.is-leaving)")].find(toast => toast.textContent.includes("已保存「悬停」") && toast.querySelector(".icon-btn"))'
      await ui.wait(savedToast); await ui.evaluate(`{const toast=${savedToast};toast.dataset.hoverToast="";toast.querySelector(".icon-btn").focus()};void 0`); await check('toast', '.toast-ok[data-hover-toast]')
      await ui.evaluate('document.activeElement?.blur();void 0')
      await ui.fill('.layout-save input', '另一个'); await check('layout menu', '.layout-popover')
      await ui.click('.layout-item .layout-tools .icon-btn[title="重命名"]'); await ui.wait('document.querySelector(".layout-rename input")'); await check('layout menu (rename)', '.layout-popover')
      await ui.button('.layout-rename', '取消'); await ui.wait('document.querySelector(".layout-item .layout-tools")')
      await ui.click('.layout-item .layout-tools .icon-btn[title="删除"]'); await ui.wait('document.querySelector(".layout-tools .confirm-actions")'); await check('layout menu (delete)', '.layout-popover')
      await ui.button('.layout-tools', '确认删除'); await ui.wait('!document.querySelector(".layout-item")'); await ui.fill('.layout-save input', '')
      await ui.click('.layout-chip'); await ui.wait('!document.querySelector(".layout-popover")')
      await ui.click('.account .playback-menu-trigger'); await ui.wait('document.querySelector(".playback-panel:popover-open")'); await check('playback menu', '.playback-panel:popover-open')
      await ui.evaluate('document.querySelector(".playback-panel:popover-open").hidePopover();void 0')

      await ui.click('[aria-label=打开设置]'); await ui.wait('document.querySelector("dialog[open] .settings-modal")')
      for (const tab of await ui.evaluate('[...document.querySelectorAll("[data-settings-tab]")].map(b=>b.dataset.settingsTab)')) {
        await ui.click(`[data-settings-tab=${tab}]`); await ui.wait(`document.querySelector("[data-settings-tab=${tab}]").getAttribute("aria-selected")==="true"`)
        await check('settings ' + tab, 'dialog[open] .settings-modal')
      }
      await ui.evaluate('[...document.querySelectorAll(".settings-modal .modal-actions button")].find(b=>["取消","关闭"].includes(b.textContent.trim())).click()')
      await ui.wait('!document.querySelector(".settings-modal")')
      // The scheme under test is the one set here, not the one the settings dialog restored on closing.

      await ui.click('.tools-trigger'); await ui.click('.pop-menu:popover-open [aria-label=打开本地记录工具]'); await ui.wait('document.querySelector(".history-tools")')
      for (const label of await ui.evaluate('[...document.querySelectorAll(".history-tools [role=tablist] button")].map(b=>b.textContent.trim())')) {
        await ui.button('.history-tools [role=tablist]', label); await ui.frames(); await check('records ' + label, '.floating-panel')
      }
      await ui.click('.floating-panel .floating-close'); await ui.wait('!document.querySelector(".floating-panel")')
      await ui.click('.tools-trigger'); await ui.click('.pop-menu:popover-open [aria-label=打开消费账本]'); await ui.wait('document.querySelector(".floating-panel .ledger-panel")'); await check('ledger', '.floating-panel')
      await ui.click('.floating-panel .floating-close'); await ui.wait('!document.querySelector(".floating-panel")')

      await ui.evaluate(`localStorage.setItem('favoriteRooms.v1',${JSON.stringify(JSON.stringify(Array.from({ length: 3 }, (_, i) => ({ roomId: 98000 + i, name: '收藏的主播' + i }))))});void 0`)
      const panel = '.community-backdrop:not([hidden]) .community-panel'
      await ui.click('.follow-trigger'); await ui.wait('document.querySelectorAll(".following-card").length===3'); await check('directory favourites', panel)
      await ui.click('.favorite-reminders'); await ui.wait('document.querySelector(".favorite-tools .pop-menu:popover-open [role=menuitemcheckbox]")')
      await check('favorite reminders', '.favorite-tools .pop-menu:popover-open'); await escape()
      await ui.click('[aria-label="移除收藏 收藏的主播0"]'); await ui.wait('document.querySelector(".favorite-removal")'); await check('remove favourite', panel)
      await ui.button('.favorite-removal', '取消')
      await ui.button('.directory-modes', 'B 站关注'); await ui.wait('document.querySelectorAll(".following-card").length>=5'); await check('directory following', panel)
      await ui.button('.directory-modes', '发现'); await delay(300); await check('directory discover', panel)
      await ui.click('.community-tabs [data-tab=medals]'); await ui.wait('document.querySelector(".medal-row")'); await check('medals', panel)
      await ui.click('.community-tabs [data-tab=dynamics]'); await delay(300); await check('dynamics', panel)
      await ui.click(`${panel} .community-heading .icon-btn`); await ui.wait('!document.querySelector(".community-backdrop:not([hidden])")')

      // The monitor wall: its bar shows while the pointer is near the top, which data-intro stands in for here.
      await ui.click('.wall-trigger'); await ui.wait('document.querySelector(".monitor-wall")')
      await ui.evaluate('document.querySelector(".monitor-wall").setAttribute("data-intro","");void 0'); await ui.frames(); await check('monitor wall', '.monitor-wall')
      await ui.click('.wall-exit'); await ui.wait('!document.querySelector(".monitor-wall")')

      await ui.click(`${column} .room-header .focus-toggle`)
      // The lazy focus stage can replace its placeholder halfway through a colour scheme.
      // Measure the mounted toolbar after its entrance, including in the first scheme.
      await ui.wait(`document.querySelector('${column}.is-focused .focus-stage .focus-navigation-toolbar') && !document.documentElement.classList.contains('focus-morphing')`)
      await ui.wait(`getComputedStyle(document.querySelector('${column} .focus-stage')).opacity === '1'`)
      await check('focus mode')
      // The strip down the left edge brings the navigation's button out at its top. With the pointer on it far below,
      // what is 20 px in from the edge there is still the page's own (the strip widened over it all the way down, and
      // took the presses meant for the picture's pause button and the first button of the row below).
      const low = await ui.evaluate('innerHeight-80')
      win.webContents.sendInputEvent({ type: 'mouseMove', x: 3, y: low }); await ui.wait('document.querySelector(".focus-navigation-edge:hover")')
      assert.deepEqual(await ui.evaluate(`({shown:getComputedStyle(document.querySelector('.focus-navigation-trigger')).opacity,below:!!document.elementFromPoint(20,${low}).closest('.focus-navigation-edge'),way:!!document.elementFromPoint(20,90).closest('.focus-navigation-edge')})`),
        { shown: '1', below: false, way: true })
      win.webContents.sendInputEvent({ type: 'mouseMove', x: 600, y: 300 }); await ui.wait('!document.querySelector(".focus-navigation-edge:hover")')
      await ui.click('.focus-navigation-toolbar')
      await ui.button('.focus-navigation-tabs', '直播列表')
      await ui.click('.focus-navigation [aria-label="移除收藏 收藏的主播0"]')
      await ui.wait('document.querySelector(".focus-navigation .favorite-removal")')
      await check('focus mode remove favourite', '.focus-navigation')
      await ui.button('.favorite-removal', '取消')
      await ui.click('.focus-navigation-toolbar'); await ui.wait('!document.querySelector(".focus-navigation")')
      await ui.click(`${column} .focus-exit`); await ui.wait('!document.querySelector(".app.is-focus") && !document.documentElement.classList.contains("focus-morphing")')
    })
  } finally { for (const channel of extra) ipcMain.removeHandler(channel) }
  audit.finish('surfaces')
}
