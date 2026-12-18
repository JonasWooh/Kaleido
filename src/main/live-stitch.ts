import { FlvTagReader, TAG_AUDIO, TAG_VIDEO, fingerprint, flvHeader, retimed, setTagTime, tagBytes, type FlvTag } from './flv-tags'
import { TAP_FRESH_MS, type LiveTap } from './live-tap'

/**
 * A player's live FLV that starts from the recording's connection (live-tap.ts) and goes on over its own.
 *
 * The first bytes are the recording's newest seconds, from a keyframe, so the picture is there as soon as the player
 * asks. Its own connection is opened at the same time. Each connection numbers its tags from its own start, so the two
 * are lined up by frames both have sent: the same frame has the same bytes on both (seen 2026-12-15). Sound frames come
 * first, as a still picture repeats its keyframes; keyframes only where all is silent. At a keyframe of the recording's
 * that own has at the same place, the player gets the rest from its own connection, its times moved onto the clock it
 * has been playing: no new decoder and no jump. From then on the recording's connection is not used, and stopping the
 * recording does not touch the picture.
 *
 * Own connection a little behind in the player's first seconds: the recording's picture is held at that keyframe until
 * it arrives, for no longer than the cushion the start gave the player. Further behind, later, or never in line: the
 * picture stays on the recording's connection. When that ends (or goes quiet for `TAP_FRESH_MS`), the picture goes on
 * right after the last frame sent, from own's copy of it; with no copy, at own's oldest keyframe if own began after it.
 * With no way on that shows nothing twice, the response fails, and the player reconnects as after any dropped stream.
 */

/**
 * The recording's picture is held at a keyframe at most this long for the player's own connection to bring it too, and
 * never longer than the cushion the start gave the player (1-3 s, live-tap.ts) less `HOLD_MARGIN_MS`: the player plays
 * on what it has while it waits, and a hold past that would stop the picture.
 */
const HOLD_MS = 2000
const HOLD_MARGIN_MS = 400
/**
 * The cushion is no more than this: a player whose start held more jumps forward on its first tick to keep the
 * warm-up target (`WARMUP_TARGET`, 1.5 s, latencyController.ts).
 */
const CUSHION_MS = 1500
/**
 * A hold starts only this soon after the start. The player keeps its buffer for its first 8 s (`WARMUP_MS`,
 * latencyController.ts); after that it may have played it down to its own target, 0.4 s at 低延迟, which a hold would
 * run dry. Later, a picture own is behind stays on the recording's connection.
 */
const HOLD_WINDOW_MS = 7000
/** Held keyframes that ran out, after which the own connection is given up as too far behind. */
const HOLDS = 3
/** How long the own connection has to show a keyframe in common with the recording's. */
const ALIGN_MS = 10_000
/**
 * The recording's connection gone and nothing in common: when own began after the last picture sent, the picture goes
 * on at own's oldest keyframe after at least this long, once own is past its host's backlog. With no way on that shows
 * nothing twice by `CLOSE_UP_MAX_MS`, the response fails and the player reconnects.
 */
const CLOSE_UP_MS = 1000
const CLOSE_UP_MAX_MS = 5000
/** Own is past its host's backlog when, over the last second, its frames came no more than this much faster than they play. */
const LIVE_SLACK_MS = 300
/** Two times this close are the same frame: hosts round their clocks (1 ms apart seen on one room). */
const PLACE_MS = 5
/** Sound frames in a row that must agree on how far apart the two clocks are before the line-up is taken from them. */
const SOUND_VOTES = 3
/** About a frame: the step after the last picture sent, for a keyframe that cannot be placed exactly. */
const STEP_MS = 20
/** Own tags kept until the switch: this many keyframes' worth, and never more than `OWN_BYTES`. */
const OWN_KEYS = 6
const OWN_BYTES = 32 << 20
const TAP_KEYS = 16
/** Bytes the player may leave unread before it counts as gone. */
const BACKLOG_BYTES = 64 << 20
/**
 * Over the recording's connection nothing holds the stream back for a player that does not read (the recording must
 * go on reading): this much of the stream left unread, by its bitrate so far and never under `TAP_BACKLOG_MIN_BYTES`,
 * counts as gone (2026-12-17; 64 MB before, a minute at 8 Mb/s). Longer than the player's own 8 s watch for a stalled
 * picture, so a player that only falls behind reconnects by itself first; only one that stopped altogether meets it.
 */
const TAP_BACKLOG_MS = 12_000
const TAP_BACKLOG_MIN_BYTES = 8 << 20
/**
 * More of own's pieces than this in one turn (its backlog at the switch) go to the player as one chunk: the player
 * parses each chunk on its own, and seconds of stream in hundreds of pieces come up slower. Fewer, in the steady flow
 * after the switch, go as they are, about as the host sent them, as the plain pass-through gives them.
 */
const MERGE_PIECES = 8

export interface OwnStream { body: ReadableStream<Uint8Array>; host: string }
export interface StitchReport {
  /** How far own was behind the recording's connection when the switch was made, in ms (below 0: ahead); undefined when never lined up. */
  behindMs?: number
  /** How long the recording's picture was held for the switch. */
  heldMs: number
}
export interface StitchOptions {
  tap: LiveTap
  /** The player's own connection, checked as any live FLV start is; undefined when none could be had. */
  connect: (signal: AbortSignal) => Promise<OwnStream | undefined>
  /** Aborted when the room's stream must stop: another player, the room closed, the lease gone. */
  stop: AbortSignal
  /** Called once, when the response is over for any reason. */
  release: () => void
  /** The player now reads its own connection. */
  switched?: (host: string, report: StitchReport) => void
  /**
   * Said once: the picture stays on the recording's connection for now, own being too far behind (it is kept, and the
   * switch may still come) or given up (the picture stays there while that connection lasts).
   */
  stayed?: (reason: string) => void
  now?: () => number
  holdMs?: number
  alignMs?: number
  closeUpMs?: number
  /** The longest wait after the recording's connection ended (default `CLOSE_UP_MAX_MS`). */
  closeUpMaxMs?: number
  /** The recording's connection bringing nothing for this long counts as ended (default `TAP_FRESH_MS`). */
  quietMs?: number
}

const sameBody = (a: Uint8Array | undefined, b: Uint8Array | undefined): boolean => {
  if (!a || !b || a.length !== b.length) return false
  for (let i = 11; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
const isMedia = (tag: FlvTag): boolean => (tag.type === TAG_VIDEO || tag.type === TAG_AUDIO) && !tag.config

/** The stitched response body, or undefined when the tap has nothing to start from. */
export function stitchLive(options: StitchOptions): ReadableStream<Uint8Array> | undefined {
  return new Stitch(options).open()
}

class Stitch {
  private out!: ReadableStreamDefaultController<Uint8Array>
  private phase: 'tap' | 'hold' | 'own' | 'done' = 'tap'
  /** Stops the tap's listener. The start it was given is not kept: once sent it is the player's. */
  private unsubscribe?: () => void
  /** Times (on the player's clock) of the last picture and sound sent, and the last picture from the recording. */
  private lastVideo = -1
  private lastAudio = -1
  private lastTapPicture?: FlvTag
  private sentVideoConfig?: Uint8Array
  private sentAudioConfig?: Uint8Array
  private readonly tapKeys: { fp: string; ts: number }[] = []
  private tapEnded = false
  private tapEndedAt = 0
  /** When the recording's connection last brought a tag, and the watch on it going quiet. */
  private lastTapAt = 0
  private quietTimer?: ReturnType<typeof setInterval>
  /** How much the start gave the player beyond its first keyframe: the cushion a hold may use. */
  private startLead = 0
  private startedAt = 0
  /**
   * Own was behind at the last keyframe and not waited for (too far, or past `HOLD_WINDOW_MS`): what it has kept is
   * older than what the player has had, and only its newest keyframe on is kept (see `trimOwn`).
   */
  private ownFar = false
  /** `stayed` was called: once is enough. */
  private toldStay = false
  private held: FlvTag[] = []
  private heldKey?: FlvTag
  private heldAt = 0
  private holds = 0
  private heldMs = 0
  /** The hold, or the waits after the recording's connection ended. */
  private timer?: ReturnType<typeof setTimeout>
  private alignTimer?: ReturnType<typeof setTimeout>
  private readonly ownStop = new AbortController()
  private ownState: 'connecting' | 'open' | 'gone' = 'connecting'
  private ownBody?: ReadableStreamDefaultReader<Uint8Array>
  private ownHost = ''
  /** Own tags from the oldest kept keyframe, until the switch. */
  private ownTags: FlvTag[] = []
  private ownKeys: FlvTag[] = []
  private ownBytes = 0
  /** Own configurations in force before `ownTags`. */
  private ownVideoConfig?: Uint8Array
  private ownAudioConfig?: Uint8Array
  /** When own's frames of the last 1.5 s came in, and their times: is it past its host's backlog. */
  private ownPace: { at: number; ts: number }[] = []
  /** For one picture both sent: the recording's time minus own's; and the keyframe bytes it was taken from. */
  private align?: number
  private alignFp?: string
  /** How many keyframes with these bytes each side has brought since the start. */
  private readonly tapSeen = new Map<string, number>()
  private readonly ownSeen = new Map<string, number>()
  /**
   * Sound frames' bytes on each side, with their time, or null once the same bytes came twice (silence): until the
   * two are lined up by sound. A still picture repeats its keyframes, often its other pictures too, but not its sound.
   */
  private readonly tapSound = new Map<string, number | null>()
  private readonly ownSound = new Map<string, number | null>()
  private alignBySound = false
  /** The offset the latest sound frames agree on, and how many in a row. */
  private soundVote?: { offset: number; count: number }
  /** A keyframe with the same bytes has come on both sides: the two carry the same pictures, not another encode. */
  private keysMet = false
  /**
   * The newest picture or sound time each has brought. How far own is behind is told by where they are, not by when
   * things arrived: own's first seconds are the host's backlog, which comes all at once.
   */
  private tapNewest = -1
  private ownNewest = -1
  /** Own time to the player's, after the switch. */
  private offset = 0
  private released = false
  private pending: Uint8Array[] = []
  private pendingShared = false
  private flushing = false
  /** Resolves `demand` when the player reads. */
  private wake?: () => void
  private readonly now: () => number
  private readonly holdMs: number
  private readonly closeUpMaxMs: number
  /** The recording's bytes sent and the stretch of stream they cover, from its first picture or sound: its bitrate. */
  private tapSent = 0
  private tapFirst = -1

  constructor(private readonly o: StitchOptions) {
    this.now = o.now ?? Date.now
    this.holdMs = o.holdMs ?? HOLD_MS
    this.closeUpMaxMs = o.closeUpMaxMs ?? CLOSE_UP_MAX_MS
  }

  open(): ReadableStream<Uint8Array> | undefined {
    if (this.o.stop.aborted) return undefined
    const stream = new ReadableStream<Uint8Array>({
      start: controller => { this.out = controller },
      // The player has read: own's next chunk may be read (`demand`).
      pull: () => { const wake = this.wake; this.wake = undefined; wake?.() },
      cancel: () => this.end(),
    }, new ByteLengthQueuingStrategy({ highWaterMark: 1 << 20 }))
    const start = this.o.tap.subscribe({ tag: tag => this.fromTap(tag), end: () => this.tapEnd() })
    if (!start) return undefined
    this.unsubscribe = start.close
    this.send(flvHeader(start.flags))
    for (const bytes of start.opening) { this.send(bytes); this.noteConfig(bytes) }
    for (const tag of start.tags) {
      this.forwardTap(tag)
      if (tag.type === TAG_AUDIO && !tag.config) this.noteSound(this.tapSound, this.ownSound, tag, true)
    }
    this.startLead = Math.max(0, this.tapNewest - (start.tags[0]?.ts ?? this.tapNewest))
    this.lastTapAt = this.startedAt = this.now()
    const quietMs = this.o.quietMs ?? TAP_FRESH_MS
    this.quietTimer = setInterval(() => this.checkQuiet(), Math.max(10, Math.min(500, quietMs / 3)))
    this.o.stop.addEventListener('abort', this.onStop, { once: true })
    void this.openOwn()
    return stream
  }

  /**
   * The recording's connection went quiet without closing: the recorder's own watch on it waits 15 s, the player's 8 s,
   * while own may be there to go on with. It counts as ended.
   */
  private checkQuiet(): void {
    if (this.phase !== 'tap' || this.tapEnded || this.now() - this.lastTapAt < (this.o.quietMs ?? TAP_FRESH_MS)) return
    this.unsubscribe?.()
    this.tapEnd()
  }

  /** The picture stays on the recording's connection: said once, while that connection lasts. */
  private stay(reason: string): void {
    if (this.toldStay || this.tapEnded) return
    this.toldStay = true
    this.o.stayed?.(reason)
  }

  private readonly onStop = (): void => this.fail(new DOMException('直播流已停止', 'AbortError'))

  /** Resolves once the player has read enough of what waits for it to take more. */
  private demand(): Promise<void> {
    if ((this.out.desiredSize ?? 1) > 0 || this.phase === 'done') return Promise.resolve()
    return new Promise(resolve => { this.wake = resolve })
  }

  /**
   * Queued, and sent at the end of this turn: the recording's bytes as one chunk (the start is a few hundred tags, and
   * the player parses every chunk on its own), own's as the views they are, or as one chunk when there are many
   * (`MERGE_PIECES`). `shared`: views of the recorder's chunks.
   */
  private send(bytes: Uint8Array, shared = false): void {
    if (this.phase === 'done' || !bytes.length) return
    if (shared) this.pendingShared = true
    const last = this.pending.at(-1)
    // Consecutive views of one chunk go on as one view.
    if (last && last.buffer === bytes.buffer && last.byteOffset + last.length === bytes.byteOffset) this.pending[this.pending.length - 1] = new Uint8Array(last.buffer, last.byteOffset, last.length + bytes.length)
    else this.pending.push(bytes)
    if (!this.flushing) { this.flushing = true; queueMicrotask(() => this.flush()) }
  }

  private flush(): void {
    this.flushing = false
    const pending = this.pending, shared = this.pendingShared
    this.pending = []; this.pendingShared = false
    if (this.phase === 'done' || !pending.length) return
    try {
      // The recorder's chunks are its own until they are on disk: the player is given a copy, never them. Own's chunks
      // are this response's alone, and go on as they are unless there are many (`MERGE_PIECES`).
      if (shared || pending.length > MERGE_PIECES) {
        let size = 0
        for (const part of pending) size += part.length
        const out = new Uint8Array(size)
        let at = 0
        for (const part of pending) { out.set(part, at); at += part.length }
        this.out.enqueue(out)
      } else for (const part of pending) this.out.enqueue(part)
    } catch { this.end(); return }
    if ((this.out.desiredSize ?? 0) < -(this.phase === 'own' ? BACKLOG_BYTES : this.tapBacklog())) this.fail(new Error('播放器没有读取直播流'))
  }

  /**
   * Unread bytes allowed before the switch: `TAP_BACKLOG_MS` of the recording's stream at its bitrate so far. The stretch
   * is never taken as longer than the time since the start plus what the start held: tag times that leap ahead (an
   * encoder restarted) would otherwise make the bitrate look low and the allowance small.
   */
  private tapBacklog(): number {
    const elapsed = this.startedAt ? this.startLead + this.now() - this.startedAt : Infinity
    const span = Math.max(1000, Math.min(this.tapNewest - this.tapFirst, elapsed))
    return Math.min(BACKLOG_BYTES, Math.max(TAP_BACKLOG_MIN_BYTES, this.tapSent / span * TAP_BACKLOG_MS))
  }

  private noteConfig(bytes: Uint8Array): void {
    const type = bytes[0] & 0x1f
    if (type === TAG_VIDEO) this.sentVideoConfig = bytes
    else if (type === TAG_AUDIO) this.sentAudioConfig = bytes
  }

  // The recording's connection.

  private forwardTap(tag: FlvTag): void {
    if (tag.config) this.noteConfig(tagBytes(tag))
    else if (tag.type === TAG_VIDEO) { this.lastVideo = tag.ts; this.lastTapPicture = tag; if (tag.key) this.noteTapKey(tag) }
    else if (tag.type === TAG_AUDIO) this.lastAudio = tag.ts
    if (isMedia(tag)) {
      if (tag.ts > this.tapNewest) this.tapNewest = tag.ts
      if (this.tapFirst < 0) this.tapFirst = tag.ts
    }
    this.tapSent += tag.size
    for (const part of tag.parts) this.send(part, true)
  }

  private noteTapKey(tag: FlvTag): void {
    const fp = fingerprint(tag)
    this.tapKeys.push({ fp, ts: tag.ts })
    if (this.tapKeys.length > TAP_KEYS) this.tapKeys.shift()
    this.seen(this.tapSeen, fp)
    if (this.ownSeen.has(fp)) this.keysMet = true
    if (this.align === undefined) this.lineUp(fp)
  }

  /**
   * A keyframe with these bytes came again: a still picture sends the same keyframe over and over (seen on a real room
   * 2026-12-15). They no longer tell one moment from another, and an alignment taken from them is dropped.
   */
  private seen(counts: Map<string, number>, fp: string): void {
    const count = (counts.get(fp) ?? 0) + 1
    // Newest last, and the longest unseen let go past 256: a picture staying on the recording for hours would add one a
    // keyframe for good, while a still picture's repeated keyframe has to stay counted.
    counts.delete(fp)
    counts.set(fp, count)
    if (counts.size > 256) counts.delete(counts.keys().next().value!)
    if (count > 1 && fp === this.alignFp) { this.align = undefined; this.alignFp = undefined }
  }

  /**
   * Places own's clock against the recording's by a keyframe both have sent, once each: lining up on one of a still
   * picture's repeated keyframes would be off by whole keyframe gaps. A lining-up by sound comes first (`noteSound`).
   */
  private lineUp(fp: string): void {
    if (this.alignBySound || this.tapSeen.get(fp) !== 1 || this.ownSeen.get(fp) !== 1) return
    const tap = this.tapKeys.find(item => item.fp === fp), own = this.ownKeys.find(item => fingerprint(item) === fp)
    if (tap && own) { this.align = tap.ts - own.ts; this.alignFp = fp }
  }

  /**
   * A sound frame from one side, and the line-up by sound whenever both have sent the same bytes once each: picture
   * and sound are moved by the same amount between connections (seen on two rooms, 2026-12-15). `SOUND_VOTES` such
   * frames in a row must agree, so one chance match does not move it; the newest agreement sets it, so it follows a
   * host that drops a stretch and closes its clock up. Kept to the newest 2000 each.
   */
  private noteSound(mine: Map<string, number | null>, other: Map<string, number | null>, tag: FlvTag, tapSide: boolean): void {
    if (this.phase === 'own' || this.phase === 'done') return
    const fp = fingerprint(tag)
    mine.set(fp, mine.has(fp) ? null : tag.ts)
    if (mine.size > 2000) mine.delete(mine.keys().next().value!)
    const there = other.get(fp), here = mine.get(fp)
    if (typeof there !== 'number' || typeof here !== 'number') return
    const offset = tapSide ? here - there : there - here
    if (this.soundVote && Math.abs(this.soundVote.offset - offset) <= PLACE_MS) this.soundVote.count++
    else this.soundVote = { offset, count: 1 }
    if (this.soundVote.count < SOUND_VOTES) return
    this.align = this.soundVote.offset
    this.alignFp = undefined
    this.alignBySound = true
  }

  /** A keyframe both sides have at the same place by `align`: the line-up holds for the pictures too. */
  private placedKeys(align: number): boolean {
    return this.tapKeys.some(tap => this.ownKeys.some(own => Math.abs(own.ts + align - tap.ts) <= PLACE_MS && fingerprint(own) === tap.fp))
  }

  /**
   * Own's keyframe with the same picture as the recording's keyframe `key` (not yet counted), among `candidates`: the
   * one the alignment puts at the same time, or, with no alignment, one whose bytes neither side has brought before.
   */
  private ownCopy(key: FlvTag, candidates: readonly FlvTag[]): FlvTag | undefined {
    const fp = fingerprint(key)
    const same = candidates.filter(item => fingerprint(item) === fp)
    if (!same.length) return undefined
    // Lined up: only the one at the same place. Bytes alone could name an older keyframe of a still picture while own
    // has not yet brought the right one.
    const align = this.align
    if (align !== undefined) return same.find(item => Math.abs(item.ts + align - key.ts) <= PLACE_MS)
    return !this.tapSeen.has(fp) && this.ownSeen.get(fp) === 1 && same.length === 1 ? same[0] : undefined
  }

  /** How far own is behind the recording's connection, in ms (below 0: ahead), once they are lined up. */
  private behind(): number | undefined {
    return this.align === undefined || this.ownNewest < 0 ? undefined : this.tapNewest - (this.ownNewest + this.align)
  }

  private fromTap(tag: FlvTag): void {
    this.lastTapAt = this.now()
    if (isMedia(tag) && tag.ts > this.tapNewest) this.tapNewest = tag.ts
    if (tag.type === TAG_AUDIO && !tag.config) this.noteSound(this.tapSound, this.ownSound, tag, true)
    if (this.phase === 'hold') { this.held.push(tag); return }
    if (this.phase !== 'tap') return
    if (tag.key && this.switchOrHold(tag)) return
    this.forwardTap(tag)
  }

  /** At a keyframe not yet sent: over to own if it has this picture, or wait here for it when it is a little behind. */
  private switchOrHold(key: FlvTag): boolean {
    // Without a line-up by the sound, keyframes tell the two apart only once own's backlog is all in (`trusted`).
    if (this.ownState !== 'open' || !this.ownKeys.length || (!this.alignBySound && !this.ownLive())) return false
    const own = this.ownCopy(key, this.ownKeys)
    if (own) { this.switchAt(this.ownTags.indexOf(own), key.ts - own.ts); return true }
    const behind = this.behind()
    // Level or ahead: own's kept keyframes may be wanted again.
    if (behind === undefined || behind <= 0) { this.ownFar = false; return false }
    if (this.holds >= HOLDS) return false
    // Held only while the cushion the start gave the player lasts. Further behind, the picture stays here, and own is
    // kept: when the recording's connection ends, the picture goes on from own's copy of the last frame sent. Judged
    // once own's backlog is all in: until then its newest frame says nothing of how far behind it is.
    const cushion = Math.min(this.startLead, CUSHION_MS), late = this.now() - this.startedAt > HOLD_WINDOW_MS
    this.ownFar = late || behind > Math.min(this.holdMs, cushion - HOLD_MARGIN_MS)
    if (this.ownFar) { if (this.ownLive()) this.stay(late ? 'own connection behind after the start' : 'own connection too far behind'); return false }
    this.phase = 'hold'
    this.held = [key]; this.heldKey = key; this.heldAt = this.now(); this.holds++
    this.setTimer(() => this.releaseHold(), Math.min(behind + HOLD_MARGIN_MS, cushion - HOLD_MARGIN_MS / 2))
    return true
  }

  private releaseHold(): void {
    if (this.phase !== 'hold') return
    this.heldMs += this.now() - this.heldAt
    this.phase = 'tap'
    const held = this.held
    this.held = []; this.heldKey = undefined
    for (const tag of held) this.forwardTap(tag)
    if (this.holds >= HOLDS) this.ownGone('own connection stays too far behind')
    else if (this.tapEnded) this.afterTapEnd()
  }

  private tapEnd(): void {
    this.tapEnded = true
    this.tapEndedAt = this.now()
    this.unsubscribe = undefined
    clearInterval(this.quietTimer)
    // While holding, own is about to bring the held keyframe; if the hold runs out first, `releaseHold` comes here.
    if (this.phase === 'tap') this.afterTapEnd()
  }

  /**
   * The line-up can be acted on: taken from the sound, or from keyframes once own's backlog is all in. While the backlog
   * still comes, a keyframe that looks unique may have a twin to come (a still picture), as seen on a real room.
   */
  private trusted(): boolean { return this.align !== undefined && (this.alignBySound || this.ownLive()) }

  /** The recording's connection is gone: over to own right after what was sent. */
  private afterTapEnd(): void {
    if (this.phase !== 'tap') return
    if (this.ownState === 'gone') { this.fail(new Error('录像连接已断开')); return }
    const waited = this.now() - this.tapEndedAt
    if (this.ownState === 'connecting') {
      // Own not there yet (its hosts may take up to the connect timeout): the longest wait holds all the same. When
      // own answers sooner, `openOwn` looks again at once.
      if (waited >= this.closeUpMaxMs) this.fail(new Error('录像连接已断开'))
      else this.setTimer(() => this.afterTapEnd(), this.closeUpMaxMs - waited)
      return
    }
    const live = this.ownLive(), last = this.lastTapPicture, closeUpMs = this.o.closeUpMs ?? CLOSE_UP_MS
    // Waited on only if a keyframe agrees with it (one taken from keyframes does by itself), and not past the longest
    // wait, in case it was wrong after all.
    const agreed = this.trusted() && (this.alignFp !== undefined || this.placedKeys(this.align!))
    const align = agreed && waited < this.closeUpMaxMs ? this.align : undefined
    if (align !== undefined) {
      // Exactly where the player is: own's copy of the last picture sent, then what follows it. The pictures after it
      // need the ones before it, which the player has had from the recording: the same bytes.
      if (last) {
        const index = this.ownTags.findIndex(item => this.sameFrame(item, last, align))
        if (index >= 0) { this.switchAt(index + 1, align); return }
        // Own has not come that far yet: each picture it brings comes back here (`fromOwn`).
        if (this.ownNewest + align < last.ts - PLACE_MS) { this.lookAgain(waited, closeUpMs); return }
      }
      // Own never had it (its host dropped some): over at its first keyframe after the last picture sent.
      const key = this.ownKeys.find(item => item.ts + align > this.lastVideo)
      if (key) { this.switchAt(this.ownTags.indexOf(key), align); return }
      this.lookAgain(waited, closeUpMs)
      return
    }
    // Not lined up (own's first seconds may still bring a keyframe that is). Once own is past its host's backlog: its
    // copy of the last picture sent, known by its bytes where no other of own's tags has them, and on right after it.
    if (live && last) {
      const copy = this.uniqueCopy(last)
      if (copy) { this.switchAt(this.ownTags.indexOf(copy) + 1, last.ts - copy.ts); return }
    }
    // No copy. Own began after that picture (its host's backlog was short): on at own's oldest keyframe, a frame after
    // the last one sent, missing a little and showing nothing twice. Otherwise own is behind, and its copy is waited for.
    if (live && waited >= closeUpMs && this.ownBeganAfter(last)) {
      const first = this.ownKeys[0]
      this.switchAt(this.ownTags.indexOf(first), this.lastVideo + STEP_MS - first.ts)
      return
    }
    if (waited < this.closeUpMaxMs) { this.lookAgain(waited, closeUpMs); return }
    // Past the longest wait. Lined up and past the last picture sent (its host dropped it): on at own's first keyframe
    // after it, once own brings one. Anything else could show seconds again, or never come: the player reconnects
    // instead, as after any dropped stream.
    const placed = this.align
    if (agreed && placed !== undefined && (!last || this.ownNewest + placed >= last.ts - PLACE_MS)) {
      const key = this.ownKeys.find(item => item.ts + placed > this.lastVideo)
      if (key) this.switchAt(this.ownTags.indexOf(key), placed)
      return
    }
    this.fail(new Error('录像连接已断开'))
  }

  /** Looked at again in a while; past the longest wait, only when own brings a keyframe. */
  private lookAgain(waited: number, closeUpMs: number): void {
    if (this.timer === undefined && waited < this.closeUpMaxMs) this.setTimer(() => this.afterTapEnd(), Math.min(250, closeUpMs))
  }

  /** Own's copy of a frame the recording sent, by its bytes alone: only where no other of own's kept tags has them. */
  private uniqueCopy(frame: FlvTag): FlvTag | undefined {
    let found: FlvTag | undefined
    for (const item of this.ownTags) {
      if (item.type !== frame.type || item.config || item.size !== frame.size || fingerprint(item) !== fingerprint(frame)) continue
      if (found) return undefined
      found = item
    }
    return found
  }

  /**
   * Own's oldest kept keyframe came after `last` (the last picture the recording sent), by the clock: once own keeps
   * pace (`ownLive`), its times map onto when they arrive. Taken that the two hosts are about as late as each other.
   */
  private ownBeganAfter(last: FlvTag | undefined): boolean {
    const first = this.ownKeys[0]
    if (!first) return false
    return !last || this.now() - (this.ownNewest - first.ts) > last.at + HOLD_MARGIN_MS
  }

  /** The same frame on both connections: at the same place on the player's clock, with the same bytes. */
  private sameFrame(own: FlvTag, tap: FlvTag, align: number): boolean {
    return own.type === tap.type && !own.config && Math.abs(own.ts + align - tap.ts) <= PLACE_MS && own.size === tap.size && fingerprint(own) === fingerprint(tap)
  }

  // The player's own connection.

  private async openOwn(): Promise<void> {
    let own: OwnStream | undefined
    try { own = await this.o.connect(this.ownStop.signal) } catch { own = undefined }
    if (this.phase === 'done') { void own?.body.cancel().catch(() => {}); return }
    if (!own) { this.ownGone('own connection failed'); return }
    this.ownState = 'open'
    this.ownHost = own.host
    const reader = own.body.getReader()
    this.ownBody = reader
    const tags = new FlvTagReader(tag => this.fromOwn(tag), this.now)
    // Not one keyframe the same on both, or not lined up at all: own is another encode of the room, or out of reach.
    this.alignTimer = setTimeout(() => { if (this.phase !== 'own' && (this.align === undefined || !this.keysMet) && !this.tapEnded) this.ownGone('no keyframe in common') }, this.o.alignMs ?? ALIGN_MS)
    // The recording ended while own was connecting: the only timer is the longest wait's (`afterTapEnd`), looked at now.
    if (this.tapEnded && this.phase === 'tap') { this.clearTimer(); this.afterTapEnd() }
    try {
      for (;;) {
        // On its own connection, read only as fast as the player reads, as the plain pass-through does: a player that
        // stops reading holds up the host's socket, not this process's memory. Before that, own is read as it comes.
        if (this.phase === 'own') await this.demand()
        const next = await reader.read()
        if (this.ownLetGo()) return
        if (next.done) { this.ownEnd(); return }
        tags.push(next.value)
      }
    } catch (error) { if (!this.ownLetGo()) this.ownEnd(error) }
  }

  /** The response is over, or the own connection was given up: what it still brings is not wanted. */
  private ownLetGo(): boolean { return this.phase === 'done' || this.ownState === 'gone' }

  private fromOwn(tag: FlvTag): void {
    if (this.phase === 'own') { this.forwardOwn(tag); return }
    if (this.phase === 'done' || this.ownState === 'gone') return
    if (isMedia(tag)) this.notePace(tag)
    if (tag.type === TAG_AUDIO && !tag.config) this.noteSound(this.ownSound, this.tapSound, tag, false)
    if (!this.ownKeys.length && !tag.key) {
      // Before own's first keyframe only its configurations are of use.
      if (tag.config) { if (tag.type === TAG_VIDEO) this.ownVideoConfig = tagBytes(tag); else if (tag.type === TAG_AUDIO) this.ownAudioConfig = tagBytes(tag) }
      return
    }
    if (isMedia(tag) && tag.ts > this.ownNewest) this.ownNewest = tag.ts
    this.ownTags.push(tag)
    this.ownBytes += tag.size
    if (!tag.key) {
      if (this.ownBytes > OWN_BYTES) this.trimOwn()
      // The recording's connection gone and own coming up to where the player is: is this the last picture sent?
      if (this.tapEnded && this.phase === 'tap' && tag.type === TAG_VIDEO && !tag.config && this.align !== undefined) this.afterTapEnd()
      return
    }
    this.ownKeys.push(tag)
    const fp = fingerprint(tag)
    this.seen(this.ownSeen, fp)
    if (this.tapSeen.has(fp)) this.keysMet = true
    const held = this.heldKey
    if (this.phase === 'hold' && held) {
      if (this.ownCopy(held, [tag])) { this.switchAt(this.ownTags.length - 1, held.ts - tag.ts); return }
      // Own never had the held picture (its host dropped some): go over at this later one.
      if (this.align !== undefined && tag.ts + this.align > held.ts + PLACE_MS) { this.switchAt(this.ownTags.length - 1, this.align); return }
    }
    this.lineUp(fp)
    this.trimOwn()
    if (this.tapEnded) this.afterTapEnd()
  }

  private notePace(tag: FlvTag): void {
    this.ownPace.push({ at: tag.at, ts: tag.ts })
    while (this.ownPace.length > 1 && this.ownPace[0].at < tag.at - 1500) this.ownPace.shift()
  }

  /**
   * Own's frames of the last 0.6 s came in at about the pace they play: it is past its host's backlog, which comes all
   * at once (several seconds within the first, on Bilibili).
   */
  private ownLive(): boolean {
    const now = this.now(), newest = this.ownPace.at(-1)
    if (!newest || now - newest.at > 500) return false
    const from = this.ownPace.find(item => item.at >= now - 600)
    if (!from || newest.at - from.at < 300) return false
    return newest.ts - from.ts <= newest.at - from.at + LIVE_SLACK_MS
  }

  private trimOwn(): void {
    // Too far behind, own's older tags can never be sent: the copy of the last picture and the keyframes after it are
    // all still to come.
    const keep = this.ownFar ? 1 : OWN_KEYS
    while (this.ownKeys.length > keep || (this.ownBytes > OWN_BYTES && this.ownKeys.length > 1)) {
      const next = this.ownTags.indexOf(this.ownKeys[1])
      for (let i = 0; i < next; i++) {
        const tag = this.ownTags[i]
        this.ownBytes -= tag.size
        // A configuration passed over stays in force.
        if (tag.config) { if (tag.type === TAG_VIDEO) this.ownVideoConfig = tagBytes(tag); else if (tag.type === TAG_AUDIO) this.ownAudioConfig = tagBytes(tag) }
      }
      this.ownTags = this.ownTags.slice(next)
      this.ownKeys = this.ownKeys.slice(1)
    }
  }

  /** Over to own from `ownTags[index]` on (the length: from its next tag), its times moved by `offset`. */
  private switchAt(index: number, offset: number): void {
    const behind = this.behind()
    if (this.phase === 'hold') this.heldMs += this.now() - this.heldAt
    this.clearTimer()
    clearTimeout(this.alignTimer)
    clearInterval(this.quietTimer)
    this.phase = 'own'
    this.offset = offset
    this.held = []; this.heldKey = undefined; this.ownPace = []; this.lastTapPicture = undefined
    // Nothing is lined up any more: what was kept for it goes.
    this.tapSeen.clear(); this.ownSeen.clear(); this.tapSound.clear(); this.ownSound.clear()
    this.unsubscribe?.(); this.unsubscribe = undefined
    const first = this.ownTags[index], at = Math.max(0, first ? first.ts + offset : this.lastVideo + 1)
    // Own's configurations from here, sent only where they differ from what the player has.
    let video = this.ownVideoConfig, audio = this.ownAudioConfig
    for (let i = 0; i < index; i++) {
      const tag = this.ownTags[i]
      if (tag.config) { if (tag.type === TAG_VIDEO) video = tagBytes(tag); else if (tag.type === TAG_AUDIO) audio = tagBytes(tag) }
    }
    if (video && !sameBody(video, this.sentVideoConfig)) { this.send(retimed(video, at)); this.sentVideoConfig = video }
    if (audio && !sameBody(audio, this.sentAudioConfig)) { this.send(retimed(audio, at)); this.sentAudioConfig = audio }
    // Sound own sent just before this place that the player has not had.
    const before: FlvTag[] = []
    for (let i = index - 1; i >= 0 && !this.ownTags[i].key; i--) {
      const tag = this.ownTags[i]
      if (tag.type === TAG_AUDIO && !tag.config && tag.ts + offset > this.lastAudio) before.unshift(tag)
    }
    const rest = this.ownTags.slice(index)
    this.ownTags = []; this.ownKeys = []; this.ownBytes = 0
    for (const tag of before) this.forwardOwn(tag)
    for (const tag of rest) this.forwardOwn(tag)
    this.o.switched?.(this.ownHost, { behindMs: behind, heldMs: this.heldMs })
  }

  private forwardOwn(tag: FlvTag): void {
    const ts = Math.max(0, tag.ts + this.offset)
    if (tag.config) {
      const bytes = tagBytes(tag)
      if (tag.type === TAG_VIDEO) { if (sameBody(bytes, this.sentVideoConfig)) return; this.sentVideoConfig = bytes }
      else if (tag.type === TAG_AUDIO) { if (sameBody(bytes, this.sentAudioConfig)) return; this.sentAudioConfig = bytes }
    } else if (tag.type === TAG_AUDIO) {
      if (ts <= this.lastAudio) return
      this.lastAudio = ts
    } else if (tag.type === TAG_VIDEO) {
      // Never a picture at or before one the player has: its decoder cannot go back.
      if (ts <= this.lastVideo) return
      this.lastVideo = ts
    }
    // Own's chunks are this response's alone: the time is written into them.
    setTagTime(tag, ts)
    for (const part of tag.parts) this.send(part)
  }

  private ownEnd(error?: unknown): void {
    // Ended as an error even when the host closed cleanly: the player reconnects on an error only, and on a clean end
    // would stop at its last picture.
    if (this.phase === 'own') { this.fail(error ?? new Error('直播流已结束')); return }
    this.ownGone(error === undefined ? 'own connection ended' : 'own connection broke')
  }

  /** Before the switch: the own connection is let go, and the picture stays on the recording's while that lasts. */
  private ownGone(reason: string): void {
    if (this.ownState === 'gone' || this.phase === 'done' || this.phase === 'own') return
    this.ownState = 'gone'
    this.ownStop.abort()
    void this.ownBody?.cancel().catch(() => {})
    this.ownTags = []; this.ownKeys = []; this.ownBytes = 0; this.ownPace = []
    clearTimeout(this.alignTimer)
    this.stay(reason)
    if (this.phase === 'hold') this.releaseHold()
    else if (this.tapEnded) this.afterTapEnd()
  }

  // The end.

  private setTimer(run: () => void, ms: number): void {
    this.clearTimer()
    this.timer = setTimeout(() => { this.timer = undefined; run() }, ms)
  }
  private clearTimer(): void { if (this.timer !== undefined) { clearTimeout(this.timer); this.timer = undefined } }

  private cleanup(): void {
    this.phase = 'done'
    this.clearTimer()
    clearTimeout(this.alignTimer)
    clearInterval(this.quietTimer)
    this.unsubscribe?.(); this.unsubscribe = undefined
    this.ownStop.abort()
    void this.ownBody?.cancel().catch(() => {})
    this.ownTags = []; this.ownKeys = []; this.held = []; this.ownPace = []; this.lastTapPicture = undefined
    this.tapSeen.clear(); this.ownSeen.clear(); this.tapSound.clear(); this.ownSound.clear()
    // A read waiting for the player goes on, and finds the response over.
    const wake = this.wake
    this.wake = undefined
    wake?.()
    this.o.stop.removeEventListener('abort', this.onStop)
    if (!this.released) { this.released = true; this.o.release() }
  }
  /** The player went away. */
  private end(): void { if (this.phase !== 'done') this.cleanup() }
  private fail(error: unknown): void {
    if (this.phase === 'done') return
    this.cleanup()
    try { this.out.error(error) } catch { /* already closed */ }
  }
}
