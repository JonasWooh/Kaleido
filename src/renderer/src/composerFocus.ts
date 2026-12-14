export const COMPOSER_FOCUS_INPUT = 'composer:focus-input'
/** Sent to the monitor wall with a room id: open that tile's input and give it the keyboard. */
export const WALL_SEND_OPEN = 'wall:send-open'

/** The wall's tile at `index` (the order its tiles are drawn in); false when there is none. */
export function openWallSend(index: number): boolean {
  const wall = document.querySelector<HTMLElement>('.monitor-wall:not([hidden])')
  const roomId = Number(wall?.querySelector<HTMLElement>(`.wall-tile[data-index="${index}"]`)?.dataset.roomId)
  if (!wall || !Number.isSafeInteger(roomId) || roomId <= 0) return false
  wall.dispatchEvent(new CustomEvent(WALL_SEND_OPEN, { detail: roomId }))
  return true
}

/** Navigation preserves a collapsed composer; an explicit input shortcut opens it. */
export function focusRoomComposer(slot: Element | null, expand = false): void {
  const composer = slot?.querySelector<HTMLElement>('.composer')
  if (!composer) return
  if (expand) { composer.dispatchEvent(new Event(COMPOSER_FOCUS_INPUT)); return }
  const target = composer.querySelector<HTMLElement>('.composer-toggle[aria-expanded="false"]')
    ?? composer.querySelector<HTMLTextAreaElement>('.danmaku-input textarea:not(:disabled)')
    ?? composer.querySelector<HTMLElement>('.composer-toggle')
  target?.focus({ preventScroll: true })
}
