import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react'
import type { PlayerUiState } from '@shared/player'
import { clock, type ShiftTimeline } from '@shared/recorder'
import { breakText, crossed, fitScale, hasPreview, lagText, outgrown, placeAt, previewSize, ShiftClock, shiftPosition, skipText, stepPlace, stretches, ticks, timeOfDay, wallOf, xOf,
  type ShiftPlace, type ShiftScale, type ShiftView } from '@shared/shift-scale'
import { seekCadence } from './seekCadence'

type Shift = NonNullable<PlayerUiState['shift']>
/** A discrete move of the thumb further than this glides there; a smaller one (the drift of a paused picture) is just drawn. */
const GLIDE_PX = 12, GLIDE_MS = 200, REFIT_MS = 320
/** The arrow keys ask for their place once they have been let be for this long: each press is not a connection of its own. */
const KEYS_MS = 400
/** How long the tag over the picture says what was skipped, after the picture has played across a break. */
const SKIP_MS = 3000
/** Small pictures use the space above the controls, leaving 16 px of text, 8 padding, 4 gap and a 4 px inset. */
const PREVIEW_PX = 160, PREVIEW_KEPT = 24, PREVIEW_MIN_BAR = 260, PREVIEW_MIN_HEIGHT = 36, TIP_SPACE = 32
const ease = (p: number): number => 1 - (1 - p) ** 3

type Frame = NonNullable<Awaited<ReturnType<typeof window.api.player.shiftFrame>>>
type Still = Pick<Frame, 'ms' | 'until'> & { bitmap?: ImageBitmap }
type Press = { id: number; tape: string; view: ShiftView; scale: ShiftScale; now: number; left: number; thumb?: number; y: number; fine?: { x: number; at: number } }
const FINE_SPAN = 120_000
// Lock the time under the pointer on the way up. The cursor can then move independently of the overview thumb.
function finePlace(down: Press, x: number) {
  const anchor = down.fine!
  const offset = Math.round(Math.min(0.5, Math.max(-0.5, (x - anchor.x) / down.scale.width)) * FINE_SPAN)
  return stepPlace(down.view, anchor.at, offset)
}
/** How each codec's pictures are decoded here, found out once: in software where that can be done, or not at all. */
const decoding = new Map<string, 'prefer-software' | 'no-preference' | false>()
/**
 * One keyframe of a recording as a small picture. It is decoded by itself (WebCodecs), apart from the player: no
 * connection is made for it and the picture that plays is not touched. In software where the codec allows: a hardware
 * decoder is a scarce thing that the pictures themselves need.
 */
async function decodeFrame(frame: Frame): Promise<ImageBitmap | undefined> {
  if (typeof VideoDecoder === 'undefined') return undefined
  let how = decoding.get(frame.codec)
  if (how === undefined) {
    how = false
    for (const mode of ['prefer-software', 'no-preference'] as const) {
      const can = await VideoDecoder.isConfigSupported({ codec: frame.codec, description: frame.description, hardwareAcceleration: mode }).then(answer => answer.supported === true, () => false)
      if (can) { how = mode; break }
    }
    decoding.set(frame.codec, how)
  }
  if (!how) return undefined
  const mode = how
  return new Promise(resolve => {
    let over = false
    const finish = (bitmap?: ImageBitmap): void => {
      if (over) { bitmap?.close(); return }
      over = true; clearTimeout(timer)
      try { decoder.close() } catch { /* closed by its own error */ }
      resolve(bitmap)
    }
    const decoder = new VideoDecoder({
      output: picture => {
        const ratio = Math.min(PREVIEW_PX / picture.displayWidth, PREVIEW_PX / picture.displayHeight) * (window.devicePixelRatio || 1)
        createImageBitmap(picture, { resizeWidth: Math.max(1, Math.round(picture.displayWidth * ratio)), resizeHeight: Math.max(1, Math.round(picture.displayHeight * ratio)), resizeQuality: 'low' })
          .then(finish, () => finish()).finally(() => picture.close())
      },
      error: () => finish(),
    })
    const timer = setTimeout(() => finish(), 1500)
    try {
      decoder.configure({ codec: frame.codec, description: frame.description, hardwareAcceleration: mode, optimizeForLatency: true })
      decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: 0, data: frame.data }))
      decoder.flush().catch(() => finish())
    } catch { finish() }
  })
}
const calm = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * 回看: what can be looked back into of the room's broadcast, as a bar over the picture's controls (see
 * `@shared/shift-scale` for how it is laid out). A press or a drag asks for a place; the arrow keys step to one. While
 * the pointer is on it, it says what lies under the pointer: how far behind the live picture, and the time of day.
 *
 * What moves by itself (a paused picture falling behind, the breaks of a growing recording) is drawn straight to the
 * elements, a frame at a time, and only while the controls are showing; up only because the picture is not playing, once a
 * second (seekCadence.ts). React draws the shape of the bar, which changes a few times a second at most.
 */
export function PlayerSeek({ timeline, shift, always, onSeek }: {
  timeline: ShiftTimeline
  shift: Shift | undefined
  /** The controls are showing whatever the pointer does (the picture is not playing). */
  always: boolean
  onSeek: (at: number | null, tape: string) => void
}) {
  const root = useRef<HTMLDivElement>(null), track = useRef<HTMLDivElement>(null), thumb = useRef<HTMLElement>(null), played = useRef<HTMLDivElement>(null)
  const ghost = useRef<HTMLElement>(null), tip = useRef<HTMLDivElement>(null), tipMain = useRef<HTMLElement>(null), tipSub = useRef<HTMLElement>(null)
  const latest = useRef({ timeline, shift, onSeek }); latest.current = { timeline, shift, onSeek }
  const [shape, setShape] = useState<{ key: string; lines: { left: number; width: number; mark?: true }[]; marks: { x: number; major: boolean }[] }>()
  const [shown, setShown] = useState(false)
  /** The place asked for, drawn until the player says it is there (or going there), or has not for a while. */
  const [asked, setAsked] = useState<ShiftPlace>()
  const askedRef = useRef(asked); askedRef.current = asked
  const [dragging, setDragging] = useState(false)
  const pointer = useRef<{ x: number; down?: Press }>(undefined)
  const keys = useRef<{ place: ShiftPlace; timer: ReturnType<typeof setTimeout> }>(undefined)
  const state = useRef<{ clock: ShiftClock; scale?: ShiftScale; refit?: { from: ShiftScale; at: number }; view?: ShiftView; x: number; glide?: { from: number; at: number }; width: number }>({ clock: new ShiftClock(), x: -1, width: 0 })
  const preview = useRef<HTMLCanvasElement>(null), tipAt = useRef(0)
  /** One cache per PlayerSeek, keyed by the tape in PlayerChrome. No encoded bytes are retained. */
  const pictures = useRef<{ kept: Map<number, Still>; busy: boolean; height: number; drawn?: Still; missed?: { t: number; retry: number } }>({ kept: new Map(), busy: false, height: 0 })
  useEffect(() => () => { for (const still of pictures.current.kept.values()) still.bitmap?.close(); pictures.current.kept.clear() }, [])

  // The controls show while the pointer is over the picture, while something in them has the keyboard, or always.
  useEffect(() => {
    const stage = root.current?.closest('.live-player-stage'), bar = root.current?.parentElement
    if (!stage || !bar) return
    let over = stage.matches(':hover'), focused = bar.matches(':focus-within')
    const tell = (): void => setShown(over || focused)
    const enter = (): void => { over = true; tell() }, leave = (): void => { over = false; tell() }
    const focusIn = (): void => { focused = true; tell() }, focusOut = (): void => { focused = bar.matches(':focus-within'); tell() }
    stage.addEventListener('pointerenter', enter); stage.addEventListener('pointerleave', leave)
    bar.addEventListener('focusin', focusIn); bar.addEventListener('focusout', focusOut)
    tell()
    return () => { stage.removeEventListener('pointerenter', enter); stage.removeEventListener('pointerleave', leave); bar.removeEventListener('focusin', focusIn); bar.removeEventListener('focusout', focusOut) }
  }, [])
  const active = shown || always || dragging
  const shownRef = useRef(shown); shownRef.current = shown
  const wake = useRef<() => void>(undefined)

  /** The place the thumb is drawn at, in order: held by the pointer, stepped to by the keys, asked for, where the picture is. */
  const placeNow = (view: ShiftView, now: number): ShiftPlace => {
    if (keys.current) return keys.current.place
    if (askedRef.current) return askedRef.current
    const { shift: at } = latest.current
    return at ? { kind: 'at', t: Math.min(view.length, shiftPosition(at, now)) } : { kind: 'live' }
  }
  const xFor = (place: ShiftPlace, view: ShiftView, scale: ShiftScale): number => place.kind === 'live' ? scale.width : Math.max(0, Math.min(scale.width, xOf(scale, view, place.t)))
  // The centre of the thumb can be between two addressable pixels on a long recording.
  // Only correct that rounding error. A hit anywhere else on the thumb is a real time on the scale.
  const pressedPlace = (down: Press, x: number): ShiftPlace => down.fine ? finePlace(down, x)
    : down.thumb !== undefined && Math.abs(xOf(down.scale, down.view, down.thumb) - x) <= 0.5
    ? { kind: 'at', t: down.thumb } : placeAt(down.scale, down.view, x)
  const say = (place: ShiftPlace, view: ShiftView, x: number, now: number): void => {
    const box = tip.current, main = tipMain.current, sub = tipSub.current
    if (!box || !main || !sub) return
    const wall = place.kind === 'live' ? 0 : wallOf(view, place.t)
    const first = place.kind === 'live' ? view.over ? '退出回看' : '最新' : place.kind === 'break' ? breakText(view.breaks[place.index]) : lagText(now - wall)
    const press = pointer.current?.down
    const detail = press?.fine && place.kind === 'at' ? Math.round((place.t - press.fine.at) / 1000) : undefined
    const hint = detail !== undefined ? `微调 ${detail > 0 ? '+' : ''}${detail} 秒`
      : press && view.length - view.start > FINE_SPAN ? '上拖微调' : ''
    const second = place.kind === 'at' ? [timeOfDay(wall), hint].filter(Boolean).join(' · ') : ''
    if (detail !== undefined) box.style.setProperty('--fine-at', `${50 + detail / 1.2}%`)
    box.toggleAttribute('data-fine', detail !== undefined)
    if (main.textContent !== first) main.textContent = first
    if (sub.textContent !== second) sub.textContent = second
    box.hidden = false
    tipAt.current = x
    settle()
  }
  /** Puts the tip over the place it is for, kept inside the bar. Again whenever its size changes (the small picture comes or goes). */
  const settle = (): void => {
    const box = tip.current
    if (!box || box.hidden) return
    const half = box.offsetWidth / 2
    box.style.transform = `translateX(${Math.round(Math.max(half, Math.min(state.current.width - half, tipAt.current)) - half)}px)`
  }

  /** Only draw a frame containing the current pointer time. An earlier asynchronous request may fill
   * the cache, but it never paints over a newer selection or a different tape. */
  const picture = (view: ShiftView, t: number | undefined): void => {
    const held = pictures.current, canvas = preview.current
    if (!canvas) return
    const hide = (): void => {
      held.drawn = undefined
      if (!canvas.hidden) { canvas.hidden = true; settle() }
    }
    if (t === undefined || state.current.width < PREVIEW_MIN_BAR || held.height < PREVIEW_MIN_HEIGHT || !hasPreview(view, t)
      || t >= (latest.current.timeline.pieces.at(-1)?.to ?? 0)) { hide(); return }
    const covers = (frame: Still): boolean => frame.ms <= t && t < frame.until
    if (held.drawn && covers(held.drawn)) return
    for (const still of held.kept.values()) {
      if (!covers(still)) continue
      const { bitmap } = still
      if (!bitmap) { hide(); return }
      held.drawn = still
      const size = previewSize(bitmap.width, bitmap.height, PREVIEW_PX, held.height)
      canvas.style.width = `${size.width}px`
      canvas.style.height = `${size.height}px`
      if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) { canvas.width = bitmap.width; canvas.height = bitmap.height }
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
      canvas.hidden = false
      settle()
      return
    }
    hide()
    if (held.busy || (held.missed && Math.abs(t - held.missed.t) < 400 && performance.now() < held.missed.retry)) return
    held.busy = true
    const { roomId, tape } = latest.current.timeline
    void (async () => {
      try {
        const frame = await window.api.player.shiftFrame(roomId, t, tape)
        if (!canvas.isConnected) return
        if (!frame || !covers(frame)) { held.missed = { t, retry: performance.now() + 1500 }; return }
        const bitmap = await decodeFrame(frame)
        if (!canvas.isConnected) { bitmap?.close(); return }
        held.missed = undefined
        held.kept.get(frame.ms)?.bitmap?.close()
        held.kept.set(frame.ms, { ms: frame.ms, until: frame.until, bitmap })
        if (held.kept.size > PREVIEW_KEPT) {
          const [oldest, old] = held.kept.entries().next().value!
          held.kept.delete(oldest); old.bitmap?.close()
        }
      } catch { held.missed = { t, retry: performance.now() + 1500 } } finally { held.busy = false }
    })()
  }

  const draw = (now: number): void => {
    const current = state.current, width = current.width
    if (!width || !thumb.current || !played.current) return
    const held = pointer.current, down = held?.down
    const view = down?.view ?? current.clock.view(latest.current.timeline, now)
    current.view = view
    const at = latest.current.shift, busy = !!pointer.current || !!keys.current
    const why = !down && current.scale ? outgrown(current.scale, view, width, at ? shiftPosition(at, now) : undefined) : undefined
    if (!current.scale || why === 'now' || (why === 'soon' && !busy)) {
      current.refit = why === 'soon' && current.scale && !calm() ? { from: current.scale, at: now } : undefined
      current.scale = fitScale(view, width)
    }
    // Something is being pointed at: where things are must be where they are drawn, so a refit under way is finished.
    if (busy) current.refit = undefined
    const mix = current.refit ? Math.min(1, (now - current.refit.at) / REFIT_MS) : 1
    if (mix >= 1) current.refit = undefined
    const scale: ShiftScale = down?.scale ?? (current.refit ? { ...current.scale, from: { scale: current.refit.from, mix: ease(mix) } } : current.scale)
    const lines = stretches(scale, view), marks = ticks(scale, view)
    const key = `${lines.map(line => `${Math.round(line.left * 2)},${Math.round(line.width * 2)}`).join(';')}|${marks.map(mark => Math.round(mark.x * 2)).join(',')}`
    setShape(old => old?.key === key ? old : { key, lines, marks })
    const place = held?.down ? pressedPlace(held.down, held.x) : placeNow(view, now), target = xFor(place, view, scale)
    const direct = !!pointer.current?.down || current.x < 0 || calm()
    if (direct) current.glide = undefined
    else if (!current.glide && Math.abs(target - current.x) > GLIDE_PX) current.glide = { from: current.x, at: now }
    let x = target
    if (current.glide) { const p = Math.min(1, (now - current.glide.at) / GLIDE_MS); x = current.glide.from + (target - current.glide.from) * ease(p); if (p >= 1) current.glide = undefined }
    if (Math.abs(x - current.x) > 0.05) {
      current.x = x
      thumb.current.style.transform = `translateX(${x.toFixed(2)}px)`
      played.current.style.clipPath = `inset(0 ${(width - x).toFixed(2)}px 0 0)`
    }
    // Under the pointer, or where the keys have stepped to: what it is, said above it.
    const pointed = down ? place : keys.current?.place ?? (held ? placeAt(scale, view, held.x) : undefined)
    if (pointed) {
      const px = xFor(pointed, view, scale)
      say(pointed, view, px, down?.now ?? now)
      if (ghost.current) { ghost.current.hidden = !!held?.down || !!keys.current; ghost.current.style.transform = `translateX(${px.toFixed(1)}px)` }
    } else { if (tip.current) tip.current.hidden = true; if (ghost.current) ghost.current.hidden = true }
    picture(view, pointed?.kind === 'at' ? Math.round(pointed.t) : undefined)
  }
  const drawRef = useRef(draw); drawRef.current = draw

  // Fitted anew each time the controls come up, then held; drawn while they show.
  useEffect(() => {
    const element = track.current, bar = root.current?.parentElement, stage = root.current?.closest<HTMLElement>('.live-player-stage')
    if (!active || !element || !bar || !stage) return
    const current = state.current
    current.scale = undefined; current.refit = undefined; current.glide = undefined; current.x = -1
    const measure = (): void => {
      const width = element.clientWidth
      if (width !== current.width) {
        // A new width changes the coordinate space, not the playback position.
        // Never glide from an old pixel outside a newly narrowed column.
        current.width = width
        current.x = -1
        current.glide = undefined
        wake.current?.()
      }
      pictures.current.height = stage.clientHeight - bar.offsetHeight - TIP_SPACE
      pictures.current.drawn = undefined
    }
    measure()
    const sized = new ResizeObserver(measure)
    sized.observe(element); sized.observe(stage); sized.observe(bar)
    drawRef.current(Date.now())
    let frame = 0, timer: ReturnType<typeof setTimeout> | undefined, last = performance.now()
    const cadence = () => seekCadence({ shown: shownRef.current, handled: !!pointer.current || !!keys.current,
      animating: !!askedRef.current || !!current.glide || !!current.refit || tip.current?.hidden === false,
      moving: latest.current.timeline.growing || !!latest.current.shift?.moving })
    const schedule = (): void => {
      const next = cadence()
      if (next.by === 'frame') frame = requestAnimationFrame(step)
      // The timer asks for a frame rather than drawing: a hidden or minimised window then draws nothing, as with frames alone.
      else timer = setTimeout(() => { timer = undefined; frame = requestAnimationFrame(step) }, Math.max(0, next.every - (performance.now() - last)))
    }
    function step(): void {
      frame = 0; timer = undefined
      const now = performance.now()
      // A timer may come a millisecond early by this clock.
      if (now - last >= cadence().every - 2) { last = now; drawRef.current(Date.now()) }
      schedule()
    }
    // Something to follow at once (the pointer came, a key, a place asked for, the player moved from elsewhere): drawn on
    // the next frame, not the next timer.
    wake.current = () => {
      if (timer === undefined && !frame) return
      clearTimeout(timer); timer = undefined; last = -Infinity
      if (!frame) frame = requestAnimationFrame(step)
    }
    schedule()
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); wake.current = undefined; sized.disconnect() }
  }, [active])
  useEffect(() => wake.current?.(), [shown, dragging, asked, shift])

  // The place asked for is let go once the player is there or says it is going there; or after a while, whatever it says.
  useEffect(() => {
    if (!asked) return
    const there = asked.kind === 'live' ? !shift : !!shift && Math.abs(shiftPosition(shift, Date.now()) - asked.t) < 1500
    if (there) setAsked(undefined)
  }, [asked, shift])
  useEffect(() => {
    if (!asked) return
    const timer = setTimeout(() => setAsked(undefined), 3000)
    return () => clearTimeout(timer)
  }, [asked])
  useEffect(() => () => clearTimeout(keys.current?.timer), [])

  const commit = (place: ShiftPlace, tape: string): void => {
    const { shift: at, onSeek: seek } = latest.current
    if (tape !== latest.current.timeline.tape || !root.current?.isConnected) return
    if (place.kind === 'live') { if (at) { setAsked(place); seek(null, tape) }; return }
    // Where the picture already is, give or take: not worth a new connection.
    if (at && !at.jump && Math.abs(place.t - shiftPosition(at, Date.now())) < 500) return
    setAsked(place); seek(Math.round(place.t), tape)
  }
  const point = (event: ReactPointerEvent): void => {
    const down = pointer.current?.down
    if (down && down.id !== event.pointerId) return
    const x = event.clientX - (down?.left ?? track.current?.getBoundingClientRect().left ?? 0)
    if (down && !down.fine && down.y - event.clientY >= 32 && down.view.length - down.view.start > FINE_SPAN) {
      const last = pressedPlace(down, pointer.current?.x ?? x)
      if (last.kind === 'at') down.fine = { x, at: last.t }
    }
    pointer.current = { x, down }
  }
  const letGo = (take: boolean): void => {
    const held = pointer.current
    if (!held?.down) return
    const { down } = held
    held.down = undefined
    setDragging(false)
    if (take) commit(pressedPlace(down, held.x), down.tape)
  }
  const stepTo = (event: ReactKeyboardEvent, by: number | 'start' | 'live'): void => {
    const view = state.current.view
    event.preventDefault()
    if (!view || pointer.current?.down) return
    const now = Date.now(), at = latest.current.shift, held = keys.current?.place
    const from = held ? (held.kind === 'live' ? view.length : held.t) : at ? shiftPosition(at, now) : view.length
    const place: ShiftPlace = by === 'start' ? { kind: 'at', t: view.start } : by === 'live' ? { kind: 'live' } : stepPlace(view, Math.min(from, view.length), by)
    clearTimeout(keys.current?.timer)
    keys.current = { place, timer: setTimeout(() => { const next = keys.current?.place; keys.current = undefined; if (next) commit(next, timeline.tape) }, KEYS_MS) }
  }

  const now = Date.now(), view = new ShiftClock().view(timeline, now)
  const position = shift ? Math.min(view.length, shiftPosition(shift, now)) : undefined
  const wall = position === undefined ? now : wallOf(view, position)
  return <div ref={root} className={`live-player-seek${dragging ? ' is-dragging' : ''}`} role="slider" tabIndex={0} aria-label="回看"
    aria-valuemin={0} aria-valuemax={Math.round((view.length - view.start) / 1000)} aria-valuenow={Math.round(((position ?? view.length) - view.start) / 1000)}
    aria-valuetext={position === undefined ? '最新' : `落后 ${clock(now - wall)}（${timeOfDay(wall)}）`}
    onPointerEnter={point}
    onPointerMove={point}
    onPointerLeave={() => { if (!pointer.current?.down) pointer.current = undefined }}
    onPointerDown={event => {
      if (event.button !== 0 || pointer.current?.down || !track.current) return
      // Freeze both coordinates of the selection. New files and gaps may arrive while the button is held.
      const now = Date.now(), left = track.current.getBoundingClientRect().left, width = track.current.clientWidth
      const current = state.current, view = current.clock.view(timeline, now)
      const scale = current.scale && outgrown(current.scale, view, width) !== 'now' ? current.scale : fitScale(view, width)
      event.currentTarget.setPointerCapture(event.pointerId)
      event.currentTarget.focus({ preventScroll: true })
      clearTimeout(keys.current?.timer); keys.current = undefined
      pointer.current = { x: event.clientX - left, down: { id: event.pointerId, tape: timeline.tape, now, left, view, scale, y: event.clientY,
        thumb: shift ? Math.min(view.length, shiftPosition(shift, now)) : undefined } }
      setDragging(true)
    }}
    onPointerUp={event => { if (pointer.current?.down?.id === event.pointerId) { point(event); letGo(true); if (!event.currentTarget.matches(':hover')) pointer.current = undefined } }}
    onPointerCancel={event => { if (pointer.current?.down?.id === event.pointerId) { letGo(false); pointer.current = undefined } }}
    onLostPointerCapture={event => { if (pointer.current?.down?.id === event.pointerId) letGo(false) }}
    onBlur={() => {
      if (pointer.current?.down) { letGo(false); pointer.current = undefined }
      const held = keys.current
      if (held) { clearTimeout(held.timer); keys.current = undefined; commit(held.place, timeline.tape) }
    }}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        // Only what is under way here is its to cancel: otherwise Esc is whoever else wants it.
        if (!pointer.current?.down && !keys.current) return
        event.preventDefault(); event.stopPropagation()
        letGo(false); pointer.current = undefined; clearTimeout(keys.current?.timer); keys.current = undefined
        return
      }
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') stepTo(event, -5000)
      else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') stepTo(event, 5000)
      else if (event.key === 'PageDown') stepTo(event, -60_000)
      else if (event.key === 'PageUp') stepTo(event, 60_000)
      else if (event.key === 'Home') stepTo(event, 'start')
      else if (event.key === 'End') stepTo(event, 'live')
    }}>
    <div className="live-player-seek-track" ref={track}>
      {shape?.lines.map((line, index) => <i key={index} className={line.mark ? 'is-mark' : undefined} style={{ left: line.left, width: line.width }}/>)}
      <div className="live-player-seek-played" ref={played}>
        {shape?.lines.map((line, index) => <i key={index} style={{ left: line.left, width: line.width }}/>)}
      </div>
      {shape?.marks.map((mark, index) => <b key={index} className={mark.major ? 'is-major' : undefined} style={{ left: mark.x }}/>)}
      <i className="live-player-seek-ghost" ref={ghost} hidden/>
      <i className={`live-player-seek-thumb${asked || shift?.jump ? ' is-jumping' : ''}`} ref={thumb}/>
    </div>
    <div className="live-player-seek-tip" ref={tip} role="presentation" hidden><canvas ref={preview} hidden/><p><span ref={tipMain}/><span ref={tipSub}/></p><i className="fine-track"/></div>
  </div>
}

/**
 * 回看: how far behind the live picture the picture is, as `−1:23`. While it plays that stays the same, and the figure
 * must not flicker between two seconds over a few milliseconds' difference in how it is reckoned; paused, it counts up
 * a second at a time. So a second shown is kept until the figure has clearly left it.
 */
export function ShiftLag({ timeline, shift }: { timeline: ShiftTimeline; shift: Shift }) {
  const latest = useRef({ timeline, shift }); latest.current = { timeline, shift }
  const reckon = useRef<{ clock: ShiftClock; shown?: number; at?: number; skip?: { text: string; until: number } }>({ clock: new ShiftClock() })
  const read = (): string => {
    const now = Date.now(), held = reckon.current, view = held.clock.view(latest.current.timeline, now), at = latest.current.shift
    const position = Math.min(view.length, shiftPosition(at, now))
    // Played across time nothing was saved in: the figure drops by that much at once, and for a moment this says why.
    const over = held.at !== undefined && at.moving && !at.jump ? crossed(view, held.at, position) : undefined
    held.at = at.jump ? undefined : position
    if (over) held.skip = { text: skipText(over), until: now + SKIP_MS }
    const lag = Math.max(0, now - wallOf(view, position)), shown = held.shown
    if (shown === undefined || lag < shown * 1000 - 400 || lag > shown * 1000 + 1400) held.shown = Math.floor(lag / 1000)
    return held.skip && now < held.skip.until ? held.skip.text : `回看 ${lagText(held.shown! * 1000)}`
  }
  const [text, setText] = useState(read)
  useEffect(() => { const timer = setInterval(() => setText(read()), 250); return () => clearInterval(timer) }, [])
  return <>{text}{shift.rate > 1 && ` · ${shift.rate}×`}</>
}
