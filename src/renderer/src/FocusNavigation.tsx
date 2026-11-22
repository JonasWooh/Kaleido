import type { DisplayPreferences } from '@shared/community'
import type { LiveRoomSnapshot } from '@shared/live'
import type { RoomInfo } from '@shared/types'
import { ArrowDown, ArrowUpRight, Radio, Search, X } from '@icons'
import { type CSSProperties, type RefObject, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { LiveDirectory } from './LiveDirectory'
import { MessageRows } from './MessageRows'
import { bubbleTextColor, displayFilter } from './displayPreferences'
import { type RoomView, useRoomSnapshot } from './useRooms'
import { errorMessage } from './toasts'

const EMPTY: never[] = []
const FRESH = new Set<string>()

/** A single cache subscription, with no second player or message-sending controls. */
function RoomPreview({ room, selfUid, preferences, onUserCard }: {
  room: RoomView; selfUid: number; preferences: DisplayPreferences; onUserCard: (roomId: number, uid: number) => void
}) {
  const snapshot = useRoomSnapshot(room.info.roomId, room)
  const events = useMemo(() => snapshot.events.slice(-100).filter(displayFilter(preferences).event), [snapshot.events, preferences])
  const list = useRef<HTMLUListElement>(null)
  const follow = useRef(true)
  const [reading, setReading] = useState(false)
  useLayoutEffect(() => {
    if (follow.current && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [events])
  const style = preferences.selfBubbleColor ? {
    '--self-bubble-bg': preferences.selfBubbleColor, '--self-bubble-fg': bubbleTextColor(preferences.selfBubbleColor),
  } as CSSProperties : undefined
  return <section className="focus-chat-preview" aria-label={`${snapshot.info.anchorName} 弹幕预览`} data-custom-self-bubble={preferences.selfBubbleColor ? '' : undefined} style={style}>
    <p className="focus-preview-caption">{snapshot.status.state === 'connected' ? '实时弹幕' : snapshot.status.message || '等待连接'} · 最近 100 条 · 仅预览</p>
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
    {reading && <button type="button" className="focus-preview-latest" onClick={() => {
      follow.current = true; setReading(false)
      if (list.current) list.current.scrollTop = list.current.scrollHeight
    }}><ArrowDown size={13}/>回到最新</button>}
  </section>
}

export function FocusNavigation({ rooms, focused, uid, preferences, liveRooms, inputRef, leaving, onJoin, onFocus, onClose, onLogin, onUserCard }: {
  rooms: RoomView[]; focused: number; uid: number; preferences: DisplayPreferences; liveRooms: Record<number, LiveRoomSnapshot>
  /** Closed, and sliding out before it unmounts. */
  leaving?: boolean
  inputRef: RefObject<HTMLInputElement | null>; onJoin: (input: string) => Promise<RoomInfo>
  onFocus: (roomId: number) => void; onClose: () => void; onLogin: () => void; onUserCard: (roomId: number, uid: number) => void
}) {
  const [tab, setTab] = useState<'opened' | 'directory'>('opened')
  const [selected, setSelected] = useState(() => rooms.find(r => r.info.roomId !== focused)?.info.roomId ?? focused)
  const [input, setInput] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const preview = rooms.find(r => r.info.roomId === selected) ?? rooms.find(r => r.info.roomId !== focused) ?? rooms[0]
  const contexts = rooms.map(r => ({ roomId: r.info.roomId, name: r.info.anchorName, title: r.info.title, liveStatus: r.status.liveStatus ?? r.info.liveStatus }))
  const visit = async (value: string) => {
    setBusy(true); setError('')
    try {
      const existing = rooms.find(r => String(r.info.roomId) === value.trim())
      const info = existing?.info ?? await onJoin(value)
      setSelected(info.roomId); setTab('opened'); setInput('')
    } catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  return <aside id="focus-navigation" className="focus-navigation" aria-label="聚焦模式直播导航" data-leaving={leaving || undefined} inert={leaving}>
    <header className="focus-navigation-header"><strong><Radio size={16}/>直播导航</strong><button type="button" className="icon-btn" aria-label="收起直播导航" title="收起（Esc）" onClick={onClose}><X size={17}/></button></header>
    <form className="focus-navigation-join" onSubmit={e => { e.preventDefault(); if (!busy && input.trim()) void visit(input) }}>
      <Search size={15}/><input ref={inputRef} autoFocus aria-label="预览直播间号或链接" placeholder="输入房间号或链接" value={input} onChange={e => setInput(e.target.value)} maxLength={2048}/>
      <button type="submit" disabled={busy || !input.trim()}>{busy ? '连接中…' : '预览'}</button>
    </form>
    {error && <p className="community-error" role="alert">{error}</p>}
    <div className="focus-navigation-tabs"><button type="button" aria-pressed={tab === 'opened'} onClick={() => setTab('opened')}>已打开 <small>{rooms.length}</small></button><button type="button" aria-pressed={tab === 'directory'} onClick={() => setTab('directory')}>收藏与关注</button></div>
    {tab === 'directory' ? <div className="focus-navigation-directory"><LiveDirectory uid={uid} rooms={contexts} liveRooms={liveRooms} preview onAddRoom={id => visit(String(id))} onLogin={onLogin}/></div> : <>
      <div className="focus-navigation-rooms" aria-label="选择预览房间">{rooms.map(r => <button type="button" key={r.info.roomId} data-preview-room={r.info.roomId} aria-pressed={preview?.info.roomId === r.info.roomId} onClick={() => setSelected(r.info.roomId)} title={r.info.title}>
        <span>{r.info.anchorName || `直播间 ${r.info.roomId}`}</span><small>{r.info.roomId === focused ? '正在聚焦' : `房间 ${r.info.roomId}`}</small>
      </button>)}</div>
      {preview && <><div className="focus-preview-heading"><span><strong>{preview.info.anchorName}</strong><small title={preview.info.title}>{preview.info.title}</small></span><button type="button" disabled={preview.info.roomId === focused} onClick={() => onFocus(preview.info.roomId)}><ArrowUpRight size={14}/>{preview.info.roomId === focused ? '正在聚焦' : '切换聚焦'}</button></div>
        <RoomPreview key={preview.info.roomId} room={preview} selfUid={uid} preferences={preferences} onUserCard={onUserCard}/></>}
    </>}
    <footer>预览不切换主画面；新房间会加入已打开列表。</footer>
  </aside>
}
