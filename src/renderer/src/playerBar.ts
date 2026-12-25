import { useLayoutEffect, useRef, useState } from 'react'

/** In order of removal. The menus use the same controlled values as the bar. */
export const FOLD_BUFFER = 1, FOLD_LATENCY = 2, FOLD_QUALITY = 3

/** Observe natural sizes, including the folded controls. A folded item leaves the flex line but
 * keeps its intrinsic width, so a font change or a new list of qualities needs no trial layout.
 * Focus and fullscreen have a wrapping bar. A small wall tile already hides its secondary controls. */
export function usePlayerBar(wrap: boolean) {
  const bar = useRef<HTMLDivElement>(null)
  const [fold, setFold] = useState(0)
  useLayoutEffect(() => {
    const row = bar.current
    if (!row || wrap) return
    const view = row.ownerDocument.defaultView!
    const controls = () => row.querySelectorAll<HTMLElement>(':scope > :not(.live-player-spacer, .live-player-seek, [popover])')
    const measure = () => {
      if (!row.getClientRects().length) return
      const style = view.getComputedStyle(row)
      const gap = parseFloat(style.columnGap)
      // The flexible spacer takes what is left. Count its two neighbouring gaps even at zero width.
      let available = parseFloat(style.width) - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const optional = [0, 0, 0, 0]
      for (const item of controls()) {
        if (!item.getClientRects().length) continue
        const css = view.getComputedStyle(item)
        const width = parseFloat(css.width) + parseFloat(css.marginLeft) + parseFloat(css.marginRight) + gap
        if (item.dataset.fold) optional[Number(item.dataset.fold)] = width
        else available -= width
      }
      let need = optional[FOLD_BUFFER] + optional[FOLD_LATENCY] + optional[FOLD_QUALITY]
      let level = 0
      while (need > available && level < FOLD_QUALITY) need -= optional[++level]
      setFold(level)
    }
    const sizes = new view.ResizeObserver(measure)
    const observe = () => {
      sizes.disconnect()
      sizes.observe(row)
      for (const child of controls()) sizes.observe(child, { box: 'border-box' })
      measure()
    }
    const children = new view.MutationObserver(observe)
    children.observe(row, { childList: true })
    observe()
    return () => { sizes.disconnect(); children.disconnect() }
  }, [wrap])
  return { bar, fold: wrap ? 0 : fold }
}
