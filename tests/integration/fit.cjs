// Menus and panels fit at 125 % scaling, in a normal and in narrow windows: no text or control is wider than its box,
// nothing is cut off at a panel's edge, and no switch sits on its label. Before 2026-11-28 the same checks found 339
// problems: the tools menu's switch covered 「保存本地记录（所有房间）」 and its note ran out of the menu; the records
// tool's body was 560 px wide inside a 460 px panel, so every tab was cut off on the right; the narrow settings layout
// scrolled its categories off the edge; the top bar ran past a 720 px window.
exports.run = async context => { await require('../text-fit-integration.cjs')(context) }
