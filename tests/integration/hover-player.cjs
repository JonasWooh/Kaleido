// The controls drawn over a picture, with the pointer on them, in each colour scheme: the bar under a playing picture
// in a room column, in focus mode and on the monitor wall, and a wall tile's own buttons. They are white on a scrim
// whatever the scheme, so a general hover rule that takes its colours from the scheme turns them dark on dark in the
// light ones (2026-12-12: every icon of the bar did). Needs a picture that plays, hence the player fixture.
const assert = require('node:assert/strict')
const { hoverAudit } = require('../support/hover.cjs')

module.exports = async ({ ui, win, shift }) => {
  // These show while the pointer is over the picture or near the wall's top edge; here they are simply kept shown.
  const audit = hoverAudit(win.webContents, ui, { reveal: '.live-player-bar,.wall-bar,.wall-tile-actions,.wall-tile-tag{opacity:1!important;pointer-events:auto!important;transform:none!important}' })
  const column = '.room-slot[data-room-id="201"]'
  // A minute of the broadcast recorded: 回看 is offered, and 后退 10 秒 is measured with the rest of the bar.
  shift.tell([], [{ roomId: 201, tape: 'hover', growing: true, pieces: [{ from: 0, to: 60_000, end: Date.now() }] }])
  await audit.run(async () => {
    await ui.wait(`document.querySelector('${column} .live-player.phase-playing .live-player-bar .shift-back')`)
    // Cross the actual container boundaries with ten seconds back available. An unselected,
    // long option also counts towards the select's intrinsic size. Neither icon targets nor
    // the selected text may be squeezed to make it fit.
    const player = `${column} .live-player`, controls = player + ' .live-player-bar'
    const resize = async width => {
      await ui.evaluate(`document.querySelector('${player}').style.width='${width}px';void 0`)
      await ui.frames()
    }
    const read = () => ui.evaluate(`(()=>{
      const b=document.querySelector('${controls}'), r=b.getBoundingClientRect()
      const items=[...b.querySelectorAll(':scope > button,:scope > select,.player-volume-trigger')].filter(e=>e.checkVisibility({visibilityProperty:true}))
      const rects=items.map(e=>e.getBoundingClientRect())
      return {choices:items.filter(e=>e.tagName==='SELECT').map(e=>e.getAttribute('aria-label')),
        fits:rects.every((a,i)=>a.width>=27.5 && a.left>=r.left && a.right<=r.right && (!i||a.left>=rects[i-1].right)),
        arrow:matchMedia('(forced-colors: active)').matches || items.filter(e=>e.tagName==='SELECT').every(e=>getComputedStyle(e).paddingRight==='24px' && getComputedStyle(e).backgroundImage!=='none')}
    })()`)
    for (const width of [338,340,341,360,361,380,381,430,431,500]) {
      await resize(width)
      const layout = await read()
      assert.ok(layout.fits && layout.arrow && layout.choices.includes('清晰度'), 'full targets and quality at ' + width + ': ' + JSON.stringify(layout))
      if (width === 341) assert.deepEqual(layout.choices, ['清晰度'])
      if (width === 500) assert.deepEqual(layout.choices, ['延迟模式', '清晰度'])
    }
    await resize(341)
    const quality = controls + ' > select[aria-label="清晰度"]'
    await ui.evaluate(`document.querySelector('${quality}').add(new Option('超高清高帧率高码率测试画质','test'));void 0`)
    await ui.wait(`document.querySelector('${quality}').inert`)
    assert.deepEqual((await read()).choices, [])
    await ui.click(controls + ' .player-more-trigger')
    await ui.wait(`document.querySelectorAll('${controls} .player-more-panel:popover-open .player-more-choice select').length===2`)
    await audit.check('both choices in more', controls + ' .player-more-panel:popover-open')
    assert.ok(await ui.evaluate(`[...document.querySelectorAll('${controls} .player-more-choice')].every(label=>{
      const range=new Range();range.selectNodeContents(label.firstChild)
      return range.getClientRects().length===1 && range.getBoundingClientRect().right+7.5<=label.querySelector('select').getBoundingClientRect().left
    })`), 'single-line labels clear the controls in the menu')
    await ui.click(controls + ' .player-more-trigger')
    await ui.evaluate(`document.querySelector('${quality} option[value=test]').remove();void 0`)
    await ui.wait(`!document.querySelector('${quality}').inert`)
    await ui.evaluate(`document.querySelector('${player}').style.removeProperty('width');void 0`)
    await ui.frames()
    // The column can be shorter than the header, preferred picture and composer
    // together. Keep both ends reachable, including by keyboard, without resizing
    // the saved picture or creating an empty chat scrollbar.
    const original = win.getSize()
    const heightOf = () => ui.evaluate(`document.querySelector('${player} .live-player-stage').clientHeight`)
    const preferred = await heightOf()
    try {
      for (const height of [840, 624, 536, 480]) {
        win.setSize(860, height)
        await ui.frames()
        await ui.settled(column)
        await ui.evaluate(`document.querySelector('${column} .action-sc').focus();void 0`)
        await ui.frames()
        const sample = await ui.evaluate(`(()=>{
          const col=document.querySelector('${column} .room-column'), list=col.querySelector('.event-list')
          const box=list.getBoundingClientRect(), text=list.querySelector('.ev-empty > span').getBoundingClientRect()
          const picture=col.querySelector('.live-player-stage').clientHeight
          const sc=col.querySelector('.action-sc')
          const r=sc.getBoundingClientRect(), target=document.elementFromPoint(r.x+r.width/2, r.y+r.height/2)
          return {picture, fits:list.scrollHeight<=list.clientHeight+1 && text.height>0 && text.top>=box.top && text.bottom<=box.bottom,
            reachable:document.activeElement===sc && sc.contains(target) && r.bottom<=col.getBoundingClientRect().bottom}
        })()`)
        assert.ok(sample.picture >= 96 && sample.fits && sample.reachable, 'short room at ' + height + ': ' + JSON.stringify(sample))
        if (height === 480 && process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'short-column')
        await ui.evaluate(`document.querySelector('${column} .player-toggle').focus();void 0`)
        await ui.frames()
        assert.ok(await ui.evaluate(`(()=>{
          const toggle=document.querySelector('${column} .player-toggle'), rect=toggle.getBoundingClientRect()
          return document.activeElement===toggle && toggle.contains(document.elementFromPoint(rect.x+rect.width/2, rect.y+rect.height/2))
        })()`), 'the header controls are also reachable again')
      }
    } finally {
      win.setSize(...original)
      await ui.frames()
      await ui.settled(column)
    }
    assert.equal(await heightOf(), preferred, 'the preferred height returns with the space')
    await audit.check('picture in a column', `${column} .live-player`)
    if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'hover-player-shift-back')
    // What the bar opens. Both are inside the bar in the page and drawn in the scheme's colours, so the bar's white
    // icons and the picture's brighter accent must not reach them (in the light schemes they did until 2026-12-19).
    for (const [label, trigger, panel] of [['more menu over a picture', '.player-more-trigger', '.player-more-panel'], ['volume panel over a picture', '.player-volume-trigger', '.player-volume-panel']]) {
      await ui.click(`${column} ${trigger}`); await ui.wait(`document.querySelector('${column} ${panel}:popover-open')`)
      await audit.check(label, `${column} ${panel}:popover-open`)
      await ui.evaluate(`document.querySelector('${column} ${panel}:popover-open').hidePopover();void 0`); await ui.wait(`!document.querySelector('${column} ${panel}:popover-open')`)
    }
    // Folded away in the more menu: the diagnostics' own buttons and its line choice are there only once it is opened,
    // so the walk never measured them (2026-12-19: 28 px, between two steps of the scale).
    const more = `${column} .player-more-panel:popover-open`
    await ui.click(`${column} .player-more-trigger`); await ui.wait(`document.querySelector('${more} .player-diagnostics > summary')`)
    await ui.click(`${more} .player-diagnostics > summary`); await ui.wait(`document.querySelector('${more} .player-diagnostics[open] .player-diagnostics-copy')`)
    await audit.check('playback diagnostics over a picture', more)
    await ui.click(`${more} .player-diagnostics > summary`)
    await ui.evaluate(`document.querySelector('${more}').hidePopover();void 0`); await ui.wait(`!document.querySelector('${more}')`)
    // Stopped by hand: what the stage says and its 播放, which are there only while nothing plays.
    await ui.click(`${column} .live-player-bar [aria-label="暂停直播画面"]`); await ui.wait(`document.querySelector('${column} .live-player.phase-paused .live-player-overlay button')`)
    await audit.check('stopped picture in a column', `${column} .live-player`)
    await ui.click(`${column} .live-player-overlay button`); await ui.wait(`document.querySelector('${column} .live-player.phase-playing .live-player-bar .shift-back')`)

    await ui.click(`${column} .focus-toggle`)
    await ui.wait(`document.querySelector('${column}.is-focused .variant-focus .live-player-bar') && !document.documentElement.classList.contains('focus-morphing')`)
    await audit.check('picture in focus mode', `${column} .focus-stage`)
    // Grab the narrow track near the outer edges of its row. Consecutive drags must only change that row.
    await ui.click(`${column} .player-more-trigger`)
    const toggle = more + ' [aria-label="显示实时弹幕"]', ranges = more + ' .picture-danmaku-options input[type=range]'
    await ui.wait(`document.querySelector('${toggle}')`)
    await ui.click(toggle)
    await ui.wait(`document.querySelectorAll('${ranges}').length === 3`)
    await audit.check('picture danmaku controls', more)
    const tracks = await ui.evaluate(`[...document.querySelectorAll('${ranges}')].map((input,i)=>{
      const r=input.getBoundingClientRect(), row=input.parentElement.getBoundingClientRect()
      return {height:r.height, row:row.height, x:Math.round(r.left+r.width/2),
        y:Math.round(i===1?row.top+2:row.bottom-2), end:Math.round(i===1?r.left+1:r.right-1),
        initial:input.value, target:i===1?input.min:input.max}
    })`)
    const expected = tracks.map(t => t.initial)
    for (const [i, {height, row, x, y, end, target}] of tracks.entries()) {
      assert.equal(height, row)
      assert.equal(row, 26)
      win.webContents.sendInputEvent({ type: 'mouseMove', x, y })
      win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
      win.webContents.sendInputEvent({ type: 'mouseMove', x: end, y, button: 'left' })
      win.webContents.sendInputEvent({ type: 'mouseUp', x: end, y, button: 'left', clickCount: 1 })
      await ui.frames()
      expected[i] = target
      assert.deepEqual(await ui.evaluate(`[...document.querySelectorAll('${ranges}')].map(el=>el.value)`), expected)
    }
    await ui.click(toggle)
    await ui.evaluate(`document.querySelector('${more}').hidePopover();void 0`)
    await ui.wait(`!document.querySelector('${more}')`)
    // The strip down the left edge, touched low down: a straight move from there to the button it brings out at the top
    // stays on it all the way, and the button stays out (the strip was widened at the top only, and a move up and inwards
    // left it halfway). Meanwhile the picture's pause button is still the picture's.
    const edge = await ui.evaluate(`(()=>{const e=document.querySelector('.focus-navigation-edge').getBoundingClientRect(),pause=document.querySelector('${column} .live-player-bar [aria-label="暂停直播画面"]').getBoundingClientRect()
      return {top:e.top,low:innerHeight-80,pause:{x:pause.x+pause.width/2,y:pause.y+pause.height/2}}})()`)
    const from = { x: 3, y: edge.low }, to = { x: 14, y: Math.round(edge.top + 14) }, path = []
    win.webContents.sendInputEvent({ type: 'mouseMove', ...from }); await ui.wait('document.querySelector(".focus-navigation-edge:hover")')
    const pauseHeld = await ui.evaluate(`(()=>{const at=document.elementFromPoint(${edge.pause.x},${edge.pause.y});return at?.closest('button')?.getAttribute('aria-label')??null})()`)
    for (let step = 1; step <= 12; step++) {
      win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(from.x + (to.x - from.x) * step / 12), y: Math.round(from.y + (to.y - from.y) * step / 12) })
      await ui.frames()
      path.push(await ui.evaluate('Boolean(document.querySelector(".focus-navigation-edge:hover"))'))
    }
    // Past the button's own fade (140 ms).
    await new Promise(resolve => setTimeout(resolve, 300))
    const shown = await ui.evaluate('getComputedStyle(document.querySelector(".focus-navigation-trigger")).opacity')
    assert.deepEqual({ path, shown, pause: pauseHeld }, { path: Array(12).fill(true), shown: '1', pause: '暂停直播画面' }, 'the way from low on the left edge to the navigation button')
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 600, y: 300 }); await ui.wait('!document.querySelector(".focus-navigation-edge:hover")')
    await ui.click('.focus-exit'); await ui.wait('!document.querySelector(".app.is-focus") && !document.documentElement.classList.contains("focus-morphing")')

    await ui.click('.wall-trigger'); await ui.wait('document.querySelector(".monitor-wall .wall-tile .live-player-bar")')
    // With the field in the tile's control bar there (it comes with the pointer) and holding a draft, so its send
    // button is measured as one that can be pressed.
    const field = '.wall-tile .live-player-bar .wall-send textarea'
    await ui.hover('.wall-tile[data-send="inline"]'); await ui.wait(`document.querySelector('${field}:not(:disabled)')`)
    await ui.fill(field, '草稿', 'HTMLTextAreaElement'); await ui.wait('!document.querySelector(".wall-tile .wall-send .send-btn").disabled')
    await audit.check('monitor wall with a picture', '.monitor-wall')
    // The emoticon panel the field in the bar opens, in the app's colours: its refresh and close under the pointer, and
    // their heights (the bar's own 28 px icon size reaches them; the height stays the scale's 30).
    await ui.click('.wall-tile .live-player-bar .wall-send .emoticon-toggle')
    await ui.wait('document.querySelector(".wall-tile .live-player-bar .emoticon-picker:not([hidden]) .emoticon-grid button")')
    await audit.check('monitor wall emoticon panel', '.wall-tile .live-player-bar .emoticon-picker')
    await ui.click('.wall-tile .live-player-bar .wall-send .emoticon-toggle'); await ui.wait('!document.querySelector(".wall-tile .live-player-bar .emoticon-picker:not([hidden])")')
    await ui.fill(field, '', 'HTMLTextAreaElement')
    // The card a tile without the room for the field opens, on its own dark ground, holding a draft: the bar's room
    // taken, the tile has the button instead, in its bar.
    const card = '.wall-send.is-floating', bar = '.wall-tile[data-send="inline"] .live-player-bar'
    await ui.evaluate(`(()=>{const bar=document.querySelector('${bar}');bar.classList.add('hover-squeezed');bar.style.paddingRight=(bar.querySelector('.live-player-spacer').getBoundingClientRect().width+80)+'px'})()`)
    await ui.click('.hover-squeezed .wall-send-toggle'); await ui.wait(`document.querySelector('${card} textarea:not(:disabled)')`)
    await ui.fill(`${card} textarea`, '草稿', 'HTMLTextAreaElement'); await ui.wait(`!document.querySelector('${card} .send-btn').disabled`)
    await audit.check('monitor wall send card', card)
    await ui.fill(`${card} textarea`, '', 'HTMLTextAreaElement')
    await ui.click('.wall-send-toggle[aria-pressed="true"]'); await ui.wait(`!document.querySelector('${card}')`)
    await ui.evaluate(`(()=>{const bar=document.querySelector('.hover-squeezed');bar.style.paddingRight='';bar.classList.remove('hover-squeezed')})()`)
    await ui.click('.wall-exit'); await ui.wait('!document.querySelector(".monitor-wall")')
  })
  audit.finish('surfaces over a picture')
}
