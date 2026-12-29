import type { FanMedal, MedalPage } from '@shared/community'
import { DEFAULT_DYNAMIC_REMINDERS } from '@shared/dynamics'
import { Bell, Check, Heart, LoaderCircle, Medal, Newspaper, QrCode, RefreshCw } from '@icons'
import { type CSSProperties, lazy, memo, Suspense, useEffect, useRef, useState } from 'react'
import { CommunityOverlay } from './CommunityOverlay'
import { LiveDirectory } from './LiveDirectory'
import { useSwapIn } from './useSwapIn'
import type { LiveRoomSnapshot } from '@shared/live'
import type { LiveStatus } from '@shared/types'
import { useDynamicsUnread } from './useDynamics'
import { toast } from './toasts'

const RecentReminders = lazy(() => import('./RecentReminders'))
const DynamicsFeed = lazy(() => import('./DynamicsFeed'))

export type CommunityTab = 'following' | 'dynamics' | 'recent' | 'medals'
export interface RoomContext { roomId: number; name: string; title: string; titleUnavailable?: boolean; liveStatus: LiveStatus }
const roomLabel = (room: RoomContext) => `${room.roomId} · ${room.name}`
const labels = { following: '直播列表', dynamics: '动态', recent: '最近提醒', medals: '粉丝牌' }
const TABS = [['following', Heart], ['dynamics', Newspaper], ['recent', Bell], ['medals', Medal]] as const
const errorText = (e: unknown): string => e instanceof Error ? e.message : String(e)
function Empty({ icon: Icon, title, detail }: { icon: typeof Heart; title: string; detail?: string }) {
  return <div className="community-empty"><span><Icon size={24} /></span><h3>{title}</h3>{detail && <p>{detail}</p>}</div>
}
function MedalBadge({ medal }: { medal: FanMedal }) {
  return <span className="community-medal" style={{ '--medal-accent': medal.color ?? '#8b7cf8' } as CSSProperties}><span>{medal.name}</span><b>{medal.level}</b></span>
}

export const CommunityPanel = memo(function CommunityPanel({ tab, uid, dynamicPollSeconds = DEFAULT_DYNAMIC_REMINDERS.pollSeconds, rooms, liveRooms, side, onTab, onClose, onLogin, onAddRoom, onCloseRoom, onOpenRoom, onOpenSettings, onImportant, onEnableDynamics }: {
  tab?: CommunityTab; uid: number
  /** Settings → 提醒's check interval, for the 动态 tab's introduction (settings may not have arrived yet). */
  dynamicPollSeconds?: number
  rooms: RoomContext[]; liveRooms: Record<number, LiveRoomSnapshot>; side: 'left'|'right'
  onTab: (tab: CommunityTab) => void; onClose: () => void; onLogin: () => void; onAddRoom: (roomId: number) => Promise<void>; onCloseRoom: (roomId: number) => void
  /** Opens (or shows) a room's column: 进入直播间 on a dynamic. */
  onOpenRoom: (roomId: number) => Promise<void>
  /** Settings → 提醒. */
  onOpenSettings: () => void
  onImportant: () => void
  onEnableDynamics: () => Promise<void>
}) {
  const dynamicsUnread = useDynamicsUnread()
  const [medals, setMedals] = useState<MedalPage>()
  const [roomId, setRoomId] = useState(rooms[0]?.roomId ?? 0)
  const [loading, setLoading] = useState(false), [error, setError] = useState<string>(), [moreError, setMoreError] = useState<string>()
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false), [revision, setRevision] = useState(0)
  const lock = useRef(false), alive = useRef(true), loadGeneration = useRef(0)
  const forceReload = useRef(false), medalContext = useRef(0)
  const refresh = () => { forceReload.current=true;setRevision(n=>n+1) }
  const active = Boolean(tab)
  const selectedRoom = rooms.find(r => r.roomId === roomId)
  const context = tab==='medals' ? roomId : 0
  // Switching pages fades the new one in. Closing (no tab) is the drawer's own exit, not a switch.
  const body = useRef<HTMLDivElement>(null), shownTab = useRef(tab)
  if (tab) shownTab.current = tab
  useSwapIn(body, shownTab.current, 0)
  useEffect(() => { alive.current = true; return () => { alive.current = false; loadGeneration.current++ } }, [])
  useEffect(() => { if (!selectedRoom) setRoomId(rooms[0]?.roomId ?? 0) }, [rooms, selectedRoom])
  useEffect(() => {
    const generation = ++loadGeneration.current
    setError(undefined); setMoreError(undefined); setFeedback('')
    if (tab !== 'medals' || !uid || !roomId) { setLoading(false); return }
    setLoading(true)
    if (tab === 'medals' && medalContext.current!==roomId) { setMedals(undefined);medalContext.current=roomId }
    const forced=forceReload.current;forceReload.current=false
    const request = window.api.community.medals(roomId, 1, forced)
    request.then(value => {
      if (generation !== loadGeneration.current) return
      setMedals(value)
    }).catch(e => { if (generation === loadGeneration.current) setError(errorText(e)) })
      .finally(() => { if (generation === loadGeneration.current) setLoading(false) })
    return () => { loadGeneration.current++ }
  }, [tab, uid, context, revision])

  const act = async (task: () => Promise<void>, failed: (message: string) => void) => {
    if (lock.current) return
    lock.current = true; setBusy(true); setError(undefined); setMoreError(undefined)
    try { await task() } catch (e) { if (alive.current) failed(errorText(e)) }
    finally { lock.current = false; if (alive.current) setBusy(false) }
  }
  // A row anywhere down a long list: the failure is a notice, in sight wherever the row is, and 重试 wears that medal
  // again (it used to reload the list and leave the medal as it was).
  const wear = (medal: FanMedal | null): Promise<void> => act(async () => {
    const generation=loadGeneration.current
    const result = await window.api.community.wear(roomId, medal?.id ?? null)
    if (!alive.current || generation!==loadGeneration.current) return
    const items = result.items.map(m => ({ ...m, wearing: m.id === medal?.id }))
    if (medal && !items.some(m => m.id === medal.id)) items.unshift({ ...medal, wearing: true })
    setMedals({ ...result, items }); setFeedback(medal ? `已佩戴「${medal.name}」` : '已摘下粉丝牌')
  }, message => toast(`${medal ? '佩戴' : '摘下'}失败：${message}`, 'error', { action: { label: '重试', run: () => void wear(medal) } }))
  const more = () => {
    const generation=loadGeneration.current
    // Said under 加载更多, where the press was; that button is the way to try again.
    return act(async () => {
      if (!medals?.hasMore) return
      const next = await window.api.community.medals(roomId, medals.page + 1)
      if (alive.current && generation===loadGeneration.current) setMedals({ ...next, items: [...new Map([...medals.items, ...next.items].map(m => [m.id, m])).values()] })
    }, message => { if (generation===loadGeneration.current) setMoreError(message) })
  }
  const current = medals?.items.find(m => m.wearing)
  return <CommunityOverlay open={active} title={labels[tab ?? 'following']} side={side} scrollHeading={tab === 'following'} onClose={onClose} header={
    <nav className="community-tabs" aria-label="面板">
      {/* One marker slides between tabs instead of each tab painting its own background. */}
      <i className="community-tabs-marker" aria-hidden style={{ '--at': Math.max(0, TABS.findIndex(([name]) => name === shownTab.current)) } as CSSProperties}/>
      {TABS.map(([name, Icon]) => {
        const unread = name === 'dynamics' ? dynamicsUnread : 0
        return <button type="button" key={name} data-tab={name} aria-pressed={tab === name} disabled={busy} onClick={() => onTab(name)}
          aria-label={unread ? `${labels[name]}，${unread} 条新动态` : undefined}><Icon size={16} />{labels[name]}{unread > 0 && <b key={unread} className="community-tab-count">{unread > 99 ? '99+' : unread}</b>}</button>
      })}
    </nav>}>
    <div className="community-body" ref={body}>
      {tab==='following' && <LiveDirectory uid={uid} rooms={rooms} liveRooms={liveRooms} onAddRoom={onAddRoom} onDiscoverOpen={onOpenRoom} onCloseRoom={onCloseRoom} onLogin={onLogin} onClose={onClose}/>}
      {tab === 'dynamics' && <Suspense fallback={<div className="community-loading" role="status"><LoaderCircle className="spin" size={20} />加载中…</div>}>
        <DynamicsFeed uid={uid} pollSeconds={dynamicPollSeconds} liveRooms={liveRooms} onOpenRoom={onOpenRoom} onLogin={onLogin} onOpenSettings={onOpenSettings} onEnable={onEnableDynamics} onClose={onClose}/>
      </Suspense>}
      {tab === 'recent' && <Suspense fallback={<div className="community-loading" role="status"><LoaderCircle className="spin" size={20}/>加载中…</div>}>
        <RecentReminders onImportant={onImportant} uid={uid} liveRooms={liveRooms} onOpenRoom={onOpenRoom} onLogin={onLogin} onOpenSettings={onOpenSettings} onClose={onClose}/>
      </Suspense>}
      {tab === 'medals' && !uid ? <><Empty icon={Medal} title="登录后才能管理粉丝牌" /><button type="button" className="primary community-login" onClick={onLogin}><QrCode size={16}/>扫码登录</button></> : <>
        {tab === 'medals' && <>
          {rooms.length ? <div className="community-toolbar"><label className="community-room-select">直播间<select value={roomId} title={selectedRoom && roomLabel(selectedRoom)} disabled={busy} onChange={e => setRoomId(Number(e.target.value))}>{rooms.map(r=><option key={r.roomId} value={r.roomId}>{roomLabel(r)}</option>)}</select></label>
            <button type="button" className="icon-btn" disabled={loading || busy || !roomId} onClick={refresh} aria-label="刷新粉丝牌" title="刷新"><RefreshCw size={16} className={loading ? 'spin' : undefined} /></button></div>
            : <Empty icon={Medal} title="请先打开一个直播间" />}
          {roomId > 0 && <>
            <div className="wearing-medal"><div><small>当前佩戴</small>{current ? <MedalBadge medal={current} /> : <strong>{loading?'加载中…':medals?.hasMore?'不在已加载的列表里':'未佩戴'}</strong>}</div>{current && <button type="button" disabled={busy || loading} onClick={()=>void wear(null)}>摘下</button>}</div>
            {/* A failed read, above the list it would have filled (as in 直播列表): below a long list it was out of sight. */}
            {error && <div className="community-error" role="alert"><p>{error}</p><button type="button" disabled={busy || loading} onClick={refresh}>重试</button></div>}
            {loading ? <div className="community-loading" role="status"><LoaderCircle className="spin" size={20} />加载中…</div> : medals?.items.length ? <div className="medal-list">
              {medals.items.map(m => <button type="button" className="medal-row" key={m.id} aria-pressed={m.wearing} disabled={busy || m.wearing} onClick={()=>void wear(m)}>
                <MedalBadge medal={m} /><span className="medal-anchor">{m.anchorName}</span><span className="medal-action">{m.wearing ? <><Check size={14} />佩戴中</> : '佩戴'}</span>
              </button>)}
            </div> : !error && <Empty icon={Medal} title="暂无粉丝牌" />}
            {medals?.hasMore && <button type="button" className="community-more" disabled={busy} onClick={()=>void more()}>{busy ? '加载中…' : '加载更多'}</button>}
            {moreError && <div className="community-error" role="alert">{moreError}</div>}
            <p className="community-caption">点击即佩戴，会同步到 B 站账号。</p>
          </>}
        </>}
      </>}
      {feedback && <div className="community-feedback" role="status"><Check size={14} />{feedback}</div>}
    </div>
  </CommunityOverlay>
})
