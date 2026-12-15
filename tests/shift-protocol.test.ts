import { expect, test } from 'bun:test'
import { ShiftPlayback } from '../src/main/shift-playback'
import { parseShiftUrl, ShiftPart, ShiftTape } from '../src/main/recorder/shift'
import { shiftListUrl, type PlayerUiState } from '../src/shared/player'

function recording(seconds: number): ShiftTape {
  const tape = new ShiftTape()
  const part = new ShiftPart('recording.ts', 0, 0, { written: seconds * 10 })
  part.kind = 'ts'
  for (let i = 0; i < seconds; i++) part.segment(i * 10, 10, i * 1000, 1000, i % 4 === 0)
  part.ms = seconds * 1000
  part.closed = true
  tape.join()(part)
  return tape
}

test('late seeks, lists, and pieces cannot follow the room into a different recording or decoder', async () => {
  for (const seconds of [2, 40]) {
    let tape = recording(40), owner = 'first'
    const first = tape.id
    const reader = new ShiftPlayback({
      source: () => tape.source(), active: (id, key) => id === 1 && key === owner, state: () => undefined,
    })
    reader.prepare(1, owner, 4500, first)
    const signal = new AbortController().signal
    const ask = parseShiftUrl(shiftListUrl(1, 4000, 0, owner, first))!
    const list = await (await reader.answer(ask, signal)).text()
    const part = parseShiftUrl(list.split('\n').find(line => line.includes('/piece?'))!)!
    expect(part.tape).toBe(first)
    tape = recording(seconds)
    expect(() => reader.prepare(1, owner, 4500, first)).toThrow()
    expect(() => reader.next(1, owner, first, 4000)).toThrow()
    for (const request of [ask, part]) expect((await reader.answer(request, signal)).status).toBe(404)
    owner = 'second'
    reader.retain()
    reader.prepare(1, owner, 0, tape.id)
    expect((await reader.answer(ask, signal)).status).toBe(404)
    expect((await reader.answer({ ...part, tape: tape.id }, signal)).status).toBe(404)
  }
})

test('a stale or sleeping player cannot move the HLS window past the requested position', async () => {
  const tape = recording(450)
  let state: PlayerUiState['shift']
  const reader = new ShiftPlayback({ source: () => tape.source(), active: () => true, state: () => state })
  reader.prepare(1, 'player', 0, tape.id)
  const ask = parseShiftUrl(shiftListUrl(1, 0, Date.now() - 300_000, 'player', tape.id))!
  const list = async () => (await reader.answer(ask, new AbortController().signal)).text()
  const initial = await list()
  expect(initial).toContain('from=0&to=10')
  expect(initial).not.toContain('from=200&')
  state = { tape: tape.id, startMs: 100_000, at: 300_000, when: Date.now(), moving: true }
  expect(await list()).toBe(initial)
  state.startMs = 0
  state.moving = false
  const paused = await list()
  expect(paused).toContain('from=3000&to=3010')
  expect(paused).not.toContain('from=0&')
  expect(paused).not.toContain('from=3200&')
})
