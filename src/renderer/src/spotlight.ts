const SPOTLIGHT_MS = 1100
const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>()

/** Brings a column into view and pulses its outline, so the eye can find it. */
export function spotlightRoom(roomId: number, options: { focusInput?: boolean } = {}): void {
  const slot = document.querySelector<HTMLElement>(`.room-slot[data-room-id="${roomId}"]`)
  if (!slot) return
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  slot.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: calm ? 'instant' : 'smooth' })
  if (options.focusInput) slot.querySelector<HTMLTextAreaElement>('.danmaku-input textarea:not(:disabled)')?.focus({ preventScroll: true })
  if (calm) return
  // Restarting the animation needs the class gone for one style pass.
  slot.classList.remove('is-spotlight')
  void slot.offsetWidth
  slot.classList.add('is-spotlight')
  clearTimeout(timers.get(slot))
  timers.set(slot, setTimeout(() => slot.classList.remove('is-spotlight'), SPOTLIGHT_MS))
}
