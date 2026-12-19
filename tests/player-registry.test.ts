import { afterAll, beforeAll, expect, mock, test } from 'bun:test'
import type { PlayerViewState } from '../src/shared/player'

// The page's registry (playerRegistry.ts) talking to the real PlayerViewService, as the main page talks to the main
// process: what the registry sends is what the service hears, and what the service publishes comes back to it.
const windows: unknown[] = ((globalThis as { __kaleidoTestWindows?: unknown[] }).__kaleidoTestWindows ??= [])
mock.module('electron', () => ({ app: {}, Menu: {}, BaseWindow: { getAllWindows: () => (globalThis as { __kaleidoTestWindows?: unknown[] }).__kaleidoTestWindows ?? [] }, BrowserWindow: class {}, WebContentsView: class {} }))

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
/** Just enough of an element for the registry's parking place and players' containers. */
class Node {
  parentNode: Node | null = null
  children: Node[] = []
  className = ''
  dataset: Record<string, string> = {}
  get parentElement() { return this.parentNode }
  get isConnected(): boolean { return this === body || Boolean(this.parentNode?.isConnected) }
  setAttribute() {}
  append(child: Node) { this.appendChild(child) }
  appendChild(child: Node) { child.remove(); this.children.push(child); child.parentNode = this; return child }
  remove() { if (this.parentNode) { this.parentNode.children = this.parentNode.children.filter(node => node !== this); this.parentNode = null } }
  querySelectorAll() { return [] }
  getClientRects() { return [] }
}
const body = new Node()

const page = new Contents(1), pageWindow = new Win(1, page)
let service: InstanceType<typeof import('../src/main/player-view').PlayerViewService>
let views: ((state: PlayerViewState) => void) | undefined
let registry: typeof import('../src/renderer/src/playerRegistry')
const saved = { window: (globalThis as { window?: unknown }).window, document: (globalThis as { document?: unknown }).document }

beforeAll(async () => {
  const { PlayerViewService } = await import('../src/main/player-view')
  windows.length = 0; windows.push(pageWindow)
  service = new PlayerViewService({ publish: state => views?.(state), room: id => ({ roomId: id, anchorName: `主播 ${id}`, title: '', liveStatus: 1 }) as never })
  service.setDomHost(page as never)
  Object.assign(globalThis, {
    document: { createElement: () => new Node(), body, hidden: false, addEventListener() {}, removeEventListener() {} },
    window: { api: { player: {
      attach: async (specs: never) => service.attach(pageWindow as never, specs),
      detach: async (id: string) => service.detach(pageWindow as never, id),
      command: async (command: never) => service.command(page as never, command),
      playbackState: async () => service.playbackState(),
      onViewChanged: (listener: typeof views) => { views = listener; return () => { views = undefined } },
      onCommand: () => () => {}, onUiChanged: () => () => {},
    } } },
  })
  registry = await import('../src/renderer/src/playerRegistry')
})
afterAll(() => { service.dispose(); windows.length = 0; Object.assign(globalThis, saved) })

/** The registry sends a batch in a microtask and hears back after the call resolves. */
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

test('a room refused at the limit and shown only by the overlay: closing it takes the reason away in the main process too', async () => {
  service.setLimit(1)
  const first = registry.registerPlayerSurface('column-201', 201, 'column')
  await settle()
  expect(service.canStream(201)).toBe(true)
  const overlay = registry.registerPlayerSurface('overlay-202', 202, 'overlay')
  await settle()
  const reason = '已播放 1 路，请先暂停其他画面或调高上限'
  expect(service.state(202).error).toBe(reason)
  expect(registry.playerRoom(202)?.error).toBe(reason)
  // The overlay (or its 画面) closes before the page says anything else about the room: its last surface goes.
  overlay.dispose()
  await settle()
  expect(registry.playerRoom(202)).toBeUndefined()
  expect(service.state(202).error).toBeUndefined()
  // Shown again later, the room does not start from the old reason.
  service.setLimit(null)
  const again = registry.registerPlayerSurface('overlay-202b', 202, 'overlay')
  await settle()
  expect(service.state(202).surfaceId).toBe('dom-202')
  again.dispose(); first.dispose()
  await settle()
})

test('单画面: the 播放 key does not bring back the room it paused once another room has been played', async () => {
  service.setMode('single')
  const a = registry.registerPlayerSurface('column-301', 301, 'column')
  await settle()
  expect(service.playbackState().rooms.find(room => room.roomId === 301)).toMatchObject({ playing: true, listening: true })
  // The 暂停 key, as LivePlayer passes it on.
  await window.api.player.command({ roomId: 301, action: 'pause' })
  let paused = true
  // The bar of another room plays it: in 单画面 it is the one picture now.
  const b = registry.registerPlayerSurface('column-302', 302, 'column')
  await settle()
  expect(service.canStream(302)).toBe(true)
  await registry.resumeFromKey(301, () => paused)
  expect([service.canStream(301), service.canStream(302)]).toEqual([false, true])
  // With that room closed, the key brings the paused one back, with its sound.
  b.dispose()
  await settle(); await new Promise(resolve => setTimeout(resolve, 300))
  expect(service.showsRoom(302)).toBe(false)
  await registry.resumeFromKey(301, () => paused)
  expect(service.playbackState().rooms.find(room => room.roomId === 301)).toMatchObject({ playing: true, listening: true })
  // Nothing comes back for a room played (or closed) some other way since.
  await window.api.player.command({ roomId: 301, action: 'pause' })
  paused = false
  await registry.resumeFromKey(301, () => paused)
  expect(service.canStream(301)).toBe(false)
  a.dispose()
  await settle()
})
