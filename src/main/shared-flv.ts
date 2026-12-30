import { flvHeader, type FlvTag } from './flv-tags'
import { LiveTap } from './live-tap'

/**
 * One CDN connection, initially owned by the playing video. A temporary replay may
 * join it from the next keyframe. Either side can then leave independently. When
 * the user returns to live the same connection feeds the new decoder, too.
 *
 * No playback request waits for disk. Pull only as fast as there is demand and
 * bound how far apart a decoder and a writer may run (e.g. a stalled disk).
 */
const QUEUE_BYTES = 256 << 10
const MAX_LAG = 8 << 20
type Port = {
  out: ReadableStreamDefaultController<Uint8Array>
  close: (error?: unknown, cancelled?: boolean) => void
  unsubscribe?: () => void
  raw: boolean
}

export class SharedFlv {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>
  private readonly tap: LiveTap
  private readonly ports = new Set<Port>()
  private reading = false
  private done = false
  private saving = false

  constructor(stream: ReadableStream<Uint8Array>, private readonly stop: () => void, id: number, qn: number, codec?: string) {
    this.reader = stream.getReader()
    // Without a cache only the description and codec headers are needed. No audio
    // or picture is kept across keyframes in the other rooms.
    this.tap = new LiveTap(id, qn, codec, Date.now, () => this.saving)
  }

  get active(): boolean { return !this.done && !this.tap.ended }
  ready(picture: boolean): boolean { return this.saving && this.tap.ready(Date.now(), picture) }

  watch(signal: AbortSignal, release: () => void): ReadableStream<Uint8Array> {
    return this.attach(signal, release, false)
  }

  save(signal: AbortSignal): ReadableStream<Uint8Array> {
    if (!this.active || this.saving) throw new Error('请在画面播放时开启临时回看')
    this.saving = true
    return this.attach(signal, () => { this.saving = false; this.tap.forget() }, true)
  }

  private attach(signal: AbortSignal, release: () => void, save: boolean): ReadableStream<Uint8Array> {
    let port: Port
    return new ReadableStream<Uint8Array>({
      start: out => {
        const leave = (): void => port.close()
        port = { out, raw: !save && !this.ports.size, close: (error, cancelled) => {
          if (!this.ports.delete(port)) return
          signal.removeEventListener('abort', leave)
          port.unsubscribe?.()
          release()
          if (!cancelled && out.desiredSize !== null) { if (error) out.error(error); else out.close() }
          if (!this.ports.size && !this.done) {
            this.done = true
            this.tap.end()
            this.stop()
            void this.reader.cancel().catch(() => {})
          }
        } }
        this.ports.add(port)
        if (this.done || signal.aborted) { leave(); return }
        signal.addEventListener('abort', leave, { once: true })
        if (!port.raw) this.join(port)
      },
      pull: () => this.pump(),
      cancel: () => port.close(undefined, true),
    // With one viewer, preserve the original one-chunk read-ahead. In
    // particular a response not yet consumed must still hold its playback slot.
    }, new ByteLengthQueuingStrategy({ highWaterMark: save ? QUEUE_BYTES : 1 }))
  }

  private join(port: Port): void {
    const send = (tag: FlvTag): void => { for (const bytes of tag.parts) port.out.enqueue(bytes) }
    const start = this.tap.subscribe({ tag: send, end: () => port.close() })
    if (!start) return
    port.unsubscribe = start.close
    port.out.enqueue(flvHeader(start.flags))
    for (const config of start.opening) port.out.enqueue(config)
    for (const tag of start.tags) send(tag)
  }

  private async pump(): Promise<void> {
    if (this.reading || this.done) return
    this.reading = true
    try {
      while ([...this.ports].some(port => (port.out.desiredSize ?? 0) > 0)) {
        const next = await this.reader.read()
        if (next.done) { for (const port of this.ports) port.close(); return }
        this.tap.push(next.value)
        for (const port of this.ports) {
          if (port.raw) port.out.enqueue(next.value)
          else if (this.tap.ended) port.close(new Error('无法读取直播流'))
          else if (!port.unsubscribe) this.join(port)
          if (this.ports.size > 1 && (port.out.desiredSize ?? 0) < -MAX_LAG) port.close(new Error('读取速度跟不上直播'))
        }
      }
    } catch (error) {
      for (const port of this.ports) port.close(error)
    } finally { this.reading = false }
  }
}
