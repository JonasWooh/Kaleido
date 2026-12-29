import { clock, type ShiftPiece, type ShiftTimeline } from './recorder'
import { SHIFT_LIVE_MS, type ShiftRate } from './player'

/**
 * 回看: how the bar over a picture lays out what can be looked back into. Nothing here touches the page.
 *
 * The right end of the bar is always the newest picture, and a place lies where it does by how much saved picture
 * comes after it, not by how much was saved before it. So while a recording plays (it and the recording both move on
 * at the speed of time) its place on the bar stands still, and a paused one drifts left at the pace it falls behind:
 * what moves on the bar is what changes for the viewer. A bar that showed "this much of all that is recorded" instead
 * has the thumb creeping right for ever as the whole grows, which reads as catching up with the live picture.
 *
 * Only saved picture takes room. Time nothing was saved in is a break of a fixed width, however long it was, or a
 * recording stopped two hours ago would shrink to a sliver that goes on shrinking. What a break stands for is said in
 * words (the times of day at its ends); every number the bar shows is by the clock on the wall.
 */

/** A bar is shown once this much can be looked back into: less lies within what counts as the live picture anyway. */
export const SHIFT_MIN_MS = 10_000
/** Room a break takes on the bar, in px; the mark for the live picture after a recording that was stopped is as long. */
export const SHIFT_BREAK_PX = 8
/** The bar never stands for less than this, so that the first seconds of a recording are not stretched over all of it. */
const MIN_SPAN_MS = 60_000
/** A recording longer than this gets the newest `NEAR_MS` on the right half of the bar and all that is older on the left. */
const TWO_PART_MS = 600_000
const NEAR_MS = 300_000
/** Where a growing recording's end is taken to be may run this far past the last word of it. */
const AHEAD_MS = 2500
/** A new reading of the recording's clock replaces the one in use only when it differs by more than this. */
const SLIP_MS = 1500
/** Within this many px of the end of a growing recording a place counts as the live picture. */
const LIVE_PX = 4

/** The timeline at one moment: its last piece moved on to where the recording is by now. */
export interface ShiftView {
  pieces: ShiftPiece[]
  /** The first and last moments that can be looked at, on the recording's clock. */
  start: number
  length: number
  growing: boolean
  over: boolean
  /** The breaks, oldest first: `at` is where the picture goes on after one, `from`–`to` the time of day it covers. */
  breaks: { at: number; kind: NonNullable<ShiftPiece['gap']>; from: number; to: number }[]
}

/**
 * Where a growing recording has got to. It is told of about once a second, in steps that do not fall on the beat; the
 * end is taken from one reading of its clock against the wall clock and carried on from there, so it moves evenly, and
 * a later reading replaces that one only when they have come apart.
 */
export class ShiftClock {
  private epoch?: number
  view(timeline: ShiftTimeline, now: number): ShiftView {
    const pieces = timeline.pieces.slice(), last = pieces.at(-1)
    if (last && timeline.growing) {
      const read = last.end - last.to
      if (this.epoch === undefined || Math.abs(read - this.epoch) > SLIP_MS) this.epoch = read
      const to = Math.max(last.from + 1, Math.min(last.to + AHEAD_MS, Math.max(last.to - SLIP_MS, now - this.epoch)))
      // The tooltip and thumb must use the same clock. A late progress event otherwise moves the
      // displayed time in the opposite direction even when its place on the scale hasn't changed.
      pieces[pieces.length - 1] = { ...last, to, end: this.epoch + to }
    } else this.epoch = undefined
    const breaks: ShiftView['breaks'] = []
    for (let index = 1; index < pieces.length; index++) {
      const piece = pieces[index]
      if (piece.gap) breaks.push({ at: piece.from, kind: piece.gap, from: pieces[index - 1].end, to: Math.max(pieces[index - 1].end, piece.end - (piece.to - piece.from)) })
    }
    return { pieces, start: pieces[0]?.from ?? 0, length: pieces.at(-1)?.to ?? 0, growing: timeline.growing, over: !!timeline.over, breaks }
  }
}

/** The piece `t` lies in: the last that begins at or before it. */
const pieceAt = (view: ShiftView, t: number): ShiftPiece | undefined => view.pieces.findLast(piece => piece.from <= t) ?? view.pieces[0]
/** Only files with an independently decodable keyframe expose stills. */
export const hasPreview = (view: ShiftView, t: number): boolean => pieceAt(view, t)?.preview === true
/** Fit the whole image, including portrait sources, without stretching or cropping it. */
export function previewSize(width: number, height: number, maxSide: number, availableHeight: number): { width: number; height: number } {
  const scale = Math.min(maxSide / Math.max(width, height), availableHeight / height)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}
/** When the picture at `t` was live, by the clock on the wall. */
export function wallOf(view: ShiftView, t: number): number { const piece = pieceAt(view, t); return piece ? piece.end - (piece.to - t) : 0 }
/** The name of the quality the picture at `t` was saved at. */
export const qualityAt = (view: ShiftView, t: number): string | undefined => pieceAt(view, t)?.quality

/** A scale: fitted to the recording as it was at one moment and then held, so nothing on the bar moves under the pointer. */
export interface ShiftScale {
  width: number
  /** Saved picture the left end reaches back to, in ms before the end. */
  reach: number
  breaks: number
  /** The recording is not growing: its end is followed by a break and a mark for the live picture. */
  mark: boolean
  /** px a break takes: `SHIFT_BREAK_PX`, or half of it where there are so many that they would crowd out the picture. */
  gap: number
  /** px for saved picture by its length: the width less the breaks, the mark and what the short stretches are given. */
  room: number
  /**
   * px added to each stretch of saved picture, oldest first, so that none is too short to point at: two minutes saved
   * three hours ago are a px or two by their length. Within such a stretch a place lies in proportion.
   */
  pads: number[]
  /** On its way here from a scale of the same shape, `mix` (0 to 1) of the way: everything lies between the two. */
  from?: { scale: ShiftScale; mix: number }
}

/** A stretch of saved picture is drawn at least this long. */
const MIN_STRETCH_PX = 6
/** The share of the bar the breaks may take at their full width, and the share of the rest that may go to short stretches. */
const BREAKS_SHARE = 0.25, PADS_SHARE = 0.5

/** The stretches of saved picture, oldest first: the first and the last moment of each. */
function bounds(view: ShiftView): [from: number, to: number][] {
  if (!view.pieces.length) return []
  const edges = [view.start, ...view.breaks.map(item => item.at), view.length]
  return edges.slice(0, -1).map((from, index) => [from, edges[index + 1]])
}

export function fitScale(view: ShiftView, width: number): ShiftScale {
  const mark = !view.growing && !view.over, breaks = view.breaks.length
  const gap = SHIFT_BREAK_PX * breaks > width * BREAKS_SHARE ? SHIFT_BREAK_PX / 2 : SHIFT_BREAK_PX
  const free = Math.max(1, width - gap * breaks - (mark ? gap + SHIFT_BREAK_PX : 0)), parts = bounds(view)
  const scale: ShiftScale = { width, reach: view.length - view.start, breaks, mark, gap, room: free, pads: parts.map(() => 0) }
  if (parts.length < 2) return scale
  // What the short ones are given the others give up, which makes those shorter in turn: a few rounds settle it.
  for (let round = 0; round < 4; round++) {
    const short = parts.map(([from, to]) => Math.max(0, MIN_STRETCH_PX - (span(scale, view.length - from) - span(scale, view.length - to))))
    const sum = short.reduce((all, one) => all + one, 0), most = free * PADS_SHARE
    scale.pads = sum > most ? short.map(one => one * most / sum) : short
    scale.room = Math.max(1, free - Math.min(sum, most))
  }
  return scale
}

/** px of saved picture, by its length, between the end and a place `lag` ms before it. */
function span(scale: ShiftScale, lag: number): number {
  if (scale.reach <= TWO_PART_MS) return scale.room * lag / Math.max(scale.reach, MIN_SPAN_MS)
  const half = scale.room / 2
  return lag <= NEAR_MS ? half * lag / NEAR_MS : half + half * (lag - NEAR_MS) / (scale.reach - NEAR_MS)
}
function lagAt(scale: ShiftScale, px: number): number {
  if (scale.reach <= TWO_PART_MS) return px / scale.room * Math.max(scale.reach, MIN_SPAN_MS)
  const half = scale.room / 2
  return px <= half ? px / half * NEAR_MS : NEAR_MS + (px - half) / half * (scale.reach - NEAR_MS)
}
const afterMark = (scale: ShiftScale): number => scale.mark ? scale.gap + SHIFT_BREAK_PX : 0

/** Where `t` is on the bar, in px from its left end. Left of the bar (negative) once the recording outgrew the scale. */
export function xOf(scale: ShiftScale, view: ShiftView, t: number): number {
  if (scale.from) { const old = xOf(scale.from.scale, view, t); return old + (xOf({ ...scale, from: undefined }, view, t) - old) * scale.from.mix }
  let after = 0
  for (const item of view.breaks) if (item.at > t) after++
  // What the stretches right of `t` were given, and of its own stretch's share the part that lies right of it.
  const index = view.breaks.length - after, own = scale.pads[index] ?? 0
  let given = 0
  for (let later = index + 1; later < scale.pads.length; later++) given += scale.pads[later]
  if (own) {
    const from = index ? view.breaks[index - 1].at : view.start, to = index < view.breaks.length ? view.breaks[index].at : view.length
    given += own * Math.max(0, Math.min(1, (to - t) / Math.max(1, to - from)))
  }
  return scale.width - afterMark(scale) - span(scale, Math.max(0, view.length - t)) - scale.gap * after - given
}
/** Where the live picture is: the right end. */
export const liveX = (scale: ShiftScale): number => scale.width

/** What a place on the bar stands for. `live`: the newest picture. `break`: one of `view.breaks`, entered at its far side. */
export type ShiftPlace = { kind: 'live' } | { kind: 'at'; t: number } | { kind: 'break'; t: number; index: number }

/** The place under `x` px from the left end of the bar. Left of what is recorded is its first moment; right of it, the live picture. */
export function placeAt(scale: ShiftScale, view: ShiftView, x: number): ShiftPlace {
  const fromRight = scale.width - x - afterMark(scale)
  if (fromRight < 0 || (view.over && fromRight <= LIVE_PX) || !view.pieces.length) return { kind: 'live' }
  // From the newest stretch back. `passed`: px right of the stretch looked at that are not picture by its length (the
  // breaks, and what short stretches were given).
  const parts = bounds(view)
  let passed = 0, lag = 0
  for (let index = parts.length - 1; index >= 0; index--) {
    const [from, to] = parts[index], pad = scale.pads[index] ?? 0
    const near = span(scale, view.length - to) + passed, far = span(scale, view.length - from) + passed + pad
    if (fromRight <= far || !index) {
      lag = pad ? view.length - to + Math.max(0, Math.min(1, (fromRight - near) / Math.max(0.001, far - near))) * (to - from) : lagAt(scale, fromRight - passed)
      if (view.growing && index === parts.length - 1 && (lag <= SHIFT_LIVE_MS || fromRight <= LIVE_PX)) return { kind: 'live' }
      break
    }
    if (fromRight <= far + scale.gap) return { kind: 'break', t: from, index: index - 1 }
    passed += pad + scale.gap
  }
  // The end of a recording that was stopped is not the live picture; the last second of it is no place to start from.
  return { kind: 'at', t: Math.max(view.start, Math.min(view.length - lag, view.growing ? view.length : Math.max(view.start, view.length - 1000))) }
}

/** The place `by` ms of saved picture from `t`, as the arrow keys move: breaks are stepped over, the ends are held. */
export function stepPlace(view: ShiftView, t: number, by: number): ShiftPlace {
  const next = Math.max(view.start, t + by)
  // Moving away from live is an exact step, including the first five seconds. Only snap on the way back.
  if (by > 0 && next >= view.length - (view.growing ? SHIFT_LIVE_MS : 0)) return { kind: 'live' }
  return { kind: 'at', t: next }
}

/** How far one press of 后退 10 秒 goes. */
export const SHIFT_BACK_MS = 10_000
/**
 * Where the live picture is on a recording that is being added to: the end of what is saved, less what the player holds
 * in its buffer (`ahead`, in seconds; 3 when it has not said).
 */
export const livePlace = (view: ShiftView, ahead?: number): number => view.length - (ahead ?? 3) * 1000
/**
 * Where 后退 10 秒 goes from `from`: that much saved picture before it, breaks stepped over as the arrow keys do, held at
 * the first moment saved. Nothing when the picture is there already.
 */
export function backPlace(view: ShiftView, from: number): number | undefined {
  const here = Math.min(from, view.length), at = Math.max(view.start, here - SHIFT_BACK_MS)
  return here - at >= 500 ? Math.round(at) : undefined
}

/** The stretches of saved picture as the bar draws them, each `left` px in and `width` px long; with `mark`, the one for the live picture last. */
export function stretches(scale: ShiftScale, view: ShiftView): { left: number; width: number; mark?: true }[] {
  const out: { left: number; width: number; mark?: true }[] = []
  let from = view.start
  // `to` is the last moment of a stretch: a hair before the break that follows it, which `xOf` then counts as passed.
  const add = (a: number, to: number): void => {
    const left = Math.max(0, xOf(scale, view, a)), right = Math.min(scale.width, xOf(scale, view, to))
    if (right - left > 0.25) out.push({ left, width: right - left })
  }
  for (const item of view.breaks) { add(from, item.at - 0.001); from = item.at }
  if (view.pieces.length) add(from, view.length)
  if (scale.mark) out.push({ left: scale.width - SHIFT_BREAK_PX, width: SHIFT_BREAK_PX, mark: true })
  return out
}

/** Marks shown while the pointer is on the bar: one a minute in the newest stretch (every ten seconds on a short recording). */
export function ticks(scale: ShiftScale, view: ShiftView): { x: number; major: boolean }[] {
  const two = scale.reach > TWO_PART_MS, shown = Math.max(scale.reach, MIN_SPAN_MS)
  const every = two || shown >= 120_000 ? 60_000 : 10_000, last = two ? NEAR_MS : Math.min(shown, view.length - view.start, 600_000)
  const out: { x: number; major: boolean }[] = []
  for (let lag = every; lag <= last; lag += every) {
    const x = xOf(scale, view, view.length - lag)
    if (x > 2) out.push({ x, major: two && lag === NEAR_MS })
  }
  return out
}

/**
 * Whether the scale no longer suits what it shows. `now`: it is of another shape (a break more or fewer, the live mark,
 * the width, a shorter recording). `soon`: the recording has outgrown it (a quarter of the bar's worth of it lies left
 * of the bar), or `t`, where the picture is, is about to leave on the left. Refitted, everything on the bar moves, so
 * the caller picks a moment when nothing is being pointed at.
 */
export function outgrown(scale: ShiftScale, view: ShiftView, width: number, t?: number): 'now' | 'soon' | undefined {
  const fresh = fitScale(view, width)
  if (fresh.width !== scale.width || fresh.breaks !== scale.breaks || fresh.mark !== scale.mark || fresh.gap !== scale.gap || fresh.reach < scale.reach - SHIFT_LIVE_MS) return 'now'
  if (xOf(scale, view, view.start) < -scale.room / 4 || (t !== undefined && xOf(scale, view, t) < SHIFT_BREAK_PX)) return 'soon'
  // A stretch that was given room has grown into its own (the one being recorded), or one has shrunk to need some.
  if (fresh.pads.some((pad, index) => Math.abs(pad - (scale.pads[index] ?? 0)) > 1.5)) return 'soon'
  return undefined
}

/** `−1:23`: how far behind the live picture, with a real minus sign, which is as wide as a digit. */
export const lagText = (ms: number): string => `−${clock(ms)}`
const two = (value: number): string => String(value).padStart(2, '0')
/** `21:47:05`, or `21:47` without `seconds`. */
export function timeOfDay(at: number, seconds = true): string { const date = new Date(at); return `${two(date.getHours())}:${two(date.getMinutes())}${seconds ? `:${two(date.getSeconds())}` : ''}` }
/** What a break is called under the pointer. */
export function breakText(item: ShiftView['breaks'][number]): string {
  const length = item.to - item.from
  return length < 60_000 ? `未录制 ${Math.max(1, Math.round(length / 1000))} 秒` : `未录制 ${timeOfDay(item.from, false)}–${timeOfDay(item.to, false)}`
}

/** What is said when the picture has played across a break: how much time it left out. */
export function skipText(item: ShiftView['breaks'][number]): string {
  const seconds = Math.max(1, Math.round((item.to - item.from) / 1000)), minutes = Math.round(seconds / 60)
  if (seconds < 60) return `跳过 ${seconds} 秒`
  return minutes < 60 ? `跳过 ${minutes} 分钟` : `跳过 ${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分钟` : ''}`
}
/** The break a picture played across in getting from `before` to `after`. Not one it was moved across: that is further than playing gets between two looks. */
export function crossed(view: ShiftView, before: number, after: number): ShiftView['breaks'][number] | undefined {
  return after > before && after - before <= 3000 ? view.breaks.find(item => item.at > before && item.at <= after) : undefined
}

/** Where a picture that looks back is by `now`: it moves on from where it last said it was while it plays. */
export function shiftPosition(shift: { at: number; when: number; moving: boolean; rate?: ShiftRate }, now: number): number {
  return shift.at + (shift.moving ? Math.max(0, Math.min(now - shift.when, 3000)) * (shift.rate ?? 1) : 0)
}

/** The same live region as End / a seek to the right. A stopped or stale writer
 * cannot tell us that the decoder has caught up. Do not jump across a gap. */
export function atLiveEdge(timeline: ShiftTimeline, at: number, now: number): boolean {
  const last = timeline.pieces.at(-1)
  if (!timeline.growing || timeline.over || !last || now < last.end) return false
  if (now - last.end + Math.max(0, last.to - at) > SHIFT_LIVE_MS) return false
  return at >= (timeline.pieces.findLast(piece => piece.gap)?.from ?? timeline.pieces[0].from)
}
