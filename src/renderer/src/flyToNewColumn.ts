import { pageHidden } from './playerMode'
const FLIGHT_MS = 460

/**
 * A copy of a directory card's avatar travels to the column that is being opened for that room. The drawer the card
 * sits in covers or blurs most of the row behind it, so without this nothing shows where the room went.
 *
 * One element, one compositor animation, removed when it ends. It goes to the avatar's place in the room's column if
 * that has already arrived, otherwise in the newest placeholder column, or to the nearest edge of the row when the
 * column is scrolled out of view.
 */
export function flyToNewColumn(source: Element | null | undefined, roomId: number): void {
  if (!(source instanceof HTMLElement) || pageHidden() || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const from = source.getBoundingClientRect()
  if (!from.width) return
  const ghost = source.cloneNode(true) as HTMLElement
  // The placeholder is committed with the click's own state update, so one of the two is in the document by the next
  // frame: the placeholder, or the column itself when the room answered at once.
  requestAnimationFrame(() => {
    const placeholders = document.querySelectorAll<HTMLElement>('.rooms > .room-placeholder:not(.is-error)')
    const to = (document.querySelector(`.rooms > .room-slot[data-room-id="${roomId}"] .room-avatar`) ?? placeholders[placeholders.length - 1]?.querySelector('.skeleton-avatar'))?.getBoundingClientRect()
    const row = document.querySelector('.rooms')?.getBoundingClientRect()
    if (!to?.width || !row) return
    const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high))
    const x = clamp(to.left + to.width / 2, row.left + 24, row.right - 24), y = clamp(to.top + to.height / 2, row.top + 24, row.bottom - 24)
    ghost.classList.add('avatar-ghost')
    Object.assign(ghost.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` })
    document.body.append(ghost)
    const landed = `translate(${Math.round(x - from.left - from.width / 2)}px, ${Math.round(y - from.top - from.height / 2)}px) scale(${(to.width / from.width).toFixed(3)})`
    const remove = (): void => ghost.remove()
    ghost.animate([{ transform: 'none', opacity: 1 }, { transform: landed, opacity: 1, offset: 0.78 }, { transform: landed, opacity: 0 }],
      { duration: FLIGHT_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'forwards' }).finished.then(remove, remove)
  })
}
