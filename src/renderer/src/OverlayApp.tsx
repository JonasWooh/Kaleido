import { keyLabel } from './keyLabel'
import { DEFAULT_DISPLAY, displayFilter, highlightMatcher } from '@shared/display'
import { Yen } from './Yen'
import './styles.css'
import { OVERLAY_LIMITS, overlayShowsEvent, type OverlayMode, type OverlayPreferences, type OverlayState, type OverlayVideoPosition } from '@shared/overlay'
import type { AuthStatus, ChatEvent } from '@shared/types'
import { AlignJustify, Lock, MoveRight, X } from '@icons'
import { type CSSProperties, type PointerEvent as ReactPointerEvent, memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PlayerSurface } from './PlayerSurface'
import { PlayerSurfaceRemote } from './PlayerSurfaceRemote'
import { superChatTierStyle } from './superChats'
import { OverlayVideoEditor } from './OverlayVideoEditor'
import { TitleTooltip } from './TitleTooltip'
import { FADE_EXIT_MS, usePresence } from './usePresence'

/** Matches the `.overlay[data-leaving]` fade in styles/overlay.css. */
const OVERLAY_EXIT_MS = 140
import { useDraftValue } from './useDraftValue'
import { placeScrollingLines, type ScrollingFlight } from './scrollingLanes'
import { danmakuParts, type DanmakuPart } from './danmakuParts'
import { latestThrottle } from './latestThrottle'
import { CONN_TEXT } from './connectionText'

interface Line {
  event: ChatEvent
  key: string
  kind: 'danmaku' | 'superchat' | 'gift' | 'guard'
  uname: string
  text: string
  price?: number
  emote?: string
  /** Words and inline emoticons, for danmaku that carry `[token]` images. */
  parts?: DanmakuPart[]
  at: number
  /** The highlight rules of the message list match it (a keyword, a marked user, the account's own name). */
  highlighted?: boolean
  /** Scroll mode only. */
  flight?: ScrollingFlight
}

const MAX_LIST = 50
const MAX_FLYING = 60
const FLY_SPEED = 90 // CSS pixels per second, independent of message length.
const LANE_EM = 2.5
const FLY_GAP = 24
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'
const GUARD = ['', '总督', '提督', '舰长']

function toLine(event: ChatEvent, at: number): Line | undefined {
  switch (event.kind) {
    case 'danmaku': return { event, key: event.id, kind: 'danmaku', uname: event.uname, text: event.text, emote: event.emoteUrl,
      parts: !event.emoteUrl && event.emots ? danmakuParts(event.text, event.emots) : undefined, at }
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
  const [positionDraft, setPositionDraft] = useState<OverlayVideoPosition>()
  const draft = useRef<OverlayVideoPosition>(undefined)
  const [error, setError] = useState<string>()
  // Each step goes to every page showing the overlay's state; about 60 a second, not one per frame of a 360 Hz display.
  const [previewSend] = useState(() => latestThrottle<OverlayVideoPosition>(position => {
    // A step still waiting when the window was locked (Ctrl+Alt+L mid-drag) is refused; the lock already ended the drag.
    void window.api.overlay.previewVideoPosition(position).catch(err => {
      if (locked.current || !draft.current) return
      setError(err instanceof Error ? err.message : String(err))
    })
  }))
  const lanes = useRef<NonNullable<Line['flight']>[]>([])
  const viewport = useRef<HTMLDivElement>(null)
  const [motion] = useState(() => matchMedia(REDUCED_MOTION))
  const [reduced, setReduced] = useState(() => motion.matches)
  const matchesDisplay = useRef<ReturnType<typeof displayFilter>['event']>(() => true)
  const highlights = useRef<(event: ChatEvent) => boolean>(() => false)
  const prefs = useRef<OverlayPreferences>(undefined)
  const locked = useRef<boolean>(undefined)

  useEffect(() => {
    let rules = '', marks = '', changed = false, alive = true, selfName = '', display = DEFAULT_DISPLAY
    const mark = (): void => {
      const next = JSON.stringify([display.highlightKeywords, display.highlightUsers.map(user => user.uid), display.highlightMentions, selfName])
      if (next === marks) return
      marks = next
      highlights.current = highlightMatcher(display, selfName).event
    }
    // This window has no account of its own; the main process pushes every change of login (in, out, expired).
    const applyAuth = (status: AuthStatus): void => { selfName = status.loggedIn ? status.user.uname : ''; mark() }
    let authPushed = false
    const offAuth = window.api.auth.onChanged(status => { authPushed = true; applyAuth(status) })
    void window.api.auth.status().then(status => { if (alive && !authPushed) applyAuth(status) }).catch(() => {})
    const receiveState = (next: OverlayState): void => {
      if (locked.current === false && next.locked) {
        setHint(next.shortcutRegistered ? `已锁定，鼠标穿透。${keyLabel('lock')} 解锁` : '已锁定，鼠标穿透。在主窗口点「置顶弹幕窗」解锁')
      }
      locked.current = next.locked
      const previous = prefs.current
      prefs.current = next.preferences
      if (!next.videoPositionPreview) { previewSend.cancel(); draft.current = undefined; setPositionDraft(undefined) }
      display = { ...DEFAULT_DISPLAY, ...next.display }
      mark()
      const nextRules = JSON.stringify([display.blockedKeywords, display.blockedUsers.map(user => user.uid)])
      const displayChanged = rules !== nextRules
      if (displayChanged) { rules = nextRules; matchesDisplay.current = displayFilter(display).event }
      if (previous?.mode !== next.preferences.mode || previous.fontSize !== next.preferences.fontSize && next.preferences.mode === 'scroll') {
        setLines([]); lanes.current = []
      } else if (displayChanged || previous.showDanmaku !== next.preferences.showDanmaku ||
        previous.showSuperChat !== next.preferences.showSuperChat || previous.showGift !== next.preferences.showGift) {
        const allowed = matchesDisplay.current
        setLines(list => {
          const kept = list.filter(line => overlayShowsEvent(line.event, next.preferences) && allowed(line.event))
          return kept.length === list.length ? list : kept
        })
      }
      setState(next)
    }
    const offChanged = window.api.overlay.onChanged(next => { changed = true; receiveState(next) })
    const offReset = window.api.overlay.onReset(() => { setLines([]); lanes.current = [] })
    const offEvents = window.api.overlay.onEvents((events) => {
      const p = prefs.current
      if (!p) return
      const now = Date.now()
      const removed = new Set(events.flatMap(event => event.kind === 'superchat-delete' ? event.ids : []))
      if (removed.size) setLines(list => list.filter(line => line.event.kind !== 'superchat' || !removed.has(line.event.id)))
      const incoming = events.filter(e => overlayShowsEvent(e, p) && matchesDisplay.current(e) &&
        (e.kind !== 'superchat' || !removed.has(e.id))).map(e => toLine(e, now)).filter((l): l is Line => !!l)
      for (const line of incoming) if (highlights.current(line.event)) line.highlighted = true
      if (!incoming.length) return
      if (p.mode === 'scroll' && !motion.matches) {
        setLines(list => {
          const flying = list.filter(line => line.flight), room = MAX_FLYING - flying.length
          // Full: these would only be measured and dropped (placeScrollingLines), so they are not drawn at all.
          return room <= 0 ? list : flying.concat([...list.filter(line => !line.flight), ...incoming].slice(-room))
        })
      } else setLines(list => [...list, ...incoming].slice(-MAX_LIST))
    })
    const changeMotion = (): void => {
      setReduced(motion.matches)
      lanes.current = []
      if (motion.matches) {
        const at = Date.now()
        setLines(list => list.slice(-MAX_LIST).map(line => ({ ...line, at, flight: undefined })))
      }
    }
    motion.addEventListener('change', changeMotion)
    void window.api.overlay.state().then(next => { if (alive && !changed) receiveState(next) }).catch(() => {})
    return () => { alive = false; offAuth(); offChanged(); offReset(); offEvents(); motion.removeEventListener('change', changeMotion) }
  }, [motion])

  const flying = state?.preferences.mode === 'scroll' && !reduced
  const fontSize = state?.preferences.fontSize ?? 16
  useLayoutEffect(() => {
    const el = viewport.current
    if (!flying || !el || lines.every(line => line.flight)) return
    const count = Math.floor(el.clientHeight / (fontSize * LANE_EM))
    const measuring = new Map([...el.querySelectorAll<HTMLElement>('[data-measure]')].map(node => [node.dataset.measure, node]))
    // Full (MAX_FLYING in the air) counts as every lane busy: the new line is dropped, the ones crossing stay.
    setLines(placeScrollingLines(lines, { lanes: lanes.current, count, start: el.clientWidth, now: Date.now(), gap: FLY_GAP, speed: FLY_SPEED, limit: MAX_FLYING },
      line => measuring.get(line.key)?.getBoundingClientRect().width))
  }, [flying, fontSize, lines])

  useLayoutEffect(() => {
    const el = viewport.current
    if (!flying || !el) return
    const observer = new ResizeObserver(() => {
      const count = Math.floor(el.clientHeight / (fontSize * LANE_EM))
      lanes.current = lanes.current.slice(0, count)
      setLines(list => {
        const kept = list.filter(line => !line.flight || line.flight.lane < count)
        return kept.length === list.length ? list : kept
      })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [flying, fontSize])

  // Expired lines leave on a timer: list lines after the fade time, flying ones after crossing the window.
  useEffect(() => {
    const timer = setInterval(() => {
      const p = prefs.current
      if (!p) return
      const now = Date.now()
      setLines((list) => {
        const kept = list.filter((l) => l.flight ? now - l.flight.at < l.flight.duration * 1000 : now - l.at < p.fadeSeconds * 1000)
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

  useEffect(() => () => { previewSend.cancel(); if (draft.current) void window.api.overlay.previewVideoPosition(null).catch(() => {}) }, [])
  useEffect(() => {
    if (!positionDraft) return
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault(); event.stopImmediatePropagation(); previewSend.cancel()
      void window.api.overlay.previewVideoPosition(null).catch(err => setError(String(err)))
    }
    window.addEventListener('keydown', cancel, true)
    return () => window.removeEventListener('keydown', cancel, true)
  }, [Boolean(positionDraft)])

  // Applied by the main process and reported back; the slider follows the hand meanwhile.
  const [background, editBackground] = useDraftValue(state?.preferences.background ?? 0)
  // The toolbar fades away when the window is locked, and the whole window fades before it closes.
  const bar = usePresence(state !== undefined && !state.locked, FADE_EXIT_MS)
  const [leaving, setLeaving] = useState(false)
  const close = (): void => {
    if (leaving) return
    const done = (): void => { window.api.overlay.close().catch(() => setLeaving(false)) }
    if (reduced) { done(); return }
    setLeaving(true)
    setTimeout(done, OVERLAY_EXIT_MS)
  }
  if (!state) return null
  const p = state.preferences
  const fail = (err: unknown): void => { setError(err instanceof Error ? err.message : String(err)) }
  const update = (patch: Partial<OverlayPreferences>): void => { setError(undefined); void window.api.overlay.update(patch).catch(fail) }
  const preview = (position: OverlayVideoPosition): void => {
    draft.current = position; setPositionDraft(position); previewSend.push(position)
  }
  const style = { '--ov-font': `${p.fontSize}px`, '--ov-bg': String(p.background), '--ov-fade': `${p.fadeSeconds}s` } as CSSProperties

  const video = p.showVideo && state.roomId !== undefined
  return <div className={`overlay mode-${flying ? 'scroll' : 'list'}${state.locked ? ' is-locked' : ' is-editing'}${video ? ' has-video' : ''}${positionDraft ? ' is-positioning' : ''}`} style={style} data-leaving={leaving || undefined}>
    {/* With pictures in the main page (option B) the main page draws the picture under this page; this page draws the controls. */}
    {video && <div className="overlay-video">{state.pagePicture
      ? <PlayerSurfaceRemote key={state.roomId} roomId={state.roomId!} liveStatus={state.liveStatus}/>
      : <PlayerSurface key={state.roomId} variant="overlay" roomId={state.roomId!} liveStatus={state.liveStatus} title={state.roomName}/>}</div>}
    {bar.mounted && <header className="overlay-bar" data-leaving={bar.closing || undefined} inert={bar.closing}>
      <span className="overlay-title" title={state.roomName}>{state.roomName ?? '置顶弹幕'}</span>
      <div className="overlay-tools">
        <ModeButton mode={p.mode} onChange={(mode) => update({ mode })}/>
        <button type="button" aria-label="缩小字号" disabled={p.fontSize <= OVERLAY_LIMITS.fontSize[0]} onClick={() => update({ fontSize: p.fontSize - 2 })}>A−</button>
        <button type="button" aria-label="放大字号" disabled={p.fontSize >= OVERLAY_LIMITS.fontSize[1]} onClick={() => update({ fontSize: p.fontSize + 2 })}>A+</button>
        <label className="overlay-background" title="调整背景不透明度（0% 全透明）">
          <span>底色</span><input type="range" aria-label="背景不透明度" min={0} max={OVERLAY_LIMITS.background[1]} step={0.05} value={background}
            aria-valuetext={`${Math.round(background * 100)}% 不透明`} onChange={(event) => { const next = Number(event.target.value); editBackground(next); update({ background: next }) }}/>
          <output>{Math.round(background * 100)}%</output>
        </label>
        <button type="button" aria-label="消息区背景设为透明" title="设为全透明背景" disabled={p.background === 0} onClick={() => { editBackground(0); update({ background: 0 }) }}>透明</button>
        {([['showDanmaku', '弹幕'], ['showSuperChat', 'SC'], ['showGift', '礼物']] as const).map(([key, label]) =>
          <button key={key} type="button" aria-pressed={p[key]} title={`显示${label}`} onClick={() => update({ [key]: !p[key] })}>{label}</button>)}
        <button type="button" className="overlay-video-toggle" aria-pressed={p.showVideo} title="把画面移到这里，弹幕叠在上面" onClick={() => update({ showVideo: !p.showVideo })}>画面</button>
        {video && (positionDraft ? <>
          <button type="button" onClick={() => { previewSend.cancel(); if (draft.current) update({ videoPosition: draft.current }) }}>保存位置</button>
          <button type="button" aria-label="取消调整画面" onClick={() => { previewSend.cancel(); void window.api.overlay.previewVideoPosition(null).catch(fail) }}>取消</button>
        </> : <button type="button" aria-label="调整画面位置" title="直接拖动画面，完成后保存位置" onClick={() => {
          setError(undefined); draft.current = { ...p.videoPosition }; setPositionDraft(draft.current)
          void window.api.overlay.previewVideoPosition(draft.current).catch(err => { draft.current = undefined; setPositionDraft(undefined); fail(err) })
        }}>调整画面</button>)}
        <button type="button" className="overlay-lock" aria-label="锁定（鼠标穿透）" title={state.shortcutRegistered ? `锁定后鼠标穿透；${keyLabel('lock')} 解锁` : '锁定后鼠标穿透；在主窗口解锁'}
          onClick={() => void window.api.overlay.setLocked(true)}><Lock size={14}/>锁定</button>
      </div>
      <button type="button" className="overlay-close" aria-label="关闭置顶弹幕窗" title="关闭" onClick={close}><X size={14}/></button>
    </header>}
    {error && !state.locked && <p className="overlay-error" role="alert">{error}</p>}
    {video && !state.locked && positionDraft && <OverlayVideoEditor key={state.roomId} roomId={state.roomId!} position={positionDraft} onChange={preview}/>}
    <div ref={viewport} className="overlay-lines" aria-live="off">
      {/* Locked too: a quiet window and a dropped connection look the same otherwise. */}
      {state.connection && state.connection !== 'connected' && <p className="overlay-conn" role="status">{CONN_TEXT[state.connection]}</p>}
      {flying ? lines.map(line => <FlyingLine key={line.key} line={line}/>) : lines.map(line => <LineView key={line.key} line={line}/>)}
      {!state.locked && p.showDanmaku && !positionDraft && !lines.length && <p className="overlay-empty">等待 {state.roomName} 的消息…<br/>拖标题栏移动，右下角调大小，调好后点「锁定」</p>}
    </div>
    {hint && <div className="overlay-hint" role="status">{hint}</div>}
    {!state.locked && <ResizeGrip/>}
    <TitleTooltip/>
  </div>
}

const FlyingLine = memo(function FlyingLine({ line }: { line: Line }) {
  const flight = line.flight
  const style = flight && {
    top: `${flight.lane * LANE_EM}em`, '--ov-start': `${flight.start}px`, animationDuration: `${flight.duration}s`,
  } as CSSProperties
  return <div className="overlay-fly" style={style} data-measure={flight ? undefined : line.key}><LineView line={line}/></div>
})

const LineView = memo(function LineView({ line }: { line: Line }) {
  if (line.kind === 'superchat') {
    return <div className={line.highlighted ? 'overlay-line overlay-sc is-highlight' : 'overlay-line overlay-sc'} style={superChatTierStyle(line.price ?? 0)}>
      <span className="overlay-sc-head">{line.uname}<b><Yen/>{line.price}</b></span><span className="overlay-sc-body">{line.text}</span>
    </div>
  }
  return <div className={`overlay-line kind-${line.kind}${line.highlighted ? ' is-highlight' : ''}`}>
    <span className="overlay-name">{line.uname}</span>
    {line.emote ? <img className="overlay-emote" src={line.emote} alt={line.text} draggable={false}/>
      : line.parts ? <span className="overlay-text">{line.parts.map((part, i) => 'url' in part
        // Fixed width: a flying line is measured before its images load.
        ? <img key={i} className="overlay-inline-emote" src={part.url} alt={part.label} style={{ width: `${part.width}em` }} draggable={false}/>
        : part.text)}</span>
      : <span className="overlay-text">{line.text}</span>}
  </div>
})

function ModeButton({ mode, onChange }: { mode: OverlayMode; onChange: (mode: OverlayMode) => void }) {
  return mode === 'list'
    ? <button type="button" aria-label="切换为飞过模式" title="当前：列表（点击切换为飞过）" onClick={() => onChange('scroll')}><AlignJustify size={14}/>列表</button>
    : <button type="button" aria-label="切换为列表模式" title="当前：飞过（点击切换为列表）" onClick={() => onChange('list')}><MoveRight size={14}/>飞过</button>
}

/** Resizes through the main process, since a transparent frameless window has no usable system border. */
function ResizeGrip() {
  const start = useRef<{ x: number; y: number; width: number; height: number }>(undefined)
  // Each step resizes a transparent window and its picture; about 60 a second, the last size always.
  const [send] = useState(() => latestThrottle<[number, number]>(([width, height]) => void window.api.overlay.resize(width, height).catch(() => {})))
  useEffect(() => () => send.cancel(), [send])
  const move = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const s = start.current
    if (!s) return
    send.push([s.width + event.screenX - s.x, s.height + event.screenY - s.y])
  }
  const end = (): void => { start.current = undefined; send.flush() }
  return <div className="overlay-grip" aria-hidden title="拖动调整大小"
    onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); start.current = { x: event.screenX, y: event.screenY, width: innerWidth, height: innerHeight } }}
    onPointerMove={move} onPointerUp={end} onPointerCancel={end}/>
}
