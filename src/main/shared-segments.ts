import { isPlaylistType } from './hls-playlist'

type Download = { response: Response; url: string; final: string }
type Saved = Omit<Download, 'response'> & { bytes: Uint8Array; headers: Headers; status: number }
type Side = 'player' | 'replay'
interface Entry {
  urls: readonly string[]
  side: Side
  until: number
  abort: AbortController
  readers: number
  size: number
  done: Promise<Saved | undefined>
}

const MAX_RETAINED = 16 << 20
const MAX_PIECE = 64 << 20

/**
 * The player and temporary replay follow their own playlist clocks. Pair their
 * requests for the exact same fragment (signed URL included), pending or recently
 * completed. Never reuse one twice on the same side. The recorder modifies the
 * decode times in place and therefore must get its own copy.
 */
export class SharedSegments {
  /** Live playlists travel with the displayed stream. Release when that lease ends. */
  playlist?: { text: string; base: string; bases: string[]; at: number; signal: AbortSignal }
  private entries: Entry[] = []
  private closed = false

  constructor(private readonly fetch: (urls: readonly string[], signal: AbortSignal) => Promise<Download | undefined>) {}

  close(): void { this.closed = true; this.entries = []; this.playlist = undefined }

  async read(side: Side, urls: readonly string[], signal: AbortSignal): Promise<Download | undefined> {
    if (this.closed || signal.aborted || !urls.length) return
    const now = Date.now()
    this.entries = this.entries.filter(entry => entry.until > now)
    let entry = this.entries.find(candidate => candidate.side !== side && candidate.urls.some(url => urls.includes(url)))
    if (entry) this.drop(entry)
    else {
      const abort = new AbortController()
      const fresh: Entry = { urls, side, until: now + 10_000, abort, readers: 0, size: 0, done: this.load(urls, abort) }
      this.entries.push(fresh)
      if (this.entries.length > 16) this.entries.shift()
      void fresh.done.then(data => {
        if (!data || isPlaylistType(data.headers.get('content-type'))) { this.drop(fresh); return }
        fresh.size = data.bytes.length
        let size = 0
        for (let i = this.entries.length - 1; i >= 0; i--) {
          size += this.entries[i].size
          if (size > MAX_RETAINED) { this.entries.splice(0, i + 1); break }
        }
      })
      entry = fresh
    }
    entry.readers++
    // One reader may close (including the entire room) while the other still
    // needs the network request. Release that reader without waiting on the peer.
    let leave!: () => void
    const cancelled = new Promise<undefined>(resolve => { leave = () => resolve(undefined) })
    signal.addEventListener('abort', leave, { once: true })
    const result = await Promise.race([entry.done, cancelled])
    signal.removeEventListener('abort', leave)
    if (!--entry.readers && signal.aborted) { this.drop(entry); entry.abort.abort() }
    if (signal.aborted) return
    if (!result) return
    const { url, final, headers, bytes, status } = result
    return { url, final, response: new Response(bytes, { status, headers }) }
  }

  private drop(entry: Entry): void {
    const at = this.entries.indexOf(entry)
    if (at >= 0) this.entries.splice(at, 1)
  }

  private async load(urls: readonly string[], abort: AbortController): Promise<Saved | undefined> {
    const timer = setTimeout(() => abort.abort(), 15_000)
    try {
      const won = await this.fetch(urls, abort.signal)
      if (!won?.response.body) return
      const { status, headers, body } = won.response
      const reader = body.getReader(), chunks: Uint8Array[] = []
      let size = 0
      for (;;) {
        const next = await reader.read()
        if (next.done) break
        if ((size += next.value.byteLength) > MAX_PIECE) { await reader.cancel(); return }
        chunks.push(next.value)
      }
      const bytes = new Uint8Array(size)
      let at = 0
      for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length }
      return { url: won.url, final: won.final, bytes, status, headers }
    } catch { return } finally { clearTimeout(timer) }
  }
}
