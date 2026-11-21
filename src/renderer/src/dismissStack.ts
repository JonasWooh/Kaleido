import { useEffect, useRef } from 'react'

/** Open pop-ups that manage their own visibility, topmost last. Escape pressed anywhere closes the last one first. */
const stack: (() => void)[] = []

export function useDismissable(open: boolean, close: () => void): void {
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    if (!open) return
    const entry = (): void => latest.current()
    stack.push(entry)
    return () => { stack.splice(stack.indexOf(entry), 1) }
  }, [open])
}

export function dismissTop(): boolean {
  const top = stack.at(-1)
  top?.()
  return top !== undefined
}
