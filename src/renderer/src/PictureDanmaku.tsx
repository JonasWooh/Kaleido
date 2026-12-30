import { displayFilter, highlightMatcher } from '@shared/display'
import type { DanmakuEvent } from '@shared/types'
import { MessageSquareText } from '@icons'
import { type CSSProperties, type RefObject, useEffect, useRef, useSyncExternalStore } from 'react'
import { DISPLAY_PREFERENCES_CHANGED, readDisplay } from './displayPreferences'
import { useSelfName, useSelfUid } from './selfName'
import { onPageVisibility, pageHidden } from './playerMode'
import { onRoomEvents } from './roomEvents'
import { nextScrollingLane, scrollingFlight, type ScrollingFlight } from './scrollingLanes'
import { danmakuParts } from './danmakuParts'

const KEY = 'player.danmaku.v1'
const MAX_LINES = 48
const MAX_MEASURE = 12
const MAX_DELAY_MS = 150
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'
const clamp = (value: unknown, from: number, to: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(from, Math.min(to, Math.round(value))) : fallback

interface Preferences {
  enabled: boolean
  opacity: number
  fontSize: number
  coverage: number
  density: number
}

function preferences(raw: unknown): Preferences {
  const value = raw as Partial<Preferences> | null | undefined
  return { enabled: value?.enabled === true, opacity: clamp(value?.opacity, 20, 100, 80), fontSize: clamp(value?.fontSize, 14, 36, 22),
    coverage: clamp(value?.coverage, 15, 80, 33), density: clamp(value?.density, 1, 3, 2) }
}
let current: Preferences | undefined
const listeners = new Set<() => void>()
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
const readPreferences = (): Preferences => {
  if (!current) {
    try { current = preferences(JSON.parse(localStorage.getItem(KEY) ?? 'null')) }
    catch { current = preferences(null) }
  }
  return current
}
const update = (patch: Partial<Preferences>): void => {
  current = preferences({ ...readPreferences(), ...patch })
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* optional persistence */ }
  for (const listener of listeners) listener()
}

const usePicturePreferences = (): Preferences => useSyncExternalStore(subscribe, readPreferences)

function writeLine(line: HTMLSpanElement, event: DanmakuEvent): (() => void)[] {
  const doc = line.ownerDocument
  const loadImages: (() => void)[] = []
  const insertImage = (url: string, label: string, width: number): void => {
    if (!/^https:\/\//i.test(url)) { line.append(label); return }
    const image = doc.createElement('img')
    image.alt = label
    image.style.width = `${width}em`
    loadImages.push(() => { image.src = url })
    image.draggable = false
    image.decoding = 'async'
    line.append(image)
  }
  if (event.emoteUrl) { insertImage(event.emoteUrl, event.text || '表情', 2); return loadImages }
  if (!event.emots) { line.textContent = event.text; return loadImages }
  for (const part of danmakuParts(event.text, event.emots)) {
    if ('url' in part) insertImage(part.url, part.label, part.width)
    else line.append(part.text)
  }
  return loadImages
}

const subscribeMotion = (fn: () => void): (() => void) => {
  const query = matchMedia(REDUCED_MOTION)
  query.addEventListener('change', fn)
  return () => query.removeEventListener('change', fn)
}
const reducedMotion = (): boolean => matchMedia(REDUCED_MOTION).matches

export function PictureDanmakuControls() {
  const value = usePicturePreferences()
  // The layer stops while the system reduces motion (PictureDanmaku); the switch says so instead of looking broken.
  const still = useSyncExternalStore(subscribeMotion, reducedMotion)
  const slider = (label: string, key: 'fontSize' | 'opacity' | 'coverage', min: number, max: number, unit: string, title?: string) =>
    <label title={title}><span>{label}</span>
      <input className="playback-slider" type="range" aria-label={label} min={min} max={max} value={value[key]} style={{ '--fill': `${(value[key] - min) / (max - min) * 100}%` } as CSSProperties}
        onChange={event => update({ [key]: Number(event.target.value) })}/>
      <output>{value[key]}<small>{unit}</small></output></label>
  // The sliders only show while the layer is on: off (the default) the menu stays three rows tall.
  return <div className="picture-danmaku-settings" role="group" aria-label="实时画面弹幕">
    <label className="menu-switch" title="聚焦和全屏时把弹幕叠在画面上"><MessageSquareText size={16} aria-hidden/><span>画面弹幕</span>
      <input type="checkbox" aria-label="显示实时弹幕" checked={value.enabled} onChange={event => update({ enabled: event.target.checked })}/></label>
    {value.enabled && <div className="picture-danmaku-options">
      {still && <p className="picture-danmaku-note" role="status">系统已关闭动画效果，暂不显示</p>}
      {slider('字号', 'fontSize', 14, 36, 'px')}
      {slider('不透明度', 'opacity', 20, 100, '%')}
      {slider('显示区域', 'coverage', 15, 80, '%', '弹幕从顶部起最多占用的画面高度')}
      <div className="picture-danmaku-density"><span>密度</span>
        <div role="group" aria-label="弹幕密度">{([[1, '低'], [2, '中'], [3, '高']] as const).map(([level, name]) =>
          <button key={level} type="button" aria-pressed={value.density === level} onClick={() => update({ density: level })}>{name}</button>)}</div>
      </div>
    </div>}
  </div>
}

export function PictureDanmaku({ roomId, stage, width, height }: {
  roomId: number
  stage: RefObject<HTMLDivElement | null>
  width?: number
  height?: number
}) {
  const p = usePicturePreferences()
  const selfName = useSelfName(), selfUid = useSelfUid()
  const layer = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const viewport = layer.current, parent = stage.current
    if (!p.enabled || !viewport || !parent) return
    const doc = viewport.ownerDocument, win = doc.defaultView
    if (!win) return
    const motion = win.matchMedia(REDUCED_MOTION)
    let lanes: ScrollingFlight[] = [], active = new Map<HTMLElement, number>()
    let dimensions = { width: 0, height: 0 }
    let frame = 0
    let cleanup: ReturnType<typeof setInterval> | undefined
    let pending: { event: DanmakuEvent; received: number }[] = []
    let removeEvents: (() => void) | undefined
    let matches = displayFilter(readDisplay())
    // The same rules as the message list: a keyword, a marked user, the account's own name.
    let marks = highlightMatcher(readDisplay(), selfName, selfUid)
    const reset = (): void => {
      if (frame) win.cancelAnimationFrame(frame)
      frame = 0
      if (cleanup !== undefined) clearInterval(cleanup)
      cleanup = undefined
      lanes = []
      active.clear()
      pending = []
      viewport.replaceChildren()
    }
    const sweep = (): void => {
      const now = win.performance.now()
      for (const [node, expires] of active) if (expires < now || !node.isConnected) { active.delete(node); node.remove() }
      if (!active.size && cleanup !== undefined) { clearInterval(cleanup); cleanup = undefined }
    }
    const resize = (): void => {
      const w = parent.clientWidth, h = parent.clientHeight
      const ratio = width && height ? width / height : w / h
      if (!Number.isFinite(ratio) || ratio <= 0) return
      const fitted = { width: Math.round(Math.min(w, h * ratio)), height: Math.round(Math.min(h, w / ratio)) }
      if (fitted.width !== dimensions.width || fitted.height !== dimensions.height) { dimensions = fitted; reset() }
      Object.assign(viewport.style, { left: `${(w - fitted.width) / 2}px`, top: `${(h - fitted.height) / 2}px`,
        width: `${fitted.width}px`, height: `${Math.floor(fitted.height * p.coverage / 100)}px` })
    }
    const flush = (): void => {
      frame = 0
      const now = win.performance.now()
      const start = dimensions.width
      const rowHeight = Math.ceil(p.fontSize * 1.6 * (p.density === 1 ? 1.35 : 1))
      const count = Math.min(Math.floor(dimensions.height * p.coverage / 100 / rowHeight), [0, 3, 7, 12][p.density])
      const batch = pending
      pending = []
      if (!count || !start || active.size >= MAX_LINES) return
      const openLanes: number[] = []
      const gap = 24
      for (let lane = nextScrollingLane(lanes, count, start, now, gap); lane >= 0;
        lane = nextScrollingLane(lanes, count, start, now, gap, lane + 1)) openLanes.push(lane)
      if (!openLanes.length) return
      const budget = Math.min(count, MAX_LINES - active.size)
      const fresh = batch.filter(item => now - item.received <= MAX_DELAY_MS).slice(0, budget)
      const capacity = Math.min(openLanes.length, budget)
      const speed = Math.max(90, start / 7)
      let admitted = 0
      // Measure enough to fill the open lanes, then measure the remaining batch together if a width was rejected.
      for (let offset = 0; offset < fresh.length && admitted < capacity;) {
        const fragment = doc.createDocumentFragment()
        const end = offset === 0 ? capacity : fresh.length
        const candidates = fresh.slice(offset, end).map(({ event }) => {
          const node = doc.createElement('span')
          node.className = marks.event(event) ? 'picture-danmaku-line is-highlight' : 'picture-danmaku-line'
          node.dataset.measuring = ''
          const loadImages = writeLine(node, event)
          fragment.append(node)
          return { node, loadImages }
        })
        offset = end
        viewport.append(fragment)
        const lengths = candidates.map(({ node }) => node.offsetWidth)
        for (const [i, { node, loadImages }] of candidates.entries()) {
          const size = lengths[i]
          if (admitted === capacity || !size || size > start * 1.5) { node.remove(); continue }
          const lane = openLanes[admitted++]
          const flight = scrollingFlight(lane, start, size, now, speed)
          lanes[lane] = flight
          node.style.top = lane * rowHeight + 'px'
          node.style.setProperty('--picture-danmaku-start', flight.start + 'px')
          node.style.animationDuration = flight.duration + 's'
          for (const load of loadImages) load()
          delete node.dataset.measuring
          active.set(node, now + flight.duration * 1000 + 500)
          node.addEventListener('animationend', () => { active.delete(node); node.remove(); if (!active.size) sweep() }, { once: true })
        }
      }
      if (active.size && cleanup === undefined) cleanup = setInterval(sweep, 1000)
    }
    const visibility = (): void => {
      if (pageHidden() || doc.hidden || motion.matches) {
        removeEvents?.()
        removeEvents = undefined
        reset()
        return
      }
      removeEvents ??= onRoomEvents(batch => {
        const received = win.performance.now()
        for (const event of batch.events.slice(-48)) {
          if (pending.length >= MAX_MEASURE) break
          if (event.kind === 'danmaku' && !event.recent && (event.text || event.emoteUrl) && event.text.length <= 180 && matches.event(event))
            pending.push({ event, received })
        }
        if (pending.length && !frame) frame = win.requestAnimationFrame(flush)
      }, roomId)
    }
    const changed = (): void => { matches = displayFilter(readDisplay()); marks = highlightMatcher(readDisplay(), selfName, selfUid); reset() }
    const observer = new ResizeObserver(resize)
    observer.observe(parent)
    resize()
    visibility()
    const offVisibility = onPageVisibility(visibility)
    motion.addEventListener('change', visibility)
    win.addEventListener(DISPLAY_PREFERENCES_CHANGED, changed)
    return () => {
      observer.disconnect()
      offVisibility()
      motion.removeEventListener('change', visibility)
      win.removeEventListener(DISPLAY_PREFERENCES_CHANGED, changed)
      removeEvents?.()
      reset()
    }
  }, [p.enabled, p.fontSize, p.coverage, p.density, roomId, stage, width, height, selfName, selfUid])
  if (!p.enabled) return null
  return <div ref={layer} className="picture-danmaku" aria-hidden="true" style={{ fontSize: p.fontSize, '--picture-danmaku-opacity': p.opacity / 100 } as CSSProperties}/>
}
