import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * For a slider whose value is applied in another process and only then reported back. While the user moves it, the
 * control shows what they chose; once the report catches up (or stops arriving) it shows the reported value again.
 */
export function useDraftValue(reported: number, holdMs = 600): [shown: number, edit: (next: number) => void] {
  const [draft, setDraft] = useState<number>()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (draft === undefined || Math.abs(reported - draft) >= 0.005) return
    clearTimeout(timer.current)
    setDraft(undefined)
  }, [reported, draft])
  const edit = useCallback((next: number) => {
    setDraft(next)
    // A refused or lost change must not leave the control showing a value that was never applied.
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setDraft(undefined), holdMs)
  }, [holdMs])
  return [draft ?? reported, edit]
}
