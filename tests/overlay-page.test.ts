// The overlay's page and the pages the main page draws: emoticons inside danmaku, drag steps sent at a steady rate,
// what the main window's buttons re-render for, and style sheets copied into child pages one change at a time.
import { expect, test } from 'bun:test'
import { mirrorStyles } from '../src/renderer/src/childWindow'
import { danmakuParts } from '../src/renderer/src/danmakuParts'
import { latestThrottle } from '../src/renderer/src/latestThrottle'
import { overlaySummary } from '../src/renderer/src/useOverlayState'
import { DEFAULT_OVERLAY_PREFERENCES, type OverlayState } from '../src/shared/overlay'

test('inline emoticons become images of a fixed width; other tokens and non-https images stay words', () => {
  const emots = {
    '[打call]': { url: 'https://i0.hdslb.com/call.png', width: 40, height: 40 },
    '[宽]': { url: 'https://i0.hdslb.com/wide.png', width: 400, height: 40 },
    '[坏]': { url: 'http://example.com/bad.png', width: 40, height: 40 },
    '[空]': { url: 'https://i0.hdslb.com/empty.png', width: 0, height: 0 },
  }
  expect(danmakuParts('冲[打call][打call]好[不认识][坏]', emots)).toEqual([
    { text: '冲' },
    { url: 'https://i0.hdslb.com/call.png', label: '[打call]', width: 1.15 },
    { url: 'https://i0.hdslb.com/call.png', label: '[打call]', width: 1.15 },
    { text: '好[不认识][坏]' },
  ])
  expect(danmakuParts('[宽][空]', emots).map(part => 'width' in part ? part.width : part.text)).toEqual([3, 1.15])
  expect(danmakuParts('普通弹幕', undefined)).toEqual([{ text: '普通弹幕' }])
  expect(danmakuParts('[toString]', {})).toEqual([{ text: '[toString]' }])
})

test('drag steps go out at most once per interval, the newest one, and the last one always', () => {
  let now = 0
  const timers: { at: number; run: () => void }[] = []
  const sent: number[] = []
  const send = latestThrottle<number>(value => sent.push(value), 16, {
    now: () => now, later: (run, ms) => { const timer = { at: now + ms, run }; timers.push(timer); return timer },
    clear: timer => { timers.splice(timers.indexOf(timer as never), 1) },
  })
  const advance = (ms: number): void => {
    now += ms
    for (const timer of timers.filter(t => t.at <= now)) { timers.splice(timers.indexOf(timer), 1); timer.run() }
  }
  // A 360 Hz display: a pointer move every 2.8 ms.
  send.push(1)
  for (let i = 2; i <= 6; i++) { advance(2.8); send.push(i) }
  expect(sent).toEqual([1])
  advance(2)
  expect(sent).toEqual([1, 6])
  // 55 moves in 160 ms (a 360 Hz display): about 10 sends, not 55.
  for (let i = 7; i <= 61; i++) { advance(2.9); send.push(i) }
  advance(16)
  expect(sent.length).toBeLessThanOrEqual(13)
  expect(sent.at(-1)).toBe(61)
  sent.length = 0
  // A lone step after a pause goes at once.
  advance(100); send.push(13)
  expect(sent).toEqual([13])
  // The end of a drag sends what is waiting now; a cancel drops it.
  advance(1); send.push(14); send.flush()
  expect(sent).toEqual([13, 14])
  advance(1); send.push(15); send.cancel(); advance(50)
  expect(sent).toEqual([13, 14])
  expect(timers).toHaveLength(0)
})

test('the main window\'s buttons keep their summary through a drag preview and a change of look', () => {
  const state = (patch: Partial<OverlayState> = {}, showVideo = true): OverlayState => ({ open: true, roomId: 1, locked: false, shortcut: '', shortcutRegistered: true,
    preferences: { ...DEFAULT_OVERLAY_PREFERENCES, showVideo }, ...patch })
  const first = overlaySummary(state())!
  expect(first).toEqual({ open: true, roomId: 1, locked: false, showVideo: true })
  expect(overlaySummary(state({ videoPositionPreview: { x: 0.2, y: 0.3 } }), first)).toBe(first)
  expect(overlaySummary(state({ connection: 'reconnecting' }), first)).toBe(first)
  expect(overlaySummary(state({ locked: true }), first)).not.toBe(first)
  expect(overlaySummary(state({}, false), first)).toEqual({ ...first, showVideo: false })
  expect(overlaySummary(undefined, first)).toBeUndefined()
})

/** Just enough of a document for mirrorStyles: elements in a head, text, attributes, dataset. */
class FakeNode {
  nodeType = 1
  parentNode: FakeHead | FakeNode | null = null
  dataset: Record<string, string> = {}
  attributes = new Map<string, string>()
  text = ''
  constructor(readonly tagName: string, attributes: Record<string, string> = {}, text = '') {
    for (const [name, value] of Object.entries(attributes)) this.attributes.set(name, value)
    this.text = text
  }
  get textContent() { return this.text }
  set textContent(value: string) { this.text = value }
  get nextElementSibling(): FakeNode | null {
    const siblings = (this.parentNode as FakeHead | null)?.children ?? []
    return siblings[siblings.indexOf(this) + 1] ?? null
  }
  getAttribute(name: string) { return this.attributes.get(name) ?? null }
  setAttribute(name: string, value: string) { this.attributes.set(name, value) }
  removeAttribute(name: string) { this.attributes.delete(name) }
  remove() { const head = this.parentNode as FakeHead | null; if (head) head.children.splice(head.children.indexOf(this), 1); this.parentNode = null }
}
class FakeHead {
  children: FakeNode[] = []
  insertBefore(node: FakeNode, before: FakeNode | null) {
    node.remove()
    const at = before ? this.children.indexOf(before) : -1
    this.children.splice(at < 0 ? this.children.length : at, 0, node)
    node.parentNode = this as never
  }
  append(node: FakeNode) { this.insertBefore(node, null) }
}

test('child pages get each style change on its own, in order, without the main page\'s transition sheets', () => {
  const source = { head: new FakeHead() }, target = { head: new FakeHead(), importNode: (node: FakeNode) => {
    const clone = new FakeNode(node.tagName, Object.fromEntries(node.attributes), node.text)
    clone.dataset = { ...node.dataset }
    return clone
  } }
  let fire: (records: unknown[]) => void = () => {}
  class Observer { constructor(callback: (records: unknown[]) => void) { fire = callback } observe() {} disconnect() {} }
  const style = (text: string, data: Record<string, string> = {}) => { const node = new FakeNode('STYLE', {}, text); node.dataset = data; return node }
  const base = style('base'), link = new FakeNode('LINK', { rel: 'stylesheet', href: 'a.css' }), icon = new FakeNode('LINK', { rel: 'icon' })
  for (const node of [base, icon, link]) source.head.append(node)
  mirrorStyles(target as never, source as never, Observer as never)
  const copied = () => target.head.children.map(node => node.tagName === 'STYLE' ? node.text : node.getAttribute('href'))
  expect(copied()).toEqual(['base', 'a.css'])
  const [baseCopy, linkCopy] = target.head.children
  expect(baseCopy.dataset).toHaveProperty('mirrored')

  // Added between two: copied there, the others untouched (not copied again, so not parsed or loaded again).
  const middle = style('middle')
  source.head.insertBefore(middle, link)
  const morph = style('focus', { focusMorph: '', mainOnly: '' })
  source.head.append(morph)
  fire([{ type: 'childList', target: source.head, addedNodes: [middle], removedNodes: [] },
    { type: 'childList', target: source.head, addedNodes: [morph], removedNodes: [] }])
  expect(copied()).toEqual(['base', 'middle', 'a.css'])
  expect(target.head.children[0]).toBe(baseCopy)
  expect(target.head.children[2]).toBe(linkCopy)

  // A style's text replaced (development), a link's address changed; the main page's own sheet changing does nothing here.
  base.text = 'base 2'
  link.setAttribute('href', 'b.css')
  morph.text = 'focus 2'
  fire([{ type: 'childList', target: base, addedNodes: [], removedNodes: [] }, { type: 'attributes', target: link, attributeName: 'href' },
    { type: 'characterData', target: { nodeType: 3, parentNode: morph } }])
  expect(copied()).toEqual(['base 2', 'middle', 'b.css'])
  expect(target.head.children[0]).toBe(baseCopy)

  // Removed: only its copy goes.
  middle.remove()
  fire([{ type: 'childList', target: source.head, addedNodes: [], removedNodes: [middle] }])
  expect(copied()).toEqual(['base 2', 'b.css'])
  expect(target.head.children).toEqual([baseCopy, linkCopy])
})
