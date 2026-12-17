import { useRef, useState } from 'react'
import { errorMessage } from './errorText'
import { useTransient } from './useTransient'

/** How long a failed 小窗 or 收回 says so over the picture, as the 回看 notices do. */
export const TRANSFER_ERROR_MS = 5000

export function usePlayerTransfer() {
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, showError] = useTransient<string>(TRANSFER_ERROR_MS)
  const run = async (label: string, action: () => Promise<unknown>): Promise<void> => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    showError(undefined)
    try { await action() }
    catch (err) { showError(`${label}失败：${errorMessage(err)}`) }
    finally { lock.current = false; setBusy(false) }
  }
  return { run, busy, error }
}
