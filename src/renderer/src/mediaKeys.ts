import { STORAGE_KEYS } from '../../shared/storageKeys'

export function onMac(): boolean { return /^Mac/.test(navigator.platform) }
export function followSystemPause(): boolean {
  if (!onMac()) return true
  try { return localStorage.getItem(STORAGE_KEYS.systemPause) === 'true' } catch { return false }
}
export function saveSystemPause(value: boolean): void {
  if (onMac() && value !== followSystemPause()) localStorage.setItem(STORAGE_KEYS.systemPause, String(value))
}

type Output = Pick<HTMLMediaElement, 'paused' | 'isConnected' | 'ended' | 'error' | 'seeking' | 'currentTime' | 'play'> & EventTarget

/** A direct pause can interrupt a live decoder on a Mac output change.
 * Count consecutive interruptions without playback, not devices switched per second.
 * Only listen for time updates while waiting for a recovery to prove itself. */
export function watchOutputPause(el: Output, shouldPlay: () => boolean): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let generation = 0, attempts = 0, position = 0
  const advanced = () => {
    if (el.paused || el.seeking || el.currentTime <= position) return
    attempts = 0
    el.removeEventListener('timeupdate', advanced)
  }
  const recover = () => {
    const current = ++generation
    clearTimeout(timer)
    if (!el.paused || !shouldPlay() || attempts >= 3) return
    const resume = (retry: boolean) => {
      if (!el.paused || !el.isConnected || el.ended || el.error || !shouldPlay()) return
      if (retry) attempts++
      position = el.currentTime
      el.addEventListener('timeupdate', advanced)
      void el.play().catch(() => {
        if (current === generation && retry) timer = setTimeout(() => resume(false), 500)
      })
    }
    timer = setTimeout(() => resume(true), 100)
  }
  el.addEventListener('pause', recover)
  return () => {
    generation++
    clearTimeout(timer)
    el.removeEventListener('pause', recover)
    el.removeEventListener('timeupdate', advanced)
  }
}

/** MediaSession belongs to the document. A room may stop or change its title while another room is in front. */
type Session = Pick<MediaSession, 'metadata' | 'setActionHandler'>
export interface MediaKeyRoom {
  /** 下一首: back to the live edge. */
  next: () => void
  /**
   * 暂停, as the bar's own button: the stream stops and the bar says so. Returns what plays the room again, for the 播放
   * key; it must do nothing once the room has been played (or closed) some other way.
   */
  pause: () => (() => void) | void
}
interface Source extends MediaKeyRoom { metadata: MediaMetadata | null }
interface Keys {
  /** The rooms heard in this document, oldest first; the newest gets 下一首 and shows its title. */
  sources: Source[]
  /** What the last 暂停 key stopped, played again by the 播放 key. */
  held: (() => void)[]
}
const sessions = new WeakMap<Session, Keys>()
const OWN = ['nexttrack', 'pause', 'play'] as const
const NONE = ['seekbackward', 'seekforward', 'seekto', 'previoustrack'] as const

function set(session: Session, action: MediaSessionAction, handler: MediaSessionActionHandler | null): void {
  try { session.setActionHandler(action, handler) } catch { /* unsupported action */ }
}

/**
 * Without handlers of its own, Chromium pauses and plays the media elements itself on the system's 播放/暂停 key: the
 * picture stops while the bar still says it plays and the stream keeps coming in. The keys go the bar's way instead.
 */
function own(session: Session): Keys {
  const existing = sessions.get(session)
  if (existing) return existing
  const keys: Keys = { sources: [], held: [] }
  sessions.set(session, keys)
  set(session, 'nexttrack', () => keys.sources.at(-1)?.next())
  // Every room heard here stops: one key press is silence, as with any other player.
  set(session, 'pause', () => {
    const held = keys.sources.map(source => source.pause()).filter(resume => typeof resume === 'function')
    if (held.length) keys.held = held
  })
  // Only what the 暂停 key stopped, oldest first, so the newest of them takes the keys again.
  set(session, 'play', () => {
    const held = keys.held
    keys.held = []
    for (const resume of held) resume()
    settle(session, keys)
  })
  for (const action of NONE) set(session, action, null)
  return keys
}

/** Nothing heard and nothing held: the keys go back to the browser. */
function settle(session: Session, keys: Keys): void {
  if (keys.sources.length || keys.held.length || sessions.get(session) !== keys) return
  sessions.delete(session)
  for (const action of OWN) set(session, action, null)
}

export function claimMediaKeys(session: Session, room: MediaKeyRoom) {
  const keys = own(session), sources = keys.sources
  // Something is heard again: what an earlier 暂停 key stopped is no longer what 播放 would bring back.
  keys.held = []
  const source: Source = { ...room, metadata: null }
  sources.push(source)
  const show = (): void => {
    try { session.metadata = sources.at(-1)?.metadata ?? null } catch { /* optional */ }
  }
  return {
    update(metadata: MediaMetadata | null): void {
      source.metadata = metadata
      if (sources.at(-1) === source) show()
    },
    release(): void {
      const index = sources.indexOf(source)
      if (index < 0) return
      sources.splice(index, 1)
      if (index === sources.length) show()
      settle(session, keys)
    },
  }
}
