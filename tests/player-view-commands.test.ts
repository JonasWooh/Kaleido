import { afterAll, beforeAll, expect, mock, test } from 'bun:test'
import { IPC } from '../src/shared/ipc'
import type { PlayerSurfaceSpec, PlayerViewState } from '../src/shared/player'

// layered-window.ts finds the app's windows through Electron. Every test file that mocks Electron reads the same list,
// so the order the files load in does not matter.
const windows: unknown[] = ((globalThis as { __kaleidoTestWindows?: unknown[] }).__kaleidoTestWindows ??= [])
mock.module('electron', () => ({ app: {}, Menu: {}, BaseWindow: { getAllWindows: () => (globalThis as { __kaleidoTestWindows?: unknown[] }).__kaleidoTestWindows ?? [] }, BrowserWindow: class {}, WebContentsView: class {} }))
let PlayerViewService: typeof import('../src/main/player-view').PlayerViewService
beforeAll(async () => { ({ PlayerViewService } = await import('../src/main/player-view')) })
afterAll(() => { windows.length = 0 })

class Contents {
  sent: [string, unknown][] = []
  constructor(readonly id: number) {}
  send(channel: string, payload?: unknown) { this.sent.push([channel, payload]) }
  isDestroyed() { return false }
  on() { return this }
  once() { return this }
}
class Win {
  constructor(readonly id: number, readonly webContents: Contents) {}
  on() { return this }
  once() { return this }
  isDestroyed() { return false }
  isMinimized() { return false }
  isVisible() { return true }
}

/** The main page places every picture; the overlay's page only shows one room's controls. */
function setup({ pageTrusted = true, open = [] as number[] } = {}) {
  const page = new Contents(1), overlay = new Contents(2)
  const pageWindow = new Win(1, page), overlayWindow = new Win(2, overlay)
  windows.length = 0
  windows.push(overlayWindow)
  if (pageTrusted) windows.push(pageWindow)
  const published: PlayerViewState[] = []
  const service = new PlayerViewService({ openRooms: () => open, publish: state => published.push(state),
    room: id => ({ roomId: id, anchorName: `主播 ${id}`, title: '', liveStatus: 1 }) as never })
  service.setDomHost(page as never)
  const spec = (roomId: number, variant: PlayerSurfaceSpec['variant'] = 'column', activate = true): PlayerSurfaceSpec =>
    ({ id: `dom-${roomId}`, roomId, variant, bounds: { x: 0, y: 0, width: 2, height: 2 }, visible: true, effect: 'clear', activate })
  const attach = (...specs: PlayerSurfaceSpec[]) => service.attach(pageWindow as never, specs)
  const commands = () => page.sent.filter(([channel]) => channel === IPC.playerCommand).map(([, command]) => command)
  return { service, page, overlay, pageWindow, overlayWindow, published, spec, attach, commands }
}

test('a picture refused at the limit says why to every window, and 播放 from the overlay asks the page to try again', () => {
  const { service, overlay, published, spec, attach, commands, page } = setup()
  service.setLimit(1)
  attach(spec(201))
  const [refused] = attach(spec(202, 'overlay'))
  expect(refused.error).toBe('已播放 1 路，请先暂停其他画面或调高上限')
  // The overlay's page never placed it: it reads the reason from the room's state.
  expect(service.state(202)).toMatchObject({ roomId: 202, error: refused.error })
  expect(service.state(202).surfaceId).toBeUndefined()
  expect(published.at(-1)).toMatchObject({ roomId: 202, error: refused.error })
  service.command(overlay as never, { roomId: 202, action: 'play' })
  expect(commands()).toEqual([{ roomId: 202, action: 'play' }])
  // A room nothing refused has no page to ask.
  service.command(overlay as never, { roomId: 203, action: 'play' })
  expect(commands()).toHaveLength(1)
  // A place freed, the page's next try starts it, and the reason is gone.
  service.command(page as never, { roomId: 201, action: 'pause' })
  const [started] = attach(spec(202, 'overlay'))
  expect(started.state?.surfaceId).toBe('dom-202')
  expect(service.state(202).error).toBeUndefined()
  expect(published.at(-1)?.error).toBeUndefined()
})

test('the reason goes with the last surface that showed the refused room', () => {
  const { service, published, spec, attach, pageWindow } = setup()
  service.setLimit(1)
  attach(spec(201))
  attach(spec(202, 'overlay'))
  const count = published.length
  service.detach(pageWindow as never, 'dom-202')
  expect(service.state(202).error).toBeUndefined()
  expect(published.slice(count).map(state => [state.roomId, state.error])).toEqual([[202, undefined]])
  // Nothing refused, nothing published on a later detach.
  service.detach(pageWindow as never, 'dom-201')
  expect(published.slice(count).filter(state => state.roomId === 202)).toHaveLength(1)
})

test("the system's 播放 and 暂停 keys, passed on by the main page: the picture and its sound go and come back together", () => {
  const { service, page, spec, attach, commands } = setup()
  attach(spec(201))
  const heard = () => service.playbackState().rooms.find(room => room.roomId === 201)?.listening
  expect(heard()).toBe(true)
  // 暂停: as the bar's, the stream stops.
  service.command(page as never, { roomId: 201, action: 'pause' })
  expect(commands()).toEqual([{ roomId: 201, action: 'pause' }])
  expect(service.canStream(201)).toBe(false)
  // 播放 after it: the picture and its sound come back together.
  service.command(page as never, { roomId: 201, action: 'play', resume: true })
  expect(service.canStream(201)).toBe(true)
  expect(heard()).toBe(true)
  // Pressed again while it plays: nothing restarts the stream.
  service.command(page as never, { roomId: 201, action: 'play', resume: true })
  expect(commands()).toEqual([{ roomId: 201, action: 'pause' }])
})

test('a page whose window is no longer one of the app\'s is not heard, even the one that plays the rooms', () => {
  const { service, page, spec, attach, commands } = setup({ pageTrusted: false })
  attach(spec(201))
  service.command(page as never, { roomId: 201, action: 'pause' })
  service.command(page as never, { roomId: 201, action: 'volume', value: 0.2 })
  expect(commands()).toEqual([])
  expect(service.canStream(201)).toBe(true)
})

test("the bar's own 播放 after its 暂停 still leaves the sound off", () => {
  const { service, page, spec, attach } = setup()
  attach(spec(201))
  service.command(page as never, { roomId: 201, action: 'pause' })
  service.command(page as never, { roomId: 201, action: 'play' })
  expect(service.canStream(201)).toBe(true)
  expect(service.playbackState().rooms.find(room => room.roomId === 201)?.listening).toBe(false)
})

test('the page that plays a picture is not sent its own state back; the other windows are', () => {
  const { service, page, overlay, spec, attach } = setup()
  attach(spec(201))
  const state = { roomId: 201, phase: 'playing', qualities: [], audioOnly: false, volume: { volume: 0.6, muted: false }, latency: 'normal', starting: false, round: false, buffer: { ahead: 1.2, target: 1 } } as never
  const uiSent = (contents: { sent: [string, unknown][] }) => contents.sent.filter(([channel]) => channel === IPC.playerUiChanged).map(([, payload]) => payload)
  service.report(page as never, state)
  expect(service.uiState(201)).toBe(state)
  expect(uiSent(overlay)).toEqual([state])
  expect(uiSent(page)).toEqual([])
  // Only the page that plays it may report it.
  service.report(overlay as never, { ...(state as object), phase: 'paused' } as never)
  expect(service.uiState(201)).toBe(state)
})

test('only the page that plays the rooms places them: no session for any other window, before the page says so, or after it went', () => {
  const { service, page, overlayWindow, pageWindow, spec, attach } = setup()
  // Another window (the overlay's page) never places a picture.
  expect(() => service.attach(overlayWindow as never, [spec(201)])).toThrow('播放器已关闭')
  expect(service.showsRoom(201)).toBe(false)
  // The page went (a reload): a late call from it opens nothing and holds no place under the limit.
  service.setDomHost(undefined)
  service.setLimit(1)
  expect(() => attach(spec(201))).toThrow('播放器已关闭')
  expect(service.showsRoom(201)).toBe(false)
  expect(service.playbackState().rooms).toEqual([])
  // The next page declares itself: it starts the room it asks for, at the limit of one.
  service.setDomHost(page as never)
  expect(attach(spec(201))[0].state?.surfaceId).toBe('dom-201')
  expect(service.showsRoom(201)).toBe(true)
  // After the service is closed nothing is placed at all.
  service.dispose()
  expect(() => service.attach(pageWindow as never, [spec(202)])).toThrow('播放器已关闭')
})

test('global mute shares the menu selection, never pauses streams or revives a stopped or reselected source', () => {
  const { service, page, spec, attach, commands } = setup()
  service.setMode('multi-mix')
  attach(spec(201), spec(202), spec(203))
  const heard = () => service.playbackState().rooms.filter(r => r.listening).map(r => r.roomId)
  service.command(page as never, { roomId: 202, action: 'mute' })
  expect(heard()).toEqual([201, 202])
  service.toggleMuteAll()
  expect(heard()).toEqual([])
  expect([201, 202, 203].map(id => service.canStream(id))).toEqual([true, true, true])
  expect(commands()).toEqual([])
  service.command(page as never, { roomId: 201, action: 'pause' })
  service.toggleMuteAll()
  expect(heard()).toEqual([202])
  service.muteAll()
  service.command(page as never, { roomId: 203, action: 'solo', value: true })
  service.toggleMuteAll()
  expect(heard()).toEqual([])
  service.toggleMuteAll()
  expect(heard()).toEqual([202])
  service.toggleMuteAll()
  service.command(page as never, { roomId: 203, action: 'mute' })
  service.toggleMuteAll()
  service.muteAll(true)
  expect(heard()).toEqual([203])
  service.toggleMuteAll()
  service.closeRoom(203)
  service.toggleMuteAll()
  expect(heard()).toEqual([])
})

test('manual sound selection invalidates the global restore across local and live playback', () => {
  const { service, page, spec, attach } = setup()
  service.setMode('multi-mix')
  attach(spec(201))
  const id = crypto.randomUUID()
  const local = () => service.playbackState().recording?.status
  const live = () => service.state(201).listening
  service.reportRecording(page as never, id, 'quiet')
  service.toggleMuteAll()
  service.reportRecording(page as never, id, 'sound')
  service.toggleMuteAll()
  service.muteAll()
  service.toggleMuteAll()
  expect([live(), local()]).toEqual([false, 'sound'])
  service.toggleMuteAll()
  service.command(page as never, { roomId: 201, action: 'mute' })
  expect([live(), local()]).toEqual([true, 'quiet'])
  service.toggleMuteAll()
  service.toggleMuteAll()
  expect([live(), local()]).toEqual([true, 'quiet'])
  service.reportRecording(page as never, id, 'sound')
  service.toggleMuteAll()
  expect(service.setMode('multi-mix').canRestoreSound).toBe(true)
  expect(service.setMode('multi-single').canRestoreSound).toBe(false)
  service.muteAll(true)
  expect([live(), local()]).toEqual([false, 'quiet'])
})

test('swapping a paused wall session keeps its surface and a failed swap restores only the replaced room', async () => {
  const { service, page, spec, attach } = setup()
  service.setMode('multi-mix')
  service.setLimit(2)
  attach(spec(1, 'wall'), spec(2, 'wall'))
  const report = (roomId: number, phase: string) => service.report(page as never, { roomId, phase } as never)
  const swap = (roomId: number, nextRoom: number) => service.command(page as never, { roomId, action: 'replace', nextRoom })
  const first = swap(2, 3)
  attach(spec(3, 'wall'))
  report(2, 'paused')
  report(3, 'playing')
  await first
  const id = service.state(2).surfaceId
  const reverse = swap(3, 2)
  expect(() => swap(1, 2)).toThrow('已变化')
  report(2, 'error')
  await expect(reverse).rejects.toThrow('正在恢复')
  expect(service.state(2)).toMatchObject({ requested: false, surfaceId: id })
  expect(service.canStream(3)).toBe(true)
  report(2, 'paused')
  const again = swap(3, 2)
  report(2, 'playing')
  await again
  expect(service.state(2)).toMatchObject({ requested: true, surfaceId: id })
  expect(service.canStream(3)).toBe(false)
  expect(service.state(1).listening).toBe(true)
})

test('a wall switch is restricted to the host, cannot be repeated, and does not undo a later pause', async () => {
  const { service, page, overlay, spec, attach } = setup()
  service.setMode('multi-mix')
  service.setLimit(2)
  attach(spec(1, 'wall'), spec(2, 'wall'))
  const request = { roomId: 2, action: 'replace', nextRoom: 4 } as const
  expect(() => service.command(overlay as never, request)).toThrow('已变化')
  expect(() => service.command(page as never, { ...request, nextRoom: 1 })).toThrow('已变化')
  const ready = service.command(page as never, request)
  expect(() => service.command(page as never, request)).toThrow('已变化')
  attach(spec(4, 'wall'))
  service.command(page as never, { roomId: 4, action: 'pause' })
  await ready
  service.report(page as never, { roomId: 4, phase: 'error' } as never)
  expect(service.canStream(2)).toBe(false)
  expect(service.canStream(4)).toBe(false)
})

test('a late start failure cannot bring a closed room or its sound back', async () => {
  const { service, page, spec, attach } = setup()
  service.setMode('multi-mix')
  service.setLimit(2)
  attach(spec(1, 'wall'), spec(2, 'wall'))
  const ready = service.command(page as never, { roomId: 1, action: 'replace', nextRoom: 5 })
  attach(spec(5, 'wall'))
  service.closeRoom(1)
  service.report(page as never, { roomId: 5, phase: 'offline' } as never)
  await expect(ready).rejects.toThrow('无法恢复')
  expect(service.showsRoom(1)).toBe(false)
  expect(service.playbackState().rooms.some(r => r.listening)).toBe(false)
})

test('sleep checks the real deadline on resume and never undoes an existing mute', () => {
  const { service, attach, spec, page } = setup()
  attach(spec(1), spec(2))
  const plan = { action: 'mute', minutes: 15, fade: true }
  const timer = service.setSleep(plan, null).sleep!
  expect(service.state(1).fadeUntil).toBeUndefined()
  expect(() => service.setSleep(null, timer.id + 1)).toThrow()
  expect(() => service.setSleep({ ...plan, at: 1 }, timer.id)).toThrow()
  service.checkSleep(timer.at - 60_000)
  expect(service.state(1).fadeUntil).toBe(timer.at)
  expect(service.state(2).fadeUntil).toBeUndefined()
  service.command(page as never, { roomId: 2, action: 'mute' })
  expect(service.state(2).fadeUntil).toBe(timer.at)
  service.muteAll()
  service.checkSleep(timer.at + 3600_000)
  expect(service.playbackState().sleep).toBeUndefined()
  expect(service.playbackState().rooms.every(r => r.playing && !r.listening)).toBe(true)
  service.toggleMuteAll()
  service.checkSleep(timer.at + 3600_000)
  expect(service.playbackState().rooms.every(r => r.playing && r.listening)).toBe(true)
  expect(service.state(2).fadeUntil).toBeUndefined()
  service.dispose()
})

test('one sleep stop holds the whole wall including waiting rooms until explicit play', () => {
  const { service, attach, spec, page, commands } = setup({ open: [1,2,3,4,5] })
  service.setLimit(2)
  attach(spec(1, 'wall'), spec(2, 'wall'))
  const timer = service.setSleep({ minutes: 1, action: 'stop', fade: true }, null).sleep!
  expect(service.state(1).fadeUntil).toBe(timer.at)
  service.checkSleep(timer.at)
  expect(service.playbackState().rooms.every(r => !r.playing && !r.listening)).toBe(true)
  expect(commands()).toEqual([1,2].map(roomId => ({ roomId, action:'pause' })))
  attach(spec(3, 'wall'))
  expect(service.canStream(3)).toBe(false)
  service.command(page as never, { roomId: 1, action: 'play', resume: true })
  expect(service.canStream(1)).toBe(false)
  service.command(page as never, { roomId: 4, action: 'play' })
  attach(spec(4, 'wall'))
  expect(service.canStream(4)).toBe(true)
  service.closeRoom(5)
  expect(service.playbackState().sleepPaused).toEqual([1,2,3])
  service.dispose()
})

test('a changed or cancelled sleep timer releases the fade and ignores the old deadline', () => {
  const { service, attach, spec } = setup()
  attach(spec(1))
  const timer = service.setSleep({ minutes: 1, action: 'stop', fade: true }, null).sleep!
  const next = service.setSleep({ minutes: 30, action: 'mute', fade: false }, timer.id).sleep!
  service.checkSleep(timer.at)
  expect(service.playbackState().sleep).toEqual(next)
  expect(service.state(1).fadeUntil).toBeUndefined()
  service.setSleep(null, next.id)
  service.checkSleep(next.at)
  expect(service.state(1)).toMatchObject({ requested: true, listening: true })
  service.dispose()
})

test('only an active replay accepts its own speed choices, even when paused', () => {
  const { service, page, spec, attach, commands } = setup()
  attach(spec(201))
  const choose = { roomId: 201, action: 'shift-rate', tape: 'concert', value: 1.25 } as const
  service.command(page as never, choose)
  service.report(page as never, { roomId: 201, phase: 'paused', shift: { tape: 'concert' } } as never)
  for (const value of [0, -1, 0.9, 1.4, 2, '1.25', Infinity, NaN]) service.command(page as never, { ...choose, value } as never)
  service.command(page as never, { ...choose, tape: 'old' })
  expect(commands()).toEqual([])
  service.command(page as never, choose)
  service.command(page as never, { ...choose, value: 1.5 })
  service.command(page as never, { ...choose, value: 1 })
  expect(commands()).toEqual([choose, { ...choose, value: 1.5 }, { ...choose, value: 1 }])
  expect(service.uiState(201)?.phase).toBe('paused')
})

test('a system resume targets only requested replays and checks the sleep deadline first', () => {
  const { service, page, spec, attach, commands } = setup()
  attach(spec(1), spec(2))
  const replay = (roomId: number) => service.report(page as never, { roomId, phase: 'playing', shift: { tape: 'part-' + roomId } } as never)
  replay(1)
  service.report(page as never, { roomId: 2, phase: 'playing' } as never)
  const wake = { action: 'wake-replay', tape: 'part-1', roomId: 1 } as const
  service.command(page as never, wake)
  expect(commands()).toEqual([])
  service.systemResumed()
  expect(commands()).toEqual([wake])
  service.command(page as never, { roomId: 1, action: 'pause' })
  replay(1) // A stale frame notification does not overrule the viewer's pause.
  service.systemResumed()
  expect(commands()).toEqual([wake, { roomId: 1, action: 'pause' }])
  replay(2)
  const timer = service.setSleep({ minutes: 1, action: 'stop', fade: true }, null).sleep!
  service.systemResumed(timer.at + 100)
  expect(commands().slice(2)).toEqual([{ roomId: 2, action: 'pause' }])
  expect(service.state(2).requested).toBe(false)
  service.dispose()
})

test('alignment is attached to rooms across surfaces, with one current live reference', () => {
  const { service, page, overlay, commands, attach, spec } = setup()
  attach(spec(1), spec(2), spec(3))
  const report = (roomId: number, status = {}) => service.report(page as never, { roomId, phase: 'playing', ...status } as never)
  const align = (roomId: number, value: number | 'reference' | 'reset', reference: number | null = 1) =>
    service.command(overlay as never, { action: 'align', roomId, value, reference })
  const delays = () => service.playbackState().rooms.map(room => room.delayMs ?? 0)
  expect(() => align(1, 'reference', null)).toThrow()
  report(1)
  for (const unavailable of [{ shift: { tape: 'other' } }, { audioOnly: true }, { soundOnly: true }, { round: true }, { phase: 'error' }]) {
    report(2, unavailable)
    expect(() => align(1, 'reference', null)).toThrow()
  }
  report(2)
  report(3)
  align(1, 'reference', null)
  expect(service.playbackState().referenceRoom).toBe(1)
  for (const invalid of [-100, 0.1, 10001, 10100, 501, NaN, Infinity]) expect(() => align(2, invalid)).toThrow()
  expect(() => align(1, 100)).toThrow()
  align(2, 10000)
  align(3, 100)
  attach(spec(2, 'wall'))
  expect(service.state(2).delayMs).toBe(10000)
  expect(delays()).toEqual([0, 10000, 100])
  report(2, { shift: { tape: 'other' } })
  expect(() => align(2, 200)).toThrow()
  report(2)
  align(3, 'reference')
  expect(delays()).toEqual([0, 10000, 0])
  expect(() => align(2, 700)).toThrow()
  expect(() => align(1, 'reset')).toThrow()
  expect(commands()).toEqual([])
  service.closeRoom(3)
  expect(service.playbackState().referenceRoom).toBeUndefined()
  expect(delays()).toEqual([0, 0])
  align(2, 'reference', null)
  align(1, 2400, 2)
  report(2, { phase: 'offline' })
  expect(delays()).toEqual([0, 0])
  expect(service.playbackState().referenceRoom).toBeUndefined()
  service.dispose()
})

test('local playback participates in global mute and sleep without a room or a stale restoration', () => {
  const { service, page, overlay } = setup()
  const a = crypto.randomUUID(), b = crypto.randomUUID()
  const local = () => service.playbackState().recording
  service.reportRecording(overlay as never, a, 'sound')
  service.reportRecording(page as never, 'not a token', 'sound')
  service.reportRecording(page as never, a, 'held')
  expect(local()).toBeUndefined()
  service.reportRecording(page as never, a, 'quiet')
  service.toggleMuteAll()
  expect(local()?.status).toBe('quiet')
  expect(service.playbackState().canRestoreSound).toBe(false)
  service.reportRecording(page as never, a, 'sound')
  service.toggleMuteAll()
  expect(local()?.status).toBe('held')
  expect(service.playbackState().canRestoreSound).toBe(true)
  expect(service.playbackState().rooms).toHaveLength(0)
  service.toggleMuteAll()
  expect(local()?.status).toBe('sound')
  service.setSleep({ minutes: 1, action: 'mute', fade: true }, null)
  service.checkSleep(Date.now() + 70000)
  expect(local()?.status).toBe('held')
  service.reportRecording(page as never, b, 'quiet')
  service.reportRecording(page as never, a, 'paused')
  service.muteAll(true)
  expect(local()).toEqual({ id: b, status: 'quiet' })
  service.setSleep({ minutes: 1, action: 'stop', fade: false }, null)
  service.checkSleep(Date.now() + 70000)
  expect(local()?.status).toBe('stop')
  service.setDomHost(undefined)
  expect(local()).toBeUndefined()
})
