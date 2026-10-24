import type { ChatEvent, ConnState, RevenueSource } from '@shared/types'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DanmakuInput } from './DanmakuInput'
import { RevenueDialog } from './RevenueDialog'
import type { RoomView } from './useRooms'

const GUARD_NAMES: Record<number, string> = { 1: '总督', 2: '提督', 3: '舰长' }

const CONN_TEXT: Record<ConnState, string> = {
  connecting: '连接中',
  connected: '已连接',
  reconnecting: '重连中',
  closed: '已断开',
}

/** Pixels from the bottom within which the list keeps following new messages. */
const STICK_THRESHOLD = 48

const formatTime = (ts: number): string =>
  new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

const formatCny = (value: number): string => `¥${Number.isInteger(value) ? value : value.toFixed(1)}`

function EventItem({ event, selfUid }: { event: ChatEvent; selfUid: number }) {
  const time = <span className="ev-time">{formatTime(event.ts)}</span>
  switch (event.kind) {
    case 'danmaku':
      return (
        <li
          className={`ev ev-danmaku ${event.guardLevel ? `guard-${event.guardLevel}` : ''} ${
            selfUid && event.uid === selfUid ? 'self' : ''
          }`}
        >
          {time}
          {event.medal && (
            <span className="medal">
              {event.medal.name}
              <b>{event.medal.level}</b>
            </span>
          )}
          {event.isAdmin && <span className="tag">房管</span>}
          <span className="uname">{event.uname || '匿名用户'}</span>
          <span className="sep">：</span>
          {event.emoteUrl ? (
            <img className="emote" src={event.emoteUrl} alt={event.text} title={event.text} />
          ) : (
            <span className="text">{event.text}</span>
          )}
        </li>
      )
    case 'gift':
      return (
        <li className={`ev ev-gift ${event.coinType === 'gold' ? 'paid' : ''}`}>
          {time}
          <span className="uname">{event.uname}</span>
          <span className="text">
            {event.action} {event.giftName} ×{event.num}
          </span>
          {event.coinType === 'gold' && <span className="price">{formatCny(event.totalCoin / 1000)}</span>}
        </li>
      )
    case 'superchat':
      return (
        <li className="ev ev-sc">
          <div className="sc-head">
            <span className="uname">{event.uname}</span>
            <span className="price">{formatCny(event.price)}</span>
            {time}
          </div>
          <div className="sc-body">{event.text}</div>
        </li>
      )
    case 'guard':
      return (
        <li className={`ev ev-guard guard-${event.guardLevel}`}>
          {time}
          <span className="uname">{event.uname}</span>
          <span className="text">
            开通了 {GUARD_NAMES[event.guardLevel] ?? '大航海'} ×{event.num}
            {event.unit}
          </span>
          <span className="price">{formatCny(event.price / 1000)}</span>
        </li>
      )
    case 'system':
      return (
        <li className="ev ev-system">
          {time}
          <span className="text">{event.text}</span>
        </li>
      )
  }
}

interface Props {
  room: RoomView
  /** Logged-in uid (0 when anonymous); own danmaku are highlighted. */
  selfUid: number
  onClose: () => void
}

export function RoomColumn({ room, selfUid, onClose }: Props) {
  const { info, status, events } = room
  const listRef = useRef<HTMLUListElement>(null)
  const [stuck, setStuck] = useState(true)
  const [hideFreeGifts, setHideFreeGifts] = useState(true)
  const [revenueSource, setRevenueSource] = useState<RevenueSource>()
  useEffect(() => setRevenueSource(undefined), [selfUid])

  const visible = hideFreeGifts ? events.filter((e) => e.kind !== 'gift' || e.coinType === 'gold') : events

  useLayoutEffect(() => {
    const el = listRef.current
    if (el && stuck) el.scrollTop = el.scrollHeight
  }, [visible.length, stuck])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    const onScroll = (): void => setStuck(el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [])

  const live = status.liveStatus === 1
  const title = info.anchorName || `直播间 ${info.roomId}`

  return (
    <section className="room-column">
      <header className="room-header">
        <div className="room-title-row">
          <span className={`live-dot ${live ? 'on' : ''}`} title={live ? '直播中' : '未开播'} />
          <a
            className="room-name"
            href={`https://live.bilibili.com/${info.shortId || info.roomId}`}
            target="_blank"
            rel="noreferrer"
            title="在浏览器中打开直播间"
          >
            {title}
          </a>
          <button type="button" className="icon-btn" onClick={onClose} title="关闭直播间" aria-label="关闭直播间">
            ×
          </button>
        </div>
        <div className="room-sub" title={info.title}>
          {info.title || '　'}
        </div>
        <div className="room-meta">
          <span className={`conn conn-${status.state}`}>{CONN_TEXT[status.state]}</span>
          <span>房间 {info.shortId || info.roomId}</span>
          {status.watched !== undefined && <span>{status.watched.toLocaleString()} 人看过</span>}
          <label className="toggle">
            <input type="checkbox" checked={hideFreeGifts} onChange={(e) => setHideFreeGifts(e.target.checked)} />
            隐藏免费礼物
          </label>
        </div>
        {status.message && <div className="room-warn">{status.message}</div>}
      </header>

      <ul className="event-list" ref={listRef}>
        {visible.length === 0 && <li className="ev ev-empty">等待弹幕中…</li>}
        {visible.map((event) => (
          <EventItem key={event.id} event={event} selfUid={selfUid} />
        ))}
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
          回到最新
        </button>
      )}

      <DanmakuInput roomId={info.roomId} loggedIn={selfUid !== 0} />
      <div className="revenue-actions">
        <button type="button" disabled={!selfUid} title={!selfUid ? '登录后可赠送礼物' : undefined} onClick={() => setRevenueSource('gold')}>赠送礼物</button>
        <button type="button" disabled={!selfUid} title={!selfUid ? '登录后可发送 SC' : undefined} onClick={() => setRevenueSource('superchat')}>发送 SC</button>
      </div>
      {revenueSource && selfUid !== 0 && <RevenueDialog key={selfUid} room={info} uid={selfUid} initialSource={revenueSource} onClose={() => setRevenueSource(undefined)} />}
    </section>
  )
}
