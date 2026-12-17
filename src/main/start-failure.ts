interface StartFailureDeps {
  /** Writes the log now: the process ends right after. */
  flushLog: () => void
  logFile: string
  showError: (title: string, content: string) => void
  exit: (code: number) => void
}

/**
 * Setting the app up after `ready` threw. Without a window the process would stay hidden and hold the single-instance
 * lock, so starting again would only reach it and do nothing. It ends instead; a downloaded version that never showed
 * its window is given up at the next start (code-bundle.ts).
 */
export function startFailed(error: unknown, deps: StartFailureDeps): void {
  console.error('[fatal] start-up failed', error)
  deps.flushLog()
  const reason = error instanceof Error ? error.message : String(error)
  try { deps.showError('Kaleido 无法启动', `${reason}\n\n日志：${deps.logFile}`) } catch { /* the exit below matters more */ }
  deps.exit(1)
}
