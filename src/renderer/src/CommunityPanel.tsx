import type { DisplayPreferences, FanMedal, MedalPage } from '@shared/community'
import { Check, Heart, LoaderCircle, Medal, QrCode, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react'
import { type CSSProperties, memo, useEffect, useRef, useState } from 'react'
import { CommunityOverlay } from './CommunityOverlay'
import { normalizeDisplay } from './displayPreferences'
import { LiveDirectory } from './LiveDirectory'

export type CommunityTab = 'following' | 'medals' | 'filters'
export interface RoomContext { roomId: number; name: string }
const labels = { following: '直播列表', medals: '我的粉丝牌', filters: '显示设置' }
const errorText = (e: unknown): string => e instanceof Error ? e.message : String(e)
function Empty({ icon: Icon, title, detail }: { icon: typeof Heart; title: string; detail: string }) {
  return <div className="community-empty"><span><Icon size={26} /></span><h3>{title}</h3><p>{detail}</p></div>
}
function MedalBadge({ medal }: { medal: FanMedal }) {
  return <span className="community-medal" style={{ '--medal-accent': medal.color ?? '#8b7cf8' } as CSSProperties}><span>{medal.name}</span><b>{medal.level}</b></span>
}

export const CommunityPanel = memo(function CommunityPanel({ tab, uid, rooms, preferences, side, onTab, onClose, onLogin, onAddRoom, onSave }: {
  tab?: CommunityTab; uid: number; rooms: RoomContext[]; preferences: DisplayPreferences; side: 'left'|'right'
  onTab: (tab: CommunityTab) => void; onClose: () => void; onLogin: () => void; onAddRoom: (roomId: number) => Promise<void>; onSave: (value: DisplayPreferences) => void
}) {
  const [medals, setMedals] = useState<MedalPage>()
  const [roomId, setRoomId] = useState(rooms[0]?.roomId ?? 0)
  const [loading, setLoading] = useState(false), [error, setError] = useState<string>(), [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false), [revision, setRevision] = useState(0)
  const lock = useRef(false), alive = useRef(true), loadGeneration = useRef(0)
  const forceReload = useRef(false), medalContext = useRef(0)
  const refresh = () => { forceReload.current=true;setRevision(n=>n+1) }
  const [keywords, setKeywords] = useState(''), [users, setUsers] = useState(''), [hints, setHints] = useState(false)
  const active = Boolean(tab)
  const context = tab==='medals' ? roomId : 0
  useEffect(() => { alive.current = true; return () => { alive.current = false; loadGeneration.current++ } }, [])
  useEffect(() => { if (!rooms.some(r => r.roomId === roomId)) setRoomId(rooms[0]?.roomId ?? 0) }, [rooms, roomId])
  useEffect(() => {
    if (tab !== 'filters') return
    setKeywords(preferences.blockedKeywords.join('\n'))
    setUsers(preferences.blockedUsers.map(u => `${u.uid}${u.name ? ` ${u.name}` : ''}`).join('\n'))
    setHints(preferences.entryHints)
  }, [tab, preferences])
  useEffect(() => {
    const generation = ++loadGeneration.current
    setError(undefined); setFeedback('')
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

  const act = async (task: () => Promise<void>) => {
    if (lock.current) return
    const generation=loadGeneration.current
    lock.current = true; setBusy(true); setError(undefined)
    try { await task() } catch (e) { if (alive.current && generation===loadGeneration.current) setError(errorText(e)) }
    finally { lock.current = false; if (alive.current) setBusy(false) }
  }
  const wear = (medal: FanMedal | null) => act(async () => {
    const generation=loadGeneration.current
    const result = await window.api.community.wear(roomId, medal?.id ?? null)
    if (!alive.current || generation!==loadGeneration.current) return
    const items = result.items.map(m => ({ ...m, wearing: m.id === medal?.id }))
    if (medal && !items.some(m => m.id === medal.id)) items.unshift({ ...medal, wearing: true })
    setMedals({ ...result, items }); setFeedback(medal ? `已佩戴「${medal.name}」` : '已摘下粉丝牌')
  })
  const more = () => act(async () => {
    if (!medals?.hasMore) return
    const generation=loadGeneration.current
    const next = await window.api.community.medals(roomId, medals.page + 1)
    if (alive.current && generation===loadGeneration.current) setMedals({ ...next, items: [...new Map([...medals.items, ...next.items].map(m => [m.id, m])).values()] })
  })
  const userLines = users.split('\n').map(s => s.trim()).filter(Boolean)
  const parsedUsers = userLines.map(line => {
    const match = /^([1-9]\d{0,15})(?:\s+(.{0,80}))?$/.exec(line)
    return match && Number.isSafeInteger(Number(match[1])) ? { uid: Number(match[1]), name: match[2] ?? '' } : undefined
  })
  const keywordLines = keywords.split('\n').map(s => s.trim()).filter(Boolean)
  const validRules = parsedUsers.every(Boolean) && parsedUsers.length <= 200 && keywordLines.length <= 100 && keywordLines.every(s => s.length <= 100)
  const current = medals?.items.find(m => m.wearing)
  return <CommunityOverlay open={active} title="直播工具箱" subtitle="收藏常看的直播，按自己的节奏阅读" side={side} onClose={onClose}>
    <nav className="community-tabs" aria-label="直播工具分类">
      {(['following','medals','filters'] as const).map((name, i) => {
        const Icon = [Heart, Medal, ShieldCheck][i]
        return <button type="button" key={name} aria-pressed={tab === name} disabled={busy} onClick={() => onTab(name)}><Icon size={16} />{labels[name]}</button>
      })}
    </nav>
    <div className="community-body">
      {tab==='following' && <LiveDirectory uid={uid} rooms={rooms} onAddRoom={onAddRoom} onLogin={onLogin}/>}
      {tab === 'medals' && !uid ? <><Empty icon={Heart} title="登录后，遇见熟悉的主播" detail="扫码登录后可管理粉丝牌。" /><button type="button" className="primary community-login" onClick={onLogin}><QrCode size={16}/>扫码登录</button></> : <>
        {tab === 'medals' && <>
          <div className="community-section-title"><div><span className="eyebrow">FAN MEDALS</span><h3>把喜欢佩戴在身边</h3></div><button type="button" className="icon-btn" disabled={loading || busy || !roomId} onClick={refresh} aria-label="刷新粉丝牌"><RefreshCw size={16} className={loading ? 'spin' : undefined} /></button></div>
          {rooms.length ? <label className="community-room-select">当前直播间<select value={roomId} disabled={busy} onChange={e => setRoomId(Number(e.target.value))}>{rooms.map(r=><option key={r.roomId} value={r.roomId}>{r.name} · {r.roomId}</option>)}</select></label>
            : <Empty icon={Medal} title="先打开一个直播间" detail="粉丝牌切换需要一个直播间作为使用场景。" />}
          {roomId > 0 && <>
            <div className="wearing-medal"><div><small>当前佩戴</small>{current ? <MedalBadge medal={current} /> : <strong>{loading?'正在读取…':medals?.hasMore?'继续加载以查看当前佩戴':'暂未佩戴'}</strong>}</div>{current && <button type="button" disabled={busy || loading} onClick={()=>void wear(null)}>摘下</button>}</div>
            {loading ? <div className="community-loading" role="status"><LoaderCircle className="spin" size={20} />正在整理粉丝牌…</div> : medals?.items.length ? <div className="medal-list">
              {medals.items.map(m => <button type="button" className="medal-row" key={m.id} aria-pressed={m.wearing} disabled={busy || m.wearing} onClick={()=>void wear(m)}>
                <MedalBadge medal={m} /><span className="medal-anchor">{m.anchorName}</span><span className="medal-action">{m.wearing ? <><Check size={14} />佩戴中</> : '佩戴'}</span>
              </button>)}
            </div> : !error && <Empty icon={Medal} title="暂时没有可展示的粉丝牌" detail="已经拥有的粉丝牌会显示在这里。" />}
            {medals?.hasMore && <button type="button" className="community-more" disabled={busy} onClick={()=>void more()}>{busy ? '请稍候…' : '查看更多粉丝牌'}</button>}
            <p className="community-caption">点击“佩戴”立即切换账号当前使用的牌子。</p>
          </>}
        </>}
      </>}
      {tab === 'filters' && <>
        <div className="community-section-title"><div><span className="eyebrow">YOUR CHAT, YOUR SPACE</span><h3>让弹幕更合心意</h3></div><span className="community-local">仅本机</span></div>
        <section className="display-setting-section"><label htmlFor="blocked-keywords">屏蔽关键词 <small>每行一个，匹配弹幕和 SC 正文</small></label>
          <textarea id="blocked-keywords" aria-label="屏蔽关键词" rows={4} value={keywords} onChange={e=>setKeywords(e.target.value)} placeholder="输入不想看到的词语" /></section>
        <section className="display-setting-section"><label htmlFor="blocked-users">屏蔽用户 <small>每行一个 UID，可在后面写备注</small></label>
          <textarea id="blocked-users" aria-label="屏蔽用户 UID" rows={3} value={users} onChange={e=>setUsers(e.target.value)} placeholder="例如：123456 某位观众" /></section>
        <label className="entry-setting"><span className="entry-setting-icon"><Sparkles size={20} /></span><span><strong>轻量互动提示</strong><small>显示进场和关注，密集互动自动合并</small></span><input type="checkbox" checked={hints} onChange={e=>setHints(e.target.checked)} aria-label="显示进场与关注提示" /></label>
        <p className="community-caption">作用于全部直播间，只影响显示，不删除已有本地历史。</p>
        {!validRules && <p className="error" role="alert">请检查 UID 格式；关键词最多 100 个、每个 100 字，用户最多 200 位。</p>}
        <div className="display-setting-actions"><button type="button" onClick={()=>{setKeywords('');setUsers('')}}>清空规则</button><button type="button" className="primary" disabled={!validRules} onClick={()=>{onSave(normalizeDisplay({...preferences,blockedKeywords:keywordLines,blockedUsers:parsedUsers.filter((u):u is {uid:number;name:string}=>!!u),entryHints:hints}));onClose()}}>应用显示设置</button></div>
      </>}
      {error && <div className="community-error" role="alert"><p>{error}</p>{tab !== 'filters' && <button type="button" disabled={busy || loading} onClick={refresh}>重新读取</button>}</div>}
      {feedback && <div className="community-feedback" role="status"><Check size={14} />{feedback}</div>}
    </div>
  </CommunityOverlay>
})
