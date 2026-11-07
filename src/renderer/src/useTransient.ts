import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * A message that clears itself after `ms`. `keep` overrides that for one message:
 * `true` stays until the next action, a number is how long this one stays.
 * Showing a new value restarts the timer; `undefined` clears immediately.
 */
export function useTransient<T>(ms = 2400): [T | undefined, (value: T | undefined, keep?: true | number) => void] {
  const [value, setValue] = useState<T>()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const show = useCallback((next: T | undefined, keep?: true | number) => {
    clearTimeout(timer.current)
    setValue(next)
    if (next !== undefined && keep !== true) timer.current = setTimeout(() => setValue(undefined), keep ?? ms)
  }, [ms])
  return [value, show]
}
