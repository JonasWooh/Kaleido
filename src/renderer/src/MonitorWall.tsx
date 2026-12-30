import { keyLabel } from './keyLabel'
import { Columns3, Expand, Eye, Heart, LayoutGrid, MessageCircle, Newspaper, Pin, RotateCcw, Shrink, Volume2, VolumeX, X } from '@icons'
import type { LiveStatus } from '@shared/types'
import { isSmallWallTile, orderWallRooms, swapWallOrder, wallLayout, type WallLayoutKind, type WallRect } from '@shared/wallLayout'
import { readingOrder, wallAdmission } from '@shared/wallAdmission'
import {
  dragWallGutter, equalizeWallSplit, layoutWallTiles, moveWallRoom, nudgeWallGutter, reconcileWallTree, seedWallTree, swapWallRooms,
  wallDropAt, wallView, type WallDrop, type WallGutter, type WallNode,
} from '@shared/wallTiles'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { PlayerSurface } from './PlayerSurface'
import { PlaybackMenu } from './PlaybackMenu'
import { PopMenu } from './PopMenu'
import { WallPeek, WALL_HOLD_MS } from './wallPeek'
import { addLayoutMotion } from './playerLayout'
import { playerCommand, usePlayback } from './usePlayback'
import { errorMessage, toast } from './toasts'
import { useRoomProjection, type RoomView } from './useRooms'
import { updateWallPreferences, useWallPreferences } from './wallPreferences'
import { WALL_SEND_OPEN } from './composerFocus'
import { useHasDraft } from './drafts'
import { createPortal } from 'react-dom'
import { WALL_SEND_ROOM, WALL_SEND_SLOT_EXTRA, WallSend } from './WallSend'
import { releaseWindowFullscreen, toggleWindowFullscreen, useWindowFullscreen } from './windowFullscreen'

export interface MonitorWallProps {
  /** 0 when logged out. */
  selfUid: number
  /** How many sent lines an input keeps for ↑. */
  historyLimit: number
  /** The wall's own list: the columns minus those taken off the wall, plus the rooms opened in the wall only. */
  rooms: RoomView[]
  /** Rooms in `rooms` that have no column. */
  wallOnly: ReadonlySet<number>
  /** Wall-only rooms disconnected while the wall was not in use, connecting again (or failed to). */
  connecting: ReadonlySet<number>
  /** The list differs from the columns, so 按房间栏重置 has something to do. */
  changed: boolean
  hidden: boolean
  /** New favorite dynamics, for the badge on the 动态 button. */
  dynamicsUnread: number
  onExit: () => void
  onFocus: (roomId: number) => void
  /** Takes a room off the wall; its column, if it has one, stays as it is. */
  onRemove: (roomId: number) => void
  /** Gives a wall-only room a column. */
  onKeepAsColumn: (roomId: number) => void
  /** Tries the disconnected wall-only rooms again. */
  onReconnect: () => void
  /** Back to the columns' rooms; wall-only rooms close. */
  onReset: () => void
  /** Opens the 直播列表 drawer over the wall, to add or close rooms without leaving it. */
  onOpenPanel: (tab: 'following' | 'dynamics') => void
}

const ZERO: WallRect = { x: 0, y: 0, width: 0, height: 0 }
/** Pointer travel before a press on a tile becomes a move, so clicks and double-clicks keep working. */
const DRAG_START = 5
/** Matches the tile transition in wall.css, plus a little slack before transitions are switched off again. */
const ARRANGE_MS = 340
const NUDGE_PX = 24
const PREVIEW_INSET = 4
/** A resting pointer hides the controls and names over playing pictures after this long. */
const IDLE_MS = 2500
// A deliberate stop against the very edge opens faster. The rest of the strip protects tile controls.
const QUICK_EDGE = 6
const REVEAL_ZONE = 48
const REVEAL_DRIFT = 18
const HIDE_DELAY = 420
const readLiveStatus = (room: RoomView): LiveStatus => room.status.liveStatus ?? room.info.liveStatus
/** Presses on a control belong to it, even when a card is only explaining why sending is unavailable. */
const isInteractive = (target: EventTarget | null): boolean =>
  target instanceof Element && Boolean(target.closest('button, input, select, textarea, a, [popover], [contenteditable="true"], .wall-send'))
const roomTitle = (room: RoomView | undefined): string => room ? room.info.anchorName || `直播间 ${room.info.roomId}` : ''
const sameDrop = (a: WallDrop | undefined, b: WallDrop | undefined): boolean => a?.target === b?.target && a?.edge === b?.edge
const contains = (rect: WallRect | undefined, x: number, y: number): boolean =>
  !!rect && x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height

function writeRect(element: HTMLElement | undefined, rect: WallRect): void {
  if (!element) return
  const style = element.style
  const left = `${rect.x}px`, top = `${rect.y}px`, width = `${rect.width}px`, height = `${rect.height}px`
  if (style.left !== left) style.left = left
  if (style.top !== top) style.top = top
  if (style.width !== width) style.width = width
  if (style.height !== height) style.height = height
}

/** A click that ends a drag must not also select the tile's sound. */
function swallowNextClick(): void {
  const swallow = (event: MouseEvent): void => { event.stopPropagation(); event.preventDefault() }
  window.addEventListener('click', swallow, { capture: true, once: true })
  setTimeout(() => window.removeEventListener('click', swallow, true), 0)
}

/** After Esc cancels a drag the button is still held; its release must not count as a click either. */
function swallowReleaseClick(pointerId: number): void {
  const stop = (): void => { window.removeEventListener('pointerup', onUp, true); window.removeEventListener('pointerdown', stop, true) }
  const onUp = (event: PointerEvent): void => { if (event.pointerId === pointerId) { stop(); swallowNextClick() } }
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointerdown', stop, true)
}

function nearestDirectionalTile(rects: WallRect[], from: number, direction: { x: number; y: number }): number {
  const current = rects[from]
  if (!current) return from
  const originX = current.x + current.width / 2
  const originY = current.y + current.height / 2
  let nearest = from
  let nearestDistance = Number.POSITIVE_INFINITY

  rects.forEach((rect, index) => {
    if (index === from) return
    const dx = rect.x + rect.width / 2 - originX
    const dy = rect.y + rect.height / 2 - originY
    const forward = dx * direction.x + dy * direction.y
    if (forward <= 0) return
    const distance = dx * dx + dy * dy
    if (distance < nearestDistance) {
      nearest = index
      nearestDistance = distance
    }
  })

  return nearest
}

function openPlaybackMenu(): void {
  document.querySelector<HTMLElement>('.wall-bar .playback-panel')?.showPopover()
}

function WallSlotMenu({ roomId, title, onChoose }: { roomId: number; title: string; onChoose: () => void }) {
  const { rooms } = usePlayback()
  // Only the open menu needs the names. Room numbers disambiguate identical and very long display names.
  return <PopMenu className="wall-replace" label={`换一路播放 ${title}`} title="选择要暂停的画面或调整上限"
    heading={`播放 ${title}`} expandedLabel={`暂停一路，播放 ${title}`} items={() => [
      ...rooms.filter(room => room.playing).map(room => ({
        id: String(room.roomId), label: `暂停 ${room.title}`, title: room.title,
        ariaLabel: `暂停 ${room.title}（${room.roomId}）${room.listening ? '，正在出声' : ''}，播放 ${title}`,
        note: [`房间 ${room.roomId}`, room.listening && '正在出声', room.replaying && '正在回看'].filter(Boolean).join(' · '),
        icon: room.listening ? <Volume2 size={14}/> : undefined,
        onSelect: () => {
          onChoose()
          void window.api.player.command({ action: 'replace', roomId: room.roomId, nextRoom: roomId }).catch(error => toast(errorMessage(error)))
        },
      })),
      { label: '调整上限', onSelect: openPlaybackMenu },
    ]}>换一路</PopMenu>
}

const WallTile = memo(function WallTile({
  room, rect, cover, index, selected, admitted, sleepPaused, main, startSmall, listening, playing, replaying, playingCount, limit, movable, moving, wallOnly, parked, onSelect, onFocus, onPromote, onMoveStart, onRemove, onKeepAsColumn, onReconnect,
  selfUid, historyLimit, sendFloating, sendFocus, onSendToggle, onSendClose, onSendDrop, onSendPick, onSendLeave, onSendGone,
}: {
  room: RoomView
  rect: WallRect
  cover: number
  index: number
  selfUid: number
  historyLimit: number
  /** This tile's input card is open (a tile with no control bar, or too narrow a one, to hold the field). */
  sendFloating: boolean
  /** Changes when this tile's field should take the keyboard; 0 otherwise. */
  sendFocus: number
  onSendToggle: (roomId: number) => void
  /** The card closes itself: Esc, a press elsewhere, the keyboard leaving it. */
  onSendClose: (roomId: number) => void
  /** The card is no longer this tile's way in (the field fits in its bar now, or it cannot send): not a close. */
  onSendDrop: (roomId: number) => void
  onSendPick: (roomId: number, typing: boolean) => void
  onSendLeave: (roomId: number) => void
  onSendGone: (roomId: number, holding: boolean) => void
  wallOnly: boolean
  /** Disconnected while the wall was not in use: no player until it is connected again. */
  parked: boolean
  onReconnect: () => void
  selected: boolean
  admitted: boolean
  sleepPaused: boolean
  main: boolean
  startSmall: boolean
  listening: boolean
  playing: boolean
  replaying: boolean
  playingCount: number
  limit: number | null
  movable: boolean
  moving: boolean
  onSelect: (roomId: number) => void
  onFocus: (roomId: number) => void
  onPromote: (roomId: number) => void
  onMoveStart: (roomId: number, event: ReactPointerEvent<HTMLDivElement>) => void
  onRemove: (roomId: number) => void
  onKeepAsColumn: (roomId: number) => void
}) {
  const liveStatus = useRoomProjection(room.info.roomId, room, readLiveStatus)
  const [manualPlay, setManualPlay] = useState(false)
  const showPlayer = !parked && (replaying || (liveStatus === 1 ? admitted : liveStatus === 2 && (manualPlay || playing)))
  const title = roomTitle(room)
  const style = { '--bar-overlap': cover + 'px', left: rect.x, top: rect.y, width: rect.width, height: rect.height } as CSSProperties
  const activate = (): void => onSelect(room.info.roomId)
  // The input sits in the player's control bar, after the sound controls: a field where the bar has room to spare, a
  // button that opens it as a card where it has not. A tile without a player (未开播, 轮播 not started, over the limit)
  // has the button in its bottom left corner, where the bar would start.
  const [barSlot, setBarSlot] = useState<HTMLElement | null>(null)
  // Room is what the bar's spacer has, plus what the slot's field or button takes already: measured, not taken from
  // the tile's width, since what else is in the bar differs by room and machine (回到最新, 超分 and 补帧, a longer
  // 清晰度 name).
  const [barRoom, setBarRoom] = useState(false)
  useLayoutEffect(() => {
    const spacer = barSlot?.parentElement?.querySelector<HTMLElement>(':scope > .live-player-spacer')
    if (!barSlot || !spacer) { setBarRoom(false); return }
    const measure = (): void => {
      const taken = barSlot.firstElementChild as HTMLElement | null
      const room = spacer.offsetWidth + (taken ? taken.offsetWidth + WALL_SEND_SLOT_EXTRA : 0)
      setBarRoom(has => room >= (has ? WALL_SEND_ROOM.leave : WALL_SEND_ROOM.enter))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(spacer)
    return () => observer.disconnect()
  }, [barSlot])
  const inline = !parked && barSlot !== null && barRoom
  const cardOpen = !parked && !inline && sendFloating
  const hasDraft = useHasDraft(selfUid, room.info.roomId)
  const draftWaiting = hasDraft && !cardOpen
  // The field reads the room's send config when it mounts: not for every tile on entering the wall, but once the
  // pointer comes to the tile (its bar is hidden until then), it is asked for by key, or a draft is waiting in it.
  const [armed, setArmed] = useState(false)
  useEffect(() => { if (sendFocus || hasDraft) setArmed(true) }, [sendFocus, hasDraft])
  useEffect(() => { if (sendFloating && (inline || parked)) onSendDrop(room.info.roomId) }, [sendFloating, inline, parked, onSendDrop, room.info.roomId])
  const sendButton = (inBar: boolean) => <button type="button"
    className={`${inBar ? 'icon-btn' : 'wall-tile-action wall-tile-send'} wall-send-toggle${draftWaiting ? ' has-draft' : ''}`}
    aria-label={draftWaiting ? '发弹幕，有草稿' : '发弹幕'} title="发弹幕（T）" aria-pressed={cardOpen}
    onClick={() => onSendToggle(room.info.roomId)}><MessageCircle size={inBar ? 16 : 14}/></button>

  function selectAudio(): void {
    if (playing && !listening) playerCommand(room.info.roomId, 'mute')
  }

  function onClick(event: ReactMouseEvent<HTMLDivElement>): void {
    if (isInteractive(event.target)) return
    activate()
    selectAudio()
  }

  function onDoubleClick(event: ReactMouseEvent<HTMLDivElement>): void {
    if (isInteractive(event.target)) return
    activate()
    onPromote(room.info.roomId)
  }

  return <div
    className={`wall-tile${selected ? ' is-selected' : ''}${listening ? ' is-listening' : ''}${main ? ' is-main' : ''}${movable ? ' is-movable' : ''}${moving ? ' is-moving' : ''}`}
    style={style}
    data-room-id={room.info.roomId}
    data-index={index}
    data-under-bar={cover > 0 ? (rect.height - cover < 130 ? 'short' : 'clear') : undefined}
    data-send={inline ? 'inline' : undefined}
    onPointerEnter={armed ? undefined : () => setArmed(true)}
    role="group"
    aria-label={`${title}${listening ? '，正在出声' : ''}`}
    onClick={onClick}
    onDoubleClick={onDoubleClick}
    onPointerDown={movable ? event => onMoveStart(room.info.roomId, event) : undefined}
  >
    {room.info.anchorFace && <img className="wall-tile-backdrop" src={room.info.anchorFace} alt="" draggable={false} />}
    {showPlayer && <PlayerSurface variant="wall" startSmall={startSmall} roomId={room.info.roomId} liveStatus={liveStatus}
      onFocus={() => onFocus(room.info.roomId)} barSlot={setBarSlot}
      resumeAction={!playing && liveStatus === 1 && playingCount === limit && playingCount > 0 &&
        <div className="wall-tile-info"><div className="wall-tile-state" role="status">
          <strong>已暂停</strong><WallSlotMenu roomId={room.info.roomId} title={title} onChoose={activate}/>
        </div></div>}/>}
    <div className="wall-tile-info">
      {parked && <div className="wall-tile-state" role="status">{room.status.state === 'connecting'
        ? <strong>正在连接…</strong>
        : <><strong>未连接</strong>{room.status.message && <span>{room.status.message}</span>}<button type="button" onClick={onReconnect}>重新连接</button></>}</div>}
      {!parked && liveStatus === 0 && !showPlayer && <div className="wall-tile-state" role="status"><strong>未开播</strong></div>}
      {!parked && liveStatus === 2 && !showPlayer && <div className="wall-tile-state" role="status"><strong>轮播中</strong><button type="button" onClick={() => setManualPlay(true)}>播放</button></div>}
      {!parked && liveStatus === 1 && !showPlayer && <div className="wall-tile-state" role="status">
        <strong>{sleepPaused && (limit === null || playingCount < limit) ? '已暂停' : `已播放 ${playingCount} 路${playingCount === limit ? '，已达上限' : ''}`}</strong>
        {sleepPaused && (limit === null || playingCount < limit)
          ? <button type="button" onClick={() => void window.api.player.command({ roomId: room.info.roomId, action: 'play' }).catch(e => toast(errorMessage(e)))}>播放</button>
          : playingCount === limit && playingCount > 0
          ? <WallSlotMenu roomId={room.info.roomId} title={title} onChoose={activate}/>
          : <>{limit !== null && <span>当前上限 {limit} 路</span>}<button type="button" onClick={openPlaybackMenu}>调整上限</button></>}
      </div>}
      <div className={`wall-tile-tag${wallOnly ? ' is-wall-only' : ''}`}>
        <span className="wall-tile-name">{title}</span>
        {listening && <span className="wall-tile-sound" aria-label="正在出声"><Volume2 size={14}/></span>}
        {liveStatus === 2 && !replaying && <span>轮播中</span>}
        {wallOnly && <span className="wall-tile-only" title="只在监控室里打开，没有房间栏">仅监控室</span>}
      </div>
      {/* Like the controls, these come with the pointer; a room's column is never closed from here. */}
      <div className="wall-tile-actions">
        {wallOnly && <button type="button" className="wall-tile-action" aria-label="加入房间栏" title="加入房间栏（退出监控室后保留）"
          onClick={() => onKeepAsColumn(room.info.roomId)}><Columns3 size={14}/></button>}
        <button type="button" className="wall-tile-action" aria-label={wallOnly ? '关闭直播间' : '从监控室移除'}
          title={wallOnly ? '关闭直播间（只在监控室打开）' : '移出监控室（Delete），不影响房间栏'}
          onClick={() => onRemove(room.info.roomId)}><X size={14}/></button>
      </div>
    </div>
    {barSlot && !parked && createPortal(inline
      ? (armed || sendFocus !== 0) && <WallSend roomId={room.info.roomId} title={title} rect={rect} selfUid={selfUid} historyLimit={historyLimit}
        floating={false} focusRequest={sendFocus} onPick={onSendPick} onLeave={onSendLeave} onClose={onSendClose} onGone={onSendGone}/>
      : sendButton(true), barSlot)}
    {!barSlot && !parked && sendButton(false)}
    {cardOpen && <WallSend roomId={room.info.roomId} title={title} face={room.info.anchorFace} rect={rect} selfUid={selfUid} historyLimit={historyLimit}
      floating focusRequest={sendFocus} onPick={onSendPick} onLeave={onSendLeave} onClose={onSendClose} onGone={onSendGone}/>}
  </div>
}, (previous, next) =>
  previous.room.info === next.room.info &&
  previous.room.status.liveStatus === next.room.status.liveStatus &&
  previous.room.status.state === next.room.status.state && previous.room.status.message === next.room.status.message &&
  previous.parked === next.parked && previous.onReconnect === next.onReconnect &&
  previous.rect === next.rect && previous.cover === next.cover && previous.index === next.index &&
  previous.sleepPaused === next.sleepPaused && previous.selected === next.selected && previous.admitted === next.admitted && previous.main === next.main && previous.startSmall === next.startSmall &&
  previous.listening === next.listening && previous.playing === next.playing && previous.replaying === next.replaying &&
  previous.playingCount === next.playingCount && previous.limit === next.limit &&
  previous.movable === next.movable && previous.moving === next.moving && previous.wallOnly === next.wallOnly &&
  previous.selfUid === next.selfUid && previous.historyLimit === next.historyLimit &&
  previous.sendFloating === next.sendFloating && previous.sendFocus === next.sendFocus &&
  previous.onSendToggle === next.onSendToggle && previous.onSendClose === next.onSendClose && previous.onSendDrop === next.onSendDrop &&
  previous.onSendPick === next.onSendPick && previous.onSendLeave === next.onSendLeave && previous.onSendGone === next.onSendGone &&
  previous.onSelect === next.onSelect && previous.onFocus === next.onFocus && previous.onPromote === next.onPromote &&
  previous.onMoveStart === next.onMoveStart && previous.onRemove === next.onRemove && previous.onKeepAsColumn === next.onKeepAsColumn)

interface Moving { room: number; drop?: WallDrop; preview?: WallRect }

export function MonitorWall({ rooms, wallOnly, connecting, changed, hidden, dynamicsUnread, selfUid, historyLimit, onExit, onFocus, onRemove, onKeepAsColumn, onReconnect, onReset, onOpenPanel }: MonitorWallProps) {
  const root = useRef<HTMLElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const chip = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const revealTimer = useRef<number | undefined>(undefined)
  const hideTimer = useRef<number | undefined>(undefined)
  const [pinned, setPinned] = useState(false)
  const wallTop = useRef(0)
  const revealFrom = useRef({ x: 0, y: 0 })
  const pointer = useRef({ x: 0, y: 0 })
  const [size, setSize] = useState({ width: 0, height: 0, barHeight: 0 })
  const [selectedRoom, setSelectedRoom] = useState<number>()
  const [nearTop, setNearTop] = useState(false)
  const windowFullscreen = useWindowFullscreen()
  const [moving, setMoving] = useState<Moving>()
  /** The tile whose input card is open; one at a time, since it can reach over its neighbours. */
  const [sendFloating, setSendFloating] = useState<number>()
  /** The tile whose field was asked to take the keyboard, until it has. */
  const [sendFocus, setSendFocus] = useState<{ room: number; tick: number }>()
  const sendTick = useRef(0)
  // The bar shows for a moment on entry, so its controls (and the way to add rooms) are found without hunting.
  const [intro, setIntro] = useState(true)
  useEffect(() => {
    if (hidden) return
    setIntro(true)
    const timer = window.setTimeout(() => setIntro(false), 2600)
    return () => window.clearTimeout(timer)
  }, [hidden])
  const pickedByPointer = useRef(false)
  const cancelGesture = useRef<(() => void) | undefined>(undefined)
  const [peek] = useState(() => new WallPeek())
  const arrangeTimer = useRef<number | undefined>(undefined)
  const idleTimer = useRef<number | undefined>(undefined)
  const preferences = useWallPreferences()
  const playback = usePlayback()
  const playingCount = playback.rooms.filter(room => room.playing).length
  const free = preferences.layout === 'free'

  useLayoutEffect(() => {
    const element = grid.current
    if (!element) return
    const measure = (): void => {
      wallTop.current = (root.current ?? element).getBoundingClientRect().top
      const width = element.clientWidth, height = element.clientHeight, barHeight = bar.current?.offsetHeight ?? 0
      setSize(previous => previous.width === width && previous.height === height && previous.barHeight === barHeight
        ? previous : { width, height, barHeight })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    if (bar.current) observer.observe(bar.current)
    measure()
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (!hidden) root.current?.focus({ preventScroll: true })
  }, [hidden])

  useEffect(() => {
    window.addEventListener('blur', sleep)
    return () => window.removeEventListener('blur', sleep)
  }, [])

  useEffect(() => () => {
    window.clearTimeout(arrangeTimer.current)
    window.clearTimeout(idleTimer.current)
    window.clearTimeout(revealTimer.current)
    window.clearTimeout(hideTimer.current)
    // Leaving the wall ends a full screen its button turned on; one the focus stage turned on, or nobody, stays.
    releaseWindowFullscreen('wall')
  }, [])

  // 等分宫格 and 一大多小 follow the wall's own order once tiles were dragged; otherwise the room columns' order.
  const orderedRooms = useMemo(() => {
    if (free || !preferences.order) return rooms
    const byId = new Map(rooms.map(room => [room.info.roomId, room]))
    return orderWallRooms(rooms.map(room => room.info.roomId), preferences.order).map(id => byId.get(id)!)
  }, [rooms, free, preferences.order])
  const visibleRooms = useMemo(() => {
    // The last pictures of a broadcast can still be playing when its status switches to offline.
    const filtered = preferences.liveOnly ? orderedRooms.filter(room => readLiveStatus(room) === 1 ||
      playback.rooms.some(item => item.roomId === room.info.roomId && item.replaying)) : orderedRooms
    if (preferences.layout !== 'spotlight' || filtered.length < 2) return filtered
    const main = filtered.find(room => room.info.roomId === preferences.main) ?? filtered[0]
    return [main, ...filtered.filter(room => room.info.roomId !== main.info.roomId)]
  }, [orderedRooms, preferences.layout, preferences.main, preferences.liveOnly, playback.rooms])

  // Free layout: one stored tree for every open room; filters only change what is drawn.
  const roomKey = rooms.map(room => room.info.roomId).join(',')
  const visibleKey = visibleRooms.map(room => room.info.roomId).join(',')
  const tiles = useMemo(() => free && size.width > 0 && size.height > 0
    ? reconcileWallTree(preferences.tiles, roomKey ? roomKey.split(',').map(Number) : [], size.width, size.height)
    : undefined, [free, preferences.tiles, roomKey, size.width, size.height])
  useEffect(() => { if (tiles && tiles !== preferences.tiles) updateWallPreferences({ tiles }) }, [tiles, preferences.tiles])
  const view = useMemo(() => {
    if (!tiles) return undefined
    const shown = new Set(visibleKey ? visibleKey.split(',').map(Number) : [])
    return wallView(tiles, room => shown.has(room))
  }, [tiles, visibleKey])
  const freeLayout = useMemo(() => view ? layoutWallTiles(view.node, size.width, size.height) : undefined, [view, size.width, size.height])

  // A release can happen outside the window, or after this layout has been replaced.
  useLayoutEffect(() => () => {
    cancelGesture.current?.()
    peek.reset()
  }, [peek, hidden, size, visibleKey, preferences.layout, tiles])

  const gridRectangles = useMemo(() => free ? [] : wallLayout({ count: visibleRooms.length, width: size.width, height: size.height, kind: preferences.layout }),
    [free, visibleRooms.length, size.width, size.height, preferences.layout])
  const rectangles = free ? visibleRooms.map(room => freeLayout?.rooms.get(room.info.roomId) ?? ZERO) : gridRectangles
  const selectedIndex = Math.max(0, visibleRooms.findIndex(room => room.info.roomId === selectedRoom))
  const movable = visibleRooms.length > 1
  const placed = useMemo(() => new Map(visibleRooms.map((room, index) => [room.info.roomId, rectangles[index] ?? ZERO] as const)), [visibleRooms, rectangles])
  // Free slots go to the waiting tiles in the order they are read on screen; a paused picture gives its slot up.
  // A room still connecting again cannot play yet; its slot goes to the next one.
  // A string, so a re-render that moves nothing (the free layout's rectangles are new each time) reuses the answer.
  // A tile not laid out yet (`ZERO`) is read last, not as the top-left one.
  const screenOrder = useMemo(() => readingOrder(visibleRooms.map(room => room.info.roomId), roomId => {
    const rect = placed.get(roomId)
    return rect === ZERO ? undefined : rect
  }).join(','), [visibleRooms, placed])
  const sleepPaused = useMemo(() => new Set(playback.sleepPaused), [playback.sleepPaused])
  const selectedForPlayback = useMemo(() => {
    const byId = new Map(visibleRooms.map(room => [room.info.roomId, room]))
    const tiles = screenOrder ? screenOrder.split(',').map(Number).flatMap(roomId => {
      const room = byId.get(roomId)
      return room ? [{ roomId, live: readLiveStatus(room) === 1, waiting: connecting.has(roomId) || sleepPaused.has(roomId) }] : []
    }) : []
    return wallAdmission({ tiles, sessions: playback.rooms, limit: playback.limit })
  }, [screenOrder, visibleRooms, playback.rooms, playback.limit, connecting, sleepPaused])
  const liveOnlyOverflow = visibleRooms.filter(room => readLiveStatus(room) === 1 && !selectedForPlayback.has(room.info.roomId) && !sleepPaused.has(room.info.roomId)).length

  // Gesture handlers read the newest arrangement without being recreated, so memoised tiles stay put.
  const latest = useRef({ tiles, view, freeLayout, size, visibleKey, free, placed, preferences, orderedRooms, sendFloating, connecting, hidden })
  latest.current = { tiles, view, freeLayout, size, visibleKey, free, placed, preferences, orderedRooms, sendFloating, connecting, hidden }

  useEffect(() => {
    if (visibleRooms.length && !visibleRooms.some(room => room.info.roomId === selectedRoom)) setSelectedRoom(visibleRooms[0].info.roomId)
  }, [visibleRooms, selectedRoom])

  /** Discrete changes glide to their new place; window resizing and live dragging stay immediate. */
  const arrange = useCallback((change: () => void) => {
    const element = grid.current
    if (element) {
      element.dataset.arranging = ''
      window.clearTimeout(arrangeTimer.current)
      arrangeTimer.current = window.setTimeout(() => { delete element.dataset.arranging }, ARRANGE_MS)
    }
    change()
  }, [])

  // A room opened or closed from the drawer: the other tiles glide to their new places instead of jumping.
  const arrangedKey = useRef(visibleKey)
  useLayoutEffect(() => {
    if (arrangedKey.current === visibleKey) return
    arrangedKey.current = visibleKey
    const element = grid.current
    if (!element) return
    element.dataset.arranging = ''
    window.clearTimeout(arrangeTimer.current)
    arrangeTimer.current = window.setTimeout(() => { delete element.dataset.arranging }, ARRANGE_MS)
  }, [visibleKey])

  /** Cards closed on purpose (by the person, or for another tile's), so their going hands the keyboard to the wall. */
  const sendClosed = useRef(new Set<number>())
  /** A tile picked on the wall (a press, a digit, an arrow): the keyboard is the wall's, and no input waits for it. */
  const selectRoom = useCallback((roomId: number) => {
    // Moving focus inside a background window need not fire blur on the read-only card.
    if (latest.current.sendFloating !== undefined) sendClosed.current.add(latest.current.sendFloating)
    setSendFloating(undefined)
    setSelectedRoom(roomId)
    setSendFocus(undefined)
    root.current?.focus({ preventScroll: true })
  }, [])
  /** Gives the tile's input the keyboard: the field in its control bar, or else its card, opened for this. */
  const openSend = useCallback((roomId: number): boolean => {
    const now = latest.current
    if (now.hidden || !now.placed.has(roomId) || now.connecting.has(roomId)) return false
    // Which of the two a tile has is the tile's own matter (its player may or may not be there); it says so on itself.
    const inline = grid.current?.querySelector<HTMLElement>(`.wall-tile[data-room-id="${roomId}"]`)?.dataset.send === 'inline'
    if (now.sendFloating !== undefined && now.sendFloating !== roomId) sendClosed.current.add(now.sendFloating)
    setSelectedRoom(roomId)
    setSendFloating(inline ? undefined : roomId)
    setSendFocus({ room: roomId, tick: ++sendTick.current })
    return true
  }, [])
  /** A tile's 发弹幕 button: opens its card, or closes it. */
  const toggleSend = useCallback((roomId: number) => {
    if (latest.current.sendFloating !== roomId) { openSend(roomId); return }
    sendClosed.current.add(roomId)
    setSelectedRoom(roomId)
    setSendFloating(undefined)
    setSendFocus(undefined)
    // Its field is gone: the keyboard stays with the wall.
    root.current?.focus({ preventScroll: true })
  }, [openSend])
  // Hidden behind focus mode, the wall has no tile for a card to belong to; another account's drafts are not this one's.
  useEffect(() => {
    if (!hidden) return
    sleep()
    if (latest.current.sendFloating !== undefined) sendClosed.current.add(latest.current.sendFloating)
    setSendFloating(undefined)
    setSendFocus(undefined)
  }, [hidden])
  useEffect(() => setSendFocus(undefined), [selfUid])
  // A tile that leaves the wall with no press (只看开播中 and its room going offline, the drawer closing it) takes its
  // card and any request for its field with it; they must not come back with the room.
  useEffect(() => {
    if (sendFloating !== undefined && !placed.has(sendFloating)) setSendFloating(undefined)
    if (sendFocus && !placed.has(sendFocus.room)) setSendFocus(undefined)
  }, [placed, sendFloating, sendFocus])
  const closeSendCard = useCallback((roomId: number) => {
    if (latest.current.sendFloating === roomId) sendClosed.current.add(roomId)
    setSendFloating(current => current === roomId ? undefined : current)
    // Closed before its field could take the keyboard (still loading, or it cannot send): the request goes with it.
    setSendFocus(current => current?.room === roomId ? undefined : current)
  }, [])
  const dropSendCard = useCallback((roomId: number) => setSendFloating(current => current === roomId ? undefined : current), [])
  /** A tile's input got the keyboard: that tile is the selected one; once its text field has it, the request is met. */
  const pickSend = useCallback((roomId: number, typing: boolean) => {
    setSelectedRoom(roomId)
    if (typing) setSendFocus(current => current?.room === roomId ? undefined : current)
  }, [])
  /** The keyboard went elsewhere before the field could take it: the field must not take it later. */
  const leaveSend = useCallback((roomId: number) => setSendFocus(current => current?.room === roomId ? undefined : current), [])
  /**
   * A tile's input went away. One that had the keyboard and went without being closed (the bar lost its room for the
   * field or gained it, the picture ended) comes back in the tile's other form and keeps the keyboard, so what is typed
   * next goes on into the same draft; otherwise, and when the tile itself has gone, the keyboard goes to the wall.
   */
  const goneSend = useCallback((roomId: number, holding: boolean) => {
    const closed = sendClosed.current.delete(roomId)
    if (!holding) return
    // After the commit that removed it: only then does the tile say which form it has now (data-send).
    queueMicrotask(() => {
      // Something has taken the keyboard since (another tile's input, opened by Alt+N from this one): it keeps it.
      const active = document.activeElement
      if (active && active !== document.body) return
      if (!closed && openSend(roomId)) return
      root.current?.focus({ preventScroll: true })
    })
  }, [openSend])
  // Alt+1…9 (shortcuts.ts) arrives as an event, since the wall's code is loaded apart from the app's.
  useEffect(() => {
    const element = root.current
    if (!element) return
    const onOpen = (event: Event): void => { openSend((event as CustomEvent<number>).detail) }
    element.addEventListener(WALL_SEND_OPEN, onOpen)
    return () => element.removeEventListener(WALL_SEND_OPEN, onOpen)
  }, [openSend])
  // The button pressed goes with its tile; the keyboard stays with the wall.
  const removeTile = useCallback((roomId: number) => {
    onRemove(roomId)
    root.current?.focus({ preventScroll: true })
  }, [onRemove])
  // Reads the arrangement as it is now, like the gestures: with `visibleRooms` among its dependencies it was a new
  // function after every playback push (a sound switched, a picture paused), and every tile rendered again for it.
  const promoteRoom = useCallback((roomId: number) => {
    const { preferences: prefs, visibleKey: shownKey } = latest.current
    if (prefs.layout === 'spotlight' && shownKey && Number(shownKey.split(',')[0]) !== roomId) {
      arrange(() => updateWallPreferences({ main: roomId }))
      return
    }
    onFocus(roomId)
  }, [onFocus, arrange])

  /**
   * 等分宫格 and 一大多小: two rooms trade places in the wall's order. In 一大多小 whoever lands on the big tile becomes
   * the main room, and the old main takes the other one's place.
   */
  const swapPlaces = useCallback((a: number, b: number) => {
    const { preferences: prefs, orderedRooms: ordered, visibleKey: shownKey } = latest.current
    if (a === b) return
    const main = prefs.layout === 'spotlight' ? Number(shownKey.split(',')[0]) : undefined
    const order = swapWallOrder(ordered.map(room => room.info.roomId), a, b)
    const nextMain = main === a ? b : main === b ? a : prefs.main
    arrange(() => updateWallPreferences({ order, ...(prefs.layout === 'spotlight' ? { main: nextMain } : {}) }))
  }, [arrange])

  const startMove = useCallback((roomId: number, event: ReactPointerEvent<HTMLDivElement>) => {
    const now = latest.current, element = grid.current
    if (event.button !== 0 || !event.isPrimary || !element || now.placed.size < 2 || isInteractive(event.target) ||
      (event.target instanceof Element && event.target.closest('.live-player-bar')) || document.fullscreenElement) return
    if (now.free && (!now.tiles || !now.freeLayout || now.freeLayout.rooms.size < 2)) return
    // A new press ends anything left over, e.g. a press whose release happened outside the window.
    cancelGesture.current?.()
    peek.reset()
    const tile = event.currentTarget, pointerId = event.pointerId
    const freeMode = now.free, base = now.tiles, layout = freeMode ? now.freeLayout!.rooms : now.placed, { width, height } = now.size
    const shown = new Set(now.visibleKey.split(',').map(Number))
    const origin = element.getBoundingClientRect()
    const startX = event.clientX, startY = event.clientY
    let x = startX, y = startY, started = false, frame = 0
    let release: (() => void) | undefined
    const hold = window.setTimeout(() => {
      if (started || !root.current || latest.current.hidden) return
      release = peek.show(tile, element, onCancel)
      if (!release) return
      root.current.dataset.gesture = 'peek'
      try { tile.setPointerCapture(pointerId) } catch { /* A synthetic pointer has no native capture. */ }
    }, WALL_HOLD_MS)
    let drop: WallDrop | undefined

    const preview = (next: WallDrop): WallRect | undefined => {
      const rect = next.edge === 'center' ? layout.get(next.target as number) : (() => {
        const moved = base && wallView(moveWallRoom(base, roomId, next), room => shown.has(room))
        return moved && layoutWallTiles(moved.node, width, height).rooms.get(roomId)
      })()
      return rect && { x: rect.x + PREVIEW_INSET, y: rect.y + PREVIEW_INSET, width: Math.max(0, rect.width - PREVIEW_INSET * 2), height: Math.max(0, rect.height - PREVIEW_INSET * 2) }
    }
    // The automatic layouts only swap: the tile under the pointer is the target, wherever on it the pointer is.
    const hit = (localX: number, localY: number): WallDrop | undefined => {
      for (const [id, rect] of layout) if (id !== roomId && contains(rect, localX, localY)) return { target: id, edge: 'center' }
      return undefined
    }
    const draw = (): void => {
      frame = 0
      const localX = x - origin.left, localY = y - origin.top
      if (chip.current) chip.current.style.transform = `translate3d(${Math.round(localX)}px, ${Math.round(localY)}px, 0)`
      const found = freeMode ? wallDropAt(layout, width, height, localX, localY, roomId) : hit(localX, localY)
      const inside = localX >= 0 && localY >= 0 && localX <= width && localY <= height
      // Crossing a gap keeps the last target instead of flickering; the tile itself or outside the wall means no move.
      const next = found ?? (inside && !contains(layout.get(roomId), localX, localY) ? drop : undefined)
      if (sameDrop(next, drop)) return
      drop = next
      setMoving({ room: roomId, ...(drop ? { drop, preview: preview(drop) } : {}) })
    }
    const schedule = (): void => { if (!frame) frame = requestAnimationFrame(draw) }
    const onMove = (e: PointerEvent): void => {
      if (e.pointerId !== pointerId || release) return
      x = e.clientX; y = e.clientY
      if (!started) {
        if (Math.hypot(x - startX, y - startY) < DRAG_START) return
        window.clearTimeout(hold)
        started = true
        try { tile.setPointerCapture(pointerId) } catch { /* The pointer may already be gone. */ }
        if (root.current) root.current.dataset.gesture = 'move'
        setMoving({ room: roomId })
      }
      schedule()
    }
    const finish = (commit: boolean): void => {
      window.clearTimeout(hold)
      tile.removeEventListener('lostpointercapture', lost)
      window.removeEventListener('pagehide', onCancel)
      document.removeEventListener('visibilitychange', onCancel)
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', pointerCancel)
      window.removeEventListener('blur', onCancel)
      window.removeEventListener('keydown', onKey, true)
      cancelGesture.current = undefined
      if (!started && !release) return
      if (tile.hasPointerCapture(pointerId)) tile.releasePointerCapture(pointerId)
      if (root.current) delete root.current.dataset.gesture
      if (release) release()
      else setMoving(undefined)
      if (commit) swallowNextClick()
      else swallowReleaseClick(pointerId)
      if (!commit || !drop) return
      if (!freeMode) { if (drop.target !== 'wall') swapPlaces(roomId, drop.target); return }
      const next = base && moveWallRoom(base, roomId, drop)
      if (next && next !== base) arrange(() => updateWallPreferences({ tiles: next }))
    }
    const onUp = (e: PointerEvent): void => {
      if (e.pointerId !== pointerId) return
      if (started) { x = e.clientX; y = e.clientY; draw() }
      finish(true)
    }
    const onCancel = (): void => finish(false)
    const pointerCancel = (e: PointerEvent) => { if (e.pointerId === pointerId) finish(false) }
    const lost = (e: PointerEvent) => { if (e.pointerId === pointerId && e.target === tile) finish(false) }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || (!started && !release)) return
      e.preventDefault(); e.stopPropagation()
      finish(false)
    }
    cancelGesture.current = onCancel
    tile.addEventListener('lostpointercapture', lost)
    window.addEventListener('pagehide', onCancel)
    document.addEventListener('visibilitychange', onCancel)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', pointerCancel)
    window.addEventListener('blur', onCancel)
    window.addEventListener('keydown', onKey, true)
  }, [arrange, swapPlaces, peek])

  function startResize(gutter: WallGutter, event: ReactPointerEvent<HTMLDivElement>): void {
    const now = latest.current, element = grid.current
    if (event.button !== 0 || !element || !now.tiles || !now.view) return
    cancelGesture.current?.()
    event.preventDefault()
    const handle = event.currentTarget, pointerId = event.pointerId
    handle.setPointerCapture(pointerId)
    handle.focus({ preventScroll: true })
    const base = now.tiles, view = now.view, { width, height } = now.size
    const shown = new Set(now.visibleKey.split(',').map(Number))
    const origin = element.getBoundingClientRect()
    const row = gutter.axis === 'row'
    const tileElements = new Map([...element.querySelectorAll<HTMLElement>('.wall-tile')].map(item => [Number(item.dataset.roomId), item] as const))
    const gutterElements = new Map([...element.querySelectorAll<HTMLElement>('.wall-gutter')].map(item => [item.dataset.key ?? '', item] as const))
    const read = (e: { clientX: number; clientY: number }): number => row ? e.clientX - origin.left : e.clientY - origin.top
    const start = read(event)
    // Keep the grab offset, so pressing without moving changes nothing.
    const centre = row ? gutter.rect.x + gutter.rect.width / 2 : gutter.rect.y + gutter.rect.height / 2
    let pointer = start, tree = base, snap = '', done = false
    if (root.current) root.current.dataset.gesture = row ? 'resize-row' : 'resize-column'
    handle.dataset.active = ''

    const paint = (next: WallNode): void => {
      const drawn = wallView(next, room => shown.has(room))
      if (!drawn) return
      const layout = layoutWallTiles(drawn.node, width, height)
      for (const [room, rect] of layout.rooms) writeRect(tileElements.get(room), rect)
      for (const item of layout.gutters) writeRect(gutterElements.get(item.key), item.rect)
    }
    const draw = (): void => {
      const result = pointer === start ? { tree: base } : dragWallGutter(base, view, gutter, centre + pointer - start)
      const nextSnap = 'snap' in result && result.snap ? result.snap : ''
      if (nextSnap !== snap) {
        snap = nextSnap
        if (snap) handle.dataset.snap = snap
        else delete handle.dataset.snap
      }
      if (result.tree === tree) return
      tree = result.tree
      paint(tree)
    }
    // Drawn once per frame, in the same frame as any player's own size change (playerLayout.ts).
    const stop = addLayoutMotion(draw)
    const onMove = (e: PointerEvent): void => { if (e.pointerId === pointerId) pointer = read(e) }
    const finish = (commit: boolean): void => {
      if (done) return
      done = true
      stop()
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('blur', onCancel)
      window.removeEventListener('keydown', onKey, true)
      handle.removeEventListener('lostpointercapture', onLost)
      cancelGesture.current = undefined
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId)
      if (root.current) delete root.current.dataset.gesture
      delete handle.dataset.active
      delete handle.dataset.snap
      if (commit && tree !== base) updateWallPreferences({ tiles: tree })
      else if (tree !== base) paint(base)
    }
    const onUp = (e: PointerEvent): void => {
      if (e.pointerId !== pointerId) return
      pointer = read(e)
      draw()
      finish(true)
    }
    const onCancel = (): void => finish(false)
    const onLost = (): void => finish(true)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault(); e.stopPropagation()
      finish(false)
    }
    cancelGesture.current = onCancel
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('blur', onCancel)
    window.addEventListener('keydown', onKey, true)
    handle.addEventListener('lostpointercapture', onLost)
  }

  function equalize(gutter: WallGutter): void {
    if (!tiles || !view) return
    const next = equalizeWallSplit(tiles, view, gutter.split)
    if (next !== tiles) arrange(() => updateWallPreferences({ tiles: next }))
  }

  function resizeByKey(gutter: WallGutter, event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (!tiles || !view) return
    const keys = gutter.axis === 'row' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
    const step = keys.indexOf(event.key)
    if (event.key === 'Home') { event.preventDefault(); event.stopPropagation(); equalize(gutter); return }
    if (step < 0 || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault(); event.stopPropagation()
    const pixels = (step ? 1 : -1) * (event.shiftKey ? NUDGE_PX / 4 : NUDGE_PX)
    const next = nudgeWallGutter(tiles, view, gutter, pixels)
    if (next !== tiles) arrange(() => updateWallPreferences({ tiles: next }))
  }

  /** Free layout: equal tiles again. The automatic layouts: back to the room columns' order. */
  function resetTiles(): void {
    if (!free) { arrange(() => updateWallPreferences({ order: undefined })); return }
    const next = seedWallTree(rooms.map(room => room.info.roomId), size.width, size.height)
    if (next) arrange(() => updateWallPreferences({ tiles: next }))
  }

  function peekSelected(): void {
    const element = grid.current, wall = root.current
    const tile = element?.querySelector<HTMLElement>('.wall-tile.is-selected')
    if (!tile || !wall || !element || cancelGesture.current || !movable) return
    const finish = () => {
      if (cancelGesture.current !== finish) return
      cancelGesture.current = undefined
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('blur', finish)
      window.removeEventListener('pagehide', finish)
      window.removeEventListener('pointerdown', finish, true)
      document.removeEventListener('visibilitychange', finish)
      delete wall.dataset.gesture
      release?.()
    }
    const release = peek.show(tile, element, finish)
    if (!release) return
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') finish() }
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space') { e.preventDefault(); return }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation() }
      finish()
    }
    wall.dataset.gesture = 'peek'
    cancelGesture.current = finish
    window.addEventListener('keyup', up, true)
    window.addEventListener('keydown', down, true)
    window.addEventListener('blur', finish)
    window.addEventListener('pagehide', finish)
    window.addEventListener('pointerdown', finish, true)
    document.addEventListener('visibilitychange', finish)
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLElement>): void {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return
    // Only the focused, read-only explanation passes keys through. Its retry button and any other popover keep theirs.
    if (isInteractive(event.target) && !(event.target instanceof Element && event.target.matches('.wall-send[data-blocked]'))) return
    const plainKey = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
    const digit = plainKey ? /^Digit([1-9])$/.exec(event.code) : null
    if (digit) {
      const index = Number(digit[1]) - 1
      const room = visibleRooms[index]
      if (room) {
        event.preventDefault()
        selectRoom(room.info.roomId)
        const source = playback.rooms.find(item => item.roomId === room.info.roomId)
        if (source?.playing && !source.listening) playerCommand(room.info.roomId, 'mute')
      }
      return
    }

    const direction = event.key === 'ArrowLeft' ? { x: -1, y: 0 }
      : event.key === 'ArrowRight' ? { x: 1, y: 0 }
        : event.key === 'ArrowUp' ? { x: 0, y: -1 }
          : event.key === 'ArrowDown' ? { x: 0, y: 1 } : undefined
    if (direction && plainKey) {
      event.preventDefault()
      const next = nearestDirectionalTile(rectangles, selectedIndex, direction)
      const room = visibleRooms[next]
      if (room) selectRoom(room.info.roomId)
      return
    }
    // Shift+arrow carries the selected tile to its neighbour's place, in every layout.
    if (direction && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      const from = visibleRooms[selectedIndex]?.info.roomId
      const to = visibleRooms[nearestDirectionalTile(rectangles, selectedIndex, direction)]?.info.roomId
      if (from === undefined || to === undefined || from === to) return
      if (!free) swapPlaces(from, to)
      else if (tiles) arrange(() => updateWallPreferences({ tiles: swapWallRooms(tiles, from, to) }))
      return
    }

    if (plainKey && event.code === 'Space' && event.target === root.current) {
      event.preventDefault()
      if (!event.repeat) peekSelected()
      return
    }

    if (plainKey && event.code === 'KeyT') {
      const room = visibleRooms[selectedIndex]
      // Prevented, or the letter would be typed into the field that is about to take the keyboard.
      if (room) { event.preventDefault(); openSend(room.info.roomId) }
      return
    }

    if (plainKey && event.code === 'KeyF') {
      const fullscreen = grid.current?.querySelector<HTMLButtonElement>('.wall-tile.is-selected [aria-label="全屏"], .wall-tile.is-selected [aria-label="退出画面全屏"]')
      if (fullscreen && !fullscreen.disabled) { event.preventDefault(); fullscreen.click() }
      return
    }

    if (plainKey && event.key === 'Enter') {
      const room = visibleRooms[selectedIndex]
      if (room) { event.preventDefault(); onFocus(room.info.roomId) }
      return
    }

    if (plainKey && event.key === 'Delete') {
      const room = visibleRooms[selectedIndex]
      if (room) { event.preventDefault(); removeTile(room.info.roomId) }
    }
  }

  // Controls and room names over a playing picture show while the pointer moves and fade once it rests, like a video
  // player. A DOM attribute, so moving the mouse never re-renders the tiles.
  function wake(): void {
    const element = root.current
    if (!element) return
    if (!('awake' in element.dataset)) element.dataset.awake = ''
    window.clearTimeout(idleTimer.current)
    idleTimer.current = window.setTimeout(() => { delete element.dataset.awake }, IDLE_MS)
  }
  function sleep(): void {
    window.clearTimeout(idleTimer.current)
    if (root.current) delete root.current.dataset.awake
    cancelReveal()
    cancelHide()
    setNearTop(false)
  }

  function cancelHide(): void {
    window.clearTimeout(hideTimer.current)
    hideTimer.current = undefined
  }

  function hideSoon(): void {
    if (hideTimer.current !== undefined) return
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = undefined
      setNearTop(false)
    }, HIDE_DELAY)
  }

  function leaveWall(): void {
    cancelReveal()
    if (nearTop) hideSoon()
    window.clearTimeout(idleTimer.current)
    if (root.current) delete root.current.dataset.awake
  }

  function cancelReveal(): void {
    window.clearTimeout(revealTimer.current)
    revealTimer.current = undefined
  }
  // Keep the hit target where it was drawn through pointerdown, including the end of the intro.
  function underBar(target: EventTarget | null): boolean {
    return target instanceof Element && !!target.closest('.wall-tile[data-under-bar] :is(.wall-tile-actions, .lottery-badge-row, .wall-tile-state > button)')
  }
  // In a short tile there is only room for one of the two toolbars. Hand it over on approach,
  // before a viewer can press a button, or on tabbing into the tile.
  function enterShortTile(target: EventTarget | null): boolean {
    if (pinned || !(intro || nearTop) || !(target instanceof Element) || !target.closest('.wall-tile[data-under-bar=short]')) return false
    cancelReveal()
    cancelHide()
    setIntro(false)
    setNearTop(false)
    return true
  }
  // Read the name and action bounds only at rest. A name passes pointer events through and the buttons may
  // still be fading in on the first move, so checking only the event target can hide them under the bar.
  function trackTop(event: ReactPointerEvent<HTMLElement>): void {
    const { clientX: x, clientY: y, target } = event
    const distance = y - wallTop.current
    if (pinned || moving || root.current?.hasAttribute('data-gesture')) { cancelReveal(); return }
    if (enterShortTile(target)) return
    if (nearTop || intro || (target instanceof Node && bar.current?.contains(target))) {
      cancelReveal()
      if (distance <= size.barHeight || underBar(target)) {
        cancelHide()
        if (!nearTop) setNearTop(true)
      } else if (nearTop) hideSoon()
      return
    }
    if (distance < 0 || distance > REVEAL_ZONE ||
        (event.pointerType !== 'touch' && event.buttons !== 0) || isInteractive(target) || !(target instanceof Element) ||
        target.closest('.wall-tile-actions, .wall-tile-tag, .wall-gutter')) { cancelReveal(); return }
    pointer.current = { x, y }
    if (revealTimer.current !== undefined && Math.hypot(x - revealFrom.current.x, y - revealFrom.current.y) <= REVEAL_DRIFT) return
    cancelReveal()
    revealFrom.current = pointer.current
    revealTimer.current = window.setTimeout(() => {
      revealTimer.current = undefined
      const point = pointer.current
      const tile = document.elementFromPoint(point.x, point.y)?.closest('.wall-tile')
      if (root.current?.hasAttribute('data-gesture')) return
      if (tile && point.y - wallTop.current > QUICK_EDGE) {
        for (const control of tile.querySelectorAll('.wall-tile-tag, .wall-tile-actions')) {
          if (contains(control.getBoundingClientRect(), point.x, point.y)) return
        }
      }
      cancelHide()
      setNearTop(true)
    }, distance <= QUICK_EDGE ? 95 : 140)
  }

  const restoreSound = playback.canRestoreSound && playback.soloRoom === undefined
  const hasSound = playback.recording?.status === 'sound' || playback.rooms.some(room => room.listening)
  const muteLabel = restoreSound ? '恢复收听' : '全部静音'
  function muteAll(): void {
    void window.api.player.muteAll(restoreSound).catch(error => toast(errorMessage(error)))
  }

  const movingRoom = moving && rooms.find(room => room.info.roomId === moving.room)
  const drop = moving?.drop
  const swapTarget = drop && drop.target !== 'wall' && drop.edge === 'center' ? rooms.find(room => room.info.roomId === drop.target) : undefined
  // 一大多小: landing on the big tile (or leaving it) changes which room is the main one.
  const mainId = preferences.layout === 'spotlight' && visibleRooms.length > 1 ? visibleRooms[0].info.roomId : undefined
  const toMain = swapTarget !== undefined && swapTarget.info.roomId === mainId
  const swapLabel = swapTarget ? toMain ? '换到大画面' : `与「${roomTitle(swapTarget)}」交换` : ''

  return <section
    ref={root}
    className="monitor-wall"
    aria-label="监控室"
    aria-description={movable ? '长按画面或按住空格临时放大，松开恢复' : undefined}
    aria-hidden={hidden}
    hidden={hidden}
    tabIndex={-1}
    data-intro={(intro && !moving) || undefined}
    data-pinned={pinned || undefined}
    onPointerDownCapture={event => {
      cancelReveal()
      if ((event.target instanceof Node && bar.current?.contains(event.target)) || ((intro || nearTop) && underBar(event.target))) {
        cancelHide()
        setNearTop(true)
      }
      else { cancelHide(); setNearTop(false); setIntro(false) }
    }}
    onFocusCapture={event => { enterShortTile(event.target) }}
    onPointerCancel={cancelReveal}
    onPointerMove={event => { trackTop(event); wake() }}
    onPointerLeave={leaveWall}
    onKeyDown={onKeyDown}
  >
    <div ref={bar} className="wall-bar" data-near={(nearTop && !moving) || undefined}
      onPointerEnter={() => { cancelHide(); setNearTop(true) }}>
      <button type="button" className="wall-exit" onClick={onExit} title="退出监控室（Esc）">退出</button>
      <button type="button" className="wall-panel-button" onClick={() => onOpenPanel('following')} aria-label="直播列表" title="打开直播列表，添加或关闭直播间"><Heart size={16}/><span className="wall-bar-label">直播列表</span></button>
      <button type="button" className="wall-panel-button" onClick={() => onOpenPanel('dynamics')} title={`收藏主播的动态（${keyLabel('dynamics')}）`}
        aria-label={dynamicsUnread ? `动态，${dynamicsUnread} 条新动态` : '动态'}><Newspaper size={16}/><span className="wall-bar-label">动态</span>{dynamicsUnread > 0 && <b key={dynamicsUnread}>{dynamicsUnread > 99 ? '99+' : dynamicsUnread}</b>}</button>
      <span className="wall-bar-divider" aria-hidden/>
      <label className="wall-layout-choice"><span>布局</span><select aria-label="监控室布局类型" value={preferences.layout}
        onPointerDown={() => { pickedByPointer.current = true }} onKeyDown={() => { pickedByPointer.current = false }} onChange={event => {
          const layout = event.target.value as WallLayoutKind
          arrange(() => updateWallPreferences({ layout }))
          // Picked with the mouse: let go of focus so the bar can fade; keyboard users keep their place.
          if (pickedByPointer.current) event.currentTarget.blur()
        }}>
        <option value="grid">等分宫格</option><option value="spotlight">一大多小</option><option value="free">自由排布</option>
      </select></label>
      {(free || preferences.order) && <button type="button" onClick={resetTiles} aria-label="重新排列" title={free ? '按画面数量重新均分' : '恢复为房间栏顺序'}><LayoutGrid size={16}/><span className="wall-bar-label">重新排列</span></button>}
      {changed && <button type="button" onClick={onReset} aria-label="按房间栏重置" title="重置为房间栏列表（关闭仅监控室房间）"><RotateCcw size={16}/><span className="wall-bar-label">按房间栏重置</span></button>}
      <label className="wall-live-filter"><input type="checkbox" checked={preferences.liveOnly} onChange={event => {
        const liveOnly = event.target.checked
        arrange(() => updateWallPreferences({ liveOnly }))
      }}/>只看开播中</label>
      <button type="button" onClick={muteAll} aria-label={muteLabel} title={muteLabel} disabled={!restoreSound && !hasSound}>{hasSound ? <VolumeX size={16}/> : <Volume2 size={16}/>}<span className="wall-bar-label">{muteLabel}</span></button>
      <PlaybackMenu compact/>
      <button type="button" aria-label={windowFullscreen ? '退出窗口全屏' : '窗口全屏'} title={windowFullscreen ? '退出窗口全屏' : '窗口全屏'} onClick={() => toggleWindowFullscreen('wall')}>
        {windowFullscreen ? <Shrink size={16}/> : <Expand size={16}/>}<span className="wall-bar-label">窗口全屏</span>
      </button>
      <button type="button" className="wall-pin" aria-label="固定工具栏" aria-pressed={pinned} title={pinned ? '取消固定工具栏' : '固定工具栏'}
        onClick={() => { cancelHide(); setNearTop(true); setPinned(!pinned) }}><Pin size={16}/></button>
      <span className="wall-playback-count">正在播放 {playingCount}{playback.limit === null ? ' 路' : ` / ${playback.limit} 路`}{liveOnlyOverflow > 0 ? ` · ${liveOnlyOverflow} 间超出上限` : ''}</span>
    </div>
    <div className={`wall-grid${free ? ' is-free' : ''}${movable ? ' is-movable' : ''}`} ref={grid}>
      {visibleRooms.map((room, index) => {
        const current = playback.rooms.find(item => item.roomId === room.info.roomId)
        const admitted = selectedForPlayback.has(room.info.roomId)
        return <WallTile
          key={room.info.roomId}
          room={room}
          rect={rectangles[index] ?? ZERO}
          cover={Math.max(0, size.barHeight - (rectangles[index]?.y ?? 0))}
          index={index}
          selected={selectedRoom === room.info.roomId || (selectedRoom === undefined && index === 0)}
          admitted={admitted}
          sleepPaused={!admitted && sleepPaused.has(room.info.roomId)}
          main={preferences.layout === 'spotlight' && index === 0}
          startSmall={preferences.smallQuality && isSmallWallTile(preferences.layout, rectangles, index)}
          listening={current?.listening ?? false}
          playing={current?.playing ?? false}
          replaying={current?.replaying ?? false}
          // Paused pictures also need to know when resuming requires a swap.
          playingCount={current?.playing ? 0 : playingCount}
          limit={current?.playing ? null : playback.limit}
          movable={movable}
          moving={moving?.room === room.info.roomId}
          wallOnly={wallOnly.has(room.info.roomId)}
          parked={connecting.has(room.info.roomId)}
          selfUid={selfUid}
          historyLimit={historyLimit}
          sendFloating={sendFloating === room.info.roomId}
          sendFocus={sendFocus?.room === room.info.roomId ? sendFocus.tick : 0}
          onSendToggle={toggleSend}
          onSendClose={closeSendCard}
          onSendDrop={dropSendCard}
          onSendPick={pickSend}
          onSendLeave={leaveSend}
          onSendGone={goneSend}
          onReconnect={onReconnect}
          onSelect={selectRoom}
          onFocus={onFocus}
          onPromote={promoteRoom}
          onMoveStart={startMove}
          onRemove={removeTile}
          onKeepAsColumn={onKeepAsColumn}
        />
      })}
      {free && freeLayout?.gutters.map(gutter => {
        const sizes = gutter.split.sizes
        const at = Math.round(100 * sizes.slice(0, gutter.index + 1).reduce((sum, value) => sum + value, 0))
        return <div
          key={gutter.key}
          className="wall-gutter"
          data-key={gutter.key}
          data-axis={gutter.axis}
          style={{ left: gutter.rect.x, top: gutter.rect.y, width: gutter.rect.width, height: gutter.rect.height }}
          role="separator"
          aria-orientation={gutter.axis === 'row' ? 'vertical' : 'horizontal'}
          aria-label="调整画面大小"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={at}
          tabIndex={0}
          title="拖动调整大小，双击均分"
          onPointerDown={event => startResize(gutter, event)}
          onDoubleClick={() => equalize(gutter)}
          onKeyDown={event => resizeByKey(gutter, event)}
        />
      })}
      <div className="wall-drop-preview" data-kind={swapTarget ? 'swap' : 'dock'} hidden={!moving?.preview} aria-hidden="true"
        style={moving?.preview ? { left: moving.preview.x, top: moving.preview.y, width: moving.preview.width, height: moving.preview.height } : undefined}>
        {swapTarget && <span>{swapLabel}</span>}
      </div>
      <div ref={chip} className="wall-drag-chip" hidden={!moving} aria-hidden="true">
        {movingRoom?.info.anchorFace && <img src={movingRoom.info.anchorFace} alt="" draggable={false}/>}
        <span>{roomTitle(movingRoom)}</span>
      </div>
      {moving && <span className="wall-gesture-status" role="status">{moving.drop ? swapTarget ? `松开${swapLabel}` : '松开放到这里' : `正在移动「${roomTitle(movingRoom)}」，按 Esc 取消`}</span>}
      {/* 只看开播中 is kept between visits, and its switch is in the bar that hides itself: the way out is here too. */}
      {preferences.liveOnly && visibleRooms.length === 0 && <div className="wall-empty" role="status">
        <p>已打开的房间均未开播</p>
        <div className="wall-empty-actions">
          <button type="button" onClick={() => arrange(() => updateWallPreferences({ liveOnly: false }))}><Eye size={16}/>显示全部</button>
          <button type="button" onClick={() => onOpenPanel('following')}><Heart size={16}/>打开直播列表</button>
        </div>
      </div>}
      {!preferences.liveOnly && visibleRooms.length === 0 && <div className="wall-empty" role="status">
        <p>监控室里没有画面</p>
        <div className="wall-empty-actions">
          <button type="button" onClick={() => onOpenPanel('following')}><Heart size={16}/>打开直播列表</button>
          {changed && <button type="button" onClick={onReset}><RotateCcw size={16}/>按房间栏重置</button>}
        </div>
      </div>}
    </div>
  </section>
}
