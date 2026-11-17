import { useRef, useState } from 'react'
import { errorMessage } from './errorText'

export function usePlayerTransfer() {
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const run = async (label: string, action: () => Promise<unknown>): Promise<void> => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    try { await action() }
    catch (err) { setError(`${label}失败：${errorMessage(err)}`) }
    finally { lock.current = false; setBusy(false) }
  }
  return { run, busy, error }
}
