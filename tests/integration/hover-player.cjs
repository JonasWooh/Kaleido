// The controls drawn over a picture, with the pointer on them, in each colour scheme: the bar under a playing picture
// in a room column, in focus mode and on the monitor wall, and a wall tile's own buttons. They are white on a scrim
// whatever the scheme, so a general hover rule that takes its colours from the scheme turns them dark on dark in the
// light ones (2026-12-12: every icon of the bar did). Needs a picture that plays, hence the player fixture.
const { hoverAudit } = require('../support/hover.cjs')

module.exports = async ({ ui, win }) => {
  // These show while the pointer is over the picture or near the wall's top edge; here they are simply kept shown.
  const audit = hoverAudit(win.webContents, ui, { reveal: '.live-player-bar,.wall-bar,.wall-tile-actions,.wall-tile-tag,.wall-send{opacity:1!important;pointer-events:auto!important;transform:none!important}' })
  const column = '.room-slot[data-room-id="201"]'
  await audit.run(async () => {
    await ui.wait(`document.querySelector('${column} .live-player.phase-playing .live-player-bar')`)
    await audit.check('picture in a column', `${column} .live-player`)

    await ui.click(`${column} .focus-toggle`)
    await ui.wait(`document.querySelector('${column}.is-focused .variant-focus .live-player-bar') && !document.documentElement.classList.contains('focus-morphing')`)
    await audit.check('picture in focus mode', `${column} .focus-stage`)
    await ui.click('.focus-exit'); await ui.wait('!document.querySelector(".app.is-focus") && !document.documentElement.classList.contains("focus-morphing")')

    await ui.click('.wall-trigger'); await ui.wait('document.querySelector(".monitor-wall .wall-tile .live-player-bar")')
    // With a tile's send row open and holding a draft, so its send button is measured as one that can be pressed.
    await ui.click('.wall-tile .wall-send-toggle'); await ui.wait('document.querySelector(".wall-tile > .wall-send textarea:not(:disabled)")')
    await ui.fill('.wall-tile > .wall-send textarea', '草稿', 'HTMLTextAreaElement'); await ui.wait('!document.querySelector(".wall-tile > .wall-send .send-btn").disabled')
    await audit.check('monitor wall with a picture', '.monitor-wall')
    await ui.fill('.wall-tile > .wall-send textarea', '', 'HTMLTextAreaElement'); await ui.click('.wall-tile .wall-send-toggle'); await ui.wait('!document.querySelector(".wall-send")')
    await ui.click('.wall-exit'); await ui.wait('!document.querySelector(".monitor-wall")')
  })
  audit.finish('surfaces over a picture')
}
