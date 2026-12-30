interface Group {
  stack: HTMLElement
  cards: HTMLElement[]
  height: number
  tallest: number
}

/** Show the newest complete notices that fit. Older ones stay reachable
 * by scrolling and in tab order. offsetTop is relative to the list and
 * ignores the entrance animation. */
function fit(group: Group, available: number): void {
  const { stack, height, cards } = group
  if (height <= available) {
    stack.style.removeProperty('max-height')
    stack.removeAttribute('data-scroll')
    return
  }
  const first = cards.find(card => height - card.offsetTop <= available)
  const room = first ? height - first.offsetTop : Math.floor(available)
  stack.style.maxHeight = room + 'px'
  stack.toggleAttribute('data-scroll', true)
}

// The three lists hang below the bar. Use their layout boxes, independent of
// the animation. A stack beside a list can keep its corner. Underneath one,
// leave room for at least one complete notice and scroll older ones.
function placeBesideMenu(region: HTMLElement, menu: HTMLElement, groups: Group[], gap: number, bottom: number): void {
  const parent = menu.offsetParent!.getBoundingClientRect()
  const start = parent.top + menu.offsetTop
  const left = parent.left + menu.offsetLeft
  const stacks = groups.map(group => {
    const box = group.stack.getBoundingClientRect()
    return { group, below: box.right > left && box.left < left + menu.offsetWidth }
  })
  const height = document.documentElement.clientHeight
  const tallest = Math.max(0, ...stacks.map(({ group, below }) => below ? group.tallest : 0))
  const active = document.activeElement
  const focused = active instanceof HTMLElement && menu.contains(active) ? active : null
  const padding = parseFloat(getComputedStyle(menu).paddingTop)
  const row = (focused ?? menu.querySelector<HTMLElement>('button, input'))?.offsetHeight ?? 0
  const available = height - Math.ceil(start) - gap - tallest
  const inset = Math.min(bottom, available - row - 2 * padding)
  region.style.bottom = inset > 0 ? inset + 'px' : ''
  region.style.top = Math.ceil(start) + 'px'
  const room = region.clientHeight
  menu.style.setProperty('--notice-limit', (room - gap - tallest) + 'px')
  const used = menu.offsetHeight + gap
  for (const { group, below } of stacks) {
    group.stack.style.marginTop = below ? used + 'px' : ''
    fit(group, below ? room - used : room)
  }
  focused?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
}

/** Only observe rooms while ordinary notices are present. Neither a new
 * message nor scrolling the timeline schedules positioning work. */
export function watchToastPosition(region: HTMLElement, avoidComposer: boolean): () => void {
  const rooms = avoidComposer ? document.querySelector<HTMLElement>('.rooms') : null
  const toolbar = document.querySelector<HTMLElement>('.topbar')
  let menu: HTMLElement | undefined
  let columns: HTMLElement[] = []
  let frame = 0, press: number | undefined
  function clearMenu(): void {
    if (!menu) return
    menu.style.removeProperty('--notice-limit')
    sizes.unobserve(menu)
    region.removeAttribute('data-menu')
    region.style.removeProperty('top')
    for (const stack of region.querySelectorAll<HTMLElement>('.toast-stack')) stack.style.removeProperty('margin-top')
  }
  function place(): void {
    frame = 0
    if (press !== undefined) return
    const current = toolbar?.querySelector<HTMLElement>('.reserve-popover:not([inert]), .layout-popover:not([inert])')
    // Keep its space until the exit finishes. ResizeObserver sees the
    // removal, including an immediate close with reduced motion.
    const panel = current?.offsetParent ? current : menu?.offsetParent ? menu : undefined
    if (panel !== menu) {
      clearMenu()
      menu = panel
      if (menu) {
        sizes.observe(menu)
        region.toggleAttribute('data-menu', true)
      }
      region.style.removeProperty('bottom')
    }
    const groups = Array.from(region.querySelectorAll<HTMLElement>(':scope > .toast-stack')).map(stack => {
      const list = stack.firstElementChild as HTMLElement
      const cards = Array.from(list.children) as HTMLElement[]
      return { stack, cards, height: list.offsetHeight, tallest: Math.max(0, ...cards.map(card => card.offsetHeight)) }
    })
    const gap = parseFloat(getComputedStyle(region).rowGap)
    const height = document.documentElement.clientHeight
    const notices = groups.find(group => group.stack.dataset.position === 'bottom-right')
    let top = 0, bottom = 0
    if (rooms && notices) {
      const bounds = notices.stack.getBoundingClientRect()
      for (const column of columns) {
        const box = column.getBoundingClientRect()
        if (!box.width || box.left >= bounds.right || box.right <= bounds.left) continue
        const area = column.querySelector(':scope > .composer')?.getBoundingClientRect()
        if (area && area.top < Math.min(box.bottom, height) && area.bottom > Math.max(box.top, 0)) {
          bottom = Math.max(bottom, height - Math.max(box.top, area.top) + 2)
        }
        const list = column.querySelector(':scope > .event-list')
        if (list) top = Math.max(top, list.getBoundingClientRect().top)
      }
    }
    if (menu) {
      placeBesideMenu(region, menu, groups, gap, bottom)
      return
    }
    const shared = groups.length > 1 && groups.every(group => getComputedStyle(group.stack).position !== 'absolute')
    if (rooms && notices) {
      // Leave space for one complete card in each group, even when the
      // expanded draft has scrolled to the top of a short column.
      const minimum = shared ? gap + groups.reduce((sum, group) => sum + group.tallest, 0) : notices.tallest
      const inset = Math.min(height - minimum - 16, bottom)
      region.style.bottom = inset > 0 ? inset + 'px' : ''
    }
    const bounds = region.getBoundingClientRect()
    for (const group of groups) {
      const other = shared && groups.find(item => item !== group)
      // Share evenly unless the other corner needs less than half.
      const room = bounds.height - gap
      const available = other ? Math.max(group.tallest, room - Math.min(other.height, Math.max(room / 2, other.tallest))) : bounds.height
      const above = group === notices ? Math.max(group.tallest, bounds.bottom - top) : bounds.height
      fit(group, Math.min(available, above))
    }
    // Leaving a menu for a notice can resize the list after the focus
    // event. Keep that keyboard destination visible in the new viewport.
    const active = document.activeElement
    if (active?.matches(':focus-visible') && region.contains(active)) {
      active.closest('.toast')?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    }
  }
  // A clearance change can resize the observed lists. Do reads and writes
  // together in the next frame, not inside ResizeObserver delivery.
  const schedule = () => { frame ||= requestAnimationFrame(place) }
  const sizes = new ResizeObserver(schedule)
  const unbind = () => {
    for (const column of columns) column.removeEventListener('scroll', schedule)
    sizes.disconnect()
  }
  function bind(): void {
    unbind()
    sizes.observe(region)
    if (menu) sizes.observe(menu)
    if (toolbar) sizes.observe(toolbar)
    for (const stack of region.children) {
      sizes.observe(stack)
      sizes.observe(stack.firstElementChild!)
    }
    if (rooms) {
      sizes.observe(rooms)
      columns = Array.from(rooms.querySelectorAll<HTMLElement>('.room-slot > .room-column'))
      for (const column of columns) {
        column.addEventListener('scroll', schedule)
        sizes.observe(column)
        for (const part of column.children) sizes.observe(part)
      }
    }
    if (frame) cancelAnimationFrame(frame)
    place()
  }
  // A notice press dismisses the open panel at pointerdown. Keep its
  // button under the pointer until the browser decides click or cancel.
  const down = (event: PointerEvent): void => {
    if (menu && event.isPrimary && event.button === 0) press = event.pointerId
  }
  const release = (event: Event): void => {
    if (press === undefined || (event instanceof PointerEvent && event.pointerId !== press)) return
    press = undefined
    schedule()
  }
  const listeners = new AbortController()
  const options = { capture: true, signal: listeners.signal }
  region.addEventListener('pointerdown', down, options)
  window.addEventListener('pointerup', release, options)
  window.addEventListener('pointercancel', release, options)
  window.addEventListener('blur', release, { signal: listeners.signal })
  // React commits the expanded button and the list together. Size both
  // before painting, without waiting for the list's first animated frame.
  const popup = new MutationObserver(() => {
    if (frame) cancelAnimationFrame(frame)
    place()
  })
  if (toolbar) popup.observe(toolbar, { subtree: true, attributeFilter: ['aria-expanded'] })
  const layout = new MutationObserver(bind)
  layout.observe(region, { childList: true })
  if (rooms) {
    layout.observe(rooms, { childList: true })
    rooms.addEventListener('scroll', schedule)
  }
  bind()
  return () => {
    unbind()
    if (frame) cancelAnimationFrame(frame)
    layout.disconnect()
    popup.disconnect()
    listeners.abort()
    clearMenu()
    rooms?.removeEventListener('scroll', schedule)
    region.style.removeProperty('bottom')
  }
}
