// Whether a menu, popover or panel fits: nothing in it is wider than its box, no text is cut off by a box that clips it,
// and no switch or icon sits on top of its own label. Truncating with an ellipsis is fine when the full text is in a
// title (the app's tooltip shows it). Runs in the page; `problems` returns plain strings for the assertion message.
// Rows made to scroll sideways (a strip of sticker packs); a half-shown last item there is how one sees it scrolls.
const SCROLLERS = '.emoticon-tabs'
const probe = `(() => {
  const describe = el => {
    let s = el.tagName.toLowerCase()
    if (typeof el.className === 'string' && el.className.trim()) s += '.' + el.className.trim().split(/\\s+/).join('.')
    const label = el.getAttribute('aria-label')
    if (label) s += '[' + label + ']'
    const text = (el.textContent || el.getAttribute('placeholder') || '').trim().replace(/\\s+/g, ' ')
    return text ? s + ' 「' + text.slice(0, 24) + (text.length > 24 ? '…' : '') + '」' : s
  }
  const shown = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const clipsX = el => getComputedStyle(el).overflowX !== 'visible'
  // An ellipsis whose full text is one hover away.
  const truncatesWithTitle = (el, text = el.textContent) => {
    if (getComputedStyle(el).textOverflow !== 'ellipsis') return false
    const holder = el.closest('[title],[data-tip-title]')
    const full = holder && (holder.getAttribute('title') || holder.getAttribute('data-tip-title') || '')
    return !!full && full.includes(text.trim().slice(0, 8))
  }
  const font = el => { const s = getComputedStyle(el); return s.fontStyle + ' ' + s.fontWeight + ' ' + s.fontSize + ' ' + s.fontFamily }
  const canvas = document.createElement('canvas').getContext('2d')
  const textWidth = (el, text) => { canvas.font = font(el); return canvas.measureText(text).width }
  const contentWidth = el => { const s = getComputedStyle(el); return el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) }
  // How much of a select's content box is its arrow and not text. Chromium keeps a different amount per system (about
  // 20 px with the Windows theme, less with the Mac's), so it is measured: a twin of the select beside it, with the same
  // classes and so the same style, holding one known option and left to take its own width, is that text plus the arrow.
  const arrowWidth = el => {
    const twin = el.cloneNode(false), option = document.createElement('option'), sample = '测量 Mm'
    option.textContent = sample; twin.append(option)
    twin.removeAttribute('id'); twin.removeAttribute('aria-label')
    twin.style.cssText = 'position:absolute;visibility:hidden;width:auto;min-width:0;max-width:none;flex:none'
    el.after(twin)
    try { return Math.max(0, contentWidth(twin) - textWidth(twin, sample)) } finally { twin.remove() }
  }
  const textRects = scope => {
    const out = [], walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim() || !node.parentElement || !shown(node.parentElement)) continue
      const range = document.createRange(); range.selectNodeContents(node)
      for (const rect of range.getClientRects()) if (rect.width > 0.5 && rect.height > 0.5) out.push({ node, rect })
    }
    return out
  }
  const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
  return root => {
    const problems = []
    const r = root.getBoundingClientRect()
    if (r.left < -0.5 || r.right > innerWidth + 0.5) problems.push('outside the window: ' + describe(root) + ' ' + Math.round(r.left) + '…' + Math.round(r.right) + ' of ' + innerWidth)
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (!shown(el) || el instanceof SVGElement || el.tagName === 'OPTION') continue
      // Wider content than the box (text that does not wrap, a fixed or min-content width, a child grid that cannot shrink).
      if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && !truncatesWithTitle(el) && !el.matches(${JSON.stringify(SCROLLERS)}))
        problems.push('content wider than its box (' + el.scrollWidth + ' > ' + el.clientWidth + '): ' + describe(el))
      if (el.tagName === 'INPUT' && !el.value && el.placeholder && ['text', 'search', ''].includes(el.getAttribute('type') ?? '')) {
        const need = textWidth(el, el.placeholder), have = contentWidth(el)
        if (need > have + 1 && !truncatesWithTitle(el, el.placeholder)) problems.push('placeholder cut off (' + Math.round(need) + ' > ' + Math.round(have) + '): ' + describe(el))
      }
      if (el.tagName === 'SELECT' && el.selectedOptions[0]) {
        // With a CSS arrow the whole content box is for text. Forced colours use the system picker.
        const css = getComputedStyle(el), native = matchMedia('(forced-colors: active)').matches
        if (!native && (css.appearance !== 'none' || css.backgroundImage === 'none' ||
          css.backgroundPositionX !== 'calc(100% - 6px)' || css.backgroundSize !== '14px 14px' ||
          parseFloat(css.paddingLeft) < 8 || parseFloat(css.paddingRight) < 6 + 14 + 4 || css.textOverflow !== 'ellipsis'))
          problems.push('select needs space for its text and chevron: ' + describe(el) + ' ' + css.padding + ' ' + css.backgroundPositionX + ' ' + css.backgroundSize)
        const text = el.selectedOptions[0].textContent, need = textWidth(el, text) + (native ? arrowWidth(el) : 0), have = contentWidth(el)
        if (need > have + 1 && !truncatesWithTitle(el, text)) problems.push('selected option cut off (' + Math.round(need) + ' > ' + Math.round(have) + '): ' + describe(el))
      }
    }
    // Text cut off by any box between it and the root that clips it (or by the window).
    for (const { node, rect } of textRects(root)) {
      let truncated = false
      for (let clip = node.parentElement; clip; clip = clip === root ? null : clip.parentElement) {
        if (!clipsX(clip)) continue
        // Truncated on purpose here; the boxes further out only see what this one shows.
        if (truncatesWithTitle(clip)) { truncated = true; break }
        const c = clip.getBoundingClientRect(), left = c.left + clip.clientLeft, right = left + clip.clientWidth
        if (rect.left >= left - 1 && rect.right <= right + 1) continue
        problems.push('text cut off by ' + describe(clip) + ': 「' + node.textContent.trim().slice(0, 24) + '」 ' + Math.round(rect.left) + '…' + Math.round(rect.right) + ' outside ' + Math.round(left) + '…' + Math.round(right))
        break
      }
      if (!truncated && (rect.left < -1 || rect.right > innerWidth + 1)) problems.push('text outside the window: 「' + node.textContent.trim().slice(0, 24) + '」')
    }
    // A switch or an icon on top of its own label.
    for (const widget of root.querySelectorAll('.pop-menu-switch, input[type=checkbox], input[type=radio], svg')) {
      if (!shown(widget)) continue
      const owner = widget.closest('button, label, [role=menuitem], [role=menuitemcheckbox]')
      if (!owner || !root.contains(owner)) continue
      const box = widget.getBoundingClientRect()
      for (const { node, rect } of textRects(owner)) {
        if (widget.contains(node) || !hit(box, rect)) continue
        // Range includes the hidden tail after an ellipsis. Only the label's painted box can overlap an icon.
        const label = node.parentElement
        if (clipsX(label) && truncatesWithTitle(label) && !hit(box, label.getBoundingClientRect())) continue
        problems.push('label under ' + describe(widget) + ': 「' + node.textContent.trim().slice(0, 24) + '」 in ' + describe(owner))
      }
    }
    return [...new Set(problems)]
  }
})()`

/** Problems of every shown element matching `selector`. */
exports.problems = (ui, selector) => ui.evaluate(`(()=>{const check=${probe};
  return [...document.querySelectorAll(${JSON.stringify(selector)})].filter(el=>el.getClientRects().length).flatMap(el=>check(el))})()`)

exports.assertFits = async (ui, selector, label) => {
  const found = await exports.problems(ui, selector)
  if (found.length) throw Error(`${label}: ${selector} does not fit\n  ${found.join('\n  ')}`)
}
