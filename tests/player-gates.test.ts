import { expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { dropSwitches, gateSwitch, validAttempt, watchPlayerPage, type SwitchGate } from '../src/main/player-gates'
import type { PlayerCommand, StreamDiagnostics } from '../src/shared/player'

// The checks player-runtime.ts makes on the player IPC, run as they are (before 2026-12-17 nothing ran them: the
// player scenarios had a copy of the handlers without them).

test('player:info takes an owner, a known codec and a plain host name only', () => {
  for (const options of [{ owner: 'a' }, { owner: 'a', codec: 'auto' }, { owner: 'a', codec: 'hevc', avoidHost: 'cn-gotcha01.bilivideo.com' }, { owner: 'a', audioOnly: true }])
    expect(validAttempt(options)).toBe(true)
  for (const options of [undefined, null, 'a', {}, { owner: '' }, { owner: 7 }, { owner: 'a', codec: 'vp9' }, { owner: 'a', codec: null },
    { owner: 'a', avoidHost: 'https://cn.bilivideo.com/' }, { owner: 'a', avoidHost: 5 }, { owner: 'a', avoidHost: 'x'.repeat(254) }])
    expect({ options, ok: validAttempt(options) }).toEqual({ options, ok: false })
})

function gate(diagnostic: Partial<StreamDiagnostics> | undefined, overrides: Partial<SwitchGate> = {}) {
  const asked: string[] = []
  const state: SwitchGate = {
    fromWindow: true,
    diagnostics: () => diagnostic && { revision: 1, source: 'p1', canSwitchLine: true, codec: 'auto', codecs: ['avc', 'hevc'], firstFrame: true, events: [], ...diagnostic },
    canPlay: (_roomId, source) => source === 'p1',
    switchHost: (_roomId, source) => { asked.push(source); return 'cn-a.bilivideo.com' },
    inFlight: new Map(),
    ...overrides,
  }
  return { state, asked }
}
const line = (source = 'p1'): PlayerCommand => ({ roomId: 5, action: 'switch-line', source })
const codec = (value: 'auto' | 'avc' | 'hevc' | 'av1', source = 'p1'): PlayerCommand => ({ roomId: 5, action: 'codec', source, value })

test('换线路 and 换编码 pass for the player now playing, once it has shown a picture, one at a time', () => {
  const { state } = gate({})
  expect(gateSwitch(line(), state)).toEqual({ ...line(), host: 'cn-a.bilivideo.com' })
  expect(state.inFlight.get(5)).toBe('p1')
  // Asked again before the new connection plays: refused, not sent twice.
  expect(() => gateSwitch(line(), state)).toThrow('播放状态已变化')
  expect(() => gateSwitch(codec('hevc'), state)).toThrow('播放状态已变化')
  state.inFlight.delete(5)
  expect(gateSwitch(codec('hevc'), state)).toEqual(codec('hevc'))
  expect(state.inFlight.get(5)).toBe('p1')
})

test('anything else refuses them: another page, no first picture yet, another player, a lease gone, no line or codec to go to', () => {
  const refused = (diagnostic: Partial<StreamDiagnostics> | undefined, overrides: Partial<SwitchGate> = {}, command = line()) => {
    const { state } = gate(diagnostic, overrides)
    expect(() => gateSwitch(command, state)).toThrow()
    expect(state.inFlight.size).toBe(0)
  }
  refused({}, { fromWindow: false })
  refused(undefined)
  refused({ firstFrame: false })
  refused({ source: 'p2' })
  refused({}, {}, line('p2'))
  refused({}, { canPlay: () => false })
  refused({}, { switchHost: () => undefined })
  refused({ codecs: ['avc'] }, {}, codec('hevc'))
  const { state } = gate({ codecs: ['avc'] })
  expect(() => gateSwitch(line(), { ...state, switchHost: () => undefined })).toThrow('当前没有可切换的备用线路')
  expect(() => gateSwitch(codec('av1'), state)).toThrow('当前清晰度没有该编码')
})

test('a switch under way ends with the lease of the player it was asked of, and only that one', () => {
  const inFlight = new Map([[5, 'p1'], [6, 'p2']])
  dropSwitches(inFlight, ['p2', 'p3'])
  expect([...inFlight]).toEqual([[6, 'p2']])
  dropSwitches(inFlight, [])
  expect(inFlight.size).toBe(0)
})

test('the codec in force is nothing to do; 自动 is always offered; other commands pass untouched', () => {
  const { state } = gate({ codec: 'avc' })
  expect(gateSwitch(codec('avc'), state)).toBeUndefined()
  expect(state.inFlight.size).toBe(0)
  expect(gateSwitch(codec('auto'), state)).toEqual(codec('auto'))
  const other = gate(undefined, { fromWindow: false })
  const pause: PlayerCommand = { roomId: 5, action: 'pause' }
  expect(gateSwitch(pause, other.state)).toBe(pause)
  expect(other.asked).toEqual([])
})

test('a page that claims gives up its leases when it is destroyed, loads anew or crashes; it is watched once', () => {
  const pages = new Set<number>()
  const released: number[] = []
  const page = Object.assign(new EventEmitter(), { id: 41 })
  const watch = (): void => watchPlayerPage(pages, page as never, id => released.push(id))
  watch(); watch(); watch()
  expect(page.listenerCount('did-start-loading')).toBe(1)
  expect(page.listenerCount('render-process-gone')).toBe(1)
  expect(page.listenerCount('destroyed')).toBe(1)
  page.emit('did-start-loading')
  page.emit('render-process-gone')
  expect(released).toEqual([41, 41])
  expect(pages.has(41)).toBe(true)
  page.emit('destroyed')
  expect(released).toEqual([41, 41, 41])
  expect(pages.has(41)).toBe(false)
})
