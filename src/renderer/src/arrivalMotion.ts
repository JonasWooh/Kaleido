export const ARRIVAL_SLIDE = 'arrival-slide'

/** Move only the chunks a reader can see during a small live arrival. The scrollbar and the
 * scroll listener stay at the real end throughout. No animation frame callback writes scrollTop. */
export function createArrivalMotion() {
  let tail: HTMLElement | null = null
  let animations: Animation[] = []
  let distance = 0

  // getComputedTiming includes easing. A second batch starts exactly where the first one is now.
  function stop(): number {
    if (!animations.length) return 0
    const progress = animations[0].effect?.getComputedTiming().progress
    for (const animation of animations) animation.cancel()
    animations = []
    return progress == null ? 0 : distance * (1 - progress)
  }

  function reset(): number {
    tail = null
    return stop()
  }

  function remember(list: HTMLElement): void {
    const last = list.lastElementChild?.lastElementChild
    const row = last?.classList.contains('event-chunk') && last.firstElementChild?.lastElementChild
    tail = row instanceof HTMLElement ? row : null
  }

  function follow(list: HTMLElement, eligible: boolean, previousHeight: number, keepAtEnd: () => void): void {
    const previous = tail
    remember(list)
    // A filtered message or a count changing in place should not restart an ongoing slide.
    if (tail === previous) { keepAtEnd(); return }
    const remaining = stop()
    const stream = list.lastElementChild!
    const last = stream.lastElementChild
    const slide = eligible && !!previous?.isConnected && !!tail && !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches
    stream.toggleAttribute('data-flow', slide)
    keepAtEnd()
    if (!slide || !previous || !last || !list.scrollTop || list.clientHeight !== previousHeight) return
    const area = list.getBoundingClientRect()
    if (area.right <= 0 || area.left >= innerWidth || area.bottom <= 0 || area.top >= innerHeight) return

    // The live window also drops rows at the top, so the change in scrollHeight cannot tell us
    // how far the old rows moved. Measure from the former tail, ignoring its own entrance transform.
    const oldBottom = previous.parentElement!.getBoundingClientRect().top + previous.offsetTop +
      previous.offsetHeight + parseFloat(getComputedStyle(previous).marginBottom)
    distance = Math.min(list.scrollTop, last.getBoundingClientRect().bottom - oldBottom + remaining)
    if (distance <= 1 || distance > Math.min(160, area.height * 0.28)) return
    const chunks: Element[] = []
    for (let chunk: Element | null = last; chunk && chunk.getBoundingClientRect().bottom > area.top - distance - 20; chunk = chunk.previousElementSibling) {
      chunks.push(chunk)
    }
    animations = chunks.map(chunk => chunk.animate(
      { transform: [`translateY(${distance}px)`, 'translateY(0)'] },
      { duration: 146, easing: 'cubic-bezier(.33333, 1, .66667, 1)' },
    ))
    // Transforms move titles under a resting pointer even if scrollTop didn't change.
    if (animations.length) list.dispatchEvent(new CustomEvent(ARRIVAL_SLIDE, { bubbles: true, detail: animations[0] }))
  }

  return { follow, remember, reset }
}
