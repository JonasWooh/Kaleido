import type { RankKind, RoomRank, SessionRank } from '@shared/community'
import { Yen } from './Yen'
import { yuan } from '@shared/money'
import { RefreshCw } from '@icons'
import { type CSSProperties, type ReactNode, memo, useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from './toasts'

type Tab = RankKind | 'local'
const TABS: { id: Tab; label: string }[] = [{ id: 'online', label: '在线榜' }, { id: 'today', label: '今日贡献' }, { id: 'local', label: '本机累计' }]
const OFFICIAL_REFRESH_MS = 60_000
const LOCAL_REFRESH_MS = 5000
const time = (ts: number): string => new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })

function Row({ rank, index, name, uid, value, detail, self, onUserCard }: { rank: number; index: number; name: string; uid: number; value?: ReactNode; detail?: string; self: boolean; onUserCard: (uid: number) => void }) {
  const [clipped, setClipped] = useState(false)
  // A wider score can shorten the name even when the column itself hasn't moved.
  const measure = useCallback((label: HTMLElement | null) => {
    if (!label) return
    const observer = new ResizeObserver(() => setClipped(label.scrollWidth > label.clientWidth))
    observer.observe(label)
    return () => observer.disconnect()
  }, [name])
  const title = clipped ? (detail ? `${name}\n${detail}` : name) : undefined
  return <li className={`rank-row${self ? ' is-self' : ''}`} title={detail} style={{ '--n': index } as CSSProperties}>
    <span className={`rank-place place-${rank}`}>{rank || '—'}</span>
    {uid > 0
      ? <button ref={measure} type="button" className="rank-name" title={title} onClick={() => onUserCard(uid)}>{name}</button>
      : <span ref={measure} className="rank-name" title={title} tabIndex={clipped ? 0 : undefined}>{name}</span>}
    {value !== undefined && <span className="rank-value">{value}</span>}
  </li>
}

/** Only mounted while its fold is open, so a collapsed column reads nothing. */
export const SessionRankPanel = memo(function SessionRankPanel({ roomId, selfUid, inactive, onUserCard }: { roomId: number; selfUid: number; inactive?: boolean; onUserCard: (uid: number) => void }) {
  const [tab, setTab] = useState<Tab>('online')
  const [official, setOfficial] = useState<Partial<Record<RankKind, RoomRank>>>({})
  const [local, setLocal] = useState<SessionRank>()
  const requests = useRef(new Map<Tab, symbol>())
  const [status, setStatus] = useState<Partial<Record<Tab, { busy?: boolean; error?: string }>>>({})
  useEffect(() => {
    const pending = requests.current
    return () => pending.clear()
  }, [roomId])
  const read = useCallback(async (kind: Tab, refresh: boolean) => {
    if (requests.current.has(kind)) return
    const request = Symbol()
    requests.current.set(kind, request)
    const current = () => requests.current.get(kind) === request
    setStatus(all => ({ ...all, [kind]: { busy: true } }))
    let error: string | undefined
    try {
      if (kind === 'local') {
        const next = await window.api.community.sessionRank(roomId)
        if (current()) setLocal(next)
      } else {
        const next = await window.api.community.rank(roomId, kind, refresh)
        if (current()) setOfficial(all => ({ ...all, [kind]: next }))
      }
    } catch (err) { error = errorMessage(err) }
    finally {
      if (current()) {
        requests.current.delete(kind)
        setStatus(all => ({ ...all, [kind]: { error } }))
      }
    }
  }, [roomId])

  useEffect(() => {
    if (inactive) return
    void read(tab, false)
    const timer = setInterval(() => void read(tab, true), tab === 'local' ? LOCAL_REFRESH_MS : OFFICIAL_REFRESH_MS)
    return () => clearInterval(timer)
  }, [inactive, tab, read])

  const { busy, error } = status[tab] ?? {}
  const list = tab === 'local' ? undefined : official[tab]
  const ownListed = list?.entries.some(entry => selfUid && entry.uid === selfUid)
  return <div className="session-rank">
    <div className="rank-tabs" role="tablist" aria-label="排行榜">
      {TABS.map(item => <button type="button" role="tab" key={item.id} aria-selected={tab === item.id} onClick={() => setTab(item.id)}>{item.label}</button>)}
      {tab !== 'local' && <button type="button" className="icon-btn rank-refresh" aria-label="刷新榜单" title="刷新" disabled={busy} onClick={() => void read(tab, true)}><RefreshCw size={12}/></button>}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {tab === 'local'
      ? <>
        <p className="hint">{local ? `${time(local.startedAt)} 起累计 ¥${yuan(local.totalGold)}。` : '读取中…'}{local?.interrupted ? '期间曾断线，数据可能不全。' : ''}仅统计进房后的付费礼物、SC 和大航海，以官方榜为准。</p>
        <ol className="rank-list">{local?.entries.map((entry, index) => <Row key={entry.key} rank={index + 1} index={index} name={entry.name} uid={entry.uid} self={Boolean(selfUid && entry.uid === selfUid)} onUserCard={onUserCard}
          value={<><Yen/>{yuan(entry.paidGold)}</>} detail={`礼物 ¥${yuan(entry.giftGold)} · SC ¥${yuan(entry.superChatGold)} · 大航海 ¥${yuan(entry.guardGold)}`}/>)}</ol>
        {local && !local.entries.length && <p className="hint">暂无付费消息。</p>}
      </>
      : <>
        <p className="hint">{tab === 'online' ? `B 站在线榜${list?.count ? ` · 共 ${list.count.toLocaleString('zh-CN')} 人` : ''}` : 'B 站当日贡献榜'}（贡献值不等于消费金额）</p>
        <ol className="rank-list">{list?.entries.map((entry, index) => <Row key={`${entry.rank}:${entry.uid}:${entry.name}`} rank={entry.rank} index={index} name={entry.name} uid={entry.uid} self={Boolean(selfUid && entry.uid === selfUid)} onUserCard={onUserCard} value={list.scoresUnavailable ? undefined : entry.score.toLocaleString('zh-CN')}/>)}</ol>
        {list && !list.entries.length && <p className="hint">暂无榜单数据。</p>}
        {list && list.entries.length > 0 && list.entries.length < list.count && <p className="hint">B 站只返回了前 {list.entries.length} 名。</p>}
        {list?.own && !ownListed && <p className="rank-own">我的名次：第 {list.own.rank} 名{!list.scoresUnavailable && ` · ${list.own.score.toLocaleString('zh-CN')}`}</p>}
      </>}
  </div>
})
