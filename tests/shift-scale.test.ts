import { expect, test } from 'bun:test'
import type { ShiftTimeline } from '../src/shared/recorder'
import { atLiveEdge, backPlace, breakText, crossed, fitScale, hasPreview, lagText, livePlace, outgrown, placeAt, previewSize, ShiftClock, shiftPosition, skipText, stepPlace, stretches, ticks, wallOf, xOf, SHIFT_BACK_MS, SHIFT_BREAK_PX } from '../src/shared/shift-scale'

// 回看: where things lie on the bar over a picture (src/shared/shift-scale.ts).

const T0 = 1_800_000_000_000
/** One piece `ms` long that is being recorded and was last heard of at `T0`. */
const growing = (ms: number): ShiftTimeline => ({ roomId: 1, tape: 'test', growing: true, pieces: [{ from: 0, to: ms, end: T0 }] })
const view = (timeline: ShiftTimeline, now = T0) => new ShiftClock().view(timeline, now)
const near = (actual: number, wanted: number, by = 0.01): void => { expect(Math.abs(actual - wanted)).toBeLessThan(by) }

test('the end of a growing recording moves evenly between the times it is told of', () => {
  const clock = new ShiftClock()
  // Told of at T0 with 24 s; half a second later it is taken to have half a second more.
  expect(clock.view(growing(24_000), T0).length).toBe(24_000)
  expect(clock.view(growing(24_000), T0 + 500).length).toBe(24_500)
  // The next word comes late and a little off the beat (25.1 s at T0 + 1300, which reads 200 ms behind): the end goes
  // on from the first reading, it does not step back.
  const late: ShiftTimeline = { roomId: 1, tape: 'test', growing: true, pieces: [{ from: 0, to: 25_100, end: T0 + 1300 }] }
  expect(clock.view(late, T0 + 1300).length).toBe(25_300)
  expect(clock.view(late, T0 + 1800).length).toBe(25_800)
  // No word for a while (the stream is away): it does not run on for ever.
  expect(clock.view(late, T0 + 60_000).length).toBe(25_100 + 2500)
  // A reading far from the one in use (the stream came back four seconds on) takes its place.
  const back: ShiftTimeline = { roomId: 1, tape: 'test', growing: true, pieces: [{ from: 0, to: 26_000, end: T0 + 6000 }] }
  expect(clock.view(back, T0 + 6000).length).toBe(26_000)
  // One that is not growing is as long as it is.
  expect(clock.view({ ...back, growing: false }, T0 + 90_000).length).toBe(26_000)
  // The time of day of a place: the end is from when it arrived, the rest from as much earlier.
  const now = clock.view(growing(24_000), T0 + 500)
  expect(wallOf(now, 24_500)).toBe(T0 + 500)
  expect(wallOf(now, 4500)).toBe(T0 + 500 - 20_000)
})

test('the tooltip and its thumb share one clock despite jitter in the recording snapshots', () => {
  const clock = new ShiftClock()
  const scale = fitScale(clock.view(growing(30_000), T0), 600)
  for (let second = 1; second <= 6; second++) {
    const now = T0 + second * 1000
    const current = clock.view({ ...growing(30_000), pieces: [{ from: 0, to: 30_000 + second * 1000, end: now + (second % 2 ? 300 : -300) }] }, now)
    const point = placeAt(scale, current, 530)
    if (point.kind !== 'at') throw Error('expected a recorded place')
    expect(now - wallOf(current, point.t)).toBe(7000)
  }
})

test('one left arrow goes back five seconds, including when playback starts at live', () => {
  const current = view(growing(2 * 3600_000))
  expect(stepPlace(current, current.length, -5000)).toEqual({ kind: 'at', t: current.length - 5000 })
  expect(stepPlace(current, current.length - 5000, -5000)).toEqual({ kind: 'at', t: current.length - 10_000 })
  expect(stepPlace(current, current.length - 5000, 5000)).toEqual({ kind: 'live' })
})

test('后退 10 秒 goes back from where the live picture is, over breaks, and stops at the first moment saved', () => {
  const current = view(growing(60_000))
  // The live picture is behind the end of the recording by what the player holds; 3 s when it has not said.
  expect(livePlace(current, 1.5)).toBe(58_500)
  expect(livePlace(current)).toBe(57_000)
  expect(backPlace(current, livePlace(current, 1.5))).toBe(48_500)
  expect(backPlace(current, 48_500)).toBe(38_500)
  // A place past the end counts as the end; near the start it goes to the start, and at the start nowhere.
  expect(backPlace(current, 90_000)).toBe(60_000 - SHIFT_BACK_MS)
  expect(backPlace(current, 4000)).toBe(0)
  expect(backPlace(current, 300)).toBeUndefined()
  // Time nothing was saved in takes no room on the recording's clock: ten seconds back is ten seconds of picture.
  const broken = view({ roomId: 1, tape: 'test', growing: false, pieces: [{ from: 0, to: 20_000, end: T0 - 900_000 }, { from: 20_020, to: 26_000, end: T0, gap: 'unsaved' }] })
  expect(backPlace(broken, 24_000)).toBe(14_000)
})

test('only FLV portions offer stills, and the far end leaves a finished broadcast', () => {
  const current = view({ ...growing(30_000), growing: false, over: true, pieces: [
    { from: 0, to: 20_000, end: T0 - 10_000, preview: true },
    { from: 20_020, to: 30_000, end: T0 },
  ] })
  expect(hasPreview(current, 19_999)).toBe(true)
  expect(hasPreview(current, 20_020)).toBe(false)
  const scale = fitScale(current, 482)
  expect(placeAt(scale, current, 480)).toEqual({ kind: 'live' })
  expect(placeAt(scale, current, 470).kind).toBe('at')
})

test('portrait and landscape previews preserve the full image on short and large stages', () => {
  expect(previewSize(180, 320, 160, 64)).toEqual({ width: 36, height: 64 })
  expect(previewSize(180, 320, 160, 320)).toEqual({ width: 90, height: 160 })
  expect(previewSize(320, 180, 160, 54)).toEqual({ width: 96, height: 54 })
  expect(previewSize(320, 180, 160, 320)).toEqual({ width: 160, height: 90 })
})

test('a place stays where it is on the bar while its picture and the recording both move on', () => {
  // 24 s recorded on a 764 px bar: the bar stands for a minute, so the recording takes the right 40 % of it.
  const first = view(growing(24_000)), scale = fitScale(first, 764)
  near(xOf(scale, first, 24_000), 764)
  near(xOf(scale, first, 0), 764 - 764 * 24 / 60)
  near(xOf(scale, first, 14_000), 764 - 764 * 10 / 60)
  // Ten seconds behind, ten seconds later: the picture is at 24 s, the recording at 34 s, the thumb where it was.
  const later = view(growing(34_000))
  near(xOf(scale, later, 24_000), xOf(scale, first, 14_000))
  // Paused instead, it has fallen ten seconds further behind and lies that much further left.
  near(xOf(scale, later, 14_000), 764 - 764 * 20 / 60)
  // The pointer: left of what is recorded is its first moment, the last five seconds and beyond the end are the live picture.
  expect(placeAt(scale, first, 0)).toEqual({ kind: 'at', t: 0 })
  expect(placeAt(scale, first, 764 - 764 * 4 / 60)).toEqual({ kind: 'live' })
  expect(placeAt(scale, first, 900)).toEqual({ kind: 'live' })
  const place = placeAt(scale, first, 764 - 764 * 12 / 60)
  expect(place.kind).toBe('at'); near((place as { t: number }).t, 12_000, 1)
  // There and back.
  for (const t of [0, 5000, 12_345, 18_999]) { const found = placeAt(scale, first, xOf(scale, first, t)); expect(found.kind).toBe('at'); near((found as { t: number }).t, t, 0.5) }
})

test('a long recording has its newest five minutes on the right half and all that is older on the left', () => {
  const hours = view(growing(2 * 3_600_000)), scale = fitScale(hours, 800), end = hours.length
  near(xOf(scale, hours, end - 300_000), 400)
  near(xOf(scale, hours, end - 60_000), 800 - 80)
  near(xOf(scale, hours, 0), 0)
  near(xOf(scale, hours, (end - 300_000) / 2), 200)
  for (const t of [0, 1_000_000, end - 300_000, end - 200_000, end - 10_000]) { const found = placeAt(scale, hours, xOf(scale, hours, t)); near((found as { t: number }).t, t, 1) }
  // Exactly ten minutes reads the same either way, so the bar does not jump when a recording gets there.
  const ten = view(growing(600_000)), over = view(growing(600_001))
  for (const lag of [0, 100_000, 300_000, 450_000, 600_000]) near(xOf(fitScale(ten, 800), ten, 600_000 - lag), xOf(fitScale(over, 800), over, 600_001 - lag), 0.01)
  // A mark a minute in the near half, the one at five minutes longer; every ten seconds on a recording under two minutes.
  expect(ticks(scale, hours).map(item => [Math.round(item.x), item.major])).toEqual([[720, false], [640, false], [560, false], [480, false], [400, true]])
  const short = view(growing(45_000))
  expect(ticks(fitScale(short, 600), short).map(item => Math.round(item.x))).toEqual([500, 400, 300, 200])
})

test('time nothing was saved in is a break of a fixed width, entered at its far side', () => {
  // 21:00:00–21:10:00 saved, stopped for 14 minutes, saved again for 6 minutes and still going.
  const day = new Date(2026, 11, 14, 21, 0, 0).getTime()
  const timeline: ShiftTimeline = { roomId: 1, tape: 'test', growing: true, pieces: [{ from: 0, to: 600_000, end: day + 600_000 }, { from: 600_020, to: 960_020, end: day + 1_800_000, gap: 'unsaved' }] }
  const now = view(timeline, day + 1_800_000), scale = fitScale(now, 808)
  expect(now.breaks).toEqual([{ at: 600_020, kind: 'unsaved', from: day + 600_000, to: day + 1_440_000 }])
  expect(breakText(now.breaks[0])).toBe('未录制 21:10–21:24')
  expect(breakText({ ...now.breaks[0], to: day + 625_000 })).toBe('未录制 25 秒')
  // 800 px for sixteen minutes of picture: the newer piece takes the right half (five minutes) and a bit, then the break.
  expect(scale.room).toBe(800)
  const drawn = stretches(scale, now)
  expect(drawn.length).toBe(2)
  near(drawn[1].left + drawn[1].width, 808)
  near(drawn[1].left - (drawn[0].left + drawn[0].width), SHIFT_BREAK_PX, 0.01)
  near(drawn[0].left, 0)
  // In the break the pointer means where the picture goes on after it; either side of it, the place under it.
  const edge = xOf(scale, now, 600_020)
  expect(placeAt(scale, now, edge - 4)).toEqual({ kind: 'break', t: 600_020, index: 0 })
  expect(placeAt(scale, now, edge + 3).kind).toBe('at')
  const before = placeAt(scale, now, edge - SHIFT_BREAK_PX - 3)
  expect(before.kind).toBe('at'); expect((before as { t: number }).t).toBeLessThan(600_000)
  // The time of day comes from the piece a place is in.
  expect(wallOf(now, 300_000)).toBe(day + 300_000)
  expect(wallOf(now, 600_020)).toBe(day + 1_440_000)
  // The arrow keys step over it on the recording's clock; the ends are held.
  expect(stepPlace(now, 601_000, -5000)).toEqual({ kind: 'at', t: 596_000 })
  expect(stepPlace(now, 2000, -5000)).toEqual({ kind: 'at', t: 0 })
  expect(stepPlace(now, 950_000, 5000)).toEqual({ kind: 'at', t: 955_000 })
  expect(stepPlace(now, 952_000, 5000)).toEqual({ kind: 'live' })
})

test('a stretch too short to point at by its length is drawn long enough to', () => {
  // Three hours ago two minutes were saved; then nothing for an hour; then two hours that are still going.
  const hour = 3_600_000
  const timeline: ShiftTimeline = { roomId: 1, tape: 'test', growing: true, pieces: [{ from: 0, to: 120_000, end: T0 - 3 * hour }, { from: 120_020, to: 120_020 + 2 * hour, end: T0, gap: 'unsaved' }] }
  const now = view(timeline), scale = fitScale(now, 408)
  // By its length it would be 200 px × 2 min ÷ 115 min, about 3.5 px.
  const drawn = stretches(scale, now)
  near(drawn[0].width, 6, 0.05); near(drawn[0].left, 0, 0.05)
  near(drawn[1].left - (drawn[0].left + drawn[0].width), SHIFT_BREAK_PX, 0.01)
  near(drawn[1].left + drawn[1].width, 408)
  // What it was given the long one gave up; the newest five minutes still take half of what is left.
  near(scale.pads[0] + scale.room, 400, 0.01); expect(scale.pads[1]).toBe(0)
  near(xOf(scale, now, now.length - 300_000), 408 - scale.room / 2)
  // Within it a place lies in proportion, and the pointer finds it again; so it does in the long one beside it.
  near(xOf(scale, now, 60_000), 3, 0.05)
  for (const t of [0, 30_000, 60_000, 119_000, 120_020, 500_000, now.length - 400_000, now.length - 60_000]) { const found = placeAt(scale, now, xOf(scale, now, t)); expect(found.kind).toBe('at'); near((found as { t: number }).t, t, 2) }
  expect(placeAt(scale, now, 9)).toEqual({ kind: 'break', t: 120_020, index: 0 })
  expect(outgrown(scale, now, 408)).toBeUndefined()

  // A recording begun again a moment ago: its first seconds can be seen and pointed at, and give the room back as they grow.
  const begun = (ms: number): ShiftTimeline => ({ roomId: 1, tape: 'test', growing: true, pieces: [{ from: 0, to: 2 * hour, end: T0 - hour }, { from: 2 * hour + 20, to: 2 * hour + 20 + ms, end: T0, gap: 'unsaved' }] })
  const fresh = view(begun(4000)), fitted = fitScale(fresh, 408), lines = stretches(fitted, fresh)
  near(lines[1].width, 6, 0.05); near(lines[1].left + lines[1].width, 408)
  expect(placeAt(fitted, fresh, 407)).toEqual({ kind: 'live' })
  expect(outgrown(fitted, view(begun(5000)), 408)).toBeUndefined()
  expect(outgrown(fitted, view(begun(12_000)), 408)).toBe('soon')
  expect(fitScale(view(begun(20_000)), 408).pads).toEqual([0, 0])

  // So many breaks that they would take more than a quarter of the bar: each takes half its width.
  const pieces = Array.from({ length: 12 }, (_, index) => ({ from: index * 60_020, to: index * 60_020 + 60_000, end: T0 - (11 - index) * 600_000, ...(index ? { gap: 'unsaved' as const } : {}) }))
  const many = view({ roomId: 1, tape: 'test', growing: false, over: true, pieces }), tight = fitScale(many, 300)
  expect(tight.gap).toBe(SHIFT_BREAK_PX / 2)
  const all = stretches(tight, many)
  expect(all.length).toBe(12)
  near(all[1].left - (all[0].left + all[0].width), 4, 0.01)
  expect(fitScale(many, 400).gap).toBe(SHIFT_BREAK_PX)
  // Where the short ones would ask for more than half the room, they share half of it.
  const crumbs = view({ roomId: 1, tape: 'test', growing: false, over: true, pieces: [...Array.from({ length: 20 }, (_, index) => ({ from: index * 1020, to: index * 1020 + 1000, end: T0 - (30 - index) * 600_000, ...(index ? { gap: 'unsaved' as const } : {}) })), { from: 30_000, to: 30_000 + hour, end: T0, gap: 'unsaved' as const }] })
  const shared = fitScale(crumbs, 200)
  near(shared.pads.reduce((sum, pad) => sum + pad, 0), (200 - 20 * 4) / 2, 0.01)
  near(xOf(shared, crumbs, crumbs.start), 0, 0.01)
})

test('a recording that was stopped ends in a break and a mark for the live picture, and stands still', () => {
  const stopped: ShiftTimeline = { roomId: 1, tape: 'test', growing: false, pieces: [{ from: 0, to: 120_000, end: T0 }] }
  const now = view(stopped, T0 + 3_600_000), scale = fitScale(now, 616)
  expect(scale.mark).toBe(true); expect(scale.room).toBe(600)
  const drawn = stretches(scale, now)
  expect(drawn.at(-1)).toEqual({ left: 608, width: 8, mark: true })
  near(drawn[0].left, 0); near(drawn[0].width, 600)
  // An hour on nothing has moved: the break does not grow with the time since.
  near(xOf(scale, view(stopped, T0 + 7_200_000), 60_000), xOf(scale, now, 60_000))
  // The mark and the break before it are the live picture; the end of the recording is not, and is no place to start.
  expect(placeAt(scale, now, 612)).toEqual({ kind: 'live' })
  expect(placeAt(scale, now, 603)).toEqual({ kind: 'live' })
  expect(placeAt(scale, now, 599.9)).toEqual({ kind: 'at', t: 119_000 })
  expect(stepPlace(now, 118_000, 5000)).toEqual({ kind: 'live' })
  // Once the broadcast is over there is no live picture to mark.
  const over = view({ ...stopped, over: true }, T0)
  expect(fitScale(over, 616).mark).toBe(false)
})

test('a scale is held, and says when it no longer suits', () => {
  const first = view(growing(60_000)), scale = fitScale(first, 600)
  expect(outgrown(scale, first, 600)).toBeUndefined()
  // Ten seconds more: the oldest ten seconds lie left of the bar, which is not yet worth moving everything for.
  const more = view(growing(70_000))
  near(xOf(scale, more, 0), -100)
  expect(outgrown(scale, more, 600)).toBeUndefined()
  expect(outgrown(scale, view(growing(76_000)), 600)).toBe('soon')
  // The picture about to leave on the left.
  expect(outgrown(scale, more, 600, 10_500)).toBe('soon')
  expect(outgrown(scale, more, 600, 30_000)).toBeUndefined()
  // Another shape: the width, a break, the recording stopped, a shorter recording (another broadcast).
  expect(outgrown(scale, first, 640)).toBe('now')
  expect(outgrown(scale, view({ roomId: 1, tape: 'test', growing: false, pieces: [{ from: 0, to: 60_000, end: T0 }] }), 600)).toBe('now')
  expect(outgrown(scale, view(growing(20_000)), 600)).toBe('now')
  expect(outgrown(scale, view({ roomId: 1, tape: 'test', growing: true, pieces: [{ from: 0, to: 30_000, end: T0 - 60_000 }, { from: 30_020, to: 60_000, end: T0, gap: 'unsaved' }] }), 600)).toBe('now')
})

test('what the bar says', () => {
  expect(lagText(83_000)).toBe('−1:23')
  expect(lagText(3_723_000)).toBe('−1:02:03')
  // A picture that plays is taken to have moved on since it last said where it was; a paused one has not.
  expect(shiftPosition({ at: 10_000, when: T0, moving: true }, T0 + 400)).toBe(10_400)
  expect(shiftPosition({ at: 10_000, when: T0, moving: false }, T0 + 400)).toBe(10_000)
  expect(shiftPosition({ at: 10_000, when: T0, moving: true }, T0 + 60_000)).toBe(13_000)
  // Played across a break: how much was left out. Moved across one (further than playing gets between two looks): nothing.
  const day = new Date(2026, 11, 14, 21, 0, 0).getTime()
  const two = view({ roomId: 1, tape: 'test', growing: true, pieces: [{ from: 0, to: 600_000, end: day + 600_000 }, { from: 600_020, to: 960_020, end: day + 1_800_000, gap: 'unsaved' }] }, day + 1_800_000)
  expect(crossed(two, 599_900, 600_150)).toBe(two.breaks[0])
  expect(crossed(two, 599_000, 599_900)).toBeUndefined()
  expect(crossed(two, 590_000, 610_000)).toBeUndefined()
  expect(crossed(two, 600_150, 599_900)).toBeUndefined()
  expect(skipText(two.breaks[0])).toBe('跳过 14 分钟')
  expect(skipText({ ...two.breaks[0], to: day + 625_000 })).toBe('跳过 25 秒')
  expect(skipText({ ...two.breaks[0], to: day + 600_000 + 3_900_000 })).toBe('跳过 1 小时 5 分钟')
  expect(skipText({ ...two.breaks[0], to: day + 600_000 + 7_200_000 })).toBe('跳过 2 小时')
})

test('the replay clock follows the chosen rate and stops extrapolating if the player goes silent', () => {
  for (const rate of [1, 1.25, 1.5] as const) {
    const at = { at: 20_000, when: T0, moving: true, rate }
    expect(shiftPosition(at, T0 + 400)).toBe(20_000 + 400 * rate)
    expect(shiftPosition(at, T0 - 100)).toBe(20_000)
    expect(shiftPosition(at, T0 + 60_000)).toBe(20_000 + 3000 * rate)
    expect(shiftPosition({ ...at, moving: false }, T0 + 600)).toBe(20_000)
  }
})

test('only the current live stretch reaches the edge, regardless of file boundaries', () => {
  const full = growing(120_000)
  expect(atLiveEdge(full, 115_700, T0 + 700)).toBeTrue()
  expect(atLiveEdge(full, 115_699, T0 + 700)).toBeFalse()
  expect(atLiveEdge(full, 120_000, T0 + 6500)).toBeFalse()
  expect(atLiveEdge(full, 120_000, T0 - 1000)).toBeFalse()
  expect(atLiveEdge({ ...full, over: true }, 120_000, T0)).toBeFalse()
  expect(atLiveEdge({ ...full, growing: false }, 120_000, T0)).toBeFalse()
  expect(atLiveEdge({ ...full, pieces: [] }, 0, T0)).toBeFalse()
  const next = { from: 120_000, to: 121_000, end: T0 + 1000 }
  full.pieces.push(next)
  expect(atLiveEdge(full, 119_000, T0 + 1100)).toBeTrue()
  full.pieces[1].gap = 'unsaved'
  expect(atLiveEdge(full, 119_000, T0 + 1100)).toBeFalse()
  expect(atLiveEdge(full, 120_500, T0 + 1100)).toBeTrue()
})
