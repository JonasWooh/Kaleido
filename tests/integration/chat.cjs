const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')
exports.run = async context => {
  const { ui, win, data, room, send, scheduler, join, reload, sticker, image } = context
  await join()
  await require('../composer-integration.cjs')(context)

  // One real worker/planner/sender route; segmentation and scheduling permutations belong in logic tests.
  await ui.click('[aria-label=打开独轮车]')
  await ui.fill('[aria-label=独轮车发送内容]', '美国 assistant 刷单返利', 'HTMLTextAreaElement')
  await ui.wait('document.querySelector("[aria-label=独轮车持续发送]")')
  // The length of one danmaku is typed, never detected: it starts at the basic 20 whatever the API reports.
  assert.deepEqual(await ui.evaluate('[document.querySelector("[aria-label=独轮车每条字数]").value,Boolean(document.querySelector("[aria-label=独轮车字数设置]")),document.querySelector(".auto-send-room").textContent.includes("上限")]'), ['20', false, false])
  await ui.evaluate('(()=>{const el=document.querySelector("[aria-label=独轮车持续发送]");if(!el.checked)el.click()})()')
  await ui.wait('!document.querySelector("[aria-label=独轮车发送次数]")')
  await ui.wait('document.querySelector(".risk-matches")?.textContent.includes("刷单返利 → ***")')
  if (process.env.KALEIDO_UI_SHOTS) {
    const shot = require('../support/shots.cjs')
    await ui.evaluate('document.querySelector(".auto-send-body").scrollTop=0;void 0'); await shot(ui, 'auto-send-text')
    await ui.click('[aria-label=独轮车发送方式] [data-value=split]'); await ui.frames(); await shot(ui, 'auto-send-split')
    await ui.click('[aria-label=独轮车发送方式] [data-value=emoticon]'); await ui.frames(); await shot(ui, 'auto-send-emoticon')
    await ui.click('[aria-label=独轮车发送方式] [data-value=repeat]'); await ui.wait('document.querySelector(".risk-matches")')
  }
  await ui.button('.auto-send-modal', '开始发送'); await until(() => data.sends.length === 1, 'worker-planned send')
  await ui.button('.auto-send-modal', '关闭面板'); await ui.wait('!document.querySelector(".auto-send-modal")')
  const originalSlotStyle = await ui.evaluate('document.querySelector(".room-slot").getAttribute("style")')
  for (const width of [340, 500]) {
    await ui.evaluate(`document.querySelector('.room-slot').style.flex='0 0 ${width}px';void 0`); await ui.frames()
    assert.equal(await ui.evaluate(`(()=>{const root=document.querySelector('.composer'),grip=root.querySelector('.composer-toggle'),g=grip.getBoundingClientRect();return [grip,...[...root.querySelectorAll('.auto-send-toolbar button')].filter(el=>el.getClientRects().length)].every(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return el.contains(hit) && Math.abs(r.top+r.height/2-g.top-g.height/2)<1})})()`), true, `${width}px: running controls and centered grip share a row without covering one another`)
    // 常用语 is in this row too: with its words where there is room, and out of the way of pause and stop in the narrowest column.
    assert.deepEqual(await ui.evaluate(`(()=>{const row=document.querySelector('.composer .auto-send-toolbar'),button=row.querySelector('.sent-history-toggle'),label=button.querySelector('span'),right=row.querySelector('.auto-send-actions')
      return{button:button.getClientRects().length>0,label:label.getClientRects().length>0,fits:right.scrollWidth<=right.clientWidth+1,stop:Boolean(row.querySelector('[aria-label=停止独轮车]'))}})()`),
      { button: width > 340, label: width > 340, fits: true, stop: true }, `${width}px: 常用语 beside the running controls`)
    if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, `tool-row-running-${width}`)
  }
  // An empty field stays one line at any width (its placeholder used to wrap and size it several lines tall). A narrow
  // row hides 0/20 until the first character, a narrower one the send button's label. 260 px is below the narrowest
  // column the app allows (340 px), as when many columns are forced into a window.
  // Its placeholder is the full one where it fits and 发个弹幕 where it does not, measured in the field's own font.
  for (const [width, shown] of [[500, { count: true, label: true, full: true }], [340, { count: false, label: true, full: true }], [260, { count: false, label: false, full: false }]]) {
    await ui.evaluate(`(()=>{const slot=document.querySelector('.room-slot');slot.style.flex='0 0 ${width}px';slot.style.minWidth='${width < 340 ? '0' : ''}'})()`); await ui.frames()
    const row = await ui.evaluate(`(()=>{const row=document.querySelector('.send-row'),field=row.querySelector('textarea'),count=row.querySelector('.send-count'),label=row.querySelector('.send-label');
      const s=getComputedStyle(field),pen=document.createElement('canvas').getContext('2d');pen.font=s.fontStyle+' '+s.fontWeight+' '+s.fontSize+' '+s.fontFamily;
      const room=field.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight),text=Math.ceil(pen.measureText(field.placeholder).width);
      return {empty:field.matches(':placeholder-shown'),field:Math.round(field.getBoundingClientRect().height),row:Math.round(row.getBoundingClientRect().height),count:!!count&&count.offsetParent!==null,label:label.offsetParent!==null,
        full:field.placeholder.includes('Enter'),placeholder:field.placeholder,text,room:Math.floor(room)}})()`)
    assert(row.empty && row.field <= 31 && row.row <= 42, `${width}px: the empty field stays one line: ${JSON.stringify(row)}`)
    assert.deepEqual({ count: row.count, label: row.label, full: row.full }, shown, `${width}px: what the send row shows: ${JSON.stringify(row)}`)
    assert(row.text <= row.room, `${width}px: the placeholder fits the field: ${JSON.stringify(row)}`)
  }
  await ui.evaluate(`(()=>{const slot=document.querySelector('.room-slot');${originalSlotStyle === null ? 'slot.removeAttribute("style")' : `slot.setAttribute('style',${JSON.stringify(originalSlotStyle)})`}})()`)
  await ui.pointerClick('.composer-toggle')
  await ui.wait('document.querySelector(".composer-auto-summary").textContent==="独轮车运行中"')
  assert.equal(scheduler.state(456).phase, 'running', 'folding does not stop the running task')
  await ui.pointerClick('.composer-toggle'); await ui.settled('.composer')
  await ui.click('[aria-label=打开独轮车]')
  await ui.button('.auto-send-modal', '暂停'); await ui.wait('document.querySelector(".auto-send-status").textContent.includes("已暂停")')
  await ui.button('.auto-send-modal', '关闭面板'); await reload()
  assert.equal(scheduler.state(456), null, 'reload cannot resume sending')
  assert.deepEqual(data.sends, ['美国 assistant ***'])
  assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("autoSendDraft.v1:456")).text'), '美国 assistant 刷单返利')

  // The top bar's list says why a task paused; one paused by an error continues only after a second choice beside it,
  // as the room's own continue opens the panel first.
  data.autoSendError = Error('模拟拒绝 [10030]')
  await scheduler.start({ roomId: 456, mode: 'repeat', text: '顶栏继续', intervalMode: 'fixed', minSeconds: 1.5, maxSeconds: 1.5, repeatCount: 0, customMaxLength: 20 })
  await until(() => scheduler.state(456)?.phase === 'paused', 'a refused send pauses the task')
  await ui.click('.auto-send-chip')
  await ui.wait('document.querySelector(".auto-send-task-note.is-error")?.textContent==="未发送：模拟拒绝 [10030]，任务已暂停"')
  await ui.click('.auto-send-task [aria-label=继续]')
  await ui.wait('document.querySelector(".auto-send-task .confirm-actions")')
  assert.equal(scheduler.state(456).phase, 'paused', 'continuing from the top bar asks first')
  await ui.button('.auto-send-task .confirm-actions', '取消'); await ui.wait('!document.querySelector(".auto-send-task .confirm-actions")')
  assert.equal(scheduler.state(456).phase, 'paused')
  data.autoSendError = undefined
  await ui.click('.auto-send-task [aria-label=继续]')
  await ui.button('.auto-send-task .confirm-actions', '重试当前条并继续')
  await until(() => data.sends.at(-1) === '顶栏继续', 'the confirmed continue sends the current line again')
  await ui.wait('!document.querySelector(".auto-send-task-note")')
  await ui.click('.auto-send-task [aria-label=停止]')
  await ui.wait('!document.querySelector(".auto-send-chip")')

  // Deliberately delay send-config. The action helper must wait rather than lose a disabled click.
  let releaseConfig
  data.configGate = new Promise(resolve => { releaseConfig = resolve })
  await reload()
  await ui.wait('document.querySelector("[aria-label=打开直播表情]")?.disabled')
  // The field can be typed in meanwhile (once signed in); only sending waits for the config.
  await ui.wait('!document.querySelector(".danmaku-input textarea").disabled', 'the field is open while the send config loads')
  await ui.fill('.danmaku-input textarea', '先打的字', 'HTMLTextAreaElement')
  assert.deepEqual(await ui.evaluate('[document.querySelector("[aria-label=发送弹幕]").disabled,document.querySelector("[aria-label=打开直播表情]").disabled]'), [true, true], 'sending waits for the config')
  await ui.fill('.danmaku-input textarea', '', 'HTMLTextAreaElement')
  const opening = ui.click('[aria-label=打开直播表情]')
  await ui.frames()
  assert.equal(await ui.evaluate('document.querySelector("[aria-label=打开直播表情]").getAttribute("aria-expanded")'), 'false')
  releaseConfig(); data.configGate = undefined; await opening
  await ui.wait('document.querySelectorAll(".emoticon-picker:not([hidden]) [role=tab]").length===18')
  await ui.click('.emoticon-picker:not([hidden]) [aria-label=刷新表情]')
  await until(() => data.emoticonReads.at(-1)?.refresh === true, 'manual refresh bypasses the catalog cache')
  const point = await ui.evaluate('(()=>{const el=document.querySelector(".emoticon-picker:not([hidden]) .emoticon-tabs");el.scrollIntoView({block:"nearest"});const r=el.getBoundingClientRect();return{x:Math.round(r.left+20),y:Math.round(r.top+20)}})()')
  win.webContents.sendInputEvent({ type: 'mouseWheel', ...point, deltaX: 0, deltaY: -120, canScroll: true })
  await ui.wait('document.querySelector(".emoticon-picker:not([hidden]) .emoticon-tabs").scrollLeft>0')
  await ui.click('[aria-label=关闭表情面板]')
  await ui.click('[aria-label=打开独轮车]'); await ui.click('[aria-label=独轮车发送方式] [data-value=emoticon]')
  await ui.click('[aria-label=选择独轮车表情]'); await ui.wait('document.querySelector(".auto-send-emoticon .emoticon-grid [aria-label=房间表情]")')
  // The picker stays inside its card, and a sticker is a thumb, not a poster.
  assert.deepEqual(await ui.evaluate(`(()=>{const card=document.querySelector('.auto-send-emoticon').closest('.auto-send-card').getBoundingClientRect(),picker=document.querySelector('.auto-send-emoticon .emoticon-picker').getBoundingClientRect(),item=document.querySelector('.auto-send-emoticon .emoticon-grid:not(.recent) .emoticon-item').getBoundingClientRect()
    return {inside:picker.left>=card.left&&picker.right<=card.right,small:item.width>=44&&item.width<=96}})()`), { inside: true, small: true })
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'auto-send-picker')
  await ui.click('.auto-send-emoticon .emoticon-grid [aria-label=房间表情]')
  assert.deepEqual(data.stickers, [], 'selecting a scheduled sticker never sends early')
  // 持续发送 is still on from the text task above; a count needs it off.
  await ui.evaluate('(()=>{const el=document.querySelector("[aria-label=独轮车持续发送]");if(el.checked)el.click()})()')
  await ui.fill('[aria-label=独轮车发送次数]', '1'); await ui.button('.auto-send-modal', '开始发送')
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'auto-send-done')
  await until(() => data.stickers.length === 1, 'scheduled sticker uses its sender')
  await ui.wait('document.querySelector(".auto-send-status")?.textContent.includes("已完成")')
  await ui.button('.auto-send-modal', '关闭面板')

  await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=chat]')
  await ui.fill('[aria-label=最近发送保留条数]', '120'); await ui.button('.settings-modal', '保存')
  await ui.wait('!document.querySelector(".settings-modal")')
  const clock = await require('../support/clock.cjs')(ui)
  const column = '.room-slot[data-room-id="456"]', field = `${column} .danmaku-input textarea`
  const event = (id, text, extra = {}) => ({ kind: 'danmaku', roomId: 456, id, ts: Date.now(), uid: 123, uname: '测试账号', guardLevel: 0, isAdmin: false, text, ...extra })
  const feedback = `${column} .danmaku-input .send-feedback`
  const post = async text => {
    await clock.advance(1500); await ui.fill(field, text, 'HTMLTextAreaElement')
    await ui.wait(`!document.querySelector('${column} [aria-label=发送弹幕]').disabled`)
    await ui.evaluate(`document.querySelector('${column} .danmaku-input').requestSubmit();void 0`)
  }
  const press = key => ui.evaluate(`document.querySelector('${field}').dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},bubbles:true,cancelable:true}));void 0`)
  try {
    await post('回显测试'); await ui.wait(`document.querySelector('${feedback}.pending')`)
    await ui.click(`${column} .composer-toggle`)
    await ui.wait(`document.querySelector('${column} .composer-summary').textContent.includes('等待回显')`)
    send('room:events', [{ roomId: 456, events: [event('echo', '回显测试')] }])
    await ui.wait(`document.querySelector('${feedback}.ok')?.textContent==="已出现在直播间"`)
    assert.deepEqual(data.sentDanmaku, ['回显测试'])
    await ui.wait(`document.querySelector('${column} .composer-summary').textContent==='已出现在直播间'`)
    await ui.click(`${column} .composer-toggle`); await ui.settled(`${column} .composer`)
    assert.equal(await ui.evaluate(`getComputedStyle(document.querySelector('${column} [data-event-id=echo]')).opacity`), '1')
    await clock.advance(2400); await ui.wait(`!document.querySelector('${feedback}')`)
    // The same words from a hidden sender (uid 0) may be someone else's: 已发送, not 已出现在直播间.
    await post('隐身的回显'); await ui.wait(`document.querySelector('${feedback}.pending')`)
    send('room:events', [{ roomId: 456, events: [event('hidden-echo', '隐身的回显', { uid: 0, uname: '' })] }])
    await ui.wait(`document.querySelector('${column} [data-event-id=hidden-echo]')`)
    await clock.advance(1000)
    await ui.wait(`document.querySelector('${feedback}.ok')?.textContent==="已发送"`)
    await clock.advance(2400); await ui.wait(`!document.querySelector('${feedback}')`)

    // The same real composer must ignore old echoes after both a warning and a failed newer send.
    await post('晚到的文字回显'); await ui.wait(`document.querySelector('${feedback}.pending')`)
    data.emoteOutcome = { warning: '本次表情被屏蔽' }; await clock.advance(1500)
    await ui.click('[aria-label=打开直播表情]'); await ui.click('.emoticon-picker:not([hidden]) .emoticon-grid [aria-label=房间表情]')
    await ui.wait(`document.querySelector('${feedback}.warn')?.textContent==="本次表情被屏蔽"`)
    send('room:events', [{ roomId: 456, events: [event('late-text', '晚到的文字回显')] }])
    await ui.wait(`document.querySelector('${column} [data-event-id=late-text]')`)
    assert.equal(await ui.evaluate(`document.querySelector('${feedback}').textContent`), '本次表情被屏蔽')
    data.emoteOutcome = {}; await clock.advance(1500)
    await ui.click('[aria-label=打开直播表情]'); await ui.click('.emoticon-picker:not([hidden]) .emoticon-grid [aria-label=房间表情]')
    await ui.wait(`document.querySelector('${feedback}.pending')`)
    data.sendOutcome = new Error('本次发送失败'); await post('失败的文字')
    await ui.wait(`document.querySelector('${feedback}.error')?.textContent==="本次发送失败"`)
    assert.equal(await ui.evaluate(`document.querySelector('${field}').value`), '失败的文字', 'restore a failed send to an untouched draft')
    send('room:events', [{ roomId: 456, events: [event('late-sticker', '房间表情', { emoteId: sticker.id, emoteUrl: image })] }])
    await ui.wait(`document.querySelector('${column} [data-event-id=late-sticker] img.emote')?.complete`)
    // A sticker row is as tall as the sticker; its time sits at the row's bottom right, as on a text row's last line.
    assert.deepEqual(await ui.evaluate(`(()=>{const row=document.querySelector('${column} [data-event-id=late-sticker]'),img=row.querySelector('img.emote').getBoundingClientRect(),time=row.querySelector('.ev-time').getBoundingClientRect();return {tall:img.height>40,bottom:Math.abs(time.bottom-img.bottom)<=8,right:time.left>img.right}})()`),
      { tall: true, bottom: true, right: true }, 'the sticker row\'s time is at its bottom right')
    if (process.env.KALEIDO_UI_SHOTS) {
      const bubble = { color: '#3d7eff' }
      send('room:events', [{ roomId: 456, events: [
        event('shot-short', '好', { uid: 31, uname: '短句', bubble }), event('shot-mid', '这一句不长也不短', { uid: 32, uname: '中句', bubble }),
        event('shot-long', '这一句很长，长到在这个宽度下要换一行才能放下，看看时间落在哪里', { uid: 33, uname: '长句', bubble }),
        event('shot-plain', '没有气泡的一句', { uid: 34, uname: '普通' })] }])
      await ui.wait(`document.querySelector('${column} [data-event-id=shot-plain]')`)
      const shot = require('../support/shots.cjs')
      const theme = await ui.evaluate('document.documentElement.getAttribute("data-theme")')
      const point = async id => win.webContents.sendInputEvent({ type: 'mouseMove', ...await ui.evaluate(`(()=>{const r=document.querySelector('${column} [data-event-id=${id}] .text').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`) })
      for (const mode of ['light', 'dark']) {
        await ui.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(mode)}`)
        await win.webContents.sendInputEvent({ type: 'mouseMove', x: 900, y: 600 }); await shot(ui, `chat-rows-${mode}`)
        await point('shot-long'); await shot(ui, `chat-rows-${mode}-hover-long`)
        await point('shot-short'); await shot(ui, `chat-rows-${mode}-hover-short`)
      }
      await win.webContents.sendInputEvent({ type: 'mouseMove', x: 900, y: 600 })
      await ui.evaluate(`(()=>{const t=${JSON.stringify(theme)};t===null?document.documentElement.removeAttribute("data-theme"):document.documentElement.setAttribute("data-theme",t)})()`)
      await ui.wait('!document.querySelector(".event-list .message-actions button")')
    }
    assert.equal(await ui.evaluate(`document.querySelector('${feedback}').textContent`), '本次发送失败')
    await clock.advance(3000); assert.equal(await ui.evaluate(`!!document.querySelector('${feedback}.error')`), true)
    await clock.advance(5000); await ui.wait(`!document.querySelector('${feedback}')`)

    // Submitted with no answer (it may have gone out): the text stays out of the field while its echo may still come,
    // and the room's interval runs as it does in the main process. An echo settles it; without one the text goes back.
    data.sendOutcome = { unconfirmed: true }; await post('未确认的文字')
    await ui.wait(`document.querySelector('${feedback}.pending')?.textContent==="未收到回执，核对回显中…"`)
    assert.equal(await ui.evaluate(`document.querySelector('${field}').value`), '')
    assert.equal(await ui.evaluate(`document.querySelector('${column} [aria-label=发送弹幕]').classList.contains('is-cooling')`), true)
    send('room:events', [{ roomId: 456, events: [event('unconfirmed-echo', '未确认的文字')] }])
    await ui.wait(`document.querySelector('${feedback}.ok')?.textContent==="已出现在直播间"`)
    assert.equal(await ui.evaluate(`document.querySelector('${field}').value`), '', 'an echoed text is not offered again')
    await post('没有回显的文字'); await ui.wait(`document.querySelector('${feedback}.pending')`)
    assert.equal(await ui.evaluate(`document.querySelector('${field}').value`), '')
    await clock.advance(6000)
    await ui.wait(`document.querySelector('${feedback}.warn')?.textContent==="未收到回执和回显，请核对后再发"`)
    assert.equal(await ui.evaluate(`document.querySelector('${field}').value`), '没有回显的文字', 'with no echo the text goes back to an untouched draft')
    await clock.advance(8000); await ui.wait(`!document.querySelector('${feedback}')`)
    await ui.fill(field, '', 'HTMLTextAreaElement')
    // A lost reply comes back only after the request's own timeout, longer than the echo wait: an echo that arrived
    // meanwhile still counts, and the text is not offered again.
    let releaseLost
    data.sendOutcome = new Promise(resolve => { releaseLost = resolve })
    await post('回执很慢的文字')
    await until(() => data.sentDanmaku.at(-1) === '回执很慢的文字', 'slow send submitted')
    await clock.advance(7000)
    send('room:events', [{ roomId: 456, events: [event('slow-unconfirmed-echo', '回执很慢的文字')] }])
    await ui.wait(`document.querySelector('${column} [data-event-id=slow-unconfirmed-echo]')`)
    releaseLost({ unconfirmed: true })
    await ui.wait(`document.querySelector('${feedback}.ok')?.textContent==="已出现在直播间"`)
    assert.equal(await ui.evaluate(`document.querySelector('${field}').value`), '', 'an echo before the late answer is not missed')
    await clock.advance(2400); await ui.wait(`!document.querySelector('${feedback}')`)

    // Native typing appends to the field; replacing its whole value can hide a stale prefix.
    let releaseTyping
    data.sendOutcome = new Promise(resolve => { releaseTyping = resolve })
    const beforeTyping = data.sentDanmaku.length
    await post('刚发出的消息')
    await until(() => data.sentDanmaku.length === beforeTyping + 1, 'send held while typing')
    await ui.evaluate(`(() => {
      const field = document.querySelector('${field}')
      field.focus()
      field.setSelectionRange(field.value.length, field.value.length)
    })()`)
    await win.webContents.insertText('下一条')
    await ui.wait(`document.querySelector('${field}').value.endsWith("下一条")`)
    releaseTyping({ warning: '原消息回执' })
    await ui.wait(`document.querySelector('${feedback}.warn')?.textContent === "原消息回执"`)
    assert.equal(await ui.evaluate(`document.querySelector('${field}').value`), '下一条')
    assert.equal(data.sentDanmaku.at(-1), '刚发出的消息')

    // A slow response must preserve any draft edited since submission.
    for (const [draft, failure] of [['下一条草稿', false], ['等待回执', false], ['失败后保留', true], ['', true]]) {
      let release, reject
      data.sendOutcome = new Promise((resolve, fail) => { release = resolve; reject = fail })
      const count = data.sentDanmaku.length
      await post('等待回执')
      await until(() => data.sentDanmaku.length === count + 1, 'one pending send')
      await ui.fill(field, '正在编辑', 'HTMLTextAreaElement')
      await ui.fill(field, draft, 'HTMLTextAreaElement')
      if (failure) reject(Error('延迟发送失败'))
      else release({ warning: '延迟回执' })
      await ui.wait(`document.querySelector('${feedback}.${failure ? 'error' : 'warn'}')`)
      assert.equal(await ui.evaluate(`document.querySelector('${field}').value`), draft)
      assert.equal(data.sentDanmaku.at(-1), '等待回执')
    }

    let releaseComposition
    data.sendOutcome = new Promise(resolve => { releaseComposition = resolve })
    const sent = data.sentDanmaku.length
    await post('组合输入前的发送')
    await until(() => data.sentDanmaku.length === sent + 1, 'send before composition')
    const emulation = win.webContents.debugger
    emulation.attach()
    try {
      await emulation.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
      await ui.evaluate(`document.querySelector('${field}').focus(); void 0`)
      await emulation.sendCommand('Input.imeSetComposition', { text: 'zhongwen', selectionStart: 0, selectionEnd: 0 })
      await ui.wait(`document.querySelector('${field}').value === "zhongwen"`)
      await press('ArrowUp')
      releaseComposition({ warning: '组合期间收到回执' })
      await ui.wait(`document.querySelector('${feedback}.warn')?.textContent === "组合期间收到回执"`)
      await clock.advance(1500)
      await press('Enter')
      assert.equal(await ui.evaluate(`document.querySelector('${field}').value`), 'zhongwen', 'candidate navigation leaves the composition intact')
      await emulation.sendCommand('Input.insertText', { text: '中文' })
      await ui.wait(`document.querySelector('${field}').value === "中文"`)
      assert.equal(data.sentDanmaku.length, sent + 1)
    } finally { emulation.detach() }

    // Exiting sent history, including folding its composer, never submits the selection.
    await ui.evaluate(`(async()=>{const h=await import('/src/sentHistory.ts');for(let i=0;i<130;i++)h.rememberSent(123,456,'历史弹幕 '+i)})()`)
    const before = data.sentDanmaku.length
    for (const exit of ['Escape', 'Enter', 'click', 'fold']) {
      await ui.fill(field, '保留草稿', 'HTMLTextAreaElement')
      await ui.evaluate(`document.querySelector('${field}').focus();document.querySelector('${field}').setSelectionRange(0,0);void 0`)
      for (const value of ['历史弹幕 129', '历史弹幕 128', '历史弹幕 127']) {
        await press('ArrowUp')
        await ui.wait(`document.querySelector('${field}').value===${JSON.stringify(value)}`).catch(async error => {
          throw new Error(`Recall via ${exit}: expected ${value}, got ${await ui.evaluate(`document.querySelector('${field}').value`)}`, { cause: error })
        })
        await ui.frames()
      }
      await ui.wait('document.querySelector(".sent-history-picker:popover-open")')
      assert.equal(await ui.evaluate('document.querySelectorAll(".sent-history-picker [role=option]").length'), 120)
      if (exit === 'click') await ui.click('.sent-history-picker [role=option]')
      else if (exit === 'fold') await ui.click(`${column} .composer-toggle`)
      else await press(exit)
      await ui.wait('!document.querySelector(".sent-history-picker")')
      if (exit === 'Escape' || exit === 'fold') assert.equal(await ui.evaluate(`document.querySelector('${field}').value`), '保留草稿')
      if (exit === 'fold') { await ui.click(`${column} .composer-toggle`); await ui.settled(`${column} .composer`) }
    }
    assert.equal(data.sentDanmaku.length, before)
    // 常用语: a sent line is kept from the list, shows above it, fills the field in one click, survives a reload, and
    // is offered where nothing was sent yet. The button opens the same list.
    await ui.fill(field, '', 'HTMLTextAreaElement')
    await ui.click(` .sent-history-toggle`); await ui.wait('document.querySelector(".sent-history-picker:popover-open")')
    assert.equal(await ui.evaluate('document.querySelectorAll(".quick-phrase").length'), 0)
    // The button sits in the row above the field (独轮车 / 预约), not in the field, and the list opens above that row:
    // the button that closes it stays in view.
    assert.deepEqual(await ui.evaluate(`(()=>{const button=document.querySelector('.sent-history-toggle'),row=button.closest('.auto-send-toolbar'),list=document.querySelector('.sent-history-picker').getBoundingClientRect()
      return{inRow:Boolean(row),inField:Boolean(button.closest('.danmaku-input, form')),clear:list.bottom<=row.getBoundingClientRect().top,label:button.textContent.trim()}})()`),
      { inRow: true, inField: false, clear: true, label: '常用语' })
    await ui.click('.sent-history-picker li:last-child .quick-phrase-pin')
    await ui.wait('document.querySelector(".quick-phrase-text")?.textContent==="历史弹幕 129" && document.querySelector(".sent-history-picker li:last-child .quick-phrase-pin").getAttribute("aria-pressed")==="true"')
    assert.equal(await ui.evaluate('localStorage.getItem("quickPhrases.v1")'), JSON.stringify(['历史弹幕 129']))
    if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'quick-phrases')
    await ui.click('.quick-phrase-text'); await ui.wait('!document.querySelector(".sent-history-picker")')
    assert.equal(await ui.evaluate(`document.querySelector('${field}').value`), '历史弹幕 129')
    assert.equal(data.sentDanmaku.length, before, 'choosing a phrase fills the field and sends nothing')
    await ui.fill(field, '', 'HTMLTextAreaElement')

    // +1 uses its own feedback and also rejects a late older echo.
    data.sendOutcome = {}
    send('room:events', [{ roomId: 456, events: [event('repeat', '重复内容', { uid: 9, uname: '别人' })] }])
    // A row's copy and +1 buttons exist only while the pointer or the keyboard is on it; its text must not move for
    // them, so they float over the line's end, and the other rows hold nothing.
    await ui.wait('document.querySelector("[data-event-id=repeat] .message-actions")')
    // The plate under the buttons: its width, and how far it reaches past the buttons drawn on it.
    const plate = id => ui.evaluate(`(()=>{const host=document.querySelector("[data-event-id=${id}] .message-actions"),h=host.getBoundingClientRect(),b=[...host.querySelectorAll("button")].map(x=>x.getBoundingClientRect());return {width:Math.round(h.width),spare:b.length?Math.round(b[0].left-h.left+h.right-b[b.length-1].right):null}})()`)
    // What is painted, read from the picture once the row and its plate have stopped changing: a pixel of the plate,
    // in the middle just under its top edge (above the copy icon, or between the two buttons), and a pixel of the
    // row's own fill, in the padding `inset` px under its top edge, clear of the text.
    const painted = async (id, inset = 2) => {
      const row = `document.querySelector("[data-event-id=${id}]")`
      await ui.frames(); await ui.wait(`${row}.getAnimations({subtree:true}).length === 0 && getComputedStyle(${row}.querySelector(".message-actions")).opacity === "1"`)
      const at = await ui.evaluate(`(()=>{const r=${row}.getBoundingClientRect(),p=${row}.querySelector(".message-actions").getBoundingClientRect();return {plate:{x:Math.round(p.left+p.width/2),y:Math.round(p.top+1)},row:{x:Math.round(r.left+r.width/2),y:Math.round(r.top+${inset})}}})()`)
      const read = async point => [...(await ui.capture({ ...point, width: 1, height: 1 })).toBitmap()].slice(0, 3)
      return { plate: await read(at.plate), row: await read(at.row) }
    }
    // The same colour: within one level of 255 a channel. The plate lays the row's fill over the column's surface in one
    // paint and the page does it in two, and the rasteriser does not round both the same way every time.
    const sameColour = (a, b) => a.every((value, channel) => Math.abs(value - b[channel]) <= 1)
    const shot = async name => { if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, name) }
    const repeatLine = () => ui.evaluate('(()=>{const row=document.querySelector("[data-event-id=repeat]"),r=row.getBoundingClientRect(),t=row.querySelector(".text").getBoundingClientRect(),time=row.querySelector(".ev-time").getBoundingClientRect();return {text:[t.x-r.x,t.y-r.y,t.width,t.height,r.height].map(Math.round),sameLine:Math.abs(time.y+time.height/2-(t.y+t.height/2))<4}})()')
    const lineBefore = await repeatLine()
    assert.equal(lineBefore.sameLine, true, 'a short message keeps its time on its own line')
    assert.equal(await ui.evaluate('document.querySelectorAll(".event-list .message-actions button").length'), 0, 'no row carries buttons until one is pointed at')
    // The real pointer, not a made-up event: moved over the row's text, the buttons come and can be seen and clicked.
    await ui.settled('.room-slot')
    const onRow = await ui.evaluate('(()=>{const r=document.querySelector("[data-event-id=repeat] .text").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()')
    win.webContents.sendInputEvent({ type: 'mouseMove', ...onRow })
    await ui.wait('document.querySelector("[data-event-id=repeat] [aria-label=复制弹幕]")')
    assert.deepEqual(await repeatLine(), lineBefore, 'the text does not move for the buttons')
    const bothPlate = await plate('repeat')
    assert.equal(bothPlate.spare, 0, 'the plate ends where its buttons do')
    assert.equal(await ui.evaluate('document.querySelectorAll(".event-list [aria-label=复制弹幕]").length'), 1, 'one row at a time has the buttons')
    await ui.wait('getComputedStyle(document.querySelector("[data-event-id=repeat] .message-actions")).opacity === "1"')
    // The plate has no colour of its own: it is the colour of the row it is on. Here a plain row pointed at.
    const plainRow = await painted('repeat')
    assert.ok(sameColour(plainRow.plate, plainRow.row), `the plate of a row pointed at is the colour of that row: ${JSON.stringify(plainRow)}`)
    await shot('plate-plain-row')
    // A row in a bubble picture: its middle is the picture's centre pixel stretched over it, and so is the plate. The
    // picture here is red with a teal middle; the slices and widths are what ChatItem works out for a 40 x 20 one.
    const art = await ui.evaluate(`(()=>{const c=document.createElement('canvas');c.width=40;c.height=20;const x=c.getContext('2d');x.fillStyle='#c03030';x.fillRect(0,0,40,20);x.fillStyle='#208a8a';x.fillRect(8,4,24,12);return c.toDataURL()})()`)
    const picture = { image: `url("${art}")`, slice: '10 20 9 19 fill', width: '4px 8px', background: 'transparent' }
    await ui.evaluate(`(()=>{const row=document.querySelector("[data-event-id=repeat]"),p=${JSON.stringify(picture)};row.classList.add('has-bubble');for(const mode of ['dark','light'])for(const key in p)row.style.setProperty('--bubble-'+mode+'-'+key,p[key])})()`)
    await ui.wait('getComputedStyle(document.querySelector("[data-event-id=repeat]")).borderImageSource.startsWith("url(")')
    const pictureRow = await painted('repeat', 6)
    assert.equal(await ui.evaluate('getComputedStyle(document.querySelector("[data-event-id=repeat] .message-actions")).borderRadius'), '8px')
    // Reuse the live pair of buttons at widths on both sides of the sticker's wrap point.
    assert.deepEqual(await ui.evaluate(`(()=>{
      const source=document.querySelector('[data-event-id=repeat]'),lab=document.createElement('div'),errors=[]
      lab.style.cssText='position:fixed;left:-1000px;top:0';document.body.append(lab)
      const list=document.createElement('ul');list.className='event-list';lab.append(list)
      const row=source.cloneNode(true);row.removeAttribute('data-event-id');row.classList.add('is-sticker');list.append(row)
      const img=document.createElement('span');img.style.cssText='width:56px;height:56px;flex:none'
      const end=row.querySelector('.message-end'),host=end.querySelector('.message-actions'),buttons=[...host.childNodes]
      row.querySelector('.ev-line').replaceChildren(img,end)
      try {
        for(const hidden of [true,false])for(const width of [128,156,184,212,260]){
          lab.classList.toggle('hide-message-time',hidden);lab.style.width=width+'px'
          host.replaceChildren()
          const height=row.offsetHeight,before=img.getBoundingClientRect()
          host.append(...buttons)
          const p=host.getBoundingClientRect(),r=img.getBoundingClientRect()
          if(row.offsetHeight!==height||before.top!==r.top||before.left!==r.left||p.width<48||
             (p.top<r.bottom&&p.left<r.right+4)||p.right>row.getBoundingClientRect().right)errors.push({width,hidden})
        }
      } finally { lab.remove() }
      return errors
    })()`), [], 'sticker and actions stay clear without reflow on hover, with or without the time')
    assert.ok(!sameColour(pictureRow.row, plainRow.row), 'the bubble picture is painted in the row')
    assert.ok(sameColour(pictureRow.plate, pictureRow.row), `the plate of a row in a bubble picture is the picture's middle colour: ${JSON.stringify(pictureRow)}`)
    await shot('plate-bubble-picture')
    await ui.evaluate(`(()=>{const row=document.querySelector("[data-event-id=repeat]");row.classList.remove('has-bubble');for(const mode of ['dark','light'])for(const key of ['image','slice','width','background'])row.style.removeProperty('--bubble-'+mode+'-'+key)})()`)
    assert.equal(await ui.evaluate('(()=>{const b=document.querySelector("[data-event-id=repeat] [aria-label=复制弹幕]"),r=b.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest("button")===b})()'), true, 'the copy button is what the pointer meets where it is drawn')
    // Measure the real, expanded status, including a failed copy followed by a retry.
    // Both labels used to make the buttons taller than their row (one line per character).
    const copySelector = '[data-event-id=repeat] [aria-label=复制弹幕]'
    const copyLayout = () => ui.evaluate(`(()=>{
      const row=document.querySelector('[data-event-id=repeat]'),status=row.querySelector('.copy-result')
      const range=document.createRange();range.selectNodeContents(status)
      const box=selector=>row.querySelector(selector).getBoundingClientRect()
      const r=row.getBoundingClientRect(),bar=box('.message-actions'),plus=box('[aria-label^=加一]'),time=box('.ev-time')
      return {lines:range.getClientRects().length,inside:bar.top>=r.top&&bar.bottom<=r.bottom&&bar.left>=r.left&&bar.right<=r.right,
        height:bar.height,plus:plus.left,time:time.left}
    })()`)
    const idle = await copyLayout()
    for (const result of ['复制失败', '已复制']) {
      data.copyError = result === '复制失败'
      await ui.pointerClick(copySelector)
      await ui.wait(`document.querySelector('[data-event-id=repeat] .copy-result')?.textContent==='${result}'`)
      await ui.frames()
      assert.deepEqual(await copyLayout(), { ...idle, lines: 1, inside: true }, result + ' stays on one line without displacing +1 or the time')
      assert.deepEqual(await repeatLine(), lineBefore, 'copy feedback leaves the message in place')
    }
    assert.equal(data.copied, '重复内容')
    await clock.advance(1500)
    await ui.wait('document.querySelector("[data-event-id=repeat] .copy-result")?.textContent===""')
    assert.deepEqual(await plate('repeat'), bothPlate, 'copy feedback releases the extra width')
    const pointAt = async selector => {
      const at = await ui.evaluate(`(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`)
      win.webContents.sendInputEvent({ type: 'mouseMove', ...at })
    }
    const plus = '[data-event-id=repeat] [aria-label=加一发送相同弹幕]'
    await ui.pointerClick(plus)
    await ui.wait(`document.querySelector('${feedback}.send-status.pending')?.textContent.includes('等待回显')`)
    await ui.wait(`document.querySelector('${plus}[data-repeat-state=pending] .spin')`)
    assert.deepEqual(await plate('repeat'), bothPlate, 'waiting for a +1 echo keeps the toolbar compact')
    assert.deepEqual(await repeatLine(), lineBefore, '+1 feedback leaves the message and time in place')
    data.sendOutcome = { warning: '本次加一被屏蔽' }
    // Inside the room's interval a +1 waits for it (the list greys +1 meanwhile) instead of being refused.
    const repeatsBefore = data.sentDanmaku.length
    await ui.click(plus)
    await ui.wait(`document.querySelector('${column} .event-list[data-repeating]')`); await ui.frames()
    await ui.wait(`document.querySelector('${plus}[aria-disabled=true][aria-description="等待发送 +1…"] .spin')`)
    assert.equal(data.sentDanmaku.length, repeatsBefore, 'a +1 inside the interval is not sent yet')
    assert.equal(await ui.evaluate(`!!document.querySelector('${feedback}.error')`), false)
    // Meanwhile the room takes no other +1, and every way to one says so. The right-click menu's item is off, and the
    // row's button, dimmed by the list, is still reached by the keyboard: it is marked
    // unavailable and says why. (Both looked ready, and the +1 they sent was dropped without a word.)
    send('room:events', [{ roomId: 456, events: [event('repeat-b', '另一句', { uid: 10, uname: '另一位' })] }])
    await ui.wait('document.querySelector("[data-event-id=repeat-b]")')
    const menuRepeat = async () => {
      await ui.evaluate('document.querySelector("[data-event-id=repeat-b]").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:200,clientY:200}));void 0')
      await ui.wait('document.querySelector(".message-menu:popover-open")')
      const disabled = await ui.evaluate('[...document.querySelectorAll(".message-menu button")].find(b=>b.textContent==="+1 发送一次").disabled')
      await ui.evaluate('document.querySelector(".message-menu").hidePopover();void 0'); await ui.wait('!document.querySelector(".message-menu")')
      return disabled
    }
    assert.equal(await menuRepeat(), true, 'the menu\'s +1 is off while another +1 waits')
    await ui.settled('.room-slot')
    await pointAt('[data-event-id=repeat-b] .text')
    const rowRepeat = '[data-event-id=repeat-b] [aria-label=加一发送相同弹幕]'
    await ui.wait(`document.querySelector('${rowRepeat}')`)
    assert.equal(await ui.evaluate(`document.querySelector('${rowRepeat}').textContent`), '+1', 'the spinner stays with the requested row')
    const repeatState = selector => ui.evaluate(`(()=>{const b=document.querySelector('${selector}');return [b.getAttribute('aria-disabled'),b.getAttribute('title')||b.dataset.tipTitle]})()`)
    assert.deepEqual(await repeatState(rowRepeat), ['true', '上一条 +1 未完成'], 'the row\'s +1 is marked unavailable and says why')
    // The pointer is told too: the dimmed button takes it and its tooltip says why. (It let the pointer through to the
    // text below, so only the keyboard heard the reason.)
    {
      const at = await ui.evaluate(`(()=>{const r=document.querySelector('${rowRepeat}').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`)
      assert.equal(await ui.evaluate(`document.elementFromPoint(${at.x},${at.y})?.closest('button')===document.querySelector('${rowRepeat}')`), true, 'the dimmed +1 is under the pointer')
      win.webContents.sendInputEvent({ type: 'mouseMove', ...at })
      await ui.wait('document.querySelector(".app-tooltip:popover-open")?.textContent==="上一条 +1 未完成"')
      await pointAt('[data-event-id=repeat-b] .text')
      await ui.wait('!document.querySelector(".app-tooltip:popover-open")')
    }
    // As Enter on it would: nothing is queued behind the one waiting.
    await ui.evaluate(`document.querySelector('${rowRepeat}').click();void 0`)
    await clock.advance(1500)
    await ui.wait(`document.querySelector('${feedback}.warn')`)
    assert.equal(data.sentDanmaku.length, repeatsBefore + 1)
    // Once it is done, +1 is offered again in both places.
    await ui.wait(`!document.querySelector('${column} .event-list[data-repeating]')`)
    // A warning takes a line above the composer. With a full list (including the
    // design previews) the row has moved away from the pointer. Visit it again.
    await ui.settled('.room-slot')
    await pointAt('[data-event-id=repeat-b] .text')
    await ui.wait(`document.querySelector('${rowRepeat}')?.getAttribute("aria-disabled")===null`)
    assert.deepEqual(await repeatState(rowRepeat), [null, '发送一次相同弹幕'])
    assert.equal(await menuRepeat(), false, 'the menu\'s +1 is on again')
    assert.equal(data.sentDanmaku.length, repeatsBefore + 1, 'the press while it waited sent nothing')
    send('room:events', [{ roomId: 456, events: [event('late-repeat', '重复内容')] }])
    await ui.wait('document.querySelector("[data-event-id=late-repeat]")')
    assert.equal(await ui.evaluate(`document.querySelector('${feedback}').textContent`), '本次加一被屏蔽')
    await ui.settled('.room-slot')
    await pointAt('[data-event-id=repeat] .text')
    await ui.wait(`document.querySelector('${plus}[data-repeat-state=warn][aria-description="本次加一被屏蔽"] svg')`)
    await clock.advance(8000); await ui.wait(`!document.querySelector('${feedback}')`)
    await ui.settled('.room-slot')
    await pointAt('[data-event-id=repeat] .text')
    await ui.wait(`document.querySelector('${plus}')?.textContent==='+1'`)
    data.sendOutcome = new Error('加一发送失败')
    await ui.pointerClick(plus)
    await ui.wait(`document.querySelector('${feedback}.error')?.textContent.includes('加一发送失败')`)
    await ui.settled('.room-slot')
    await pointAt('[data-event-id=repeat] .text')
    await ui.wait(`document.querySelector('${plus}[data-repeat-state=error] svg')`)
    assert.deepEqual(await plate('repeat'), bothPlate, 'the error icon also fits the button')
    await clock.advance(8000)
    data.sendOutcome = {}
    // The account's own danmaku: copy, but no +1, as in its right-click menu, and no empty place left for it.
    send('room:events', [{ roomId: 456, events: [event('own-row', '自己说的')] }])
    await ui.wait('document.querySelector("[data-event-id=own-row] .message-actions")')
    // The real pointer again: a made-up pointerover lasts only until the next real one, and the colours below are read frames later.
    await ui.settled('.room-slot')
    await pointAt('[data-event-id=own-row] .text')
    await ui.wait('document.querySelector("[data-event-id=own-row] [aria-label=复制弹幕]")')
    assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=own-row] [aria-label=加一发送相同弹幕]")'), false, 'no +1 on the account\'s own danmaku')
    const ownPlate = await plate('own-row')
    assert.equal(ownPlate.spare, 0, 'the plate of an own danmaku is no wider than its copy button')
    assert.ok(ownPlate.width < bothPlate.width, 'and narrower than a plate with +1')
    // Whatever colour the row is, the plate is that colour and the buttons are the colour of the row's text: the
    // account's own row as it comes, then under a pale bubble colour of the user's own choosing, then under a dark one.
    // (A pale bubble once made the buttons dark on a dark plate; 1.3.5 then kept the plate dark on every bubble.)
    // `painted` reads once the colours have stopped moving: the list may have scrolled the button under the pointer and
    // away again, and a reading halfway through that transition is no colour of the palette.
    const copyButton = 'document.querySelector("[data-event-id=own-row] [aria-label=复制弹幕]")'
    // The red, green and blue of a computed colour: `rgb()` for a plain one, `color(srgb …)` for a color-mix().
    const channels = value => { const srgb = /^color\(srgb ([^)]+)\)$/.exec(value), parts = (srgb ?? /^rgba?\(([^)]+)\)$/.exec(value))[1].split(/[\s,/]+/).filter(Boolean).map(Number); return parts.slice(0, 3).map(part => Math.round(srgb ? part * 255 : part)) }
    const likeItsRow = async label => {
      const seen = await painted('own-row')
      assert.ok(sameColour(seen.plate, seen.row), `${label}: the plate is the colour of its row: ${JSON.stringify(seen)}`)
      const colours = await ui.evaluate(`({button:getComputedStyle(${copyButton}).color,text:getComputedStyle(document.querySelector("[data-event-id=own-row] .text")).color})`)
      assert.deepEqual(channels(colours.button), channels(colours.text), `${label}: the copy button is drawn in the row's text colour`)
      return seen.row
    }
    const ownFill = await likeItsRow('the account\'s own danmaku')
    await shot('plate-own-row')
    for (const [name, fill, text, computed] of [['pale', '#b5e61d', '#17181c', 'rgb(23, 24, 28)'], ['dark', '#1c2030', '#f4f5f7', 'rgb(244, 245, 247)']]) {
      await ui.evaluate(`(()=>{const c=document.querySelector('${column} .room-column');c.setAttribute('data-custom-self-bubble','');c.style.setProperty('--self-bubble-bg','${fill}');c.style.setProperty('--self-bubble-fg','${text}')})()`)
      await ui.wait(`getComputedStyle(document.querySelector("[data-event-id=own-row] .text")).color === "${computed}"`)
      assert.ok(!sameColour(await likeItsRow(`a ${name} bubble colour`), ownFill), `a ${name} bubble colour is painted in the row`)
      await shot(`plate-${name}-bubble`)
    }
    await ui.evaluate(`(()=>{const c=document.querySelector('${column} .room-column');c.removeAttribute('data-custom-self-bubble');c.style.removeProperty('--self-bubble-bg');c.style.removeProperty('--self-bubble-fg')})()`)
    // Without the message time the buttons still sit on the row's last line. (The line's end then had no height, and
    // they hung half a plate above the row, over the row before it.)
    const insideRow = () => ui.evaluate('(()=>{const row=document.querySelector("[data-event-id=own-row]").getBoundingClientRect(),p=document.querySelector("[data-event-id=own-row] .message-actions").getBoundingClientRect();return p.height>0&&p.top>=row.top-0.5&&p.bottom<=row.bottom+0.5})()')
    assert.equal(await insideRow(), true, 'the buttons are inside their row')
    await ui.evaluate(`document.querySelector('${column} .room-column').classList.add('hide-message-time');void 0`); await ui.frames()
    assert.equal(await ui.evaluate('getComputedStyle(document.querySelector("[data-event-id=own-row] .ev-time")).display'), 'none')
    assert.equal(await insideRow(), true, 'with the time hidden the buttons stay inside their row')
    // A last line with under 8 px to spare keeps the line's end on it, so the row is as tall as one without it. The end
    // has no width with the time hidden, and its 8 px margin alone dropped it to a line of its own: the row grew by an
    // empty line. Measured on a copy of the row, out of sight in a copy of the list, with text grown until it fits.
    const spareRow = () => ui.evaluate(`(()=>{const list=document.querySelector('${column} .event-list'),row=list.querySelector('[data-event-id=own-row]')
      const lab=list.cloneNode(false);Object.assign(lab.style,{position:'absolute',left:'0',top:'0',width:list.clientWidth+'px',height:'auto',visibility:'hidden'});list.parentElement.append(lab)
      const copy=row.cloneNode(true);copy.removeAttribute('data-event-id');copy.querySelector('.message-actions').replaceChildren();lab.append(copy)
      const text=copy.querySelector('.text'),end=copy.querySelector('.message-end'),line=copy.querySelector('.ev-line'),mark=document.createElement('span');end.before(mark)
      let spare=-1
      for(let n=0;n<400&&spare<0;n++){text.textContent='自己说的'+'i'.repeat(n);const s=line.getBoundingClientRect().right-mark.getBoundingClientRect().right;if(s>0.5&&s<7.5)spare=s}
      const withEnd=copy.getBoundingClientRect().height;end.remove();const without=copy.getBoundingClientRect().height;lab.remove()
      return {found:spare>0,extra:Math.round((withEnd-without)*10)/10}})()`)
    const wasCompact = await ui.evaluate(`document.querySelector('${column} .room-column').classList.contains('density-compact')`)
    for (const compact of [false, true]) {
      await ui.evaluate(`document.querySelector('${column} .room-column').classList.toggle('density-compact',${compact});void 0`)
      assert.deepEqual(await spareRow(), { found: true, extra: 0 }, `${compact ? 'compact' : 'normal'} density: a full last line takes no extra line for its end`)
    }
    await ui.evaluate(`document.querySelector('${column} .room-column').classList.toggle('density-compact',${wasCompact});void 0`)
    await ui.evaluate(`document.querySelector('${column} .room-column').classList.remove('hide-message-time');void 0`)
    // The 房管 tag on a bubble of the user's colour reads like the bubble's text, whatever the theme: in the theme's gold
    // it was about 1.4:1 on a pale bubble in the dark theme, and the light schemes' dark gold sank into a dark bubble.
    send('room:events', [{ roomId: 456, events: [event('own-admin', '房管自己说的', { isAdmin: true })] }])
    await ui.wait('document.querySelector("[data-event-id=own-admin] .tag-admin")')
    const tagContrast = row => {
      const parse = text => {
        const rgb = text.match(/^rgba?\(([^)]+)\)$/), srgb = text.match(/^color\(srgb ([^)]+)\)$/)
        const parts = (rgb ?? srgb)?.[1].split(/[\s,/]+/).filter(Boolean).map(Number)
        if (!parts) throw Error('unknown colour ' + text)
        return [...parts.slice(0, 3).map(v => srgb ? v * 255 : v), parts[3] ?? 1]
      }
      const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3]))
      const luminance = rgb => rgb.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
      const tag = getComputedStyle(row.querySelector('.tag-admin')), ground = over(parse(tag.backgroundColor), parse(getComputedStyle(row).backgroundColor))
      const [light, dark] = [luminance(ground), luminance(over(parse(tag.color), ground))].sort((a, b) => b - a)
      return (light + 0.05) / (dark + 0.05)
    }
    const themeBefore = await ui.evaluate('document.documentElement.getAttribute("data-theme")')
    for (const [mode, bg, fg] of [['dark', '#ffe0ec', '#17181c'], ['light', '#264a60', '#ffffff']]) {
      await ui.evaluate(`(()=>{document.documentElement.dataset.theme='${mode}';const c=document.querySelector('${column} .room-column');c.setAttribute('data-custom-self-bubble','');c.style.setProperty('--self-bubble-bg','${bg}');c.style.setProperty('--self-bubble-fg','${fg}')})()`)
      await ui.frames(); await ui.settled('[data-event-id=own-admin]')
      const ratio = await ui.evaluate(`(${tagContrast})(document.querySelector('${column} [data-event-id=own-admin]'))`)
      assert.ok(ratio >= 4.5, `${mode} theme, a ${bg} bubble: the 房管 tag reads at ${ratio.toFixed(2)}:1`)
    }
    await ui.evaluate(`(()=>{const t=${JSON.stringify(themeBefore)};t===null?document.documentElement.removeAttribute("data-theme"):document.documentElement.setAttribute("data-theme",t)})()`)
    await ui.evaluate(`(()=>{const c=document.querySelector('${column} .room-column');c.removeAttribute('data-custom-self-bubble');c.style.removeProperty('--self-bubble-bg');c.style.removeProperty('--self-bubble-fg')})()`)
    // Sticker actions take part in layout. Expanding them on copy would push the time to a new line.
    const stickerRow = '[data-event-id=copy-sticker]'
    send('room:events', [{roomId:456,events:[event('copy-sticker','房间表情',{uid:9,uname:'别人',emoteId:sticker.id,emoteUrl:image})]}])
    await ui.wait('document.querySelector("[data-event-id=copy-sticker] img.emote")?.naturalWidth>0')
    await ui.settled(stickerRow)
    await pointAt(stickerRow + ' img.emote')
    const stickerCopy = stickerRow + ' [aria-label=复制弹幕]'
    await ui.wait(`document.querySelector('${stickerCopy}')`)
    const stickerLayout = () => ui.evaluate(`(()=>{const row=document.querySelector('${stickerRow}'),r=row.getBoundingClientRect()
      return ['img.emote','.message-actions','.ev-time'].map(q=>{const b=row.querySelector(q).getBoundingClientRect();return [b.x-r.x,b.y-r.y,b.width,b.height,r.height]})})()`)
    const beforeCopy = await stickerLayout()
    for (const result of ['复制失败', '已复制']) {
      data.copyError = result === '复制失败'
      await ui.pointerClick(stickerCopy)
      await ui.wait(`[...document.querySelectorAll('.toast')].some(t=>t.textContent==='${result}')`)
      assert.deepEqual(await stickerLayout(), beforeCopy, 'copy feedback never changes the sticker row')
      await clock.advance(1500)
    }
    assert.equal(data.copied, '房间表情')
    const stickerPlus = stickerRow + ' [aria-label=加一发送相同弹幕]'
    await ui.pointerClick(stickerPlus)
    await ui.wait(`document.querySelector('${stickerPlus}[data-repeat-state=pending] .spin')`)
    assert.deepEqual(await stickerLayout(), beforeCopy, 'the spinner leaves the sticker and time in place')
    send('room:events', [{ roomId: 456, events: [event('repeat-sticker-echo', '房间表情', { emoteId: sticker.id, emoteUrl: image })] }])
    await ui.wait(`document.querySelector('${feedback}.ok')?.textContent==='+1 已出现在直播间'`)
    await ui.settled('.room-slot')
    await pointAt(stickerRow + ' img.emote')
    await ui.wait(`document.querySelector('${stickerPlus}[data-repeat-state=ok] svg')`)
    assert.deepEqual(await stickerLayout(), beforeCopy, 'the check mark leaves the sticker and time in place')
    await clock.advance(2400)
    await ui.wait(`document.querySelector('${stickerPlus}')?.textContent==='+1'`)
  } finally { await clock.restore() }
  const beforeRetry = data.sentDanmaku.length
  data.readConfig = () => { throw Error('模拟发送配置读取失败') }
  await context.reload()
  await ui.wait(`document.querySelector('${column} .send-feedback [role=alert]')?.textContent.includes("模拟发送配置读取失败")`)
  assert.equal(await ui.evaluate(`document.querySelector('${field}').placeholder`), '发送配置读取失败')
  data.readConfig = undefined
  await ui.button(`${column} .danmaku-input`, '重试读取')
  await ui.wait(`!document.querySelector('${field}').disabled`)
  assert.equal(data.sentDanmaku.length, beforeRetry)
  // 高亮提醒: off until switched on; then a message that names the account, in a room that is not being looked at
  // (this window never has the focus), raises one notice that opens the room. The same room is quiet for half a minute.
  const named = (id, text) => ({ kind: 'danmaku', roomId: 456, id, ts: Date.now(), uid: 99, uname: '路人', guardLevel: 0, isAdmin: false, text })
  send('room:events', [{ roomId: 456, events: [named('alert-off', '测试账号 在吗')] }])
  await ui.wait('document.querySelector(\'[data-event-id="alert-off"]\')'); await ui.frames()
  assert.equal(await ui.evaluate('[...document.querySelectorAll(".toast")].some(el=>el.textContent.includes("在吗"))'), false, 'no notice while the switch is off')
  await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=filters]')
  assert.equal(await ui.evaluate('document.querySelector("[aria-label=高亮的弹幕不在眼前时提醒]").checked'), false)
  await ui.click('[aria-label=高亮的弹幕不在眼前时提醒]'); await ui.button('.settings-modal', '保存')
  await ui.wait('!document.querySelector(".settings-modal")')
  send('room:events', [{ roomId: 456, events: [named('alert-own', '我自己提到 测试账号'), named('alert-1', '测试账号 来一下')].map((item, i) => i ? item : { ...item, uid: 123 }) }])
  await ui.wait('[...document.querySelectorAll(".toast")].some(el=>el.textContent.includes("测试主播 · 路人：测试账号 来一下"))')
  send('room:events', [{ roomId: 456, events: [named('alert-2', '测试账号 第二次')] }])
  await ui.wait('document.querySelector(\'[data-event-id="alert-2"]\')'); await ui.frames()
  assert.equal(await ui.evaluate('[...document.querySelectorAll(".toast")].filter(el=>el.textContent.includes("测试账号")).length'), 1, 'one notice a room in half a minute')
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'highlight-alert')
  await ui.evaluate('[...document.querySelectorAll(".toast")].find(el=>el.textContent.includes("来一下")).querySelector(".toast-action").click()')
  await ui.wait('![...document.querySelectorAll(".toast:not(.is-leaving)")].some(el=>el.textContent.includes("来一下"))')

  // One combo crosses two 25-row chunk boundaries. Slide the 200-event window past both ends.
  let delivered = 0
  const rows = Array.from({ length: 600 }, (_, i) => {
    const base = { ...named('combo-' + i, 'message ' + i), uid: 123 }
    return i === 9 || i === 61 ? { ...base, kind: 'gift', giftName: '花', giftId: 7, action: '送出', num: 1,
      comboId: 'test-combo', coinType: 'gold', totalCoin: 1000 } : base
  })
  for (const offset of [0, 25, 100, 200, 400]) {
    const end = offset + 200
    send('room:events', [{ roomId: 456, events: rows.slice(delivered, end) }])
    delivered = end
    const selector = column + ' .event-list [data-event-id^="combo-"]'
    const expected = rows.slice(offset, end).map(e => e.id)
    if (!offset) { expected.splice(61, 1, 'combo-9'); expected.splice(9, 1) }
    await ui.wait(`document.querySelector('${column} .event-list [data-event-id="combo-${end - 1}"]') && document.querySelectorAll('${selector}').length>=${expected.length}`)
    await ui.frames()
    assert.deepEqual(await ui.evaluate(`[...document.querySelectorAll('${selector}')].map(e => e.dataset.eventId)`), expected)
  }
}
