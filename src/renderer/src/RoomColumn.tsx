import type { ConnState, RevenueSource } from '@shared/types'
import { ArrowDown, ExternalLink, Eye, Gift, GripVertical, Hash, MessageSquareDashed, RefreshCw, X, Zap } from 'lucide-react'
import { type KeyboardEvent, type PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChatItem } from './ChatItem'
import { DanmakuInput } from './DanmakuInput'
import { RevenueDialog } from './RevenueDialog'
import { SuperChatBoard } from './SuperChatBoard'
import type { RoomView } from './useRooms'

const CONN_TEXT: Record<ConnState, string> = {
  connecting: '连接中',
  connected: '已连接',
  reconnecting: '重连中',
  closed: '已断开',
}

/** Pixels from the bottom within which the list keeps following new messages. */
const STICK_THRESHOLD = 48

const MIN_WIDTH = 340
const MAX_WIDTH = 1400
const WIDTHS_KEY = 'columnWidths'

/** Per-room fixed widths chosen by dragging; absent means the column shares the row automatically. */
function loadWidth(roomId: number): number | undefined {
  try {
    const width = Number(JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? '{}')[roomId])
    return width >= MIN_WIDTH && width <= MAX_WIDTH ? width : undefined
  } catch {
    return undefined
  }
}

function saveWidth(roomId: number, width: number | undefined): void {
  try {
    const all = JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? '{}') as Record<string, number>
    if (width === undefined) delete all[roomId]
    else all[roomId] = Math.round(width)
    localStorage.setItem(WIDTHS_KEY, JSON.stringify(all))
  } catch {
    // Remembering widths is a convenience only.
  }
}

const clampWidth = (width: number): number => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width))

const compactCount = (value: number): string =>
  value >= 1e8 ? `${(value / 1e8).toFixed(1)}亿` : value >= 1e4 ? `${(value / 1e4).toFixed(1)}万` : value.toLocaleString('zh-CN')

interface Props {
  room: RoomView
  /** Logged-in uid (0 when anonymous); own danmaku are highlighted. */
  selfUid: number
  onClose: () => void
  /** Force a fresh connection (and re-read room info). */
  onRefresh: () => Promise<void>
  dragging: boolean
  canReorder: boolean
  onReorderStart: (event: ReactPointerEvent<HTMLElement>) => void
  onReorderKey: (event: KeyboardEvent<HTMLElement>) => void
}

export function RoomColumn({ room, selfUid, onClose, onRefresh, dragging: reordering, canReorder, onReorderStart, onReorderKey }: Props) {
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string>()
  const refresh = async (): Promise<void> => {
    if (refreshing) return
    setRefreshing(true)
    setRefreshError(undefined)
    const started = Date.now()
    try {
      await onRefresh()
    } catch (err) {
      setRefreshError(`刷新失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      // Keep the spinner visible briefly so the click registers even when the reconnect is instant.
      setTimeout(() => setRefreshing(false), Math.max(0, 600 - (Date.now() - started)))
    }
  }
  const { info, status, events } = room
  const listRef = useRef<HTMLUListElement>(null)
  const [stuck, setStuck] = useState(true)
  const [unseen, setUnseen] = useState(0)
  const [hideFreeGifts, setHideFreeGifts] = useState(true)
  const [revenueSource, setRevenueSource] = useState<RevenueSource>()
  const [faceFailed, setFaceFailed] = useState(false)
  const seenLength = useRef(0)
  const slotRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(() => loadWidth(info.roomId))
  const [dragging, setDragging] = useState(false)
  useEffect(() => setRevenueSource(undefined), [selfUid])

  const applyWidth = (next: number | undefined): void => {
    setWidth(next)
    saveWidth(info.roomId, next)
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const slot = slotRef.current
    if (!slot || event.button !== 0) return
    event.preventDefault()
    const handle = event.currentTarget
    const startX = event.clientX
    const startWidth = slot.getBoundingClientRect().width
    const rooms = slot.parentElement
    handle.setPointerCapture(event.pointerId)
    setDragging(true)
    rooms?.classList.add('resizing')
    let latest = startWidth
    const move = (e: PointerEvent): void => {
      latest = clampWidth(startWidth + e.clientX - startX)
      setWidth(latest)
    }
    const end = (): void => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
      rooms?.classList.remove('resizing')
      setDragging(false)
      saveWidth(info.roomId, latest)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
  }

  const resizeByKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const current = width ?? slotRef.current?.getBoundingClientRect().width ?? MIN_WIDTH
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      applyWidth(clampWidth(current + (event.key === 'ArrowRight' ? 40 : -40)))
    } else if (event.key === 'Home') {
      event.preventDefault()
      applyWidth(undefined)
    }
  }

  const visible = hideFreeGifts ? events.filter((e) => e.kind !== 'gift' || e.coinType === 'gold') : events

  useLayoutEffect(() => {
    const el = listRef.current
    if (el && stuck) el.scrollTop = el.scrollHeight
  }, [visible.length, stuck])

  // Count messages that arrive while the user is reading history.
  useEffect(() => {
    if (stuck) setUnseen(0)
    else if (visible.length > seenLength.current) setUnseen((n) => n + visible.length - seenLength.current)
    seenLength.current = visible.length
  }, [visible.length, stuck])

  const stuckRef = useRef(true)
  useEffect(() => { stuckRef.current = stuck }, [stuck])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    const onScroll = (): void => setStuck(el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD)
    // The list shrinks when the SC board or its history opens; stay on the latest message if we were there.
    const observer = new ResizeObserver(() => { if (stuckRef.current) el.scrollTop = el.scrollHeight })
    el.addEventListener('scroll', onScroll, { passive: true })
    observer.observe(el)
    return () => {
      el.removeEventListener('scroll', onScroll)
      observer.disconnect()
    }
  }, [])

  const live = status.liveStatus === 1
  const title = info.anchorName || `直播间 ${info.roomId}`
  const roomUrl = `https://live.bilibili.com/${info.shortId || info.roomId}`

  return (
    // The slot owns the width so the resize handle can live in the gap next to the column, clear of its scrollbars.
    <div ref={slotRef} className={`room-slot ${reordering ? 'is-dragging' : ''}`} data-room-id={info.roomId}
      style={width ? { flex: `0 0 ${width}px`, width } : undefined}>
    <section className={`room-column ${live ? 'is-live' : ''}`}>
      <header className="room-header">
        <div className="room-identity">
          {canReorder && (
            <button type="button" className="icon-btn drag-grip" aria-label="拖动调整直播间顺序"
              title="拖动调整顺序（也可聚焦后按 ← / →）" onPointerDown={onReorderStart} onKeyDown={onReorderKey}>
              <GripVertical size={16} />
            </button>
          )}
          <a className="room-avatar" href={roomUrl} target="_blank" rel="noreferrer" title="在浏览器中打开直播间">
            {info.anchorFace && !faceFailed
              ? <img src={info.anchorFace} alt="" draggable={false} onError={() => setFaceFailed(true)} />
              : <span className="room-avatar-fallback">{title.slice(0, 1)}</span>}
            {live && <span className="live-badge">直播中</span>}
          </a>
          <div className="room-heading">
            <a className="room-name" href={roomUrl} target="_blank" rel="noreferrer" title={title}>{title}</a>
            <div className="room-sub" title={info.title}>{info.title || (live ? '直播中' : '未开播')}</div>
          </div>
          <div className="room-actions">
            <button type="button" className="icon-btn" onClick={() => void refresh()} disabled={refreshing}
              title="强制刷新：重新获取凭证并重连弹幕" aria-label="刷新直播间连接">
              <RefreshCw size={16} className={refreshing ? 'spin' : undefined} />
            </button>
            <a className="icon-btn" href={roomUrl} target="_blank" rel="noreferrer" title="在浏览器中打开" aria-label="在浏览器中打开">
              <ExternalLink size={16} />
            </a>
            <button type="button" className="icon-btn danger" onClick={onClose} title="关闭直播间" aria-label="关闭直播间">
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="room-meta">
          <span className={`chip conn conn-${status.state}`}><span className="dot" />{CONN_TEXT[status.state]}</span>
          <span className="chip" title="房间号"><Hash size={12} aria-hidden />{info.shortId || info.roomId}</span>
          {status.watched !== undefined && (
            <span className="chip" title={`${status.watched.toLocaleString('zh-CN')} 人看过`}><Eye size={12} aria-hidden />{compactCount(status.watched)}</span>
          )}
          <button type="button" className="chip chip-toggle" aria-pressed={!hideFreeGifts} onClick={() => setHideFreeGifts((v) => !v)}
            title={hideFreeGifts ? '显示免费礼物' : '隐藏免费礼物'}>
            <Gift size={12} aria-hidden />{hideFreeGifts ? '免费礼物已隐藏' : '显示免费礼物'}
          </button>
        </div>
        {(refreshError ?? status.message) && <div className="room-warn" role="status">{refreshError ?? status.message}</div>}
      </header>

      <SuperChatBoard superChats={room.superChats} />

      <ul className="event-list" ref={listRef}>
        {visible.length === 0 && (
          <li className="ev-empty">
            <MessageSquareDashed size={28} aria-hidden />
            <span>等待弹幕中<span className="dots" /></span>
          </li>
        )}
        {visible.map((event) => <ChatItem key={event.id} event={event} selfUid={selfUid} />)}
      </ul>

      {!stuck && (
        <button
          type="button"
          className="jump-latest"
          onClick={() => {
            const el = listRef.current
            if (el) el.scrollTop = el.scrollHeight
            setStuck(true)
          }}
        >
          <ArrowDown size={14} aria-hidden />
          {unseen > 0 ? `${unseen > 99 ? '99+' : unseen} 条新消息` : '回到最新'}
        </button>
      )}

      <footer className="composer">
        <DanmakuInput roomId={info.roomId} loggedIn={selfUid !== 0} />
        <div className="revenue-actions">
          <button type="button" className="action-gift" disabled={!selfUid} title={!selfUid ? '登录后可赠送礼物' : undefined} onClick={() => setRevenueSource('gold')}>
            <Gift size={14} aria-hidden />赠送礼物
          </button>
          <button type="button" className="action-sc" disabled={!selfUid} title={!selfUid ? '登录后可发送 SC' : undefined} onClick={() => setRevenueSource('superchat')}>
            <Zap size={14} aria-hidden />发送 SC
          </button>
        </div>
      </footer>
      {revenueSource && selfUid !== 0 && <RevenueDialog key={selfUid} room={info} uid={selfUid} initialSource={revenueSource} onClose={() => setRevenueSource(undefined)} />}
    </section>
    <div className={`col-resizer ${dragging ? 'dragging' : ''}`} role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label="调整直播间栏宽度" title="拖动调整宽度，双击恢复自动宽度"
      aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH} aria-valuenow={width ? Math.round(width) : undefined}
      onPointerDown={startResize} onDoubleClick={() => applyWidth(undefined)} onKeyDown={resizeByKey} />
    </div>
  )
}
