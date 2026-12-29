// What a control looks like with the pointer over it, measured in the page rather than read from the style sheets:
// the cascade decides it (a general `button:hover` can outrank the rule that gave one button its own fill), and so
// does the palette (text on a fill is white in one palette and near black in another).
//
// Every control inside `scope` is measured at rest, then again with :hover forced on all of them through the debugger
// (CSS.forcePseudoState; no pointer is moved, so nothing depends on where the window is). `hoverProblems` returns one
// line per control whose hover state is worse than its resting state in a way a viewer would notice.

const { mkdirSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const cover = require('./cover.cjs')

// Labels under 3:1 at rest that are left as they are, each with its reason. A selector here is a decision someone made,
// not a place to put what the check finds: fix the control, or bring the choice to the user first.
const FAINT_AT_REST = [
  // The dark scheme's filled buttons: white on its pink (#ff6699) is 2.8:1, as on Bilibili's own buttons. The light
  // schemes use a near-black label on their fills. Reported to the user on 2026-12-19; theirs to change. 收听 is such a
  // button only in a picture's bar (player.css); anywhere else it is measured like the rest.
  ":root:not([data-theme='light']) :is(button.primary, .wall-exit, .live-player-bar .listen-toggle.is-labeled[aria-pressed='true'])",
]
// Pieces of a label drawn in colours that come with Bilibili's data, not from a scheme: not measured.
const DATA_COLOURED = [
  // A medal's level, white on the medal's own colour, as the medal is drawn in every list and message.
  '.community-medal b',
]
// Pieces of a label drawn faint on purpose beside the part that carries it: not measured, the rest of the label is.
const FAINT_PIECES = [
  // The currency sign of a figure (Yen.tsx, base.css: a step smaller and at half strength). With opacity counted it is
  // 2.0–2.8:1 on a price tier and a ledger card; the figure beside it is the label. Reported to the user on 2026-12-20;
  // theirs to change.
  '.yen',
]

// Runs in the page. `phase` is 'mark' (tag the controls, measure them at rest) or 'read' (measure the tagged ones again).
const MEASURE = function (scope, phase, faintAtRest, dataColoured) {
  const root = document.querySelector(scope) || document.body
  // A computed colour is `rgb()` for a plain one and `color(srgb …)` for a color-mix(): reading it as `rgb()` alone
  // took every mixed fill for a transparent one.
  const parsed = new Map()
  const parse = value => {
    if (parsed.has(value)) return parsed.get(value)
    let out = [0, 0, 0, 0]
    const rgb = /^rgba?\(([^)]+)\)$/.exec(value), srgb = /^color\(srgb ([^)]+)\)$/.exec(value)
    if (rgb || srgb) {
      const parts = (rgb || srgb)[1].split(/[\s,/]+/).filter(Boolean).map(Number), scale = srgb ? 255 : 1
      out = [parts[0] * scale, parts[1] * scale, parts[2] * scale, parts.length > 3 ? parts[3] : 1]
    } else if (value && value !== 'transparent') throw Error('hover audit cannot read the colour ' + value)
    parsed.set(value, out); return out
  }
  // `top` painted over an opaque `under`.
  const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3]))
  const luminance = rgb => { const [r, g, b] = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  // A colour of the scheme, as a fill over `under`.
  const token = (name, under) => {
    const probe = document.createElement('i'); probe.style.cssText = `position:fixed;width:0;height:0;background:var(${name})`
    document.body.append(probe); const value = parse(getComputedStyle(probe).backgroundColor); probe.remove(); return over(value, under)
  }
  // The page's own background; over a picture (the wall, a player) the worst case for white controls is not known, so
  // black stands in: that is what the scrims there are drawn towards.
  const base = token('--bg', [0, 0, 0])
  const chromaOf = rgb => Math.max(...rgb) - Math.min(...rgb)
  // A plain control's fill at rest and under the pointer (as fills, with their alpha), to tell a chosen one from it in
  // every scheme: "turned grey" was a chroma under 8, and the light schemes' own surfaces are 12 to 17.
  const plainFill = name => {
    const probe = document.createElement('i'); probe.style.cssText = `position:fixed;width:0;height:0;background:var(${name})`
    document.body.append(probe); const value = parse(getComputedStyle(probe).backgroundColor); probe.remove(); return value
  }
  const plainRest = plainFill('--control'), plainHover = plainFill('--control-hover')
  const distance = (a, b) => Math.max(...[0, 1, 2].map(i => Math.abs(a[i] - b[i])))
  // The opaque colour behind `el`'s content: its own background over its ancestors'.
  const backdrop = el => {
    const layers = []
    let under = base
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const colour = parse(getComputedStyle(node).backgroundColor)
      if (colour[3] > 0) layers.push(colour)
      if (colour[3] >= 1) break
      // A picture is behind this element, not the page: the walk stops here. Going on, it reached the column's own
      // surface, and white controls over a picture measured 1:1 in the light schemes.
      if (node.matches('.monitor-wall, .live-player-stage, .player-surface, .overlay, .image-viewer')) { under = [0, 0, 0]; break }
    }
    for (let i = layers.length - 1; i >= 0; i--) under = over(layers[i], under)
    return under
  }
  // A label as it is seen: through every element up to the page, each with its fill, the colours its gradient runs through
  // and a ::before or ::after fill over all of it (each a possible ground: which one is under the words is not known),
  // and each element's opacity, which fades the label with what is under it in that element (a free gift's row at .8
  // was measured as if solid). Pairs of [ink, ground] in colours with their alpha; the worst pair counts.
  const PICTURES = '.monitor-wall, .live-player-stage, .player-surface, .overlay, .image-viewer'
  const layerCache = new Map()
  const layerOf = node => {
    let value = layerCache.get(node)
    if (value) return value
    const s = getComputedStyle(node), r = node.getBoundingClientRect(), alternatives = []
    if (s.backgroundImage !== 'none') for (const stop of s.backgroundImage.match(/rgba?\([^)]*\)|color\(srgb [^)]*\)/g) || []) alternatives.push(parse(stop))
    for (const pseudo of ['::before', '::after']) {
      const p = getComputedStyle(node, pseudo)
      if (p.content === 'none' || p.content === 'normal') continue
      const fill = parse(p.backgroundColor)
      if (fill[3] > 0 && parseFloat(p.width) >= 0.9 * r.width && parseFloat(p.height) >= 0.9 * r.height) alternatives.push(fill)
    }
    value = { fill: parse(s.backgroundColor), alternatives, opacity: Number(s.opacity), picture: node.matches(PICTURES) }
    layerCache.set(node, value)
    return value
  }
  // `top` over `bottom`, both with their alpha.
  const blend = (top, bottom) => {
    const a = top[3] + bottom[3] * (1 - top[3])
    return a <= 0 ? [0, 0, 0, 0] : [...[0, 1, 2].map(i => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / a), a]
  }
  const seenInk = (node, colour) => {
    let pairs = [[colour, [0, 0, 0, 0]]], under = base
    for (let n = node; n && n.nodeType === 1; n = n.parentElement) {
      const { fill, alternatives, opacity, picture } = layerOf(n), next = []
      for (const [ink, ground] of pairs) {
        next.push([blend(ink, fill), blend(ground, fill)])
        for (const alternative of alternatives) { const layer = blend(alternative, fill); next.push([blend(ink, layer), blend(ground, layer)]) }
      }
      pairs = next.slice(0, 12)
      if (opacity < 1) pairs = pairs.map(pair => pair.map(([r, g, b, a]) => [r, g, b, a * opacity]))
      if (picture) { under = [0, 0, 0]; break }
    }
    return Math.min(...pairs.map(([ink, ground]) => contrast(over(ink, under), over(ground, under))))
  }
  const seen = el => {
    const r = el.getBoundingClientRect()
    return r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && !el.closest('[inert],[hidden]')
      && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  }
  const name = el => ((el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent.trim() || el.tagName).replace(/\s+/g, ' ').slice(0, 20))
    + (typeof el.className === 'string' && el.className ? ` <${el.tagName.toLowerCase()}.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}>` : ` <${el.tagName.toLowerCase()}>`)
  const snapshot = el => {
    const style = getComputedStyle(el), behind = el.parentElement ? backdrop(el.parentElement) : base
    const fill = backdrop(el)
    // The least readable piece of the label: each run of text and each icon against what is painted behind it.
    let ink = null, inkName = '', inkNode = null
    const consider = (node, what) => {
      if (node.closest(dataColoured)) return
      const s = getComputedStyle(node); if (s.visibility === 'hidden' || Number(s.opacity) < 0.05) return
      const r = node.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return
      const colour = parse(s.color); if (colour[3] <= 0) return
      const value = seenInk(node, colour)
      if (ink === null || value < ink) { ink = value; inkName = what; inkNode = node }
    }
    // What took a faint label down, for the failure's line: the elements that fade it, and those whose gradient or
    // pseudo-element stood in as its ground. Without it a 1.7:1 says nothing of where to look.
    const why = () => {
      const parts = []
      for (let n = inkNode; n && n.nodeType === 1; n = n.parentElement) {
        const { alternatives, opacity, picture } = layerOf(n)
        const tag = n.tagName.toLowerCase() + (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/)[0] : '')
        if (opacity < 1) parts.push(`${tag} at opacity ${Math.round(opacity * 100) / 100}`)
        if (alternatives.length) parts.push(`${tag} with ${alternatives.length} other ground${alternatives.length > 1 ? 's' : ''}`)
        if (picture) break
      }
      return parts.slice(0, 4).join(', ')
    }
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node; (node = walker.nextNode());) if (node.textContent.trim()) consider(node.parentElement, node.textContent.trim().slice(0, 10))
    for (const icon of el.querySelectorAll('svg')) consider(icon, 'icon')
    const edge = parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none' ? over(parse(style.borderTopColor), fill) : null
    // Only measure tight text pills that actually paint a fill. A fixed-width button can have room even at
    // zero padding; a link that merely changes colour has no curved edge to run into.
    let inset
    if (phase === 'read' && el.tagName === 'BUTTON' && style.borderTopLeftRadius === '999px' && el.textContent.trim()
      && Math.min(parseFloat(style.paddingLeft), parseFloat(style.paddingRight)) < 4
      && (style.backgroundImage !== 'none' || parse(style.backgroundColor)[3] > 0)) {
      const range = document.createRange()
      range.selectNodeContents(el)
      const label = range.getBoundingClientRect(), box = el.getBoundingClientRect()
      if (label.width) inset = Math.min(label.left - box.left, box.right - label.right)
    }
    // Everything a hover rule usually changes, on the control and one level of what is inside it.
    const look = node => { const s = getComputedStyle(node); return [s.backgroundColor, s.backgroundImage, s.color, s.borderTopColor, s.boxShadow, s.opacity, s.transform, s.filter, s.textDecorationLine, s.outlineColor, s.translate, s.scale].join('|') }
    return { name: name(el), fill, behind, inset, ink, inkName, inkWhy: ink !== null && ink < 3 ? why() : '', faint: el.matches(faintAtRest), opacity: Number(style.opacity), own: parse(style.backgroundColor)[3],
      shows: contrast(fill, behind), edge: edge ? contrast(edge, behind) : 1, chroma: chromaOf(fill),
      restDistance: distance(fill, over(plainRest, behind)), hoverDistance: distance(fill, over(plainHover, behind)),
      disabled: el.matches(':disabled, [aria-disabled=true]'), look: [el, ...el.children].map(look).join('#') }
  }
  const CONTROLS = 'button, a[href], select, summary, [role=button], [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], label'
  // Controls laid out in their place but not shown (opacity 0 or visibility hidden) until the pointer is over what holds
  // them: a wall tile's buttons, a row's 进入. They are tagged, and so are the three elements around each, on which
  // hoverProblems forces :hover to bring them out.
  if (phase === 'hidden') {
    for (const stale of document.querySelectorAll('[data-hover-reveal], [data-hover-reveal-target]')) { stale.removeAttribute('data-hover-reveal'); stale.removeAttribute('data-hover-reveal-target') }
    let count = 0
    for (const el of root.querySelectorAll(CONTROLS)) {
      const r = el.getBoundingClientRect()
      if (r.width <= 1 || r.height <= 1 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue
      if (seen(el) || el.closest('[inert],[hidden]') || el.matches(':disabled, [aria-disabled=true]') || !el.checkVisibility()) continue
      el.setAttribute('data-hover-reveal-target', '')
      for (let n = el.parentElement, i = 0; n && i < 3 && root.contains(n); n = n.parentElement, i++) n.setAttribute('data-hover-reveal', '')
      count++
    }
    return count
  }
  if (phase === 'mark' || phase === 'mark-revealed') {
    for (const stale of document.querySelectorAll('[data-hover-audit]')) stale.removeAttribute('data-hover-audit')
    // Disabled ones too: they need not be as clear, but they must still be made out (hoverProblems).
    const controls = [...root.querySelectorAll(phase === 'mark' ? CONTROLS : '[data-hover-reveal-target]')]
      .filter(el => seen(el) && (el.tagName !== 'LABEL' || getComputedStyle(el).cursor === 'pointer'))
    controls.forEach((el, index) => el.setAttribute('data-hover-audit', String(index)))
    return controls.map(snapshot)
  }
  if (phase === 'unreveal') {
    for (const stale of document.querySelectorAll('[data-hover-reveal], [data-hover-reveal-target]')) { stale.removeAttribute('data-hover-reveal'); stale.removeAttribute('data-hover-reveal-target') }
    return []
  }
  const marked = [...document.querySelectorAll('[data-hover-audit]')].sort((a, b) => Number(a.dataset.hoverAudit) - Number(b.dataset.hoverAudit))
  const out = marked.map(snapshot)
  if (phase === 'done') for (const el of marked) el.removeAttribute('data-hover-audit')
  return out
}

/** Control heights, in px (docs/ui-scale.md). */
const HEIGHTS = [22, 26, 30, 36, 48]

// Runs in the page: the controls in `scope` whose rendered height is not one of `allowed`. Measured rather than read
// from the style sheets: a min-height under what the padding and the line add up to decides nothing, and 110 controls
// had 27 heights that way (20 to 50 px, a third of them on a half pixel) while the sheets named 16.
const OFF_HEIGHT = function (scope, allowed) {
  const root = document.querySelector(scope) || document.body
  const tag = el => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '')
  const out = []
  for (const el of root.querySelectorAll('button, select, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]), [role=tab], a.chip, span.chip')) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    // An input with no box of its own is the inside of a field: the field around it is what has the height.
    const box = el.tagName === 'INPUT' && parseFloat(getComputedStyle(el).borderTopWidth) === 0 && el.parentElement ? el.parentElement : el
    const r = box.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue
    // Not controls with a height of their own: a button that is a card or a row of a list (a picture, several lines),
    // menu rows (one line or two), and the emoticon packs' picture tabs.
    if (r.height > 52 || el.matches('.pop-menu button, .enhancement-menu button, .emoticon-tabs button, .medal-row')) continue
    if (allowed.some(height => Math.abs(r.height - height) <= 0.25)) continue
    out.push(`${[box.parentElement, box].filter(Boolean).map(tag).join(' > ')} is${Math.round(r.height * 100) / 100} px high, not one of ${allowed.join(' / ')}`)
  }
  // Icon lines: lucide's line is 2 units of a 24-unit grid, so it grew with the icon (2 px at 24, 2.67 px at 32). No icon
  // draws a line over 1.5 px (base.css holds it there from 18 px up).
  for (const svg of root.querySelectorAll('svg.lucide')) {
    const r = svg.getBoundingClientRect(), shape = svg.firstElementChild
    if (!svg.checkVisibility() || r.width < 2 || !shape) continue
    const s = getComputedStyle(shape), line = parseFloat(s.strokeWidth) * (s.vectorEffect === 'non-scaling-stroke' ? 1 : r.width / 24)
    if (line > 1.55) out.push(`a ${Math.round(r.width)} px icon in ${svg.parentElement ? tag(svg.parentElement) : '?'} draws a ${line.toFixed(2)} px line, over 1.5`)
  }
  // Text weights, as computed: headings, strong and b get 700 from the browser's own sheet unless a rule says otherwise,
  // which no check of the style sheets can see.
  for (const el of root.querySelectorAll('*')) {
    if (![...el.childNodes].some(node => node.nodeType === 3 && node.textContent.trim()) || !el.checkVisibility()) continue
    const weight = getComputedStyle(el).fontWeight
    if (weight !== '400' && weight !== '600') out.push(`text in ${[el.parentElement, el].filter(Boolean).map(tag).join(' > ')} has weight ${weight}, not 400 or 600`)
  }
  return [...new Set(out)]
}

const run = (ui, scope, phase) => ui.evaluate(exports.measure(scope, phase))

/** Thresholds. 3:1 is the least a label or an icon needs to be made out (WCAG 1.4.11 for controls). */
const READABLE = 3
/**
 * A disabled control's label: WCAG asks nothing of it, but a greyed-out button nobody can read says nothing about what
 * it would do. 1.5:1 (docs/ui-surface.md) is under what the app's one dimming gives (`button:disabled` at 0.45: a filled
 * button's label is 1.7–2.0:1 on its fill) and over what two dimmings on one control gave (a picture bar's 全屏 at 1.4:1,
 * found by this on 2026-12-19). Raising it to 2:1 means a stronger disabled look everywhere: reported to the user on
 * 2026-12-20, theirs to decide.
 */
const DIMMED = 1.5

/** What is wrong with one control, from its measurements at rest (`before`) and with the pointer on it (`after`). */
exports.judge = (before, after) => {
  const problems = [], ratio = value => value.toFixed(1) + ':1', why = before.inkWhy ? ` (${before.inkWhy})` : ''
  if (!after) return { problems, quiet: false }
  // A control that cannot be pressed is held to less, and only at rest: its label must still be made out.
  if (before.disabled) {
    if (before.ink !== null && before.ink < DIMMED) problems.push(`${before.name}: 「${before.inkName}」 is ${ratio(before.ink)} while it cannot be pressed${why}`)
    return { problems, quiet: false }
  }
  if (after.inset < 3.5) problems.push(`${before.name}: label within ${after.inset.toFixed(1)} px of the rounded hover edge (need 4 px)`)
  // The label at rest. Until 2026-12-19 only "worse under the pointer" was asked, so what could not be read to begin
  // with always passed: a dark copy icon on its dark plate, a captain's name at 2.6:1 on white.
  if (before.ink !== null && before.ink < READABLE && !before.faint)
    problems.push(`${before.name}: 「${before.inkName}」 is ${ratio(before.ink)} at rest${why}`)
  // The label: hard to make out with the pointer on it, and worse than at rest.
  if (after.ink !== null && before.ink !== null && after.ink < READABLE && after.ink < before.ink - 0.2)
    problems.push(`${before.name}: 「${after.inkName}」 drops to ${ratio(after.ink)} on hover (${ratio(before.ink)} at rest)`)
  // A tinted body (a chosen card or chip: the accent at 14–26%) that turns into a plain control's pointer-over fill: under
  // the pointer the chosen one looks like the others. Too pale for the rule below, which asks for a strong colour. Told
  // apart from a plain control's own fills rather than by its chroma: the light schemes' surfaces are tinted themselves
  // (12 to 17), so "a chroma under 8" never fired there.
  else if (before.shows >= 1.05 && before.restDistance >= 12 && after.hoverDistance <= 4)
    problems.push(`${before.name}: its tint goes away on hover, so it stops looking chosen`)
  // A coloured fill that turns grey: the pointer makes the one emphasised button look like the plain ones.
  else if (before.chroma >= 60 && after.chroma < before.chroma * 0.5)
    problems.push(`${before.name}: its coloured fill goes away on hover`)
  // A fill that was there and is gone, with no outline left either: the control melts into what is behind it.
  else if (before.shows >= 1.12 && after.shows < 1.04 && after.edge < 1.12)
    problems.push(`${before.name}: its fill disappears into the background on hover`)
  // A solid body that turns see-through without taking on a colour (a tint, such as the accent's, is a look of its
  // own): a chosen tab stops looking chosen, and what is under a floating control would show through it.
  else if (before.own >= 0.9 && after.own < 0.5 && after.chroma < before.chroma + 8)
    problems.push(`${before.name}: its solid fill turns see-through on hover`)
  return { problems, quiet: after.look === before.look }
}
/** The page function that measures controls, and what it is called with (for the unit tests). */
exports.measure = (scope, phase) => `(${MEASURE.toString()})(${[scope, phase, FAINT_AT_REST.join(','), [...DATA_COLOURED, ...FAINT_PIECES].join(',')].map(value => JSON.stringify(value)).join(',')})`
exports.FAINT_AT_REST = FAINT_AT_REST

/**
 * One line per control in `scope` whose pointer-over state is a problem, and `quiet`: controls that do not react at all.
 * The debugger must be attached to `contents` (see `withDebugger`).
 */
exports.hoverProblems = async (contents, ui, scope = 'body', whileHovered) => {
  const send = (method, params) => contents.debugger.sendCommand(method, params)
  const problems = [], quiet = []
  const { root } = await send('DOM.getDocument', { depth: 0 })
  const force = async (selector, classes) => {
    const { nodeIds } = await send('DOM.querySelectorAll', { nodeId: root.nodeId, selector })
    await Promise.all(nodeIds.map(nodeId => send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: classes }).catch(() => {})))
    return nodeIds
  }
  // The tagged controls at rest, then with :hover forced on them; each problem with `suffix`.
  const pass = async (phase, suffix, during) => {
    const rest = await run(ui, scope, phase)
    if (!rest.length) return 0
    const nodeIds = await force('[data-hover-audit]', ['hover'])
    let hover
    try { await ui.frames(); hover = await run(ui, scope, 'read'); await during?.() }
    finally { await Promise.all(nodeIds.map(nodeId => send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] }).catch(() => {}))); await run(ui, scope, 'done') }
    compare(rest, hover, suffix)
    return rest.length
  }
  const compare = (rest, hover, suffix) => rest.forEach((before, index) => {
    const verdict = exports.judge(before, hover[index])
    problems.push(...verdict.problems.map(problem => problem + suffix))
    if (verdict.quiet) quiet.push(before.name)
  })
  let count = await pass('mark', '', whileHovered)
  // Then the controls shown only while the pointer is over what holds them (#116: the walk never measured them), with
  // :hover forced on the three elements around each: "at rest" is then the control shown but not itself pointed at.
  if (await run(ui, scope, 'hidden')) {
    const around = await force('[data-hover-reveal]', ['hover'])
    try { await ui.frames(); count += await pass('mark-revealed', ' (shown with the pointer on what holds it)') }
    finally { await Promise.all(around.map(nodeId => send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] }).catch(() => {}))); await run(ui, scope, 'unreveal') }
  }
  return { problems, quiet, count }
}

/** The four colour schemes: text on a fill is white in one and near black in the others, so each is its own case. */
const SCHEMES = [['dark', 'pink'], ['light', 'green'], ['light', 'pink'], ['light', 'purple']]

/**
 * A walk over several surfaces. `run(task)` holds the debugger for the walk and puts the colour scheme back after it;
 * `check(label, scope)` measures one surface in every scheme; `finish(what)` throws with the list when anything was
 * found. `reveal` is CSS for controls that only show while the pointer is over their surroundings.
 */
exports.hoverAudit = (contents, ui, { reveal = '' } = {}) => {
  const found = [], quiet = new Set()
  // KALEIDO_HOVER_SHOTS=<folder>: a picture of each surface in each scheme with every control in its pointer-over state.
  const shots = process.env.KALEIDO_HOVER_SHOTS && resolve(process.env.KALEIDO_HOVER_SHOTS)
  if (shots) mkdirSync(shots, { recursive: true })
  // KALEIDO_SURFACE_PROBE=<file>: a one-off look at every surface the walk reaches. The file exports a function that
  // runs in the page with the surface's selector and returns lines; they are printed once each, and assert nothing.
  const probe = process.env.KALEIDO_SURFACE_PROBE && require(resolve(process.env.KALEIDO_SURFACE_PROBE)).toString(), probed = new Set()
  let measured = 0, surfaces = 0
  return {
    run: task => exports.withDebugger(contents, ui, async () => {
      const scheme = await ui.evaluate('({theme:document.documentElement.dataset.theme,palette:document.documentElement.dataset.palette})')
      if (reveal) await ui.evaluate(`(()=>{const s=document.createElement('style');s.id='hover-audit-reveal';s.textContent=${JSON.stringify(reveal)};document.head.append(s)})()`)
      try { await task() }
      finally {
        await ui.evaluate(`(()=>{document.getElementById('hover-audit-reveal')?.remove();const d=document.documentElement.dataset,was=${JSON.stringify(scheme)};for(const key of ['theme','palette'])if(was[key]===undefined)delete d[key];else d[key]=was[key]})()`).catch(() => {})
      }
    }),
    check: async (label, scope = 'body') => {
      // Measured at rest: entrance animations jump to their end. Paused ones too: the page pauses them while its window
      // is hidden (the player fixture's is), which leaves a column that has just opened at the start of its fade.
      // Long ones are not entrances (an SC chip's fill drains over the SC's minutes) and are left where they are.
      const still = `document.getAnimations().forEach(a=>{const t=a.effect?.getComputedTiming();if(a.playState!=='finished'&&a.playState!=='idle'&&t&&t.iterations!==Infinity&&t.duration<=1500)a.finish()});void 0`
      await ui.evaluate(still)
      // Every surface of the walk, still: what cannot be pressed where it is drawn, or is drawn over (cover.cjs).
      await cover.scan(ui, contents, `on the walk's surface 「${label}」`, { see: true }, cover.onWalk())
      surfaces++
      if (probe) for (const line of await ui.evaluate(`(${probe})(${JSON.stringify(scope)})`) ?? []) probed.add(line)
      // The walk is also where control heights are held to their scale: it is the one place every surface is open.
      for (const line of await ui.evaluate(`(${OFF_HEIGHT.toString()})(${JSON.stringify(scope)},${JSON.stringify(HEIGHTS)})`)) found.push(`${label}: ${line}`)
      for (const [theme, palette] of SCHEMES) {
        await ui.evaluate(`Object.assign(document.documentElement.dataset,{theme:${JSON.stringify(theme)},palette:${JSON.stringify(palette)}});void 0`)
        await ui.frames()
        // Again before each scheme: what mounted since the surface was reached (a focus stage after its code loaded, a
        // ranking's rows after a refresh) is at the start of its own fade, and a hidden window's clock barely moves it.
        // Opacity is counted now, so a stage a third of the way in read every control on it as 1.6–2.1:1.
        await ui.evaluate(still)
        const tag = theme === 'dark' ? 'dark' : palette
        const result = await exports.hoverProblems(contents, ui, scope, shots && (async () => {
          writeFileSync(join(shots, `${label.replace(/[^\p{L}\p{N}]+/gu, '-')}.${tag}.png`), (await ui.capture()).toPNG())
        }))
        measured += result.count
        // A surface with nothing on it to measure is a walk that went wrong, not a pass.
        if (!result.count && theme === SCHEMES[0][0]) found.push(`${label}: no control was found to measure`)
        for (const problem of result.problems) found.push(`${label} [${tag}]: ${problem}`)
        for (const name of result.quiet) quiet.add(`${label}: ${name}`)
      }
    },
    finish: what => {
      if (probe) console.log(`probe: ${probed.size} lines\n  ${[...probed].sort().join('\n  ')}`)
      if (process.env.KALEIDO_HOVER_NOTES) console.log(`hover: ${quiet.size} controls do not react to the pointer:\n  ${[...quiet].join('\n  ')}`)
      // What the walk's surfaces and the steps between them found under or over controls, in the same failure.
      // Listed instead with KALEIDO_COVER=report (cover.assertClear, at the scenario's end).
      const covered = cover.onWalk() && process.env.KALEIDO_COVER !== 'report' ? cover.take(contents).list : []
      if (found.length || covered.length) throw Error([
        found.length && `Controls that go wrong under the pointer, or heights, icon lines and weights off their scales (${found.length}):\n  ${found.join('\n  ')}`,
        covered.length && `Controls a viewer cannot press where they are drawn, or cannot see where they are pressed (${covered.length}):\n  ${cover.format(covered).join('\n  ')}`,
      ].filter(Boolean).join('\n'))
      console.log(`PASS: ${measured} hover states on ${surfaces} ${what} in four colour schemes keep a readable label and a visible body; control heights, icon lines and text weights are on the scale.`)
    },
  }
}

/** Attaches the debugger for the length of `task` (domains on), and stills transitions so a state is read at its end. */
exports.withDebugger = async (contents, ui, task) => {
  contents.debugger.attach('1.3')
  try {
    await contents.debugger.sendCommand('DOM.enable'); await contents.debugger.sendCommand('CSS.enable')
    await ui.evaluate(`(()=>{const s=document.createElement('style');s.id='hover-audit-still';s.textContent='*,*::before,*::after{transition:none!important}';document.head.append(s)})()`)
    return await task()
  } finally {
    await ui.evaluate(`document.getElementById('hover-audit-still')?.remove();void 0`).catch(() => {})
    contents.debugger.detach()
  }
}
