import type { StreamInfo } from '@shared/player'

/** Long archives can have several MiB of sample tables before the first frame. Live FLV keeps its 30 s limit. */
export const ROUND_START_TIMEOUT_MS = 90_000

export function roundPosition(round: NonNullable<StreamInfo['round']>, duration: number, now = Date.now()): number {
  const position = round.position + Math.max(0, now - round.syncedAt) / 1000
  return Math.max(0, Math.min(position, (Number.isFinite(duration) && duration > 0 ? duration : round.duration) - 0.25))
}

function mediaEvent(video: HTMLMediaElement, event: 'loadedmetadata' | 'seeked', start: () => void, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => { video.removeEventListener(event, ready); video.removeEventListener('error', error); signal.removeEventListener('abort', abort) }
    const ready = () => { cleanup(); resolve() }
    const error = () => { cleanup(); reject(new Error('轮播视频加载失败')) }
    const abort = () => { cleanup(); reject(new DOMException('播放已停止', 'AbortError')) }
    if (signal.aborted) { abort(); return }
    video.addEventListener(event, ready, { once: true }); video.addEventListener('error', error, { once: true }); signal.addEventListener('abort', abort, { once: true })
    try { start() } catch (reason) { cleanup(); reject(reason) }
  })
}

/** Metadata must be known before seeking; abort always removes listeners, including a pending start timeout. */
export async function playRound(video: HTMLMediaElement, url: string, round: NonNullable<StreamInfo['round']>, signal: AbortSignal, capturable = false): Promise<void> {
  await mediaEvent(video, 'loadedmetadata', () => {
    // Option B mirrors the picture with captureStream(), which refuses an element holding cross-origin data. The
    // stream protocol answers with `Access-Control-Allow-Origin`; the attribute has to be there before the address.
    if (capturable) video.crossOrigin = 'anonymous'
    video.src = url; video.load()
  }, signal)
  if (signal.aborted) throw new DOMException('播放已停止', 'AbortError')
  video.currentTime = roundPosition(round, video.duration)
  await video.play()
  // A slow CDN seek may itself take seconds after metadata is ready. Correct that startup drift once;
  // never enter a continuous chase loop or seek to the end of an archive's download buffer.
  const current = roundPosition(round, video.duration)
  if (!signal.aborted && current - video.currentTime > 3) {
    await mediaEvent(video, 'seeked', () => { video.currentTime = current }, signal)
    if (!signal.aborted) await video.play()
  }
}
