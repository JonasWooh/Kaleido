const { writeFileSync, mkdirSync } = require('node:fs')
const path = require('node:path')
const { problems } = require('./support/fit.cjs')

// Check the actual edges. A marker stepped by just the button height used to miss one gap per tab.
const checkSettingsMarker = async (ui, label) => {
  const problem = await ui.evaluate(`(() => {
    const tab = document.querySelector('[data-settings-tab][aria-selected=true]')
    const marker = document.querySelector('.settings-nav-marker')
    if (matchMedia('(max-width: 640px)').matches) {
      if (marker.getClientRects().length) return 'sidebar marker visible in wrapped navigation'
      if (getComputedStyle(tab).backgroundColor === 'rgba(0, 0, 0, 0)') return 'selected tab has no background'
      return
    }
    const expected = tab.getBoundingClientRect(), actual = marker.getBoundingClientRect()
    for (const edge of ['top', 'bottom', 'left', 'right']) {
      if (Math.abs(expected[edge] - actual[edge]) > 0.5)
        return tab.dataset.settingsTab + ' ' + edge + ' at ' + expected[edge] + ', marker at ' + actual[edge]
    }
  })()`)
  if (problem) throw Error(`${label}: ${problem}`)
}

// The tools menu and every tab of the records tool (the user's screenshots), then the other menus, popovers and panels:
// the top bar and its menus, the ledger, every settings category, and a room's message menu, sticker picker, locked
// payment buttons and their risk confirmation, gift and SC panels and the following list. At 125 % (this machine's display; emulated with the page zoom, since this offscreen
// window runs at a device pixel ratio of 1) in the default window, the narrowest the app allows (720) and narrower
// still. Names and numbers are the ones from the user's screenshots, plus long names, a long hot word and a large sum.
// KALEIDO_FIT_SHOTS=<folder> also saves each state as a PNG of this window, to look at the real pixels.
module.exports = async ({ ui, win, data, join, send }) => {
  const zoom = 1.25, shots = process.env.KALEIDO_FIT_SHOTS
  const found = []
  // `within`: the box that lays this panel out. Below the app's narrowest window that box (a room's column) is itself
  // wider than the window, and what hangs inside it cannot be inside the window either: then only the panel's own
  // contents are checked. Whether that happens at 480 px depends on the few pixels a system's window frame takes.
  const check = async (selector, label, within) => {
    // Measured at rest: entrance animations jump to their end (the same layout, sooner) instead of being waited out.
    await ui.evaluate(`document.getAnimations().forEach(a=>{if(a.playState==='running'&&a.effect?.getTiming().iterations!==Infinity)a.finish()});void 0`)
    await ui.settled(selector)
    const holderOutside = within ? await ui.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(within)})?.getBoundingClientRect();return !!r&&(r.left<-0.5||r.right>innerWidth+0.5)})()`) : false
    for (const problem of await problems(ui, selector)) if (!(holderOutside && problem.startsWith('outside the window: '))) found.push(`${label}: ${problem}`)
    if (shots) { mkdirSync(shots, { recursive: true }); writeFileSync(path.join(shots, `${label.replace(/[^\w-]+/g, '_')}.png`), (await ui.capture()).toPNG()) }
  }
  data.archivedRooms = [
    { roomId: 21452505, name: '十六萤Izayoi', count: 3, contentBytes: 100, lastTs: new Date('2026-11-20T13:20:35').getTime() },
    { roomId: 22603245, name: '枝堇Sumire', count: 105932, contentBytes: 100, lastTs: new Date('2026-11-20T13:20:19').getTime() },
    { roomId: 1, name: '一个名字特别特别特别长的直播间用来检查会不会被截断AVeryLongRoomNameWithoutSpaces', count: 1234567, contentBytes: 100, lastTs: Date.now() },
  ]
  const words = ['哈哈', '宝宝', '妈妈', '拜拜', '晚安', '游戏', 'mua', '问号', '不怕', '感觉', '有点', '有人', '恐怖', '确实', '千万', '说话', '一下', '发抖', 'xxbl',
    '这是一个很长很长的热词没有空格可以断开']
  data.historySessions = () => [{ startedAt: new Date('2026-11-20T07:59').getTime(), endedAt: new Date('2026-11-20T13:20').getTime(),
    danmaku: 10307, senders: 674, gifts: 274, giftGold: 423100, superChats: 74, superChatGold: 512000, guards: 12, guardGold: 123456700,
    curve: Array.from({ length: 107 }, (_, i) => 200 + Math.round(120 * Math.sin(i / 5)) + (i === 50 ? 230 : 0)), bucketMinutes: 3,
    payers: ['落影繁华', '丸子大白熊', '桜陆', '捏孖孖的', '猪颈肉寿司船', '_Fumi_', '久奈滨的鸢泽美咲本人', '丫丫别路边了', '星霭流川', '当泪水凝成诗行',
      '一个付费用户的名字特别长特别长特别长特别长'].map((name, i) => ({ name, uid: i + 1, gold: (12 - i) * 100000 })),
    moments: [{ at: new Date('2026-11-20T10:29').getTime(), seq: 4321, minutes: 12, peak: 1234 }, { at: new Date('2026-11-20T12:05').getTime(), seq: 8765, minutes: 1, peak: 96 }],
    words: words.map((word, i) => ({ word, count: 123 - i * 4 })) }]

  const view = win.contentView.children.find(child => child.webContents === win.webContents)
  // KALEIDO_FIT_THEME=dark (or light) checks and pictures it in that theme instead of the system's.
  if (process.env.KALEIDO_FIT_THEME) await ui.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(process.env.KALEIDO_FIT_THEME)};void 0`)
  const bounds = win.getBounds(), viewBounds = view.getBounds()
  try {
    for (const width of [1050, 720, 480]) {
      // This hidden window's frame and the display's own scaling move its page a few pixels off the size asked for.
      win.setContentSize(width, 820); view.setBounds({ x: 0, y: 0, width, height: 820 }); win.webContents.setZoomFactor(zoom)
      await ui.wait(`Math.abs(innerWidth-${width / zoom})<16`).catch(async error => { throw Error(`${error.message}: ${await ui.evaluate('innerWidth')}`) })
      await ui.frames()
      const at = `${width}px window (${await ui.evaluate('innerWidth')} css px) @125%`

      await ui.click('.tools-trigger')
      await ui.wait('document.querySelector(".anchored-pop-menu[data-positioned]:popover-open")')
      await check('.anchored-pop-menu:popover-open', `${at} tools menu`)
      await ui.click('.pop-menu:popover-open [aria-label=打开本地记录工具]')
      await ui.wait('document.querySelector(".floating-panel .history-search")')

      await check('.floating-panel', `${at} records search (empty)`)
      await ui.fill('[aria-label=搜索内容]', '搜索内容'); await ui.evaluate('document.querySelector(".history-search").requestSubmit()')
      await ui.wait('document.querySelector(".history-hit")')
      await check('.floating-panel', `${at} records search (results)`)

      await ui.button('.history-tools [role=tablist]', '单场统计'); await ui.wait('document.querySelector(".stats-words")')
      await check('.floating-panel', `${at} records stats`)
      await ui.fill('[aria-label=选择直播间]', '1', 'HTMLSelectElement'); await ui.wait('document.querySelector(".stats-words")')
      await check('.floating-panel', `${at} records stats (long name)`)

      await ui.button('.history-tools [role=tablist]', '导出'); await ui.wait('document.querySelector("[aria-label=导出格式]")')
      await check('.floating-panel', `${at} records export (empty times)`)
      await ui.fill('[aria-label=开始时间]', '2026-11-20T07:59'); await ui.fill('[aria-label=结束时间]', '2026-11-20T13:20')
      await ui.fill('[aria-label=导出格式]', 'jsonl', 'HTMLSelectElement')
      await check('.floating-panel', `${at} records export (times)`)

      await ui.button('.history-tools [role=tablist]', '管理'); await ui.wait('document.querySelector(".history-manage")')
      await check('.floating-panel', `${at} records manage`)
      await ui.click('.history-manage li:last-child .history-clear'); await ui.wait('document.querySelector(".history-manage li:last-child button:not(.history-clear)")')
      await check('.floating-panel', `${at} records manage (confirming)`)

      await ui.click('.floating-panel .floating-close'); await ui.wait('!document.querySelector(".floating-panel")')

      // The top bar, and the 布局 menu that hangs from it, down to the narrowest window the app allows (720) at this zoom.
      // Narrower than that the bar itself has more buttons than room; menus that place themselves are still checked.
      const barFits = width >= 720
      if (barFits) {
        await check('.topbar', `${at} top bar`)
        // Logging out with a picture playing asks in place of the account name; a stored login not confirmed yet shows
        // 重试 and the QR icon there instead (audit 2026-12-17, P01).
        data.playback = { mode: 'multi-single', limit: 3, revision: 1, rooms: [{ roomId: 456, title: '', playing: true, listening: false }] }
        await ui.click('[aria-label="退出登录"]'); await ui.wait('document.querySelector(".account-confirm")')
        await check('.topbar', `${at} top bar (logout confirm)`)
        await ui.button('.account-chip .confirm-actions', '取消'); await ui.wait('!document.querySelector(".account-confirm")')
        data.playback = undefined
        send('auth:changed', { loggedIn: false, unconfirmed: true }); await ui.wait('document.querySelector(".account [aria-label=扫码登录]")')
        await check('.topbar', `${at} top bar (login unconfirmed)`)
        send('auth:changed', { loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } }); await ui.wait('document.querySelector(".account-chip")')
      }
      await ui.click('.account .playback-menu-trigger'); await ui.wait('document.querySelector(".playback-panel:popover-open")')
      await check('.playback-panel:popover-open', `${at} playback menu`)
      await ui.evaluate('document.querySelector(".playback-panel:popover-open").hidePopover();void 0')
      if (barFits) {
        await ui.click('.layout-chip'); await ui.wait('document.querySelector(".layout-popover")')
        await check('.layout-popover', `${at} layout menu`)
        await ui.click('.layout-chip'); await ui.wait('!document.querySelector(".layout-popover")')
      }
      await ui.click('.tools-trigger'); await ui.click('.pop-menu:popover-open [aria-label=打开消费账本]')
      await ui.wait('document.querySelector(".floating-panel .ledger-panel")')
      await check('.floating-panel', `${at} ledger`)
      await ui.click('.floating-panel .floating-close'); await ui.wait('!document.querySelector(".floating-panel")')
      // Settings: wide (categories in a column) and narrow (categories in rows above, under 640 px); 720 is narrow too.
      if (width !== 720) {
        await ui.click('[aria-label=打开设置]'); await ui.wait('document.querySelector("dialog[open] .settings-modal")')
        for (const tab of await ui.evaluate('[...document.querySelectorAll("[data-settings-tab]")].map(b=>b.dataset.settingsTab)')) {
          await ui.click(`[data-settings-tab=${tab}]`); await ui.wait(`document.querySelector("[data-settings-tab=${tab}]").getAttribute("aria-selected")==="true"`)
          await check('dialog[open] .settings-modal', `${at} settings ${tab}`)
          if (tab === 'shortcuts') {
            await ui.fill('[aria-label=静音组合键]', 'Control+Alt+Shift', 'HTMLSelectElement')
            await ui.fill('[aria-label=静音按键]', 'F12', 'HTMLSelectElement')
            await check('dialog[open] .settings-modal', `${at} mute shortcut`)
            await ui.fill('[aria-label=静音组合键]', 'Control+Shift', 'HTMLSelectElement')
            await ui.fill('[aria-label=静音按键]', '1', 'HTMLSelectElement')
            await ui.wait('document.querySelector(".settings-modal .primary")?.disabled && document.querySelector(".mute-shortcut + .error")')
            await check('dialog[open] .settings-modal', `${at} mute conflict`)
            await ui.fill('[aria-label=静音组合键]', '', 'HTMLSelectElement')
          }
          if (tab === 'storage') {
            await ui.click('[aria-label="清理房间 1 的历史"]')
            await check('.archive-room-list', `${at} delete records`)
            await ui.button('.archive-confirm', '取消')
          }
          await checkSettingsMarker(ui, at)
        }
        // Keep the last tab selected as the open dialog switches to wrapped rows and back.
        if (width === 1050) {
          const pageWidth = (await ui.evaluate('innerWidth')) * zoom
          for (const scale of [1, 1.5, 1.75, zoom]) {
            win.webContents.setZoomFactor(scale)
            await ui.wait(`Math.abs(innerWidth-${pageWidth / scale})<3`).catch(async error => { throw Error(`${error.message}: ${await ui.evaluate('innerWidth')}`) })
            await ui.frames()
            await ui.settled('.settings-nav')
            await checkSettingsMarker(ui, `settings at ${scale * 100}%`)
          }
        }
        await ui.evaluate('[...document.querySelectorAll(".settings-modal .modal-actions button")].find(b=>["取消","关闭"].includes(b.textContent.trim())).click()')
        await ui.wait('!document.querySelector(".settings-modal")')
      }

      if (!(await ui.evaluate('!!document.querySelector(".room-slot")'))) {
        await join()
        send('room:events', [{ roomId: 456, events: Array.from({ length: 6 }, (_, i) => ({ kind: 'danmaku', id: `fit-${i}`, roomId: 456, ts: Date.now(), uid: 12 + i,
          uname: i ? `观众${i}` : '一个名字很长很长很长很长的观众', text: i ? `第 ${i} 条弹幕` : '一条很长很长的弹幕，用来看右键菜单和消息有没有被截断', guardLevel: 0, isAdmin: false })) }])
        await ui.wait('document.querySelector("[data-event-id=fit-5]")')
      }
      await ui.evaluate(`(()=>{const row=document.querySelector('[data-event-id="fit-0"]'),r=row.getBoundingClientRect();row.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.x+30,clientY:r.y+8}))})()`)
      await ui.wait('document.querySelector(".message-menu:popover-open")')
      await check('.message-menu:popover-open', `${at} message menu`)
      await ui.evaluate('document.querySelector(".message-menu:popover-open").hidePopover();void 0'); await ui.wait('!document.querySelector(".message-menu")')
      await ui.click('.room-slot .emoticon-toggle'); await ui.wait('document.querySelector(".room-slot .emoticon-picker:not([hidden])")')
      await check('.room-slot .emoticon-picker:not([hidden])', `${at} emoticon picker`, '.room-slot')
      await ui.click('.room-slot .emoticon-toggle'); await ui.wait('document.querySelector(".room-slot .emoticon-toggle").getAttribute("aria-expanded")==="false"')
      // Payments locked, as on a new install: switched off in the settings, then the grey buttons and the risk
      // confirmation they open; confirming opens the gift panel.
      await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=chat]')
      await ui.wait('document.querySelector(".settings-payments input")?.checked')
      await ui.click('.settings-payments input'); await ui.wait('!document.querySelector(".settings-payments input").checked')
      await ui.evaluate('document.querySelector(".settings-payments").scrollIntoView({ block: "nearest" });void 0')
      await check('dialog[open] .settings-modal', `${at} settings chat (payments off)`)
      await ui.evaluate('[...document.querySelectorAll(".settings-modal .modal-actions button")].find(b=>b.textContent.trim()==="取消").click()')
      await ui.wait('!document.querySelector(".settings-modal") && document.querySelector(".room-slot .action-gift[data-locked]")')
      await check('.room-slot .revenue-actions', `${at} locked payment buttons`)
      await ui.click('.room-slot .action-gift'); await ui.wait('document.querySelector("dialog[open] .payment-unlock")')
      await check('dialog[open] .payment-unlock', `${at} payment unlock`)
      await ui.click('.payment-unlock-agree input'); await ui.button('.payment-unlock', '启用付款功能')
      await ui.wait('!document.querySelector(".payment-unlock") && document.querySelector(".floating-panel .gift-card")')
      await ui.click('.floating-panel .floating-close'); await ui.wait('!document.querySelector(".floating-panel")')
      for (const [trigger, ready, name] of [['.action-gift', '.gift-card', 'gift panel'], ['.action-sc', '.revenue-modal textarea', 'SC panel']]) {
        await ui.click(`.room-slot ${trigger}`); await ui.wait(`document.querySelector(".floating-panel ${ready}")`)
        await check('.floating-panel', `${at} ${name}`)
        await ui.click('.floating-panel .floating-close'); await ui.wait('!document.querySelector(".floating-panel")')
      }
      await ui.evaluate(`localStorage.setItem('favoriteRooms.v1', JSON.stringify([{roomId:456,name:'名字特别长的收藏直播间AVeryLongRoomNameWithoutSpaces'}]));void 0`)
      await ui.click('.follow-trigger'); await ui.wait('document.querySelector(".community-backdrop:not([hidden]) .community-panel")')
      await check('.community-backdrop:not([hidden]) .community-panel', `${at} following list`)
      await ui.click('.favorite-reminders'); await ui.wait('document.querySelector(".favorite-tools .pop-menu:popover-open [role=menuitemcheckbox]")')
      await check('.favorite-tools .pop-menu:popover-open', `${at} favorite reminders`)
      await ui.evaluate('document.querySelector(".favorite-tools .pop-menu:popover-open").hidePopover();void 0')
      await ui.click('.favorite-tools [title="移除收藏"]')
      await check('.community-backdrop:not([hidden]) .community-panel', `${at} remove favourite`)
      await ui.click('.community-backdrop:not([hidden]) .community-heading .icon-btn'); await ui.wait('!document.querySelector(".community-backdrop:not([hidden])")')
    }
    const inspectBar = unconfirmed => ui.evaluate(`(()=>{
      const top=document.querySelector('.topbar'),out=[]
      if(top.scrollWidth>top.clientWidth+1)out.push('bar '+top.scrollWidth+' > '+top.clientWidth)
      for(const button of top.querySelectorAll('button,.join-form input')){
        if(!button.getClientRects().length)continue
        const r=button.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
        if(r.left<-0.5||r.right>innerWidth+0.5||!(button===hit||button.contains(hit)))out.push('button '+(button.getAttribute('aria-label')||button.textContent.trim())+' '+Math.round(r.left)+'…'+Math.round(r.right))
        for(const icon of button.querySelectorAll(':scope > svg[width]')){
          if(icon.getClientRects().length && icon.getBoundingClientRect().width+0.5<Number(icon.getAttribute('width')))out.push('squeezed icon in '+button.className)
        }
      }
      const field=top.querySelector('.join-form input')
      if(field.scrollWidth>field.clientWidth+1)out.push('room number does not fit')
      if(!${unconfirmed})return [innerWidth,out]
      const hint=top.querySelector('.account-hint.is-unconfirmed'),icon=hint?.querySelector('svg')?.getBoundingClientRect()
      if(!icon||icon.width<15||icon.right>innerWidth||!hint.contains(document.elementFromPoint(icon.x+icon.width/2,icon.y+icon.height/2)))out.push('no 登录状态未确认')
      else if(hint.title!=='登录状态未确认')out.push('no title')
      return [innerWidth,out,hint&&hint.lastElementChild.scrollWidth<=hint.lastElementChild.clientWidth]})()`)

    await ui.fill('.join-form input', '21452505')

    // 登录状态未确认 from the narrowest window to 900 css px, every 8 px: the bar never runs past the window, every button in
    // it is whole and is what a click at its centre reaches, and the state is shown at every width, down to its icon.
    // (At 761–815 px the words used to push the QR button up to 43 px past the bar; at 760 px and below they went with
    // nothing in their place.) Swept at 125 %, then some widths at 100 %: the bar is laid out in css px either way.
    send('auth:changed', { loggedIn: false, unconfirmed: true }); await ui.wait('document.querySelector(".account [aria-label=扫码登录]")')
    const css = [...Array.from({ length: 42 }, (_, i) => [576 + i * 8, zoom]), ...[720, 761, 784, 800, 815, 840].map(width => [width, 1])]
    const bar = []
    // The frame puts the page some 15 device px over the width asked for: learnt from each step and taken off the next.
    let pad = 0
    for (const [cssWidth, scale] of css) {
      const width = Math.round(cssWidth * scale) - pad, before = await ui.evaluate('innerWidth')
      win.setContentSize(width, 820); view.setBounds({ x: 0, y: 0, width, height: 820 }); win.webContents.setZoomFactor(scale)
      // Steps are 8 px: wait for this one's width, not the last one's.
      await ui.wait(`innerWidth!==${before}&&Math.abs(innerWidth-${cssWidth})<24`).catch(async error => { throw Error(`${error.message}: ${await ui.evaluate('innerWidth')}`) })
      pad += Math.round(await ui.evaluate('innerWidth') * scale) - Math.round(cssWidth * scale)
      await ui.frames()
      const at = await inspectBar(true)
      if (shots && scale === zoom && [576, 760, 784, 896].includes(cssWidth)) { mkdirSync(shots, { recursive: true }); writeFileSync(path.join(shots, `top_bar_unconfirmed_${at[0]}css.png`), (await ui.capture()).toPNG()) }
      if (at[1].length) bar.push(`${at[0]} css px @${scale * 100}%: ${at[1].join(', ')}`)
      if (cssWidth >= 896 && !at[2]) bar.push(`${at[0]} css px: 登录状态未确认 cut short in a wide window`)
    }
    send('auth:changed', { loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } }); await ui.wait('document.querySelector(".account-chip")')
    if (bar.length) found.push(`top bar (login unconfirmed):\n    ${bar.join('\n    ')}`)

    // Check all of the optional chips together. A long room and user name
    // used to squeeze the layout icon and push logout beyond the window.
    send('auth:changed', { loggedIn: true, user: { uid: 123, uname: '很长的名字'.repeat(8), face: '' } })
    send('player:playback-changed', { mode: 'multi-single', limit: 8, revision: 2,
      rooms: [{ roomId: 456, playing: true, listening: true, title: '连线直播间'.repeat(8) }] })
    send('sc-reservation:changed', Array.from({ length: 10 }, (_, i) => ({
      id: 'bar' + i, uid: 123, anchorUid: 789, roomId: 456, action: 'danmaku', text: '测试', phase: 'waiting',
      anchorName: '测试主播', createdAt: Date.now(), trigger: { kind: 'time', at: Date.now() + 3600000, requireLive: false },
    })))
    for (let i = 0; i < 8; i++) send('auto-send:changed', { roomId: 500 + i, phase: 'paused', mode: 'text',
      sentCount: 0, totalCount: 100, nextIndex: 0, chunkCount: 1, revision: 5, sending: false, nextText: '测试', maxLength: 30 })
    await ui.wait(`document.querySelector('.auto-send-chip')?.textContent.includes('8') &&
      document.querySelector('.reserve-chip')?.textContent.includes('10') && document.querySelector('.playback-summary')?.textContent.includes('连线')`)
    for (const [width, scale] of [[720, 2], [720, zoom], [720, 1], [761, 1], [1024, 1], [1280, 1], [1680, 1]]) {
      win.setContentSize(width, 480); view.setBounds({ x: 0, y: 0, width, height: 480 }); win.webContents.setZoomFactor(scale)
      await ui.wait(`Math.abs(innerWidth-${width / scale})<24`); await ui.frames()
      const [actual, issues] = await inspectBar(false)
      const visible = await ui.evaluate(`['.replay-toggle', '.video-record-toggle'].every(selector => {
        const button = document.querySelector(selector)
        const rect = button.getBoundingClientRect()
        return rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight &&
          button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
      })`)
      if (!visible) issues.push('回看 or 录像 outside the visible room')
      if (issues.length) found.push(`busy bar at ${actual} css px: ${issues.join(', ')}`)
      if (shots) writeFileSync(path.join(shots, `top_bar_busy_${actual}css.png`), (await ui.capture()).toPNG())
    }

    await ui.fill('.join-form input', '')

    // The longest logout question, with the 独轮车 and reservation chips it names, in a wide window too.
    win.setContentSize(1300, 820); view.setBounds({ x: 0, y: 0, width: 1300, height: 820 }); win.webContents.setZoomFactor(zoom)
    await ui.wait(`Math.abs(innerWidth-${1300 / zoom})<16`); await ui.frames()
    data.autoSendList = [{ phase: 'running' }]; data.reservationList = [{ phase: 'waiting' }]
    data.playback = { mode: 'multi-single', limit: 3, revision: 1, rooms: [{ roomId: 456, title: '', playing: true, listening: false }] }
    try {
      await ui.click('[aria-label="退出登录"]'); await ui.wait('/预约、停止 1 路画面$/.test(document.querySelector(".account-confirm")?.title ?? "")')
      await check('.topbar', `1300px window (${await ui.evaluate('innerWidth')} css px) @125% top bar (longest logout question)`)
      await ui.button('.account-chip .confirm-actions', '取消'); await ui.wait('!document.querySelector(".account-confirm")')
    } finally { data.autoSendList = undefined; data.reservationList = undefined; data.playback = undefined }
  } finally { win.webContents.setZoomFactor(1); win.setBounds(bounds); view.setBounds(viewBounds) }
  if (found.length) throw Error(`Menus and panels do not fit (${found.length}):\n  ${found.join('\n  ')}`)
  console.log('PASS: the tools menu, every records tab, the top bar (with the logout question and an unconfirmed login) and its menus, the ledger, settings and a room\'s menus and panels fit at 125 % in 1050, 720 and 480 px windows; no switch covers its label.')
}
