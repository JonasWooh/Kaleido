export const COMPOSER_FOCUS_INPUT = 'composer:focus-input'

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
