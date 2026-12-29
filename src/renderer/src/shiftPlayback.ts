import { STARVED_MS } from './streamRetry'

/**
 * The FLV reader signals the end when the last bytes have been sent. An
 * updateend still queued in the muxer can append the last audio or video
 * samples after that, reopening the MediaSource. Signal the end of this
 * finite source again once both tracks finish, so Chromium plays the tail.
 * Each seek and each new recording uses a different source.
 */
export function finishReopenedRecording(source: MediaSource): void {
  const finish = (): void => {
    if (source.readyState !== 'open') return
    for (const track of source.sourceBuffers) {
      if (track.updating) {
        track.addEventListener('updateend', finish, { once: true })
        return
      }
    }
    source.endOfStream()
  }
  source.addEventListener('sourceended', () => source.addEventListener('sourceopen', finish), { once: true })
}

export interface ShiftPosition { at: number; when: number; moving: boolean; startMs: number }

/**
 * The decoder starts at a keyframe at or before the requested place. Once that place is buffered,
 * seek to it and report positions on the recording's clock.
 */
export function watchShift(video: HTMLVideoElement, startMs: number, targetMs: number, events: {
  sent: () => boolean
  tick: () => void
  position: (value: ShiftPosition) => void
  drained: () => void
  stalled: () => void
}): () => void {
  let landing: number | undefined = (targetMs - startMs) / 1000
  if (landing < 0.05) landing = undefined
  let last = -1, moving = false, told = 0, lastHeld = -1, progress = performance.now(), appended = progress
  let drySince: number | undefined
  const timer = setInterval(() => {
    events.tick()
    const ranges = video.buffered, held = ranges.length ? ranges.end(ranges.length - 1) : 0
    const time = video.currentTime, now = performance.now(), sent = events.sent()
    const moves = !video.paused && !video.seeking && last >= 0 && time > last + 0.05
    if (lastHeld !== held) { appended = now; drySince = undefined }
    if (moves || video.paused || lastHeld !== held) progress = now
    last = time
    lastHeld = held
    // An infinite-duration MediaSource may never dispatch ended. Require an empty, stable tail after EOS.
    // A paused element or a stalled mid-stream buffer cannot advance the recording to another file.
    if (!sent || !held || video.paused || video.seeking || held - time > 0.1) drySince = undefined
    else drySince ??= now
    if ((sent && video.ended) || (drySince !== undefined && now - drySince >= 400)) {
      clearInterval(timer)
      events.drained()
      return
    }
    if (now - progress >= STARVED_MS) {
      clearInterval(timer)
      events.stalled()
      return
    }
    if (landing !== undefined) {
      // Sending can finish before the last fragments have been appended to the MediaSource.
      if (held && !video.paused && (held >= landing + 0.2 || (sent && now - appended >= 500))) {
        video.currentTime = Math.min(landing, Math.max(0, held - 0.05))
        landing = undefined
      }
      return
    }
    if (moves !== moving || now - told >= 1000 || !told) {
      moving = moves
      told = now
      events.position({ at: startMs + time * 1000, when: Date.now(), moving, startMs })
    }
  }, 250)
  return () => clearInterval(timer)
}
