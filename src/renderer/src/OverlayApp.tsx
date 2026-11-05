import { DEFAULT_DISPLAY, displayFilter } from '@shared/display'
import { OVERLAY_LIMITS, OVERLAY_SHORTCUT_LABEL, type OverlayMode, type OverlayPreferences, type OverlayState } from '@shared/overlay'
import type { ChatEvent } from '@shared/types'
import { AlignJustify, Lock, MoveRight, X } from '@icons'
import { type CSSProperties, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react'
import { PlayerSurface } from './PlayerSurface'
import { superChatTierStyle } from './superChats'

interface Line {
  event: ChatEvent
  key: string
  kind: 'danmaku' | 'superchat' | 'gift' | 'guard'
  uname: string
  text: string
  price?: number
  emote?: string
  at: number
  /** Scroll mode only. */
  lane?: number
  duration?: number
}

const MAX_LIST = 50
const MAX_FLYING = 60
/** Seconds a line takes to cross the window in scroll mode. */
const FLY_SECONDS = 9
const GUARD = ['', '总督', '提督', '舰长']

function toLine(event: ChatEvent, at: number): Line | undefined {
  switch (event.kind) {
    case 'danmaku': return { event, key: event.id, kind: 'danmaku', uname: event.uname, text: event.text, emote: event.emoteUrl, at }
    case 'superchat': return { event, key: event.id, kind: 'superchat', uname: event.uname, text: event.text, price: event.price, at }
    case 'gift': return { event, key: event.id, kind: 'gift', uname: event.uname, text: `${event.action} ${event.giftName} ×${event.num}`, at }
    case 'guard': return { event, key: event.id, kind: 'guard', uname: event.uname, text: `开通了${GUARD[event.guardLevel] ?? '大航海'} ×${event.num}${event.unit}`, at }
    default: return undefined
  }
}

/**
 * The always-on-top danmaku window. Locked, it is click-through and shows only messages; unlocked, it shows a toolbar
 * (drag area, mode, size, background, message types, lock, close) and a resize grip.
 */
export function OverlayApp() {
  const [state, setState] = useState<OverlayState>()
  const [lines, setLines] = useState<Line[]>([])
  const [hint, setHint] = useState<string>()
  const lanes = useRef<number[]>([])
  const prefs = useRef<OverlayPreferences>(undefined)
  prefs.current = state?.preferences
  const locked = useRef<boolean>(undefined)

  useEffect(() => {
    const offChanged = window.api.overlay.onChanged((next) => {
      if (locked.current === false && next.locked) {
        setHint(next.shortcutRegistered ? `已锁定，鼠标会穿透这个窗口。按 ${OVERLAY_SHORTCUT_LABEL} 解锁` : '已锁定，鼠标会穿透这个窗口。在主窗口的直播间里再点一次「置顶弹幕窗」可以解锁')
      }
      locked.current = next.locked
      setLines(list => list.filter(line => displayFilter(next.display ?? DEFAULT_DISPLAY).event(line.event)))
      setState(next)
    })
    const offReset = window.api.overlay.onReset(() => { setLines([]); lanes.current = [] })
    const offEvents = window.api.overlay.onEvents((events) => {
      const p = prefs.current
      if (!p) return
      const now = Date.now()
      const removed = new Set(events.flatMap(event => event.kind === 'superchat-delete' ? event.ids : []))
      if (removed.size) setLines(list => list.filter(line => line.event.kind !== 'superchat' || !removed.has(line.event.id)))
      const incoming = events.filter(e => e.kind !== 'superchat' || !removed.has(e.id)).map((e) => toLine(e, now)).filter((l): l is Line => !!l)
      if (!incoming.length) return
      if (p.mode === 'list') { setLines((list) => [...list, ...incoming].slice(-MAX_LIST)); return }
      const lineHeight = p.fontSize * 1.6
      const count = Math.max(1, Math.floor((innerHeight - 8) / lineHeight))
      const placed: Line[] = []
      for (const line of incoming) {
        // A lane is free once the previous line's tail has fully entered the window.
        const width = (line.uname.length + line.text.length + 2) * p.fontSize + (line.price ? 60 : 0)
        const speed = (innerWidth + width) / FLY_SECONDS
        const lane = Array.from({ length: count }, (_, i) => i).find((i) => (lanes.current[i] ?? 0) <= now)
        if (lane === undefined) continue // Busy: drop instead of piling up.
        lanes.current[lane] = now + ((width + 24) / speed) * 1000
        placed.push({ ...line, lane, duration: FLY_SECONDS })
      }
      if (placed.length) setLines((list) => [...list, ...placed].slice(-MAX_FLYING))
    })
    void window.api.overlay.state().then((next) => { locked.current ??= next.locked; setState((current) => current ?? next) }).catch(() => {})
    return () => { offChanged(); offReset(); offEvents() }
  }, [])

  // Expired lines leave on a timer: list lines after the fade time, flying ones after crossing the window.
  useEffect(() => {
    const timer = setInterval(() => {
      const p = prefs.current
      if (!p) return
      const now = Date.now()
      setLines((list) => {
        const kept = list.filter((l) => now - l.at < (l.duration ?? p.fadeSeconds) * 1000)
        return kept.length === list.length ? list : kept
      })
    }, 500)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!hint) return
    const timer = setTimeout(() => setHint(undefined), 3500)
    return () => clearTimeout(timer)
  }, [hint])

  useEffect(() => { setLines([]); lanes.current = [] }, [state?.preferences.mode])

  if (!state) return null
  const p = state.preferences
  const update = (patch: Partial<OverlayPreferences>): void => { void window.api.overlay.update(patch).catch(() => {}) }
  const style = { '--ov-font': `${p.fontSize}px`, '--ov-bg': String(p.background), '--ov-fade': `${p.fadeSeconds}s` } as CSSProperties

  const video = p.showVideo && state.roomId !== undefined
  return <div className={`overlay mode-${p.mode}${state.locked ? ' is-locked' : ' is-editing'}${video ? ' has-video' : ''}`} style={style}>
    {video && <div className="overlay-video"><PlayerSurface key={state.roomId} variant="overlay" roomId={state.roomId!} liveStatus={state.liveStatus} title={state.roomName}/></div>}
    {!state.locked && <header className="overlay-bar">
      <span className="overlay-title" title={state.roomName}>{state.roomName ?? '置顶弹幕'}</span>
      <div className="overlay-tools">
        <ModeButton mode={p.mode} onChange={(mode) => update({ mode })}/>
        <button type="button" aria-label="缩小字号" disabled={p.fontSize <= OVERLAY_LIMITS.fontSize[0]} onClick={() => update({ fontSize: p.fontSize - 2 })}>A−</button>
        <button type="button" aria-label="放大字号" disabled={p.fontSize >= OVERLAY_LIMITS.fontSize[1]} onClick={() => update({ fontSize: p.fontSize + 2 })}>A+</button>
        <input type="range" aria-label="背景不透明度" title="背景" min={0} max={OVERLAY_LIMITS.background[1]} step={0.05} value={p.background}
          onChange={(event) => update({ background: Number(event.target.value) })}/>
        {([['showDanmaku', '弹幕'], ['showSuperChat', 'SC'], ['showGift', '礼物']] as const).map(([key, label]) =>
          <button key={key} type="button" aria-pressed={p[key]} title={`显示${label}`} onClick={() => update({ [key]: !p[key] })}>{label}</button>)}
        <button type="button" className="overlay-video-toggle" aria-pressed={p.showVideo} title="把这个直播间的画面移到这里，弹幕叠在画面上" onClick={() => update({ showVideo: !p.showVideo })}>画面</button>
        <button type="button" className="overlay-lock" aria-label="锁定（鼠标穿透）" title={`锁定后鼠标穿透；${OVERLAY_SHORTCUT_LABEL} 解锁`}
          onClick={() => void window.api.overlay.setLocked(true)}><Lock size={13}/>锁定</button>
      </div>
      <button type="button" className="overlay-close" aria-label="关闭置顶弹幕窗" title="关闭" onClick={() => void window.api.overlay.close()}><X size={14}/></button>
    </header>}
    <div className="overlay-lines" aria-live="off">
      {p.mode === 'list'
        ? lines.map((line) => <LineView key={line.key} line={line}/>)
        : lines.map((line) => <div key={line.key} className="overlay-fly" style={{ top: (line.lane ?? 0) * p.fontSize * 1.6, animationDuration: `${line.duration}s` }}>
          <LineView line={line}/></div>)}
      {!state.locked && !lines.length && <p className="overlay-empty">等待 {state.roomName} 的消息…<br/>拖动标题栏移动，右下角调整大小，调好后点「锁定」。</p>}
    </div>
    {hint && <div className="overlay-hint" role="status">{hint}</div>}
    {!state.locked && <ResizeGrip/>}
  </div>
}

function LineView({ line }: { line: Line }) {
  if (line.kind === 'superchat') {
    return <div className="overlay-line overlay-sc" style={superChatTierStyle(line.price ?? 0)}>
      <span className="overlay-sc-head">{line.uname}<b>¥{line.price}</b></span><span className="overlay-sc-body">{line.text}</span>
    </div>
  }
  return <div className={`overlay-line kind-${line.kind}`}>
    <span className="overlay-name">{line.uname}</span>
    {line.emote ? <img className="overlay-emote" src={line.emote} alt={line.text} draggable={false}/> : <span className="overlay-text">{line.text}</span>}
  </div>
}

function ModeButton({ mode, onChange }: { mode: OverlayMode; onChange: (mode: OverlayMode) => void }) {
  return mode === 'list'
    ? <button type="button" aria-label="切换为飞过模式" title="当前：列表（点击切换为飞过）" onClick={() => onChange('scroll')}><AlignJustify size={13}/>列表</button>
    : <button type="button" aria-label="切换为列表模式" title="当前：飞过（点击切换为列表）" onClick={() => onChange('list')}><MoveRight size={13}/>飞过</button>
}

/** Resizes through the main process, since a transparent frameless window has no usable system border. */
function ResizeGrip() {
  const start = useRef<{ x: number; y: number; width: number; height: number }>(undefined)
  const frame = useRef(0)
  const move = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const s = start.current
    if (!s) return
    const width = s.width + event.screenX - s.x, height = s.height + event.screenY - s.y
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => void window.api.overlay.resize(width, height).catch(() => {}))
  }
  return <div className="overlay-grip" aria-hidden title="拖动调整大小"
    onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); start.current = { x: event.screenX, y: event.screenY, width: innerWidth, height: innerHeight } }}
    onPointerMove={move} onPointerUp={() => { start.current = undefined }} onPointerCancel={() => { start.current = undefined }}/>
}
