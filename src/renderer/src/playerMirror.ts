/**
 * The picture of a room in a window this page opened (option B). The room's own `<video>` stays in this page and goes
 * on decoding and sounding; the other window shows `captureStream()` of it in a muted element, so nothing reconnects.
 *
 * What Chromium does, and what follows from it:
 * - `captureStream()` leaves a listener on the element for good. Whenever the element loads a new source (a reconnect,
 *   another quality, the next round-play item, coming back from sound only) that listener adds the new source's tracks
 *   to the same stream; the old tracks stay in it, frozen, and are neither ended nor removed. An element playing that
 *   stream keeps showing the old, frozen track. So the stream is captured once per source element, and the mirror is
 *   given the newest video track each time one arrives (a stream of its own with just that track).
 * - `loadstart` and `emptied` only say that a change has begun; the new track exists once the element has its metadata
 *   again. The old track is stopped at `emptied`, the new one is taken when the stream announces it.
 * - A captured track costs work for as long as it lives, shown or not. Tracks are stopped when no window shows the
 *   room, and sound is never captured: the mirror is muted, the sound comes from the source.
 * - A stream cannot be asked for new tracks of the source it already has. Showing the room again later therefore takes
 *   a new `captureStream()`; the stream before it is kept only to stop whatever its listener still adds.
 * A watchdog covers a mirror that stops for a reason not listed here: while the source runs and the window is drawn, a
 * mirror that presents no frame for a second is captured anew, and given a new element if that does not help. E4's
 * rehearsal saw one such stop in 22 background stretches, with no cause found; the watchdog's counts are in the probe.
 */
export interface MirrorProbe {
  captures: number; tracks: number; error?: string; live: boolean; frames: number; width: number; height: number
  /** Frames this window presented, and how often the watchdog had to bring a stalled picture back. */
  presented: number; recaptured: number; remade: number
}
export interface Mirror { slot: HTMLElement; readonly video: HTMLVideoElement; probe(): MirrorProbe; dispose(): void }

type Capturable = HTMLVideoElement & { captureStream(): MediaStream }
type Viewer = (track: MediaStreamTrack | undefined) => void
interface Capture {
  source: Capturable
  stream?: MediaStream
  track?: MediaStreamTrack
  viewers: Set<Viewer>
  /** How often the element was captured, and how many video tracks its mirrors were given. */
  captures: number
  tracks: number
  error?: string
  settle?: ReturnType<typeof setTimeout>
}
const captures = new WeakMap<HTMLVideoElement, Capture>()
const WATCH_MS = 500
/** The source has shown new frames for this long while the mirror showed none: capture again. */
const STALLED_MS = 1000
/** How long the stream is given to announce the tracks of a newly loaded source before the element is captured anew. */
const SETTLE_MS = 80

const isLive = (track: MediaStreamTrack | undefined): boolean => track?.readyState === 'live'
function release(stream: MediaStream | undefined, keep?: MediaStreamTrack): void {
  // Stopping a captured track ends that copy only; the source element plays on.
  for (const track of stream?.getTracks() ?? []) if (track !== keep) { track.stop(); stream!.removeTrack(track) }
}

function captureOf(source: Capturable): Capture {
  let capture = captures.get(source)
  if (capture) return capture
  const created: Capture = capture = { source, viewers: new Set(), captures: 0, tracks: 0 }
  captures.set(source, created)
  // The old source's track shows nothing any more; the notice over the picture stands on black meanwhile.
  source.addEventListener('emptied', () => { clearTimeout(created.settle); if (created.track) { release(created.stream); select(created, undefined) } })
  const loaded = (): void => {
    if (!created.viewers.size || isLive(created.track)) return
    // The stream's own listener normally announces the new tracks a moment after the metadata; if not, start over.
    clearTimeout(created.settle)
    created.settle = setTimeout(() => ensure(created), SETTLE_MS)
  }
  for (const event of ['loadedmetadata', 'loadeddata', 'playing', 'resize']) source.addEventListener(event, loaded)
  return created
}

function select(capture: Capture, track: MediaStreamTrack | undefined): void {
  if (capture.track === track) return
  capture.track = track
  if (track) capture.tracks++
  for (const viewer of capture.viewers) viewer(track)
}

/** A stream gained tracks (or was just made): keep its newest video track for the mirrors, stop everything else. */
function adopt(capture: Capture, stream: MediaStream): void {
  if (capture.stream !== stream || !capture.viewers.size) { release(stream); return }
  const newest = stream.getVideoTracks().filter(isLive).at(-1)
  release(stream, newest)
  if (newest) { clearTimeout(capture.settle); select(capture, newest) }
  else if (!isLive(capture.track)) select(capture, undefined)
}

function fresh(capture: Capture): void {
  const before = capture.stream
  capture.stream = undefined
  release(before)
  let stream: MediaStream
  try { stream = capture.source.captureStream() }
  // A native MP4 loaded without CORS cannot be captured. LivePlayer loads round-play with `crossOrigin` in option B.
  catch (reason) { capture.error = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason); select(capture, undefined); return }
  capture.error = undefined; capture.captures++; capture.stream = stream
  stream.addEventListener('addtrack', () => adopt(capture, stream))
  adopt(capture, stream)
}

function ensure(capture: Capture): void {
  if (!capture.viewers.size || isLive(capture.track)) return
  const source = capture.source
  // No picture to show yet (still loading, or sound only).
  if (source.readyState < HTMLMediaElement.HAVE_METADATA || !source.videoWidth) return
  fresh(capture)
}

export function createMirror(container: HTMLElement, slot: HTMLElement): Mirror {
  const make = (): HTMLVideoElement => {
    const element = slot.ownerDocument.createElement('video')
    element.className = 'player-mirror'
    element.muted = true; element.defaultMuted = true; element.autoplay = true; element.playsInline = true; element.disablePictureInPicture = true
    return element
  }
  let video = make()
  slot.append(video)
  let capture: Capture | undefined, disposed = false
  // What the watchdog goes by: frames this window has actually presented, not frames the element merely received.
  let sourceFrames = -1, sourceMovedAt = 0, presentedAt = 0, shownAt = 0, presented = 0
  let recaptured = 0, remade = 0, attempts = 0, nextAttemptAt = 0
  let attached: MediaStream | null = null, resumed = false
  const follow = (element: HTMLVideoElement): void => {
    const frame = (): void => {
      if (disposed || element !== video) return
      presented++; presentedAt = performance.now(); attempts = 0; resumed = false
      element.requestVideoFrameCallback(frame)
    }
    element.requestVideoFrameCallback(frame)
  }
  follow(video)
  const show: Viewer = track => {
    if (disposed) return
    shownAt = presentedAt = performance.now()
    attached = track ? new MediaStream([track]) : null
    video.srcObject = attached
    if (track) void video.play().catch(() => { /* the watchdog looks again */ })
  }
  const attach = (): void => {
    const source = container.querySelector('video') as Capturable | null
    if (!source || source === capture?.source) return
    detach()
    capture = captureOf(source)
    capture.viewers.add(show)
    if (isLive(capture.track)) show(capture.track)
    else ensure(capture)
  }
  function detach(): void {
    if (!capture) return
    capture.viewers.delete(show)
    if (!capture.viewers.size) { clearTimeout(capture.settle); release(capture.stream); capture.track = undefined }
    capture = undefined
  }
  // The player mounts its <video> a moment after the first surface asks for the room.
  const watch = setInterval(() => {
    if (disposed) return
    if (!capture || !capture.source.isConnected) { attach(); return }
    const source = capture.source, now = performance.now()
    const frames = source.getVideoPlaybackQuality().totalVideoFrames
    if (frames !== sourceFrames) { sourceFrames = frames; sourceMovedAt = now }
    const sourceRuns = !source.paused && source.videoWidth > 0 && now - sourceMovedAt < WATCH_MS * 2
    if (!sourceRuns) return
    if (!isLive(capture.track)) { ensure(capture); return }
    // A window that is not being drawn (covered by a full-screen program, the screen locked) presents nothing either;
    // that is not the mirror's fault and passes by itself.
    if (slot.ownerDocument.visibilityState !== 'visible') return
    // The mirror has no independent pause action. If the compositor let go
    // of its element, the original captured track is still live. Reattach it
    // once, without adding another captureStream listener to the source.
    if (!resumed && (video.paused || video.srcObject !== attached || !attached?.active)) {
      resumed = true
      if (video.srcObject !== attached || !attached?.active) show(capture.track)
      else void video.play().catch(() => { /* the normal watchdog still runs */ })
      return
    }
    if (now - presentedAt <= STALLED_MS || now - shownAt <= STALLED_MS || now < nextAttemptAt) return
    // Stalled although the source runs and a live track is attached. First a new capture; if the picture still does
    // not come, a new element; then again, less and less often.
    attempts++
    nextAttemptAt = now + Math.min(30_000, STALLED_MS * 2 ** attempts)
    if (attempts % 2 === 1) { recaptured++; console.warn('[player] 小窗画面停住，已重新捕获'); fresh(capture) }
    else {
      remade++; console.warn('[player] 小窗画面仍未恢复，已重建镜像元素')
      const next = make(), track = capture.track
      video.srcObject = null; video.replaceWith(next); video = next
      follow(video); show(track)
    }
  }, WATCH_MS)
  attach()
  return {
    slot, get video() { return video },
    probe: () => ({ captures: capture?.captures ?? 0, tracks: capture?.tracks ?? 0, error: capture?.error, live: isLive(capture?.track), presented, recaptured, remade,
      frames: video.getVideoPlaybackQuality().totalVideoFrames, width: video.videoWidth, height: video.videoHeight }),
    dispose() {
      if (disposed) return
      disposed = true
      clearInterval(watch)
      detach()
      // The other window may already be closing; its nodes are then gone with it.
      try { video.srcObject = null; video.remove() } catch { /* nothing left to clean */ }
    },
  }
}