import { useLayoutEffect, useRef, useState } from 'react'
import { type RecordingFile, recordingUrl } from '@shared/recordingLibrary'
import { FADE_MS, sleepLevel } from '@shared/sleep'
import { loadLibrary, loadHls, teardown, teardownHls, workerEnabled } from './mediaPlayers'
import { claimMediaKeys } from './mediaKeys'
import { usePlayback } from './usePlayback'

export interface LocalVolume { muted: boolean; volume: number; heldBy?: string }
export function retireRecording(id: string): void {
  void window.api.player.recording(id, 'paused').catch(() => {})
}

/** Local playback is outside the room limit. Share the document's media
 * keys, global silence and sleep deadline without selecting a live room. */
function useOutput(video: React.RefObject<HTMLVideoElement | null>, id: string, level: LocalVolume, title: string, advance: () => boolean) {
  const { recording, sleep } = usePlayback()
  const next = useRef(advance)
  useLayoutEffect(() => { next.current = advance }, [advance])
  const stopped = useRef(false)
  const control = recording?.id === id ? recording.status : undefined
  const until = sleep?.fade ? sleep.at : undefined
  const actual = useRef(level.volume)

  useLayoutEffect(() => {
    const element = video.current!
    let last = '', keys: ReturnType<typeof claimMediaKeys> | undefined, closed = false
    const report = (status: 'sound' | 'quiet' | 'paused') => {
      if (status === last) return
      last = status
      void window.api.player.recording(id, status).catch(() => {})
      if (status !== 'sound') { keys?.release(); keys = undefined; return }
      if (!keys && navigator.mediaSession) {
        keys = claimMediaKeys(navigator.mediaSession, {
          next: () => {},
          pause: () => {
            if (element.paused) return
            element.pause()
            return () => { if (!closed && element.paused) void element.play().catch(() => {}) }
          },
        })
        if (typeof MediaMetadata === 'function') keys.update(new MediaMetadata({ title }))
      }
    }
    const changed = () => {
      if (element.volume !== actual.current) level.volume = element.volume
      if (level.heldBy === id && element.muted) {
        keys?.release(); keys = undefined; last = ''
        return
      }
      delete level.heldBy
      level.muted = element.muted
      if (!element.paused) report(level.muted || !level.volume ? 'quiet' : 'sound')
    }
    const paused = () => {
      delete level.heldBy
      report('paused')
    }
    // At the file boundary Chromium emits pause before ended. Let ended
    // decide whether the same source is about to resume on another file.
    const pause = () => { if (!element.ended) paused() }
    const ended = () => { if (!next.current()) paused() }
    element.muted = level.muted
    element.volume = level.volume
    element.addEventListener('play', changed)
    element.addEventListener('volumechange', changed)
    element.addEventListener('pause', pause)
    element.addEventListener('ended', ended)
    return () => {
      closed = true
      element.removeEventListener('play', changed)
      element.removeEventListener('volumechange', changed)
      element.removeEventListener('pause', pause)
      element.removeEventListener('ended', ended)
      keys?.release()
    }
  }, [id, video, level, title])

  useLayoutEffect(() => {
    const element = video.current!
    if (control === 'stop') {
      stopped.current = true
      element.pause()
      retireRecording(id)
    }
    if (control === 'held') { level.heldBy = id; level.muted = element.muted = true }
    if (control === 'quiet' && level.heldBy === id) delete level.heldBy
    if (control === 'sound' && level.heldBy === id) { delete level.heldBy; level.muted = element.muted = false }
  }, [control, id, video, level])

  useLayoutEffect(() => {
    const element = video.current!
    let timer: ReturnType<typeof setTimeout>
    const step = () => {
      const now = Date.now()
      actual.current = element.volume = sleepLevel(level.volume, until, now)
      if (until && until > now) timer = setTimeout(step, Math.max(100, until - now - FADE_MS))
    }
    step()
    return () => clearTimeout(timer)
  }, [until, video, level])
  return stopped
}

export function RecordingPlayer({ source, file, level, title, advance }: {
  source: string; file: RecordingFile; level: LocalVolume; title: string; advance: () => boolean
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState(false)
  const stopped = useOutput(video, source, level, title, advance)
  const { id, bytes, format, indexed } = file
  useLayoutEffect(() => {
    const element = video.current!
    let dispose: (() => void) | undefined, closed = false
    const stop = () => {
      if (closed) return
      closed = true
      element.pause()
      dispose?.()
    }
    const failed = () => {
      if (closed) return
      stop()
      retireRecording(source)
      setError(true)
    }
    const start = async () => {
      if (format === 'mp4') {
        element.src = recordingUrl(id)
        dispose = () => { element.removeAttribute('src'); element.load() }
      } else if (format === 'ts' && indexed) {
        const Hls = await loadHls()
        if (closed) return
        const player = new Hls({ enableWorker: workerEnabled(), maxBufferLength: 8, maxMaxBufferLength: 12, backBufferLength: 8 })
        dispose = () => teardownHls(player)
        player.on(Hls.Events.ERROR, (_, event) => { if (event.fatal) failed() })
        player.loadSource(recordingUrl(id, true))
        player.attachMedia(element)
      } else {
        const mpegts = await loadLibrary()
        if (closed) return
        const player = mpegts.createPlayer({ type: format === 'ts' ? 'mpegts' : 'flv', url: recordingUrl(id), isLive: false, filesize: bytes },
          { enableWorker: workerEnabled(), enableWorkerForMSE: false, lazyLoad: true, lazyLoadMaxDuration: 12, lazyLoadRecoverDuration: 5,
            autoCleanupSourceBuffer: true, autoCleanupMaxBackwardDuration: 25, autoCleanupMinBackwardDuration: 10 })
        dispose = () => teardown(player)
        player.on(mpegts.Events.ERROR, failed)
        player.attachMediaElement(element)
        player.load()
      }
      if (!closed && !stopped.current) await element.play().catch(error => {
        if (closed) return
        if (error.name === 'NotAllowedError') retireRecording(source)
        else if (error.name !== 'AbortError') failed()
      })
    }
    element.addEventListener('error', failed)
    void start().catch(failed)
    return () => {
      element.removeEventListener('error', failed)
      stop()
    }
  }, [source, id, bytes, format, indexed, stopped])

  return <>
    <video ref={video} playsInline controls controlsList="nodownload noremoteplayback" disablePictureInPicture
      aria-label={title} hidden={error}/>
    {error && <p role="alert" className="error">无法播放这段录像，请检查文件或在文件夹中打开</p>}
    {!error && format === 'ts' && !indexed && <span className="hint">这段 TS 录像只支持顺序播放</span>}
  </>
}
