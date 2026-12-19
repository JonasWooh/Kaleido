/**
 * A page this page opens and draws itself (option B of plan-video-in-dom): the picture window, and the overlay's
 * picture. It is the same origin and the same process, so React renders into it through a portal and a room's picture
 * there is a mirror of the player that stays in this page.
 */
export interface ChildDocument { window: Window; mount: HTMLElement; dispose(): void }

/** A style sheet of this page's head that child pages get; `data-main-only` marks ones that serve this page alone (the focus and wall transitions). */
const mirrors = (node: Node, head: Node): node is HTMLElement => {
  if (node.nodeType !== 1 || node.parentNode !== head) return false
  const element = node as HTMLElement
  const tag = element.tagName.toUpperCase()
  return (tag === 'STYLE' || tag === 'LINK' && element.getAttribute('rel') === 'stylesheet') && !('mainOnly' in element.dataset)
}

/**
 * The child's document gets this page's styles, and keeps getting them (development replaces style elements on edit).
 * Only what changed is copied: a sheet added or removed, the text of one style, an attribute of a link. Copying them all
 * again made each child parse the whole bundle on every change, and a copied link could go unstyled for a frame.
 * Exported for tests/overlay-page.test.ts.
 */
export function mirrorStyles(target: Document, source: Document = document, Observer: typeof MutationObserver = MutationObserver): () => void {
  const head = source.head
  const clones = new Map<Node, HTMLElement>()
  const add = (node: HTMLElement): void => {
    if (clones.has(node)) return
    const clone = target.importNode(node, true)
    clone.dataset.mirrored = ''
    // In this page's order, which the cascade depends on: before the copy of the next mirrored sheet, else last.
    let before: HTMLElement | null = null
    for (let next = node.nextElementSibling; next && !before; next = next.nextElementSibling) before = clones.get(next) ?? null
    target.head.insertBefore(clone, before)
    clones.set(node, clone)
  }
  const drop = (node: Node): void => { clones.get(node)?.remove(); clones.delete(node) }
  for (const node of head.children) if (mirrors(node, head)) add(node)
  const observer = new Observer(records => {
    try {
      for (const record of records) {
        if (record.type === 'childList' && record.target === head) {
          for (const node of record.removedNodes) drop(node)
          for (const node of record.addedNodes) if (mirrors(node, head)) add(node)
          continue
        }
        // Inside a sheet: its text (a style's text node or its children replaced), or one of its attributes.
        const owner = record.type === 'characterData' ? record.target.parentNode : record.target
        const clone = owner && clones.get(owner)
        if (!clone) continue
        if (record.type === 'attributes') {
          const name = record.attributeName!, value = (owner as HTMLElement).getAttribute(name)
          if (value === null) clone.removeAttribute(name); else clone.setAttribute(name, value)
        } else clone.textContent = owner.textContent
      }
    } catch { /* the window is closing */ }
  })
  observer.observe(head, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href', 'media', 'disabled'] })
  return () => observer.disconnect()
}

/** Gives a freshly opened `about:blank` this page's styles, theme and a mount point; `className` marks its root. */
export function prepareChildWindow(win: Window, { title, className }: { title: string; className: string }): ChildDocument {
  const doc = win.document, root = doc.documentElement
  doc.title = title
  // Relative addresses in copied style sheets resolve as they do here: an `about:blank` takes its opener's base URL.
  // No `<base>` of its own: it also takes this page's CSP, whose `base-uri 'none'` refuses one (and logs the refusal).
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
