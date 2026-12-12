const watched = new WeakSet<Document>()

/**
 * Marks a document's root with `player-fullscreen` while one of its pictures is in HTML fullscreen; the styles hide the
 * rest of the page by it (integrations.css).
 *
 * This used to be a style rule alone, `body:has(.player-surface .live-player-stage:fullscreen) > #root`. A `:has()` on
 * the body makes every change anywhere in the page a possible change of the body's style: each batch of messages then
 * had the browser look for what it might affect in the whole document, re-test the rule against all of it (the slowest
 * selector of the page by far, 0.6 ms a time in a trace) and restyle everything any other `:has()` rule names, about
 * a hundred elements. With the CPU slowed two or four times the page drew a tenth to a fifth more frames without it
 * (measured 2026-12-01, docs/low-frames-2026-12-01.md). tests/style-rules.test.ts keeps such rules out.
 *
 * The listener stays for as long as the document lives. It must not go with the component that asked for it: a picture
 * removed while in fullscreen ends the fullscreen after its own listeners are gone, and the page would stay hidden.
 */
export function watchPlayerFullscreen(doc: Document): void {
  if (watched.has(doc)) return
  watched.add(doc)
  const sync = (): void => { doc.documentElement.classList.toggle('player-fullscreen', Boolean(doc.fullscreenElement?.matches('.player-surface .live-player-stage'))) }
  doc.addEventListener('fullscreenchange', sync)
  sync()
}
