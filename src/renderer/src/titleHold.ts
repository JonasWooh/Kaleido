/** What TitleTooltip.tsx needs of the element it describes. */
export type TitleHolder = Pick<HTMLElement, 'getAttribute' | 'setAttribute' | 'dataset'>

/**
 * Takes the element's title while the styled bubble describes it: the text goes to `data-tip-title` and the title is
 * left empty, which keeps the browser from drawing its own bubble (for this element and for any titled one around it).
 *
 * Empty rather than removed, so that the app taking its title away meanwhile can be told apart from ours: removing an
 * attribute that is not there changes nothing and is not reported, and the old title used to be written back when the
 * pointer left (2026-12-17: 「回到顶部」 stayed on 「我的收藏」 at the top of the list until it was scrolled again).
 */
export function holdTitle(element: TitleHolder, title: string): void {
  element.dataset.tipTitle = title
  element.setAttribute('title', '')
}

/**
 * The app wrote the title while it was held (a mutation observed). Returns the text held now; unset when the title
 * was taken away, and then nothing is given back on release.
 */
export function retakeTitle(element: TitleHolder): string | undefined {
  const text = element.getAttribute('title')
  if (text === null) {
    delete element.dataset.tipTitle
    return undefined
  }
  element.dataset.tipTitle = text
  if (text) element.setAttribute('title', '')
  return text
}

/** The pointer or focus has left: the title held is given back, unless the app took it away meanwhile. */
export function releaseTitle(element: TitleHolder): void {
  const held = element.dataset.tipTitle
  delete element.dataset.tipTitle
  if (held !== undefined && element.getAttribute('title') === '') element.setAttribute('title', held)
}
