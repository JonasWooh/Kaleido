// Controls that are on screen but cannot be pressed where they are drawn, or are pressed where they cannot be seen.
//
// The pointer goes to the element on top, so each control on screen is asked from its own centre and four corners (moved
// in far enough to stay inside a round button) which element a press there would reach: `document.elementFromPoint`.
// It must be the control, a part of it, an element it sits in (a corner outside a round button's curve) or its label.
// What else is there is named with both boxes. Found on 2026-12-19: one move of the lottery pill hid the picture window's
// close button, a wall tile's full-screen button and 本场排行, and a toast hid the drawer's star, with every check green:
// the scenarios press buttons with el.click(), which reaches a button whatever lies over it.
//
// `see` adds the other half: something with `pointer-events: none` drawn over a control lets the press through but hides
// the control (a note over a row's buttons). The elements the style sheets let presses through are found by their rules;
// one whose box holds the control's centre, that is drawn above it (worked out from the stacking order) and paints there
// (a fill, text, a picture) is named. The page is only read: no style, attribute or element is changed.
//
// Where it looks: every surface of the hover walks (hover.cjs), unless KALEIDO_COVER=off; and with KALEIDO_COVER=on or
// =report, every state a scenario reaches (ui.cjs): when a wait comes true, the whole page, unless nothing has changed
// since the last look, and before an action, the element it presses. Its findings fail the scenario at its end, after
// the scenario's own checks (trapErrors); =report lists them in the log instead.
//
// Left out on purpose: what lies under a layer the viewer opened (a modal, a popover, a menu, a dialog panel, a view that
// fills the window), a row scrolled under its list's sticky bar, anything moving (a short animation or transition of its
// box or its opacity), what is disabled, inert, transparent (opacity 0), hidden, scrolled out of its list or outside the
// window, and a region a quarter of the window in size. A cut is reported only where the container cannot scroll
// (overflow hidden or clip, and the window's edge).
//
// Not seen by it: the native pictures (a WebContentsView is not in the DOM: a control over a picture is drawn over
// nothing as far as the page knows); a ::before/::after of an element the control sits in, drawn over it (it is hit as
// that element); corners of a text field (adornments sit there on purpose); whether a gradient is transparent at the
// point; `pointer-events: none` set inline, or on a big part (over 60 elements) drawn outside its container's box; what
// a pass-through element draws in flow over a control also in flow; and a hidden window (the picture window in the tests
// is 0×0).

const { appendFileSync, readFileSync } = require('node:fs')

// Anything a viewer presses or types into.
const CONTROLS = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=checkbox], [role=radio], [role=switch], [role=slider], [tabindex]:not([tabindex^="-"]), [contenteditable]:not([contenteditable=false])'
// Layers the viewer opens over the page on purpose: what lies under one is out of reach by design. The focus mode's
// navigation panel is one without a role of its own: its toggle or Ctrl+L slides it over the stage, and a press anywhere
// else puts it away (App.tsx), so the first press on what it covers closes it rather than missing.
const LAYERS = ':popover-open, dialog[open], :fullscreen, [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [role=tooltip], [aria-modal=true], .focus-navigation'

// Runs in the page. Returns null where there is no page to look at (the unit tests' stand-in document). `only`: the one
// element an action is about to press, instead of every control (the state around it was looked at when it was reached).
const SCAN = function (options, only) {
  if (typeof document === 'undefined' || typeof document.elementFromPoint !== 'function' || typeof document.querySelectorAll !== 'function' || !document.body) return null
  const start = performance.now(), W = innerWidth, H = innerHeight, found = [], max = options.max || 30, CONTROLS = options.controls, LAYERS = options.layers
  const parts = {}
  if (!(W > 0 && H > 0)) return { ms: 0, controls: 0, found, parts }
  // Nothing has changed since the last look (the document, a scroll, the size, the pointer or the focus, a picture or a
  // font loaded, a popover opened, and nothing was moving then): the answer would be the same, so it is not asked again.
  // Two looks in a row are the common case: a wait that came true, then the action that follows it.
  const watch = window.__coverWatch || (window.__coverWatch = (() => {
    const state = { dirty: true, last: '' }, mark = () => { state.dirty = true }
    new MutationObserver(mark).observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
    for (const type of ['scroll', 'resize', 'pointerover', 'pointerout', 'focusin', 'focusout', 'input', 'change', 'load', 'toggle', 'transitionend', 'animationend'])
      addEventListener(type, mark, { capture: true, passive: true })
    if (document.fonts) document.fonts.addEventListener('loadingdone', mark)
    return state
  })())
  const asked = JSON.stringify([options.see, options.scope || '', W, H])
  if (only) { /* one control: no answer to reuse, and none to keep */ }
  else if (!watch.dirty && watch.last === asked) return { ms: performance.now() - start, controls: 0, found, parts: { skipped: 1 } }
  else { watch.dirty = false; watch.last = '' }
  let checked = 0, still = false
  try {
    const styles = new Map(), style = el => { let s = styles.get(el); if (!s) styles.set(el, (s = getComputedStyle(el))); return s }
    const alpha = value => {
      if (!value || value === 'transparent') return 0
      const m = /^rgba?\(([^)]+)\)$/.exec(value) || /^color\(srgb ([^)]+)\)$/.exec(value)
      if (!m) return 1
      const parts = m[1].split(/[\s,/]+/).filter(Boolean)
      return parts.length > 3 ? (parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : Number(parts[3])) : 1
    }
    const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    const box = r => `[${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)}]`
    const tag = n => n.tagName.toLowerCase() + (typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : '')
    // A short selector path (up to two classed containers), the control's name or text, and its room.
    const pathOf = el => {
      const path = [tag(el)]
      for (let n = el.parentElement; n && n !== document.body && path.length < 3; n = n.parentElement) if (typeof n.className === 'string' && n.className.trim()) path.unshift(tag(n))
      return path.join(' ')
    }
    const nameOf = el => (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 24)
    const roomOf = el => el.closest('[data-room-id]')?.dataset.roomId || ''
    const describe = el => {
      const room = roomOf(el), row = el.closest('[data-event-id]')?.dataset.eventId, text = nameOf(el)
      return pathOf(el) + (text ? ` 「${text}」` : '') + (row ? ` in row ${row}` : '') + (room ? ` in room ${room}` : '')
    }

    // Boxes on their way somewhere: an entrance, a fold opening, a column resizing. A long animation is not an entrance
    // (a lottery note stays 6 s), and one on a ::before/::after or of colour moves no box.
    // A fade counts: while one list's rows fade out over the next one's, both are there (2026-12-19, 回到最新).
    const MOVES = /^(all|transform|translate|scale|rotate|top|left|right|bottom|inset|width|height|max|min|margin|padding|grid|flex|font|line|opacity|visibility)/i
    const moving = []
    for (const animation of document.getAnimations()) {
      const effect = animation.effect
      if (!effect || !effect.target || effect.pseudoElement || !['running', 'pending', 'paused'].includes(animation.playState)) continue
      const timing = effect.getComputedTiming()
      if (timing.iterations === Infinity || timing.duration > 1500 || timing.progress === null) continue
      const props = typeof CSSTransition !== 'undefined' && animation instanceof CSSTransition ? [animation.transitionProperty]
        : effect.getKeyframes().flatMap(frame => Object.keys(frame)).filter(key => !['offset', 'computedOffset', 'easing', 'composite'].includes(key))
      if (props.some(prop => MOVES.test(prop))) moving.push(effect.target)
    }
    const isMoving = el => moving.some(m => m === el || m.contains(el))
    still = !moving.length

    // The topmost modal: what is outside it is behind it. A picture in full screen is one too (a wall tile's).
    const modal = [...document.querySelectorAll('dialog:modal')].at(-1) || document.fullscreenElement
      || [...document.querySelectorAll('[aria-modal=true]')].filter(el => !el.closest('[inert],[hidden]') && el.getClientRects().length && visible(el)).at(-1)

    // The clip each element's own box is drawn within: `all` with every container that clips and the window, `soft` with
    // only those that scroll (overflow auto or scroll). What `soft` shows and `all` does not is cut by something that
    // cannot be scrolled (overflow hidden or clip, contain: paint, the window's edge). A fixed box escapes its
    // containers, an absolute one those inside its containing block.
    const VIEW = { l: 0, t: 0, r: W, b: H }, EVERYWHERE = { l: -Infinity, t: -Infinity, r: Infinity, b: Infinity }
    const meet = (a, b) => ({ l: Math.max(a.l, b.l), t: Math.max(a.t, b.t), r: Math.min(a.r, b.r), b: Math.min(a.b, b.b) })
    const containerOf = el => { const p = style(el).position; return p === 'fixed' ? null : p === 'absolute' ? el.offsetParent : el.parentElement }
    const inner = new Map()
    const clipFor = el => { const c = containerOf(el); return c && c !== document.documentElement ? innerClip(c) : { all: VIEW, soft: EVERYWHERE } }
    const innerClip = el => {
      let v = inner.get(el)
      if (v) return v
      const outer = clipFor(el), s = style(el), x = s.overflowX, y = s.overflowY, paint = /paint|strict|content/.test(s.contain)
      v = outer
      if (x !== 'visible' || y !== 'visible' || paint) {
        const r = el.getBoundingClientRect()
        const pad = { l: r.left + parseFloat(s.borderLeftWidth), t: r.top + parseFloat(s.borderTopWidth), r: r.right - parseFloat(s.borderRightWidth), b: r.bottom - parseFloat(s.borderBottomWidth) }
        const cx = paint || x !== 'visible', cy = paint || y !== 'visible', sx = !paint && /auto|scroll/.test(x), sy = !paint && /auto|scroll/.test(y)
        v = { all: meet(outer.all, { l: cx ? pad.l : -Infinity, r: cx ? pad.r : Infinity, t: cy ? pad.t : -Infinity, b: cy ? pad.b : Infinity }),
          soft: meet(outer.soft, { l: sx ? pad.l : -Infinity, r: sx ? pad.r : Infinity, t: sy ? pad.t : -Infinity, b: sy ? pad.b : Infinity }) }
      }
      inner.set(el, v)
      return v
    }
    // The container that cut a control: the nearest one that cannot scroll and does not hold all of it.
    const cutter = (el, r) => {
      for (let c = containerOf(el); c && c !== document.documentElement; c = containerOf(c)) {
        const s = style(c), hx = s.overflowX === 'hidden' || s.overflowX === 'clip', hy = s.overflowY === 'hidden' || s.overflowY === 'clip'
        if (!hx && !hy && !/paint|strict|content/.test(s.contain)) continue
        const b = c.getBoundingClientRect()
        if (r.left < b.left - 1 || r.right > b.right + 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1) return c
      }
      return null
    }

    // A press at a point reaches this control: the control, a part of it, something it sits in, or its label.
    const reaches = (el, hit) => !!hit && (hit === el || el.contains(hit) || hit.contains(el) || [...(el.labels || [])].some(label => label.contains(hit)))
    // The layer `hit` belongs to, when it is one the viewer opened and the control is not inside it; or a view that
    // fills the window with a solid fill of its own (the monitor wall).
    const layerOf = (hit, el) => {
      for (let n = hit; n && n !== document.documentElement && n !== document.body; n = n.parentElement) {
        if (n.contains(el)) return null
        if (n.matches(LAYERS) || n.querySelector(':scope > :is(dialog[open], [aria-modal=true])')) return n
        const r = n.getBoundingClientRect()
        if (r.width * r.height >= 0.9 * W * H && alpha(style(n).backgroundColor) >= 0.95) return n
      }
      return null
    }
    // A smaller control laid inside this one on purpose (a card's own star, a chip's remove button).
    const nested = (el, hit, r) => {
      const other = hit.closest(CONTROLS)
      if (!other || other === el || other.contains(el)) return false
      const o = other.getBoundingClientRect()
      return o.left >= r.left - 1 && o.right <= r.right + 1 && o.top >= r.top - 1 && o.bottom <= r.bottom + 1 && o.width * o.height < 0.5 * r.width * r.height
    }
    const opacity = el => { let value = 1; for (let n = el; n && n.nodeType === 1; n = n.parentElement) value *= Number(style(n).opacity); return value }
    // What `el` draws at a point: its fill, a picture, or text of its own. Nothing, when it is a transparent box.
    const paints = (el, x, y) => {
      if (!visible(el)) return ''
      const seen = opacity(el)
      if (seen < 0.15) return ''
      if (el instanceof SVGElement || /^(IMG|VIDEO|CANVAS|PICTURE|IFRAME)$/.test(el.tagName)) return 'a picture'
      const s = style(el), b = el.getBoundingClientRect(), inside = x >= b.left && x <= b.right && y >= b.top && y <= b.bottom
      if (inside && alpha(s.backgroundColor) * seen >= 0.5) return 'its fill'
      if (inside && s.backgroundImage !== 'none') return 'a background image'
      for (const pseudo of ['::before', '::after']) {
        const p = getComputedStyle(el, pseudo)
        if (p.content !== 'none' && p.content !== 'normal' && (alpha(p.backgroundColor) * seen >= 0.5 || p.backgroundImage !== 'none')) return 'its ' + pseudo
      }
      if (alpha(s.color) * seen >= 0.5) for (const node of el.childNodes) {
        if (node.nodeType !== 3 || !node.textContent.trim()) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        for (const b of range.getClientRects()) if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return 'text'
      }
      return ''
    }
    // What is drawn at a point by `hit` or by what holds it, short of what also holds the control: a transparent box in
    // a panel with a fill is the panel's fill to the eye.
    const painter = (hit, el, x, y) => {
      for (let n = hit; n && n.nodeType === 1 && !n.contains(el); n = n.parentElement) { const how = paints(n, x, y); if (how) return [n, how] }
      return null
    }
    // `group` and `byPath` leave out the row and what the cover says: one toast after another over the same button, or
    // the same button in row after row of a list, is one finding.
    const report = (kind, el, r, by, x, y, note) => found.push({ kind, control: describe(el), controlBox: box(r), by: by ? describe(by) : '', byPath: by ? pathOf(by) : '',
      byBox: by ? box(by.getBoundingClientRect()) : '', x: Math.round(x), y: Math.round(y), note: note || '',
      group: [pathOf(el), nameOf(el), roomOf(el)].join('|'), row: el.closest('[data-event-id]')?.dataset.eventId || '' })
    // A bar that stays at the edge of its list while the list scrolls under it: a row under it is scrolled out of sight.
    const stuck = (hit, el) => { for (let n = hit; n && !n.contains(el); n = n.parentElement) if (style(n).position === 'sticky') return true; return false }

    const pressable = []
    const scope = options.scope ? document.querySelector(options.scope) : null
    const all = only ? [only] : document.querySelectorAll(CONTROLS)
    parts.setup = performance.now() - start; parts.all = all.length
    let hitTime = 0
    for (const el of all) {
      if (found.length >= max) break
      if (options.scope && (!scope || !scope.contains(el))) continue
      if (modal && !modal.contains(el) && !el.closest(':popover-open')) continue
      const r = el.getBoundingClientRect()
      if (r.width < 4 || r.height < 4 || r.right <= 0 || r.bottom <= 0 || r.left >= W || r.top >= H) continue
      // A region the size of a quarter of the window is somewhere to scroll or type, not a button.
      if (r.width * r.height > 0.25 * W * H) continue
      // Scrolled out of its list first: the long lists hold most of the controls, and their containers' clips are cached.
      const clip = clipFor(el), own = { l: r.left, t: r.top, r: r.right, b: r.bottom }, v = meet(own, clip.all)
      if (v.r - v.l < 4 || v.b - v.t < 4) continue
      if (isMoving(el) || style(el).pointerEvents === 'none' || el.closest('[inert]') || el.matches(':disabled, [aria-disabled=true]') || !visible(el)) continue
      checked++
      const s = meet(own, clip.soft), cutX = (s.r - s.l) - (v.r - v.l), cutY = (s.b - s.t) - (v.b - v.t)
      if (cutX > 2 || cutY > 2) {
        const by = cutter(el, r)
        report('cut', el, r, by, (v.l + v.r) / 2, (v.t + v.b) / 2, `${Math.round(cutX)}×${Math.round(cutY)} px of it cut by ${by ? 'a container that does not scroll' : 'the window edge'}`)
      }
      // Corners moved in far enough to stay inside a circle of the control's height; a text field only at its centre.
      const field = el.matches('input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=button], [type=submit], [type=reset]), textarea, select, [contenteditable]')
      const inset = Math.max(2, Math.ceil(0.16 * Math.min(r.width, r.height)) + 1)
      const centre = [(v.l + v.r) / 2, (v.t + v.b) / 2]
      const points = field ? [centre] : [centre, [r.left + inset, r.top + inset], [r.right - inset, r.top + inset], [r.left + inset, r.bottom - inset], [r.right - inset, r.bottom - inset]]
      let pressed = true
      for (const [x, y] of points) {
        if (x < v.l || x > v.r || y < v.t || y > v.b) continue
        const t0 = performance.now()
        const hit = document.elementFromPoint(x, y)
        hitTime += performance.now() - t0
        if (!hit || reaches(el, hit)) continue
        if (layerOf(hit, el) || isMoving(hit) || stuck(hit, el)) { pressed = false; break }
        if (nested(el, hit, r)) continue
        const drawn = painter(hit, el, x, y)
        report(drawn ? 'covered' : 'invisible', el, r, drawn ? drawn[0] : hit, x, y, drawn ? `${drawn[1]} is there` : 'draws nothing there')
        pressed = false
        break
      }
      if (pressed) pressable.push([el, r, centre])
    }

    parts.press = performance.now() - start - parts.setup; parts.hits = hitTime
    const seeStart = performance.now()
    if (options.see && pressable.length && found.length < max) {
      // What lets presses through: the elements a rule gives `pointer-events: none`, what is inside them (it inherits),
      // and for a rule on a ::before or ::after, the element that carries it. Set inline it is not found (the app sets it
      // nowhere inline, 2026-12-19). The rules are read again when the sheets change.
      const sheets = [...document.styleSheets], key = sheets.map(item => { try { return item.cssRules.length } catch { return -1 } }).join(',')
      let through = window.__coverThrough
      if (!through || through.key !== key) {
        const selectors = new Set(['[pointer-events="none"]'])
        const walk = rules => { for (const rule of rules) { if (rule.cssRules) walk(rule.cssRules); if (rule.selectorText && rule.style && rule.style.pointerEvents === 'none') selectors.add(rule.selectorText) } }
        for (const item of sheets) { try { walk(item.cssRules) } catch { /* a sheet from elsewhere cannot be read */ } }
        // Each is found through the class its last part names, a list the browser keeps, then matched: one query of them
        // all over the page cost more than the rest of a look.
        const keyed = []
        for (const text of selectors) for (const part of text.split(/,(?![^()]*\))/)) {
          const selector = part.trim(), carrier = selector.replace(/::?(before|after|backdrop|marker|placeholder|selection|first-line|first-letter)\b.*$/i, '').trim()
          if (!carrier) continue
          let flat = carrier
          while (/\([^()]*\)/.test(flat)) flat = flat.replace(/\([^()]*\)/g, '')
          keyed.push([/\.([\w-]+)/.exec(flat.split(/\s*[\s>+~]\s*/).pop())?.[1] || '', carrier, carrier !== selector])
        }
        through = window.__coverThrough = { key, keyed }
      }
      // Only a control such an element (or a part of it, in a small one) overlaps is looked at again.
      const overlaps = [], add = (item, always) => {
        const b = item.getBoundingClientRect()
        if (b.width > 0 && b.height > 0 && b.right > 0 && b.bottom > 0 && b.left < W && b.top < H) overlaps.push([item, b, always])
      }
      for (const [name, selector, pseudo] of through.keyed) {
        let list
        try { list = name ? document.getElementsByClassName(name) : document.querySelectorAll(selector) } catch { continue }
        for (const item of list) {
          try { if (name && !item.matches(selector)) continue } catch { continue }
          const inside = pseudo ? [] : item.getElementsByTagName('*'), small = inside.length <= 60
          // Its ::before or ::after, or a part too big to list, may draw anywhere in it.
          add(item, pseudo || !small)
          if (small) for (const part of inside) add(part, false)
        }
      }
      // Of those, one that is seen and draws something of its own: a fill, a border, a picture or words.
      const draws = item => {
        if (item instanceof SVGElement || /^(IMG|VIDEO|CANVAS|PICTURE)$/.test(item.tagName)) return true
        const s = style(item)
        return alpha(s.backgroundColor) > 0.05 || s.backgroundImage !== 'none' || (s.borderTopStyle !== 'none' && parseFloat(s.borderTopWidth) > 0)
          || [...item.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())
      }
      const counted = new Map(), counts = ([item, , always]) => {
        let value = counted.get(item)
        if (value === undefined) counted.set(item, (value = visible(item) && (always || draws(item))))
        return value
      }
      const suspects = pressable.filter(([el, r]) => overlaps.some(entry => { const [item, b] = entry
        return b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top && !item.contains(el) && !el.contains(item) && counts(entry) }))
      parts.suspects = suspects.length
      // Which of two is drawn on top, worked out from their styles: a hit test cannot see these, and making them
      // hit-testable for a moment (a sheet switched on and off) made the browser look again at what the pointer was
      // over, and the pointerover that followed moved a row's +1 buttons in the middle of a scenario (2026-12-19).
      // The stacking order of CSS 2.1 appendix E, simplified: within the nearest stacking context the two share, each is
      // drawn as the outermost stacking context it is in below that one, else as its nearest positioned element, else in
      // flow; then by z-index, flow under positioned, and by tree order. Two boxes in flow are left alone: a later block's
      // fill is drawn under an earlier block's words.
      const creates = n => {
        const s = style(n)
        return s.position === 'fixed' || s.position === 'sticky' || (s.position !== 'static' && s.zIndex !== 'auto') || Number(s.opacity) < 1
          || s.transform !== 'none' || s.translate !== 'none' || s.scale !== 'none' || s.rotate !== 'none' || s.filter !== 'none' || s.backdropFilter !== 'none'
          || s.mixBlendMode !== 'normal' || s.isolation === 'isolate' || /transform|opacity|filter/.test(s.willChange) || /layout|paint|strict|content/.test(s.contain)
          || (s.zIndex !== 'auto' && !!n.parentElement && /flex|grid/.test(style(n.parentElement).display))
      }
      const itemIn = (el, context) => {
        let outer = null, positioned = null
        for (let n = el; n && n !== context; n = n.parentElement) {
          if (creates(n)) outer = n
          else if (!positioned && style(n).position !== 'static') positioned = n
        }
        const item = outer || positioned
        if (!item) return { layer: -0.5, item: el }
        const z = parseInt(style(item).zIndex, 10)
        return { layer: Number.isNaN(z) ? 0 : z, item }
      }
      const TOP = ':popover-open, dialog:modal, :fullscreen'
      const drawnOver = (b, a) => {
        const topB = b.closest(TOP), topA = a.closest(TOP)
        if (topB !== topA) return !!topB && !topA
        let common = b.parentElement
        while (common && !common.contains(a)) common = common.parentElement
        let context = common
        while (context && context !== document.documentElement && !creates(context)) context = context.parentElement
        for (let depth = 0; depth < 12 && context; depth++) {
          const x = itemIn(b, context), y = itemIn(a, context)
          if (x.layer !== y.layer) return x.layer > y.layer
          if (x.item !== y.item) return x.layer !== -0.5 && !!(y.item.compareDocumentPosition(x.item) & Node.DOCUMENT_POSITION_FOLLOWING)
          context = x.item
        }
        return false
      }
      for (const [el, r, [x, y]] of suspects) {
        if (found.length >= max) break
        for (const entry of overlaps) {
          const [item, b] = entry
          if (x < b.left || x > b.right || y < b.top || y > b.bottom || item.contains(el) || el.contains(item) || !counts(entry)) continue
          if (layerOf(item, el) || isMoving(item) || stuck(item, el) || nested(el, item, r) || !drawnOver(item, el)) continue
          const how = paints(item, x, y)
          if (how) { report('hidden', el, r, item, x, y, `${how} is drawn over it, and a press goes through`); break }
        }
      }
    }
    parts.see = performance.now() - seeStart
    if (still && !only) watch.last = asked
  } catch (error) {
    found.push({ kind: 'error', control: '', controlBox: '', by: '', byBox: '', x: 0, y: 0, note: String(error && error.stack || error).slice(0, 400) })
  }
  return { ms: performance.now() - start, controls: checked, found, parts }
}

/**
 * The page expression for one look at the page; `see` also looks for what is drawn over a control without taking presses.
 * `only`: a page expression for the one element to look at (an action's target), instead of every control.
 */
exports.code = (options = {}, only) => `(${SCAN.toString()})(${JSON.stringify({ ...options, controls: CONTROLS, layers: LAYERS })}${only ? ',' + only : ''})`
/**
 * KALEIDO_COVER=on looks and fails a scenario with what it finds; =report looks and lists it in the log. Off unless
 * asked for, for now: the few milliseconds a look takes made interaction.cjs's "+1 must not rewrite message rows" count
 * a row's `data-entered` (its arrival animation ending inside the window it watches) in some runs, 2026-12-19.
 */
exports.enabled = () => process.env.KALEIDO_COVER === 'on' || process.env.KALEIDO_COVER === 'report'
/** Whether a finding fails the scenario (not KALEIDO_COVER=report). */
exports.failing = () => exports.enabled() && process.env.KALEIDO_COVER !== 'report'
/**
 * The hover walk's surfaces are looked at unless KALEIDO_COVER=off: each is a still state the walk set up, and a look
 * there adds nothing to a moment a scenario times.
 */
exports.onWalk = () => process.env.KALEIDO_COVER !== 'off'

// What each page was found with, kept until the scenario's end: a finding fails the scenario there, after its own checks.
const stores = new WeakMap()
const storeOf = contents => {
  let store = stores.get(contents)
  if (!store) stores.set(contents, (store = { found: new Map(), ms: 0, scans: 0, controls: 0 }))
  return store
}
/** Keeps what one look found, under the state the page was in (`state`: what the scenario was about to do or had waited for). */
exports.record = (contents, result, state) => {
  if (!result || !contents) return
  const store = storeOf(contents)
  store.scans++; store.ms += result.ms; store.controls += result.controls
  if (result.parts) { store.parts ??= {}; for (const [key, value] of Object.entries(result.parts)) store.parts[key] = (store.parts[key] ?? 0) + value }
  for (const item of result.found) {
    const key = `${item.kind}|${item.group ?? item.control}|${item.byPath ?? item.by}`
    const seen = store.found.get(key)
    if (!seen) store.found.set(key, { ...item, state: String(state).replace(/\s+/g, ' ').slice(0, 160), count: 1, rows: item.row ? [item.row] : [] })
    else {
      seen.count++
      if (item.row && !seen.rows.includes(item.row)) seen.rows.push(item.row)
    }
  }
}
/** One look now, recorded under `state`; `asked`: whether to look (by default, when KALEIDO_COVER asks for it). */
exports.scan = async (ui, contents, state, options = {}, asked = exports.enabled()) => {
  if (!asked) return []
  const result = await ui.evaluate(exports.code(options))
  exports.record(contents, result, state)
  return result ? result.found : []
}
const WHAT = { covered: 'is under', invisible: 'is under an element that draws nothing but takes the press:', hidden: 'is drawn over by', cut: 'is cut off by', error: 'could not be checked' }
/** One line per finding: the control and its box, what is over it and its box, where, and the first state it was seen in. */
exports.format = list => list.map(item => item.kind === 'error' ? `the check failed (${item.state}): ${item.note}`
  : `[${item.kind}] ${item.control} ${item.controlBox} ${WHAT[item.kind]} ${item.by ? `${item.by} ${item.byBox}` : 'the window edge'} at (${item.x},${item.y}): ${item.note}; first ${item.state}`
    + (item.count > 1 ? `, seen ${item.count} times` : '') + (item.rows?.length > 1 ? ` in ${item.rows.length} rows` : ''))
/** What was found in `contents` since the last call, and the time the looks took. */
exports.take = contents => {
  const store = storeOf(contents), list = [...store.found.values()]
  store.found.clear()
  return { list, ms: store.ms, scans: store.scans, controls: store.controls }
}
// The scenario running now, from the integration process's own report (tests/integration.cjs), for the message.
const scenario = () => {
  try { return JSON.parse(readFileSync(process.env.KALEIDO_TEST_REPORT, 'utf8')).cases.findLast(item => item.ok === undefined)?.name ?? '' }
  catch { return '' }
}
/** Throws with every finding in `contents`; prints how long the looks took. */
exports.assertClear = contents => {
  if (!exports.enabled()) return
  const { list, ms, scans, controls } = exports.take(contents), name = scenario()
  const parts = Object.fromEntries(Object.entries(storeOf(contents).parts ?? {}).map(([key, value]) => [key, Math.round(value)]))
  const stats = `cover${name ? ` (${name})` : ''}: ${scans} looks at ${controls} controls took ${Math.round(ms)} ms in the page ${JSON.stringify(parts)}`
  if (scans) console.log(stats)
  const message = list.length ? `${name ? `In ${name}: c` : 'C'}ontrols a viewer cannot press where they are drawn, or cannot see where they are pressed (${list.length}):\n  ${exports.format(list).join('\n  ')}` : ''
  // KALEIDO_COVER_LOG=<file>: every scenario's times and findings, kept apart from the shared integration log.
  if (process.env.KALEIDO_COVER_LOG && scans) appendFileSync(process.env.KALEIDO_COVER_LOG, [stats, message].filter(Boolean).join('\n') + '\n')
  if (!list.length) return
  // KALEIDO_COVER=report lists them and goes on: a survey of every scenario, which stops at its first failure otherwise.
  if (process.env.KALEIDO_COVER === 'report') console.log('cover report: ' + message)
  else throw Error(message)
}
exports.SCAN = SCAN
exports.CONTROLS = CONTROLS
exports.LAYERS = LAYERS
