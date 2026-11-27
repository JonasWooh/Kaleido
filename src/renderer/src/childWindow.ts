/**
 * A page this page opens and draws itself (option B of plan-video-in-dom): the picture window, and the overlay's
 * picture. It is the same origin and the same process, so React renders into it through a portal and a room's picture
 * there is a mirror of the player that stays in this page.
 */
export interface ChildDocument { window: Window; mount: HTMLElement; dispose(): void }

/** The child's document gets this page's styles, and keeps getting them (development replaces style elements on edit). */
function mirrorStyles(target: Document): () => void {
  const copy = (): void => {
    for (const old of target.head.querySelectorAll('[data-mirrored]')) old.remove()
    for (const node of document.head.querySelectorAll<HTMLElement>('style, link[rel="stylesheet"]')) {
      const clone = target.importNode(node, true)
      clone.dataset.mirrored = ''
      target.head.append(clone)
    }
  }
  copy()
  let queued = false
  const observer = new MutationObserver(() => {
    if (queued) return
    queued = true
    queueMicrotask(() => { queued = false; try { copy() } catch { /* the window is closing */ } })
  })
  observer.observe(document.head, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href', 'media', 'disabled'] })
  return () => observer.disconnect()
}

/** Gives a freshly opened `about:blank` this page's styles, theme and a mount point; `className` marks its root. */
export function prepareChildWindow(win: Window, { title, className }: { title: string; className: string }): ChildDocument {
  const doc = win.document, root = doc.documentElement
  doc.title = title
  // Relative addresses in copied style sheets resolve as they do here.
  const base = doc.createElement('base')
  base.href = document.baseURI
  doc.head.append(base)
  root.lang = document.documentElement.lang
  root.className = `${className} players-in-dom`
  const follow = (): void => {
    for (const name of ['theme', 'palette'] as const) {
      const value = document.documentElement.dataset[name]
      if (value) root.dataset[name] = value; else delete root.dataset[name]
    }
  }
  follow()
  const themes = new MutationObserver(follow)
  themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] })
  const stopStyles = mirrorStyles(doc)
  doc.body.style.margin = '0'
  const mount = doc.createElement('div')
  mount.id = 'root'
  doc.body.append(mount)
  return { window: win, mount, dispose: () => { themes.disconnect(); stopStyles() } }
}
