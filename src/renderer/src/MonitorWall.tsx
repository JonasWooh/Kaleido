import { Maximize, Minimize, Volume2, VolumeX } from '@icons'
import type { LiveStatus } from '@shared/types'
import { wallLayout, type WallLayoutKind, type WallRect } from '@shared/wallLayout'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { PlayerSurface } from './PlayerSurface'
import { PlaybackMenu } from './PlaybackMenu'
import { playerCommand, usePlayback } from './usePlayback'
import { useRoomProjection, type RoomView } from './useRooms'
import { updateWallPreferences, useWallPreferences } from './wallPreferences'

export interface MonitorWallProps {
  rooms: RoomView[]
  hidden: boolean
  onExit: () => void
  onFocus: (roomId: number) => void
}

const readLiveStatus = (room: RoomView): LiveStatus => room.status.liveStatus ?? room.info.liveStatus
const isInteractive = (target: EventTarget | null): boolean =>
  target instanceof Element && Boolean(target.closest('button, input, select, textarea, a, [popover], [contenteditable="true"]'))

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

const WallTile = memo(function WallTile({
  room, rect, index, selected, admitted, main, listening, playing, playingCount, limit, onSelect, onFocus, onPromote,
}: {
  room: RoomView
  rect: WallRect
  index: number
  selected: boolean
  admitted: boolean
  main: boolean
  listening: boolean
  playing: boolean
  playingCount: number
  limit: number | null
  onSelect: (roomId: number) => void
  onFocus: (roomId: number) => void
  onPromote: (roomId: number) => void
}) {
  const liveStatus = useRoomProjection(room.info.roomId, room, readLiveStatus)
  const [manualPlay, setManualPlay] = useState(false)
  const showPlayer = liveStatus === 1 ? admitted : liveStatus === 2 && (manualPlay || playing)
  const title = room.info.anchorName || `直播间 ${room.info.roomId}`
  const style = { left: rect.x, top: rect.y, width: rect.width, height: rect.height } as CSSProperties
  const activate = (): void => onSelect(room.info.roomId)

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
    className={`wall-tile${selected ? ' is-selected' : ''}${listening ? ' is-listening' : ''}${main ? ' is-main' : ''}`}
    style={style}
    data-room-id={room.info.roomId}
    data-index={index}
    role="group"
    aria-label={`${title}${listening ? '，正在出声' : ''}`}
    onClick={onClick}
    onDoubleClick={onDoubleClick}
  >
    {room.info.anchorFace && <img className="wall-tile-backdrop" src={room.info.anchorFace} alt="" draggable={false} />}
    {showPlayer && <PlayerSurface variant="wall" roomId={room.info.roomId} liveStatus={liveStatus} onFocus={() => onFocus(room.info.roomId)}/>}
    {liveStatus === 0 && <div className="wall-tile-state" role="status"><strong>未开播</strong></div>}
    {liveStatus === 2 && !showPlayer && <div className="wall-tile-state" role="status"><strong>轮播中</strong><button type="button" onClick={() => setManualPlay(true)}>播放</button></div>}
    {liveStatus === 1 && !admitted && <div className="wall-tile-state" role="status">
      <strong>已播放 {playingCount} 路，请先暂停一个房间或调整播放上限</strong>
      {limit !== null && <span>当前上限 {limit} 路</span>}
      <button type="button" onClick={openPlaybackMenu}>调整上限</button>
    </div>}
    <div className="wall-tile-tag">
      <span className="wall-tile-name">{title}</span>
      {listening && <span className="wall-tile-sound" aria-label="正在出声"><Volume2 size={14}/></span>}
      {liveStatus === 2 && <span>轮播中</span>}
    </div>
  </div>
}, (previous, next) =>
  previous.room.info === next.room.info &&
  previous.room.status.liveStatus === next.room.status.liveStatus &&
  previous.rect === next.rect && previous.index === next.index &&
  previous.selected === next.selected && previous.admitted === next.admitted && previous.main === next.main &&
  previous.listening === next.listening && previous.playing === next.playing &&
  previous.playingCount === next.playingCount && previous.limit === next.limit &&
  previous.onSelect === next.onSelect && previous.onFocus === next.onFocus && previous.onPromote === next.onPromote)

export function MonitorWall({ rooms, hidden, onExit, onFocus }: MonitorWallProps) {
  const root = useRef<HTMLElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [selectedRoom, setSelectedRoom] = useState<number>()
  const [nearTop, setNearTop] = useState(false)
  const [windowFullscreen, setWindowFullscreen] = useState(false)
  const windowFullscreenRef = useRef(false)
  const preferences = useWallPreferences()
  const playback = usePlayback()
  const playingCount = playback.rooms.filter(room => room.playing).length

  useLayoutEffect(() => {
    const element = grid.current
    if (!element) return
    const measure = (): void => setSize({ width: element.clientWidth, height: element.clientHeight })
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (!hidden) root.current?.focus({ preventScroll: true })
  }, [hidden])

  useEffect(() => () => {
    if (windowFullscreenRef.current) void window.api.appWindow.fullscreen(false).catch(() => {})
  }, [])

  const selectedForPlayback = useMemo(() => {
    const selected = new Set(playback.rooms.filter(room => room.playing).map(room => room.roomId))
    const freeSlots = playback.limit === null ? Number.POSITIVE_INFINITY : Math.max(0, playback.limit - selected.size)
    let added = 0
    for (const room of rooms) {
      const roomId = room.info.roomId
      if (readLiveStatus(room) !== 1 || selected.has(roomId) || added >= freeSlots) continue
      selected.add(roomId)
      added += 1
    }
    return selected
  }, [rooms, playback.rooms, playback.limit])

  const visibleRooms = useMemo(() => {
    const filtered = preferences.liveOnly ? rooms.filter(room => readLiveStatus(room) === 1) : rooms
    if (preferences.layout !== 'spotlight' || filtered.length < 2) return filtered
    const main = filtered.find(room => room.info.roomId === preferences.main) ?? filtered[0]
    return [main, ...filtered.filter(room => room.info.roomId !== main.info.roomId)]
  }, [rooms, preferences.layout, preferences.main, preferences.liveOnly])

  const rectangles = useMemo(() => wallLayout({ count: visibleRooms.length, width: size.width, height: size.height, kind: preferences.layout }),
    [visibleRooms.length, size.width, size.height, preferences.layout])
  const selectedIndex = Math.max(0, visibleRooms.findIndex(room => room.info.roomId === selectedRoom))
  const liveOnlyOverflow = visibleRooms.filter(room => readLiveStatus(room) === 1 && !selectedForPlayback.has(room.info.roomId)).length

  useEffect(() => {
    if (visibleRooms.length && !visibleRooms.some(room => room.info.roomId === selectedRoom)) setSelectedRoom(visibleRooms[0].info.roomId)
  }, [visibleRooms, selectedRoom])

  const selectRoom = useCallback((roomId: number) => {
    setSelectedRoom(roomId)
    root.current?.focus({ preventScroll: true })
  }, [])
  const promoteRoom = useCallback((roomId: number) => {
    if (preferences.layout === 'spotlight' && visibleRooms[0]?.info.roomId !== roomId) {
      updateWallPreferences({ main: roomId })
      return
    }
    onFocus(roomId)
  }, [preferences.layout, visibleRooms, onFocus])

  function onKeyDown(event: ReactKeyboardEvent<HTMLElement>): void {
    if (event.defaultPrevented || event.nativeEvent.isComposing || isInteractive(event.target)) return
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

    if (plainKey && event.code === 'KeyF') {
      const fullscreen = grid.current?.querySelector<HTMLButtonElement>('.wall-tile.is-selected [aria-label="全屏"], .wall-tile.is-selected [aria-label="退出画面全屏"]')
      if (fullscreen && !fullscreen.disabled) { event.preventDefault(); fullscreen.click() }
      return
    }

    if (plainKey && event.key === 'Enter') {
      const room = visibleRooms[selectedIndex]
      if (room) { event.preventDefault(); onFocus(room.info.roomId) }
    }
  }

  function toggleWindowFullscreen(): void {
    const next = !windowFullscreen
    windowFullscreenRef.current = next
    void window.api.appWindow.fullscreen(next).then(actual => {
      windowFullscreenRef.current = actual
      setWindowFullscreen(actual)
    }).catch(() => { windowFullscreenRef.current = false })
  }

  function muteAll(): void {
    for (const room of playback.rooms) if (room.listening) playerCommand(room.roomId, 'mute')
  }

  return <section
    ref={root}
    className="monitor-wall"
    aria-label="监控室"
    aria-hidden={hidden}
    hidden={hidden}
    tabIndex={-1}
    onPointerMove={event => setNearTop(event.clientY <= 56)}
    onKeyDown={onKeyDown}
  >
    <div className="wall-bar" data-near={nearTop || undefined}>
      <button type="button" className="wall-exit" onClick={onExit}>退出</button>
      <label className="wall-layout-choice"><span>布局</span><select aria-label="监控室布局类型" value={preferences.layout} onChange={event => updateWallPreferences({ layout: event.target.value as WallLayoutKind })}>
        <option value="grid">等分宫格</option><option value="spotlight">一大多小</option>
      </select></label>
      <label className="wall-live-filter"><input type="checkbox" checked={preferences.liveOnly} onChange={event => updateWallPreferences({ liveOnly: event.target.checked })}/>只看开播中</label>
      <button type="button" onClick={muteAll} disabled={!playback.rooms.some(room => room.listening)}>{playback.rooms.some(room => room.listening) ? <VolumeX size={15}/> : <Volume2 size={15}/>}全部静音</button>
      <PlaybackMenu compact/>
      <button type="button" aria-label={windowFullscreen ? '退出窗口全屏' : '窗口全屏'} title={windowFullscreen ? '退出窗口全屏' : '窗口全屏'} onClick={toggleWindowFullscreen}>
        {windowFullscreen ? <Minimize size={15}/> : <Maximize size={15}/>}<span>窗口全屏</span>
      </button>
      <span className="wall-playback-count">播放 {playingCount}{playback.limit === null ? ' 路' : `／${playback.limit}`}，另有 {liveOnlyOverflow} 个房间未播放</span>
    </div>
    <div className="wall-grid" ref={grid}>
      {visibleRooms.map((room, index) => {
        const current = playback.rooms.find(item => item.roomId === room.info.roomId)
        return <WallTile
          key={room.info.roomId}
          room={room}
          rect={rectangles[index] ?? { x: 0, y: 0, width: 0, height: 0 }}
          index={index}
          selected={selectedRoom === room.info.roomId || (selectedRoom === undefined && index === 0)}
          admitted={selectedForPlayback.has(room.info.roomId)}
          main={preferences.layout === 'spotlight' && index === 0}
          listening={current?.listening ?? false}
          playing={current?.playing ?? false}
          playingCount={playingCount}
          limit={playback.limit}
          onSelect={selectRoom}
          onFocus={onFocus}
          onPromote={promoteRoom}
        />
      })}
      {preferences.liveOnly && visibleRooms.length === 0 && <div className="wall-empty">当前没有正在开播的已打开房间</div>}
    </div>
  </section>
}
