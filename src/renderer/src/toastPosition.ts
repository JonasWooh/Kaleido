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

/** Only observe rooms while ordinary notices are present. Neither a new
 * message nor scrolling the timeline schedules positioning work. */
export function watchToastPosition(region: HTMLElement, avoidComposer: boolean): () => void {
  const rooms = avoidComposer ? document.querySelector<HTMLElement>('.rooms') : null
  let columns: HTMLElement[] = []
  let frame = 0
  function place(): void {
    frame = 0
    const groups = Array.from(region.querySelectorAll<HTMLElement>(':scope > .toast-stack')).map(stack => {
      const list = stack.firstElementChild as HTMLElement
      const cards = Array.from(list.children) as HTMLElement[]
      return { stack, cards, height: list.offsetHeight, tallest: Math.max(0, ...cards.map(card => card.offsetHeight)) }
    })
    const shared = groups.length > 1 && groups.every(group => getComputedStyle(group.stack).position !== 'absolute')
    const gap = parseFloat(getComputedStyle(region).rowGap)
    const notices = groups.find(group => group.stack.dataset.position === 'bottom-right')
    let top = 0, bottom = 0
    if (rooms && notices) {
      const bounds = notices.stack.getBoundingClientRect()
      const height = document.documentElement.clientHeight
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
    rooms?.removeEventListener('scroll', schedule)
    region.style.removeProperty('bottom')
  }
}
