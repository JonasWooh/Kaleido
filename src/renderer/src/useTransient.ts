import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * A message that clears itself after `ms` unless shown with `sticky` (errors stay until the next action).
 * Showing a new value restarts the timer; `undefined` clears immediately.
 */
export function useTransient<T>(ms = 2400): [T | undefined, (value: T | undefined, sticky?: boolean) => void] {
  const [value, setValue] = useState<T>()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const show = useCallback((next: T | undefined, sticky = false) => {
    clearTimeout(timer.current)
    setValue(next)
    if (next !== undefined && !sticky) timer.current = setTimeout(() => setValue(undefined), ms)
  }, [ms])
  return [value, show]
}
