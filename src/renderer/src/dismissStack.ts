import { useEffect, useRef } from 'react'

type Entry = { close: () => void; closeFully: () => void }

/** Open pop-ups that manage their own visibility, topmost last. Escape pressed anywhere closes the last one first. */
const stack: Entry[] = []

/**
 * `closeFully` is for a pop-up whose Escape only steps back inside it (a menu leaving its rename field): when everything
 * is cleared at once, it closes instead.
 */
export function useDismissable(open: boolean, close: () => void, closeFully?: () => void): void {
  const latest = useRef({ close, closeFully })
  latest.current = { close, closeFully }
  useEffect(() => {
    if (!open) return
    const entry: Entry = { close: () => latest.current.close(), closeFully: () => (latest.current.closeFully ?? latest.current.close)() }
    stack.push(entry)
    return () => {
      const at = stack.indexOf(entry)
      if (at >= 0) stack.splice(at, 1)
    }
  }, [open])
}

export function dismissTop(): boolean {
  const top = stack.at(-1)
  top?.close()
  return top !== undefined
}

/**
 * Closes every open pop-up once. Closing sets React state, so an entry leaves the stack only after the next commit:
 * looping on `dismissTop` until the stack is empty would never end.
 */
export function dismissAll(): void {
  for (const entry of stack.slice().reverse()) entry.closeFully()
}
