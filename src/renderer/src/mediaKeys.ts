/** MediaSession belongs to the document. A room may stop or change its title while another room is in front. */
type Session = Pick<MediaSession, 'metadata' | 'setActionHandler'>
interface Source { next: () => void; metadata: MediaMetadata | null }
const sessions = new WeakMap<Session, Source[]>()

export function claimMediaKeys(session: Session, next: () => void) {
  let sources = sessions.get(session)
  if (!sources) {
    sources = []
    sessions.set(session, sources)
    const queue = sources
    // The newest audible player owns the keys. Muting or closing it hands them back to its predecessor.
    try { session.setActionHandler('nexttrack', () => queue.at(-1)?.next()) } catch { /* unsupported action */ }
    for (const action of ['seekbackward', 'seekforward', 'seekto', 'previoustrack'] as const) {
      try { session.setActionHandler(action, null) } catch { /* unsupported action */ }
    }
  }
  const source: Source = { next, metadata: null }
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
      if (sources.length) return
      sessions.delete(session)
      try { session.setActionHandler('nexttrack', null) } catch { /* unsupported action */ }
    },
  }
}
