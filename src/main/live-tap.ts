import { FlvTagReader, TAG_AUDIO, TAG_SCRIPT, TAG_VIDEO, retimed, tagBytes, type FlvTag } from './flv-tags'

/**
 * 回到最新 from the recording's connection: the newest seconds of a room's live FLV, as the recorder receives them,
 * kept in memory before they are written to disk. A player can start from here at once (live-stitch.ts) instead of
 * waiting for a connection of its own: no address to look up, no host to reach, and a keyframe already in hand.
 *
 * Nothing is copied but the few small tags a start needs (the description and the two configurations); the rest are
 * views of the chunks the recorder reads anyway. Kept: from the newest keyframe that is at least `TAP_LEAD_MS` behind
 * the newest picture (with keyframes 2 s apart, one or two keyframe gaps), so a start always has one that far behind;
 * and only while a picture of the room is open.
 */

/**
 * A start is taken from a keyframe at least this far behind the newest picture: the player's start-up hold (0.8 s,
 * latencyController.ts) is met as soon as it is sent, and the picture is as near the edge as that allows. The 0.2 s
 * over it: the player counts only what both picture and sound cover, a frame or so less than the tags' times say, and
 * one tick of its hold short would stop the picture for a quarter of a second.
 */
export const TAP_LEAD_MS = 1000
/** A tap with nothing new for this long is not started from: its connection may be stalling. */
export const TAP_FRESH_MS = 1500
/**
 * Kept at most. A stream whose keyframes are far apart at a high rate keeps its newest keyframe only; one that sends
 * no keyframe for that long keeps nothing until it does.
 */
const TAP_BYTES = 16 << 20
/** The stream's clock going back by more than this, or forward by more than `JUMP_FORWARD_MS`, is a break (recorder/flv.ts). */
const JUMP_BACK_MS = 1000
const JUMP_FORWARD_MS = 10_000

export interface TapListener {
  /** Called in the recorder's read loop: keep it short. */
  tag(tag: FlvTag): void
  /** The recorder's connection has ended (stopped, reconnecting or broken). */
  end(): void
}

export interface TapStart {
  /** The FLV header's flags. */
  flags: number
  /** The description and configurations in force at the first of `tags`, whole tags at its time. */
  opening: Uint8Array[]
  /** From a keyframe through the newest tag; the ones after go to the listener. */
  tags: FlvTag[]
  /** Stops the listener. */
  close(): void
}

interface Key { tag: FlvTag; opening: Uint8Array[] }

export class LiveTap {
  /** The CDN host of the recorder's connection, for the player's diagnostics. */
  host = ''
  ended = false
  /** A video configuration has come: the stream has a picture. */
  picture = false
  /** When the newest tag arrived. */
  lastAt = 0
  private pictureAt?: number
  private readonly reader: FlvTagReader
  /** Every tag from the oldest kept keyframe on. */
  private log: FlvTag[] = []
  private keys: Key[] = []
  private bytes = 0
  private newest?: number
  private script?: Uint8Array
  private video?: Uint8Array
  private audio?: Uint8Array
  private readonly listeners = new Set<TapListener>()
  /** As `wanted` said at the last keyframe. */
  private keeping = true

  /**
   * `wanted`, asked at each keyframe: whether a picture of the room is open (playing, paused or looking back), which is
   * where any start comes from. Without one nothing is kept, and the tags are only walked, to stay in step with them.
   */
  constructor(readonly roomId: number, readonly qn: number, readonly codec: string | undefined, now: () => number = Date.now, private readonly wanted: () => boolean = () => true) {
    this.reader = new FlvTagReader(tag => this.add(tag), now)
  }

  get flags(): number { return this.reader.flags ?? 0 }
  /** Something to start from that is still coming in. */
  ready(now: number, picture = false): boolean {
    // An encoder can continue sending audio forever after its last frame.
    // Replaying that GOP to a restarting picture would leave it waiting for video again.
    const at = picture ? this.pictureAt : this.lastAt
    return !this.ended && this.keys.length > 0 && at !== undefined && now - at < TAP_FRESH_MS
  }

  /** A chunk of the connection, from its first byte (the FLV header) on. */
  push(chunk: Uint8Array): void {
    if (this.ended) return
    // Bytes the recorder cannot use either end its connection soon; nothing is started from them meanwhile.
    try { this.reader.push(chunk) } catch { this.end() }
  }

  private add(tag: FlvTag): void {
    this.lastAt = tag.at
    if (tag.type === TAG_VIDEO && !tag.config) this.pictureAt = tag.at
    if (tag.type === TAG_SCRIPT || tag.config) {
      const bytes = tagBytes(tag)
      if (tag.type === TAG_SCRIPT) this.script = bytes
      else if (tag.type === TAG_VIDEO) { this.video = bytes; this.picture = true }
      else this.audio = bytes
    } else {
      if (this.newest !== undefined && (tag.ts < this.newest - JUMP_BACK_MS || tag.ts > this.newest + JUMP_FORWARD_MS)) {
        // The streamer's own restart: times before it say nothing of times after. Start over from the next keyframe.
        this.log = []; this.keys = []; this.bytes = 0; this.newest = undefined
      }
      if (this.newest === undefined || tag.ts > this.newest) this.newest = tag.ts
    }
    if (tag.key) {
      this.keeping = this.wanted()
      if (!this.keeping) { this.log = []; this.keys = []; this.bytes = 0 }
      else this.keys.push({ tag, opening: [this.script, this.video, this.audio].filter((bytes): bytes is Uint8Array => bytes !== undefined) })
    }
    // Nothing before the first keyframe can be started from.
    if (this.keeping && this.keys.length) {
      this.log.push(tag)
      this.bytes += tag.size
      if (this.bytes > TAP_BYTES) {
        if (this.keys.length > 1) this.cut(this.keys.length - 1)
        else { this.log = []; this.keys = []; this.bytes = 0 }
      } else if (this.newest !== undefined) {
        // From the newest keyframe at least TAP_LEAD_MS behind the newest picture or sound: a start is never taken from
        // further back, so what came before it is not needed any more.
        for (let i = this.keys.length - 1; i > 0; i--) if (this.newest - this.keys[i].tag.ts >= TAP_LEAD_MS) { this.cut(i); break }
      }
    }
    for (const listener of this.listeners) {
      try { listener.tag(tag) } catch { this.listeners.delete(listener); try { listener.end() } catch { /* already broken */ } }
    }
  }

  /** Drops everything before the `index`th kept keyframe. */
  private cut(index: number): void {
    const from = this.log.indexOf(this.keys[index].tag)
    for (let i = 0; i < from; i++) this.bytes -= this.log[i].size
    this.log = this.log.slice(from)
    this.keys = this.keys.slice(index)
  }

  /**
   * Starts a listener from the newest keyframe at least `leadMs` behind the newest picture (or the oldest kept one).
   * Undefined when there is nothing to start from.
   */
  subscribe(listener: TapListener, leadMs = TAP_LEAD_MS): TapStart | undefined {
    if (this.ended || !this.keys.length || this.newest === undefined) return undefined
    let key = this.keys[0]
    for (let i = this.keys.length - 1; i >= 0; i--) if (this.newest - this.keys[i].tag.ts >= leadMs) { key = this.keys[i]; break }
    const from = this.log.indexOf(key.tag), ts = key.tag.ts
    const opening: Uint8Array[] = []
    for (const bytes of key.opening) opening.push(retimed(bytes, ts))
    this.listeners.add(listener)
    return { flags: this.flags, opening, tags: this.log.slice(from), close: this.closer(listener) }
  }

  /**
   * Made apart from `subscribe`: a closure keeps every variable its scope shares with other closures, and one that kept
   * the start keyframe would hold the recorder's chunks under it for as long as the player stays on the tap.
   */
  private closer(listener: TapListener): () => void { return () => { this.listeners.delete(listener) } }

  /** The connection is over: listeners are told, and the memory is let go. */
  /** Temporary replay was switched off. Keep the codec headers for another start only. */
  forget(): void { this.log = []; this.keys = []; this.bytes = 0; this.keeping = false }

  end(): void {
    if (this.ended) return
    this.ended = true
    this.forget()
    // A connection mostly ends in the middle of a tag; the reader would keep views of its chunks.
    this.reader.clear()
    const listeners = [...this.listeners]
    this.listeners.clear()
    for (const listener of listeners) try { listener.end() } catch { /* nothing more to tell it */ }
  }

  /** For tests and measurements: what is held. */
  get held(): { tags: number; bytes: number; keys: number; listeners: number } { return { tags: this.log.length, bytes: this.bytes, keys: this.keys.length, listeners: this.listeners.size } }
}

export const isMedia = (tag: FlvTag): boolean => (tag.type === TAG_VIDEO || tag.type === TAG_AUDIO) && !tag.config
