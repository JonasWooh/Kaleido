export const PLAYBACK_START_TIMEOUT_MS = 30_000

/** `HTMLMediaElement.play()` may stay pending forever when media never becomes playable. */
export function awaitPlaybackStart(play: () => void | Promise<void>, signal: AbortSignal, timeout = PLAYBACK_START_TIMEOUT_MS): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (ok: boolean, error?: unknown): void => {
      if (settled) return
      settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort)
      if (ok) resolve(); else reject(error)
    }
    const abort = (): void => finish(false, new DOMException('Playback attempt cancelled', 'AbortError'))
    const timer = setTimeout(() => finish(false, new Error(`视频连接超时：${Math.max(1, Math.round(timeout / 1000))} 秒内未开始播放，请刷新重试`)), timeout)
    if (signal.aborted) { abort(); return }
    signal.addEventListener('abort', abort, { once: true })
    Promise.resolve().then(() => { if (!settled) return play() }).then(() => finish(true), error => finish(false, error))
  })
}
