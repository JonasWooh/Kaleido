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
import { avatarInitial, ThumbnailImage } from './ThumbnailImage'
import { compactCount } from './compactCount'
import { bubbleTextColor, displayFilter, giftsHidden } from './displayPreferences'
import { type RoomView, markRoomSeen, unseenMessages, useRoomAudience, useRoomSnapshot } from './useRooms'
import { errorMessage } from './toasts'
import { deletedSuperChatIds } from './superChats'
import { openRoomMenu } from './roomMenu'
import { useFollowEnd } from './useFollowEnd'
import { useSwapIn } from './useSwapIn'
import { Segmented } from './Segmented'

const EMPTY: never[] = []
const FRESH = new Set<string>()
/** How often the rows' "new since you last looked" counts are read. */
const UNSEEN_READ_MS = 1000

const roomName = (room: RoomView): string => room.info.anchorName || `直播间 ${room.info.roomId}`
const liveStatusOf = (room: RoomView) => room.status.liveStatus ?? room.info.liveStatus

/** A single cache subscription, with no second player or message-sending controls. */
function RoomPreview({ room, face, selfUid, preferences, onUserCard, onFocus }: {
  room: RoomView; face?: string; selfUid: number; preferences: DisplayPreferences; onUserCard: (roomId: number, uid: number) => void
  onFocus: (roomId: number) => void
}) {
  const snapshot = useRoomSnapshot(room.info.roomId, room)
  const filter = useMemo(() => displayFilter(preferences), [preferences.blockedKeywords, preferences.blockedUsers])
  const { giftDisplayMode, giftInlineMinGold } = preferences, hideOthers = giftsHidden(preferences, room.info.roomId)
  const events = useMemo(() => snapshot.events.slice(-100).filter(event => filter.event(event) &&
    isGiftTimelineEvent(event, selfUid, { giftDisplayMode, giftInlineMinGold, hideOthers })), [snapshot.events, filter, selfUid, giftDisplayMode, giftInlineMinGold, hideOthers])
  // Whether the preview stays on its newest row is decided as in the room's own column: by what the user does.
  const { listRef: list, reading, followLatest } = useFollowEnd<HTMLUListElement>(events)
  const shown = useRef(events)
  shown.current = events
  const findEvent = useCallback((id: string) => shown.current.find(item => item.id === id), [])
  // SCs removed by the room's admins are marked here as in the room's own column.
  const deleted = useMemo(() => deletedSuperChatIds(snapshot.superChats), [snapshot.superChats])
  const style = preferences.selfBubbleColor ? {
    '--self-bubble-bg': preferences.selfBubbleColor, '--self-bubble-fg': bubbleTextColor(preferences.selfBubbleColor),
  } as CSSProperties : undefined
  return <section className="focus-chat-preview" aria-label={`${roomName(snapshot)} 弹幕预览`} data-empty={events.length ? undefined : ''} data-custom-self-bubble={preferences.selfBubbleColor ? '' : undefined} style={style}>
    {/* The card's head says whose chat this is, and carries the one thing the panel is for: taking that room into focus. */}
    <header className="focus-preview-caption">
      <span className="focus-preview-face" aria-hidden>{face ? <ThumbnailImage src={face} pixels={64} alt="" loading="lazy"/> : avatarInitial(roomName(snapshot))}</span>
      <span className="focus-preview-title"><strong>{roomName(snapshot)}</strong>
        <small data-live={snapshot.status.state === 'connected' || undefined} title="这里显示最近 100 条">{snapshot.status.state === 'connected' ? '实时弹幕' : snapshot.status.message || '等待连接'}</small></span>
      <span className="focus-navigation-action"><button type="button" className="primary" aria-label={`切换聚焦到 ${roomName(snapshot)}`} onClick={() => onFocus(snapshot.info.roomId)}>
        <ArrowUpRight size={14} aria-hidden/>切换聚焦</button></span>
    </header>
    <ul className="event-list" ref={list} onClick={e => {
      const user = (e.target as HTMLElement).closest<HTMLElement>('[data-user-uid]')
      if (user) onUserCard(snapshot.info.roomId, Number(user.dataset.userUid))
    }}>
      <MessageRows older={EMPTY} live={events} fresh={FRESH} selfUid={selfUid} preferences={preferences} deleted={deleted}/>
    </ul>
    {/* Read-only: a row can be copied, not repeated. */}
    <MessageActions list={list} find={findEvent} selfUid={selfUid}/>
    {reading && <button type="button" className="focus-preview-latest" onClick={click => {
      // The button goes away, which would drop the focus to the page: the panel takes it back, where its keys work
      // (as after a press anywhere else in it).
      const button = click.currentTarget, hadFocus = button.ownerDocument.activeElement === button
      followLatest()
      if (hadFocus) button.closest<HTMLElement>('.focus-navigation')?.focus({ preventScroll: true })
    }}><ArrowDown size={14}/>回到最新</button>}
  </section>
}

/** One open room. The room in focus is listed for orientation only: its chat is already on the right. */
function RoomRow({ room, face, current, selected, unseen, onSelect, onFocus }: {
  room: RoomView; face?: string; current: boolean; selected: boolean; unseen: number
  onSelect: (roomId: number) => void; onFocus: (roomId: number) => void
}) {
  const roomId = room.info.roomId, name = roomName(room), liveStatus = liveStatusOf(room)
  const audience = useRoomAudience(roomId)
  const body = <>
    <span className="following-avatar">{face ? <ThumbnailImage src={face} pixels={96} alt="" loading="lazy"/> : avatarInitial(name)}<i aria-hidden/></span>
    <span className="focus-room-copy"><strong>{name}</strong>
      <small>{liveStatus === 1
        ? <><span>{room.info.title}</span>{audience !== undefined && <span title={`房间观众 ${audience.toLocaleString('zh-CN')}`}> · 观众 {compactCount(audience)}</span>}</>
        : <span>{liveStatus === 2 ? '轮播中' : '未开播'}</span>}</small></span>
  </>
  return <li className="focus-room" data-live-status={liveStatus} data-current={current || undefined} data-selected={selected || undefined}
    onContextMenu={event => openRoomMenu(roomId, event)}>
    {current ? <div className="focus-room-main" title={room.info.title}>{body}</div>
      : <button type="button" className="focus-room-main" data-preview-room={roomId} aria-pressed={selected} title={`${room.info.title}\n单击预览弹幕，双击切换聚焦`}
          onClick={() => onSelect(roomId)} onDoubleClick={() => onFocus(roomId)}
          // Enter on the row already being previewed goes on to switch; on any other row it is the click that previews.
          onKeyDown={e => { if (e.key === 'Enter' && selected) { e.preventDefault(); onFocus(roomId) } }}>{body}</button>}
    <span className="focus-room-end">{current ? <span className="focus-room-tag">聚焦中</span> : <>
      {unseen > 0 && <span className="focus-room-unseen" title="上次查看以来的新消息" aria-label={`${unseen > 999 ? '超过 999' : unseen} 条新消息`}>{unseen > 999 ? '999+' : `+${unseen}`}</span>}
      <button type="button" className="icon-btn focus-room-go" aria-label={`切换聚焦到 ${name}`} title="切换聚焦" onClick={() => onFocus(roomId)}><ArrowUpRight size={16} aria-hidden/></button>
    </>}</span>
  </li>
}

export function FocusNavigation({ rooms, focused, uid, preferences, liveRooms, inputRef, wantsInput, instant, leaving, onJoin, onFocus, onClose, onLogin, onUserCard }: {
  rooms: RoomView[]; focused: number; uid: number; preferences: DisplayPreferences; liveRooms: Record<number, LiveRoomSnapshot>
  /** Closed, and sliding out before it unmounts. */
  leaving?: boolean
  inputRef: RefObject<HTMLInputElement | null>
  /** Keyboard activation skips the slide. Only Ctrl+L asks to type in the input. */
  instant?: boolean; wantsInput?: boolean
  onJoin: (input: string) => Promise<RoomInfo>
  onFocus: (roomId: number) => void; onClose: (instant: boolean) => void; onLogin: () => void; onUserCard: (roomId: number, uid: number) => void
}) {
  const [tab, setTab] = useState<'opened' | 'directory'>('opened')
  // The panel carries its contents on entry. Only a subsequent tab change fades in a page of its own.
  const opened = useRef<HTMLUListElement>(null), directory = useRef<HTMLDivElement>(null)
  useSwapIn(tab === 'opened' ? opened : directory, tab, 0)
  const current = rooms.find(r => r.info.roomId === focused)
  const others = rooms.filter(r => r.info.roomId !== focused)
  const [selected, setSelected] = useState(others[0]?.info.roomId)
  const [input, setInput] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const preview = others.find(r => r.info.roomId === selected) ?? others[0]
  const previewId = preview?.info.roomId
  // The same list while nothing in it changes, so the 直播列表 page does not sort and draw every card again whenever
  // this panel renders.
  const contextKey = JSON.stringify(rooms.map(r => [r.info.roomId, r.info.anchorName, r.info.title, r.info.titleUnavailable ?? false, liveStatusOf(r) ?? null]))
  const contexts = useMemo(() => rooms.map(r => ({ roomId: r.info.roomId, name: r.info.anchorName, title: r.info.title, titleUnavailable: r.info.titleUnavailable, liveStatus: liveStatusOf(r) })),
    [contextKey])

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
  // Only the 已打开 page shows the counts: on the 直播列表 page a busy room re-rendered the whole list every second.
  useEffect(() => {
    if (tab !== 'opened') return
    const read = (): void => setUnseen(otherIds && otherIds.split(',').map(id => unseenMessages(Number(id))).join())
    read()
    const timer = setInterval(read, UNSEEN_READ_MS)
    return () => clearInterval(timer)
  }, [otherIds, watching, tab])
  const unseenCounts = unseen.split(',')
  const unseenOf = (roomId: number): number => roomId === watching ? 0 : Number(unseenCounts[others.findIndex(r => r.info.roomId === roomId)]) || 0

  const visit = async (value: string): Promise<void> => {
    setBusy(true); setError('')
    try {
      // An open room comes straight back: no second connection.
      const info = await onJoin(value)
      if (info.roomId !== focused) setSelected(info.roomId)
      setTab('opened')
      setInput('')
    } catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  // From the live list: several rooms can be opening at once, so nothing of the panel waits on one of them. The card
  // shows its own progress, and a failure goes back to the list, which names the room. An open room goes to its preview;
  // a new one leaves the list showing, so the next can be opened right away.
  const openFromDirectory = async (roomId: number): Promise<void> => {
    const opened = rooms.some(r => r.info.roomId === roomId)
    const info = await onJoin(String(roomId))
    if (info.roomId !== focused) setSelected(info.roomId)
    if (opened) { setTab('opened'); setInput(''); setError('') }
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

  // Opening the panel puts the keyboard on the panel, not in the input: the arrow keys, Enter and Esc work at once and
  // nothing is drawn as if the user had gone to type. Ctrl+L, which is pressed in order to type, does go to the input.
  const panel = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (leaving) return
    if (wantsInput) { inputRef.current?.focus(); inputRef.current?.select() }
    else if (!panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true })
  }, [leaving, wantsInput, inputRef])

  return <aside id="focus-navigation" ref={panel} tabIndex={-1} className="focus-navigation" aria-label="聚焦模式直播导航" data-instant={instant || undefined} data-leaving={leaving || undefined} inert={leaving}
    onKeyDown={e => {
      // Only with the keyboard on the panel itself: a row, a button or an input inside it keeps its own keys.
      if (e.target !== e.currentTarget || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'Enter') { e.preventDefault(); submit() }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1) }
      // Starting to type is asking for the input: the character lands in it. `Process` is an input method's first key.
      else if ((e.key.length === 1 && e.key !== ' ') || e.key === 'Process') inputRef.current?.focus()
    }}>
    <header className="focus-navigation-header">
      <Segmented className="focus-navigation-tabs" label="直播导航页面" value={tab} onChange={setTab}
        options={[{ value: 'opened', label: <>已打开 <small>{rooms.length}</small></> }, { value: 'directory', label: '直播列表' }]}/>
      <button type="button" className="icon-btn" aria-label="收起直播导航" title="收起（Esc）" onClick={e => onClose(e.detail === 0)}><X size={16}/></button>
    </header>
    <form className="focus-navigation-join" onSubmit={e => { e.preventDefault(); submit() }}>
        <Search size={16}/><input ref={inputRef} aria-label="筛选已打开的直播间，或输入房间号、链接打开" placeholder="房间号、链接，或筛选主播名" value={input} maxLength={2048}
          onChange={e => { setInput(e.target.value); setError('') }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            // Handled here: a form whose button is disabled, as it is while this is empty, does not submit on Enter.
            if (e.key === 'Enter') { e.preventDefault(); submit() }
            else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1) }
          }}/>
        {/* Only once there is something to open or find. */}
        {query && <button type="submit" disabled={busy}>{busy ? '连接中…' : <>打开<kbd>Enter</kbd></>}</button>}
    </form>
    {error && <p className="community-error" role="alert">{error}</p>}
    {tab === 'directory'
      // Opening a room from here stays here, so several can be opened in a row; a room already open goes to its preview.
      ? <div ref={directory} className="focus-navigation-directory"><LiveDirectory uid={uid} rooms={contexts} liveRooms={liveRooms} preview onAddRoom={openFromDirectory} onLogin={onLogin}/></div>
      : <>
        <ul ref={opened} className="focus-navigation-rooms" aria-label="已打开的直播间">
          {shown.map(r => <RoomRow key={r.info.roomId} room={r} face={r.info.anchorFace || liveRooms[r.info.roomId]?.anchorFace} current={r.info.roomId === focused}
            selected={r.info.roomId === previewId} unseen={unseenOf(r.info.roomId)} onSelect={setSelected} onFocus={onFocus}/>)}
          {!shown.length && <li className="focus-room-none">{typedRoom !== undefined ? `直播间 ${typedRoom} 未打开，按 Enter 打开` : '没有匹配的已打开直播间'}</li>}
        </ul>
        {preview
          ? <RoomPreview key={preview.info.roomId} room={preview} face={preview.info.anchorFace || liveRooms[preview.info.roomId]?.anchorFace} selfUid={uid} preferences={preferences} onUserCard={onUserCard} onFocus={onFocus}/>
          : <div className="focus-preview-empty"><Star size={24} aria-hidden/><h3>再打开一个直播间</h3><p>打开后可在此预览弹幕，不切换主画面。</p>
            <button type="button" onClick={() => setTab('directory')}>直播列表</button></div>}
        {preview && <footer className="focus-navigation-hint" aria-hidden>
          <span><kbd>↑</kbd><kbd>↓</kbd>选择</span>{!query && <span><kbd>Enter</kbd>切换聚焦</span>}<span><kbd>Esc</kbd>收起</span>
        </footer>}
      </>}
  </aside>
}
