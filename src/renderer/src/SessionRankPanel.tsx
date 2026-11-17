import type { RankKind, RoomRank, SessionRank } from '@shared/community'
import { yuan } from '@shared/money'
import { RefreshCw } from '@icons'
import { type CSSProperties, memo, useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from './toasts'

type Tab = RankKind | 'local'
const TABS: { id: Tab; label: string }[] = [{ id: 'online', label: '在线榜' }, { id: 'today', label: '今日贡献' }, { id: 'local', label: '本机累计' }]
const OFFICIAL_REFRESH_MS = 60_000
const LOCAL_REFRESH_MS = 5000
const time = (ts: number): string => new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })

function Row({ rank, index, name, uid, value, detail, self, onUserCard }: { rank: number; index: number; name: string; uid: number; value?: string; detail?: string; self: boolean; onUserCard: (uid: number) => void }) {
  return <li className={`rank-row${self ? ' is-self' : ''}`} title={detail} style={{ '--n': index } as CSSProperties}>
    <span className={`rank-place place-${rank}`}>{rank || '—'}</span>
    {uid > 0 ? <button type="button" className="rank-name" onClick={() => onUserCard(uid)}>{name}</button> : <span className="rank-name">{name}</span>}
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
        <p className="hint">{local ? `从 ${time(local.startedAt)} 开始累计，合计 ¥${yuan(local.totalGold)}。` : '读取中…'}{local?.interrupted ? '期间断过线，可能不完整。' : ''}只计收到的付费礼物、SC 和大航海，背包礼物不计；打开房间之前和重启之前的不会算入，仅供参考，以官方榜为准。</p>
        <ol className="rank-list">{local?.entries.map((entry, index) => <Row key={entry.key} rank={index + 1} index={index} name={entry.name} uid={entry.uid} self={Boolean(selfUid && entry.uid === selfUid)} onUserCard={onUserCard}
          value={`¥${yuan(entry.paidGold)}`} detail={`礼物 ¥${yuan(entry.giftGold)} · SC ¥${yuan(entry.superChatGold)} · 大航海 ¥${yuan(entry.guardGold)}`}/>)}</ol>
        {local && !local.entries.length && <p className="hint">还没有收到付费消息。</p>}
      </>
      : <>
        <p className="hint">{tab === 'online' ? `B 站在线榜${list?.count ? ` · 共 ${list.count.toLocaleString('zh-CN')} 人` : ''}。` : 'B 站当日贡献榜，按官方返回的名次排列。'}贡献值由 B 站计算，不等于消费金额。</p>
        <ol className="rank-list">{list?.entries.map((entry, index) => <Row key={`${entry.rank}:${entry.uid}:${entry.name}`} rank={entry.rank} index={index} name={entry.name} uid={entry.uid} self={Boolean(selfUid && entry.uid === selfUid)} onUserCard={onUserCard} value={list.scoresUnavailable ? undefined : entry.score.toLocaleString('zh-CN')}/>)}</ol>
        {list && !list.entries.length && <p className="hint">B 站没有返回这份榜单的内容。</p>}
        {list && list.entries.length > 0 && list.entries.length < list.count && <p className="hint">B 站只返回了前 {list.entries.length} 名。</p>}
        {list?.own && !ownListed && <p className="rank-own">我的名次：第 {list.own.rank} 名{!list.scoresUnavailable && ` · ${list.own.score.toLocaleString('zh-CN')}`}</p>}
      </>}
  </div>
})
