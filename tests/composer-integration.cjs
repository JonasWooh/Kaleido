const assert = require('node:assert/strict')

module.exports = async ({ ui, win, join, reload }) => {
  const column = '.room-slot[data-room-id="456"]', composer = `${column} .composer`, toggle = `${column} .composer-toggle`, field = `${column} textarea`
  const bounds = win.getBounds()
  await ui.wait(`document.querySelector('${toggle}').getAttribute('aria-expanded')==='true'`)
  const alignment = await ui.evaluate(`(()=>{const root=document.querySelector('${composer}'),grip=root.querySelector('.composer-toggle').getBoundingClientRect(),buttons=[root.querySelector('.auto-send-trigger'),root.querySelector('.reserve-danmaku-trigger')];return{sameRow:buttons.every(b=>{const r=b.getBoundingClientRect();return Math.abs(r.top+r.height/2-grip.top-grip.height/2)<1}),extraHeight:root.getBoundingClientRect().height-root.querySelector('.composer-body').getBoundingClientRect().height}})()`)
  assert.equal(alignment.sameRow, true, 'grip shares the automation and reservation row')
  assert(alignment.extraHeight <= 1, 'expanded grip does not add a separate row')
  await ui.fill(field, '折叠后保留这段草稿', 'HTMLTextAreaElement')
  const before = await ui.evaluate(`(()=>{window.foldField=document.querySelector('${field}');window.foldColumn=document.querySelector('${column}');foldField.focus();foldField.setSelectionRange(2,5);return document.querySelector('${column} .event-list').clientHeight})()`)
  await ui.pointerClick(toggle)
  await ui.wait(`document.querySelector('${composer} .composer-reveal').getBoundingClientRect().height<1`)
  assert.equal(await ui.evaluate(`document.querySelector('${composer} .composer-reveal').inert`), true)
  assert.equal(await ui.evaluate(`document.querySelector('${column} .event-list').clientHeight>${before}+80`), true, 'chat gains the space released by the composer')
  assert.equal(await ui.evaluate(`document.querySelector('${field}')===window.foldField && document.querySelector('${column}')===window.foldColumn`), true)
  assert.equal(await ui.evaluate(`document.querySelector('${composer} .composer-summary').textContent`), '草稿已保留')
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' })
  await ui.frames()
  assert.equal(await ui.evaluate(`document.querySelector('${composer} .composer-reveal').contains(document.activeElement)`), false, 'Tab skips collapsed controls')
  await ui.pointerClick(toggle)
  assert.equal(await ui.evaluate(`document.activeElement===document.querySelector('${toggle}')`), true, 'expanding does not steal focus')
  assert.deepEqual(await ui.evaluate(`({text:foldField.value,start:foldField.selectionStart,end:foldField.selectionEnd})`), { text: '折叠后保留这段草稿', start: 2, end: 5 })
  await ui.settled(composer)

  const picker = `${column} .danmaku-input > .emoticon-picker`
  const originalFlex = await ui.evaluate(`document.querySelector('${column}').style.flex`)
  await ui.evaluate(`document.querySelector('${column}').style.flex = '0 0 340px'; void 0`)
  win.setSize(bounds.width, 480)
  await ui.wait('innerHeight <= 500')
  await ui.pointerClick(`${column} [aria-label=打开直播表情]`)
  await ui.wait(`document.querySelector('${picker} .emoticon-grid button:not(:disabled)')`)
  await ui.settled(picker)
  const pickerLayout = await ui.evaluate(`(() => {
    const panel = document.querySelector('${picker}')
    const grip = document.querySelector('${toggle}')
    const hit = element => {
      const r = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
    }
    return {
      aboveGrip: panel.getBoundingClientRect().bottom < grip.getBoundingClientRect().top,
      closeReachable: hit(panel.querySelector('[aria-label=关闭表情面板]')),
      stickerReachable: hit(panel.querySelector('.emoticon-grid button')),
      hintReachable: hit(panel.querySelector('.emoticon-hint')),
    }
  })()`)
  assert.deepEqual(pickerLayout, { aboveGrip: true, closeReachable: true, stickerReachable: true, hintReachable: true }, 'the picker fits above the collapse button in a narrow column at a short window height')
  await ui.pointerClick(toggle)
  await ui.wait(`document.querySelector('${toggle}').getAttribute('aria-expanded')==='false' && document.querySelector('${column} [aria-label=打开直播表情]').getAttribute('aria-expanded')==='false'`)
  await ui.evaluate(`document.querySelector('${column}').style.flex = ${JSON.stringify(originalFlex)}; void 0`)
  win.setBounds(bounds)

  await join(457)
  await ui.wait('document.querySelector(\'.room-slot[data-room-id="457"] .composer-toggle\').getAttribute("aria-expanded")==="true"')
  win.setSize(640, bounds.height)
  await ui.wait('document.querySelectorAll(".room-chip").length===2')
  await ui.click('.room-chip:first-child')
  await ui.wait(`document.activeElement===document.querySelector('${toggle}')`)
  assert.equal(await ui.evaluate(`document.querySelector('${composer}').classList.contains('is-collapsed')`), true, 'room navigation preserves the collapsed state')
  await ui.click('.room-slot[data-room-id="457"] [aria-label=关闭直播间]')
  await ui.wait('!document.querySelector(\'.room-slot[data-room-id="457"]\')')
  win.setBounds(bounds)
  await reload()
  await ui.wait(`document.querySelector('${toggle}')?.getAttribute('aria-expanded')==='false'`)
  await ui.wait(`!document.querySelector('${field}').disabled`)
  const modifiers = process.platform === 'darwin' ? ['alt', 'meta'] : ['alt']
  for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: '1', modifiers })
  await ui.wait(`document.querySelector('${toggle}').getAttribute('aria-expanded')==='true' && document.activeElement===document.querySelector('${field}')`)
  await ui.settled(composer)

  const emulation = win.webContents.debugger
  emulation.attach()
  try {
    await emulation.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    const points = await ui.evaluate(`(() => {
      const input = document.querySelector('${field}').getBoundingClientRect()
      const chat = document.querySelector('${column} .event-list').getBoundingClientRect()
      return {
        field: { x: Math.round(input.left + input.width / 2), y: Math.round(input.top + input.height / 2) },
        blank: { x: Math.round(chat.left + 30), y: Math.round(chat.top + 30) },
      }
    })()`)
    const move = point => win.webContents.sendInputEvent({ type: 'mouseMove', ...point })
    await ui.pointerClick(field)
    move(points.blank)
    await ui.frames()
    move(points.field)
    await ui.wait('document.querySelector(".app-tooltip:popover-open")?.textContent.includes("Shift+Enter")')
    move(points.blank)
    await ui.frames()
    move({ x: points.blank.x + 30, y: points.blank.y + 30 })
    await ui.evaluate('new Promise(resolve => setTimeout(resolve, 400))')
    assert.equal(await ui.evaluate(`document.activeElement === document.querySelector('${field}')`), true, 'keep the composer focused')
    assert.equal(await ui.evaluate('Boolean(document.querySelector(".app-tooltip:popover-open"))'), false, 'leaving a focused field dismisses its mouse tooltip')
    assert.equal(await ui.evaluate(`!document.querySelector('${field}').hasAttribute('aria-describedby')`), true, 'dismissal releases the tooltip association')

    await ui.evaluate(`document.querySelector('${column} [aria-label=打开直播表情]').focus();void 0`)
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' })
    await ui.wait(`document.activeElement === document.querySelector('${field}') && document.querySelector('.app-tooltip:popover-open')?.textContent.includes('Shift+Enter')`)
    move({ x: points.blank.x + 32, y: points.blank.y + 32 })
    await ui.wait('!document.querySelector(".app-tooltip:popover-open")')
  } finally { emulation.detach() }
}
