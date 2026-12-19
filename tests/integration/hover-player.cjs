// The controls drawn over a picture, with the pointer on them, in each colour scheme: the bar under a playing picture
// in a room column, in focus mode and on the monitor wall, and a wall tile's own buttons. They are white on a scrim
// whatever the scheme, so a general hover rule that takes its colours from the scheme turns them dark on dark in the
// light ones (2026-12-12: every icon of the bar did). Needs a picture that plays, hence the player fixture.
const { hoverAudit } = require('../support/hover.cjs')

module.exports = async ({ ui, win, shift }) => {
  // These show while the pointer is over the picture or near the wall's top edge; here they are simply kept shown.
  const audit = hoverAudit(win.webContents, ui, { reveal: '.live-player-bar,.wall-bar,.wall-tile-actions,.wall-tile-tag{opacity:1!important;pointer-events:auto!important;transform:none!important}' })
  const column = '.room-slot[data-room-id="201"]'
  // A minute of the broadcast recorded: 回看 is offered, and 后退 10 秒 is measured with the rest of the bar.
  shift.tell([], [{ roomId: 201, tape: 'hover', growing: true, pieces: [{ from: 0, to: 60_000, end: Date.now() }] }])
  await audit.run(async () => {
    await ui.wait(`document.querySelector('${column} .live-player.phase-playing .live-player-bar .shift-back')`)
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
    await ui.click('.focus-exit'); await ui.wait('!document.querySelector(".app.is-focus") && !document.documentElement.classList.contains("focus-morphing")')

    await ui.click('.wall-trigger'); await ui.wait('document.querySelector(".monitor-wall .wall-tile .live-player-bar")')
    // With the field in the tile's control bar there (it comes with the pointer) and holding a draft, so its send
    // button is measured as one that can be pressed.
    const field = '.wall-tile .live-player-bar .wall-send textarea'
    await ui.hover('.wall-tile[data-send="inline"]'); await ui.wait(`document.querySelector('${field}:not(:disabled)')`)
    await ui.fill(field, '草稿', 'HTMLTextAreaElement'); await ui.wait('!document.querySelector(".wall-tile .wall-send .send-btn").disabled')
    await audit.check('monitor wall with a picture', '.monitor-wall')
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
