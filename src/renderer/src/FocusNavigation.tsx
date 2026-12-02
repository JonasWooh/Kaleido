import type { DisplayPreferences } from '@shared/community'
import type { LiveRoomSnapshot } from '@shared/live'
import { isGiftTimelineEvent } from '@shared/giftDisplay'
import { parseRoomInput } from '@shared/roomInput'
import type { RoomInfo } from '@shared/types'
import { ArrowDown, ArrowUpRight, Search, Star, X } from '@icons'
import { type CSSProperties, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { LiveDirectory } from './LiveDirectory'
import { MessageRows } from './MessageRows'
import { MessageActions } from './MessageActions'
import { ThumbnailImage } from './ThumbnailImage'
import { compactCount } from './compactCount'
import { bubbleTextColor, displayFilter } from './displayPreferences'
import { type RoomView, markRoomSeen, unseenMessages, useRoomProjection, useRoomSnapshot } from './useRooms'
import { errorMessage } from './toasts'

const EMPTY: never[] = []
const FRESH = new Set<string>()
/** How often the rows' "new since you last looked" counts are read. */
const UNSEEN_READ_MS = 1000

const roomName = (room: RoomView): string => room.info.anchorName || `直播间 ${room.info.roomId}`
const liveStatusOf = (room: RoomView) => room.status.liveStatus ?? room.info.liveStatus

/** A single cache subscription, with no second player or message-sending controls. */
function RoomPreview({ room, selfUid, preferences, onUserCard }: {
  room: RoomView; selfUid: number; preferences: DisplayPreferences; onUserCard: (roomId: number, uid: number) => void
}) {
  const snapshot = useRoomSnapshot(room.info.roomId, room)
  const filter = useMemo(() => displayFilter(preferences), [preferences.blockedKeywords, preferences.blockedUsers])
  const { giftDisplayMode, giftInlineMinGold } = preferences
  const events = useMemo(() => snapshot.events.slice(-100).filter(event => filter.event(event) &&
    isGiftTimelineEvent(event, selfUid, { giftDisplayMode, giftInlineMinGold })), [snapshot.events, filter, selfUid, giftDisplayMode, giftInlineMinGold])
  const list = useRef<HTMLUListElement>(null)
  const shown = useRef(events)
  shown.current = events
  const findEvent = useCallback((id: string) => shown.current.find(item => item.id === id), [])
  const follow = useRef(true)
  const [reading, setReading] = useState(false)
  useLayoutEffect(() => {
    if (follow.current && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [events])
  const style = preferences.selfBubbleColor ? {
    '--self-bubble-bg': preferences.selfBubbleColor, '--self-bubble-fg': bubbleTextColor(preferences.selfBubbleColor),
  } as CSSProperties : undefined
  return <section className="focus-chat-preview" aria-label={`${roomName(snapshot)} 弹幕预览`} data-custom-self-bubble={preferences.selfBubbleColor ? '' : undefined} style={style}>
    <p className="focus-preview-caption"><span>{roomName(snapshot)} 的弹幕</span><span>{snapshot.status.state === 'connected' ? '实时' : snapshot.status.message || '等待连接'} · 最近 100 条</span></p>
    <ul className="event-list" ref={list} onScroll={e => {
      const el = e.currentTarget
      follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
      setReading(!follow.current)
    }} onClick={e => {
      const user = (e.target as HTMLElement).closest<HTMLElement>('[data-user-uid]')
      if (user) onUserCard(snapshot.info.roomId, Number(user.dataset.userUid))
    }}>
      <MessageRows older={EMPTY} live={events} fresh={FRESH} selfUid={selfUid} preferences={preferences}/>
    </ul>
    {/* Read-only: a row can be copied, not repeated. */}
    <MessageActions list={list} find={findEvent} selfUid={selfUid}/>
    {reading && <button type="button" className="focus-preview-latest" onClick={() => {
      follow.current = true; setReading(false)
      if (list.current) list.current.scrollTop = list.current.scrollHeight
    }}><ArrowDown size={13}/>回到最新</button>}
  </section>
}

/** One open room. The room in focus is listed for orientation only: its chat is already on the right. */
function RoomRow({ room, face, current, selected, unseen, onSelect, onFocus }: {
  room: RoomView; face?: string; current: boolean; selected: boolean; unseen: number
  onSelect: (roomId: number) => void; onFocus: (roomId: number) => void
}) {
  const roomId = room.info.roomId, name = roomName(room), liveStatus = liveStatusOf(room)
  const watched = useRoomProjection(roomId, room, snapshot => snapshot.status.watched)
  const body = <>
    <span className="following-avatar">{face ? <ThumbnailImage src={face} pixels={96} alt="" loading="lazy"/> : name.slice(0, 1)}<i aria-hidden/></span>
    <span className="focus-room-copy"><strong>{name}</strong>
      <small>{liveStatus === 1
        ? <><span>{room.info.title}</span>{watched !== undefined && <span title={`${watched.toLocaleString('zh-CN')} 人看过`}> · {compactCount(watched)} 人看过</span>}</>
        : <span>{liveStatus === 2 ? '轮播中' : '未开播'}</span>}</small></span>
  </>
  return <li className="focus-room" data-live-status={liveStatus} data-current={current || undefined} data-selected={selected || undefined}>
    {current ? <div className="focus-room-main" title={room.info.title}>{body}</div>
      : <button type="button" className="focus-room-main" data-preview-room={roomId} aria-pressed={selected} title={`${room.info.title}\n单击预览弹幕，双击切换聚焦`}
          onClick={() => onSelect(roomId)} onDoubleClick={() => onFocus(roomId)}
          // Enter on the row already being previewed goes on to switch; on any other row it is the click that previews.
          onKeyDown={e => { if (e.key === 'Enter' && selected) { e.preventDefault(); onFocus(roomId) } }}>{body}</button>}
    <span className="focus-room-end">{current ? <span className="focus-room-tag">聚焦中</span> : <>
      {unseen > 0 && <span className="focus-room-unseen" title="上次查看以来的新消息" aria-label={`${unseen > 999 ? '超过 999' : unseen} 条新消息`}>{unseen > 999 ? '999+' : `+${unseen}`}</span>}
      <button type="button" className="focus-room-go" aria-label={`切换聚焦到 ${name}`} onClick={() => onFocus(roomId)}>聚焦</button>
    </>}</span>
  </li>
}

export function FocusNavigation({ rooms, focused, uid, preferences, liveRooms, inputRef, leaving, onJoin, onFocus, onClose, onLogin, onUserCard }: {
  rooms: RoomView[]; focused: number; uid: number; preferences: DisplayPreferences; liveRooms: Record<number, LiveRoomSnapshot>
  /** Closed, and sliding out before it unmounts. */
  leaving?: boolean
  inputRef: RefObject<HTMLInputElement | null>; onJoin: (input: string) => Promise<RoomInfo>
  onFocus: (roomId: number) => void; onClose: () => void; onLogin: () => void; onUserCard: (roomId: number, uid: number) => void
}) {
  const [tab, setTab] = useState<'opened' | 'directory'>('opened')
  const current = rooms.find(r => r.info.roomId === focused)
  const others = rooms.filter(r => r.info.roomId !== focused)
  const [selected, setSelected] = useState(others[0]?.info.roomId)
  const [input, setInput] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const preview = others.find(r => r.info.roomId === selected) ?? others[0]
  const previewId = preview?.info.roomId
  const contexts = rooms.map(r => ({ roomId: r.info.roomId, name: r.info.anchorName, title: r.info.title, liveStatus: liveStatusOf(r) }))

  // The one input both narrows the list below and opens a room that is not in it yet.
  const query = input.trim().toLowerCase()
  const typedRoom = useMemo(() => { try { return parseRoomInput(input) } catch { return undefined } }, [input])
  const matches = (room: RoomView): boolean => !query
    || (typedRoom !== undefined && (room.info.roomId === typedRoom || room.info.shortId === typedRoom))
    || `${roomName(room)} ${room.info.title} ${room.info.roomId}`.toLowerCase().includes(query)
  const shown = (current ? [current, ...others] : others).filter(matches)
  const choices = others.filter(matches)

  // A room stops counting as seen when its preview is put away.
  const watching = tab === 'opened' ? previewId : undefined
  useEffect(() => watching === undefined ? undefined : () => markRoomSeen(watching), [watching])
  const otherIds = others.map(r => r.info.roomId).join()
  const [unseen, setUnseen] = useState('')
  useEffect(() => {
    const read = (): void => setUnseen(otherIds && otherIds.split(',').map(id => unseenMessages(Number(id))).join())
    read()
    const timer = setInterval(read, UNSEEN_READ_MS)
    return () => clearInterval(timer)
  }, [otherIds, watching])
  const unseenCounts = unseen.split(',')
  const unseenOf = (roomId: number): number => roomId === watching ? 0 : Number(unseenCounts[others.findIndex(r => r.info.roomId === roomId)]) || 0

  const visit = async (value: string, stay = false): Promise<void> => {
    setBusy(true); setError('')
    try {
      // An open room comes straight back: no second connection.
      const info = await onJoin(value)
      if (info.roomId !== focused) setSelected(info.roomId)
      if (!stay) setTab('opened')
      setInput('')
    } catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  const submit = (): void => {
    if (busy) return
    if (!query) { if (tab === 'opened' && previewId !== undefined) onFocus(previewId); return }
    // A name rather than a number: the first open room it matches.
    if (typedRoom === undefined && choices.length) { setSelected(choices[0].info.roomId); setTab('opened'); setInput(''); setError(''); return }
    void visit(input)
  }
  const step = (by: 1 | -1): void => {
    if (tab !== 'opened' || !choices.length) return
    const at = choices.findIndex(r => r.info.roomId === previewId)
    setSelected(choices[at < 0 ? (by > 0 ? 0 : choices.length - 1) : (at + by + choices.length) % choices.length].info.roomId)
  }

  return <aside id="focus-navigation" className="focus-navigation" aria-label="聚焦模式直播导航" data-leaving={leaving || undefined} inert={leaving}>
    <header className="focus-navigation-header">
      <form className="focus-navigation-join" onSubmit={e => { e.preventDefault(); submit() }}>
        <Search size={15}/><input ref={inputRef} autoFocus aria-label="筛选已打开的直播间，或输入房间号、链接打开" placeholder="房间号、链接，或筛选主播名" value={input} maxLength={2048}
          onChange={e => { setInput(e.target.value); setError('') }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            // Handled here: a form whose button is disabled, as it is while this is empty, does not submit on Enter.
            if (e.key === 'Enter') { e.preventDefault(); submit() }
            else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1) }
          }}/>
        <button type="submit" disabled={busy || !query}>{busy ? '连接中…' : '打开'}</button>
      </form>
      <button type="button" className="icon-btn" aria-label="收起直播导航" title="收起（Esc）" onClick={onClose}><X size={17}/></button>
    </header>
    {error && <p className="community-error" role="alert">{error}</p>}
    <div className="focus-navigation-tabs"><button type="button" aria-pressed={tab === 'opened'} onClick={() => setTab('opened')}>已打开 <small>{rooms.length}</small></button><button type="button" aria-pressed={tab === 'directory'} onClick={() => setTab('directory')}>直播列表</button></div>
    {tab === 'directory'
      // Opening a room from here stays here, so several can be opened in a row; a room already open goes to its preview.
      ? <div className="focus-navigation-directory"><LiveDirectory uid={uid} rooms={contexts} liveRooms={liveRooms} preview onAddRoom={id => visit(String(id), !rooms.some(r => r.info.roomId === id))} onLogin={onLogin}/></div>
      : <>
        <ul className="focus-navigation-rooms" aria-label="已打开的直播间">
          {shown.map(r => <RoomRow key={r.info.roomId} room={r} face={r.info.anchorFace || liveRooms[r.info.roomId]?.anchorFace} current={r.info.roomId === focused}
            selected={r.info.roomId === previewId} unseen={unseenOf(r.info.roomId)} onSelect={setSelected} onFocus={onFocus}/>)}
          {!shown.length && <li className="focus-room-none">{typedRoom !== undefined ? `直播间 ${typedRoom} 还没有打开，按 Enter 打开` : '没有匹配的已打开直播间'}</li>}
        </ul>
        {preview
          ? <RoomPreview key={preview.info.roomId} room={preview} selfUid={uid} preferences={preferences} onUserCard={onUserCard}/>
          : <div className="focus-preview-empty"><Star size={24} aria-hidden/><h3>再打开一个直播间</h3><p>打开后可以在这里看它的弹幕，主画面不会切换。</p>
            <button type="button" onClick={() => setTab('directory')}>直播列表</button></div>}
        {preview && <footer className="focus-navigation-action">
          <button type="button" className="primary" onClick={() => onFocus(preview.info.roomId)}><ArrowUpRight size={15} aria-hidden/><span>切换聚焦到 {roomName(preview)}</span></button>
          {!query && <kbd title="输入框为空时按 Enter 切换">Enter</kbd>}
        </footer>}
      </>}
  </aside>
}
