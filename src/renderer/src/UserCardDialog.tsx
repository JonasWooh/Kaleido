import type { CommunityUser, DisplayPreferences } from '@shared/community'
import { ArrowUpRight, Check, Copy, LoaderCircle, ShieldOff, UserRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { CommunityOverlay } from './CommunityOverlay'
import { FansMedal } from './Badges'

const number = (value: number | undefined): string => value === undefined ? '—' : value >= 10000 ? `${(value/10000).toFixed(1)}万` : value.toLocaleString('zh-CN')
export function UserCardDialog({ open, roomId, uid, preferences, onClose, onBlock }: {
  open: boolean; roomId: number; uid: number; preferences: DisplayPreferences; onClose: () => void; onBlock: (uid: number, name: string) => void
}) {
  const [user, setUser] = useState<CommunityUser>(), [error, setError] = useState(''), [copied, setCopied] = useState(false)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!open) return
    let active = true
    setError('')
    window.api.community.user(roomId, uid).then(value=>{if(active)setUser(value)}).catch(e=>{if(active)setError(e instanceof Error?e.message:String(e))})
    return ()=>{active=false}
  }, [open, roomId, uid, revision])
  const blocked = preferences.blockedUsers.some(u=>u.uid===uid)
  const full = !blocked && preferences.blockedUsers.length >= 200
  return <CommunityOverlay open={open} title="用户资料" subtitle="查看资料，管理本机屏蔽" kind="profile" onClose={onClose}>
    <div className="profile-body">
      {!user && !error && <div className="community-loading" role="status"><LoaderCircle className="spin" size={22} />正在读取用户信息…</div>}
      {error && <div className="community-error" role="alert"><p>{error}</p><button type="button" onClick={()=>setRevision(n=>n+1)}>重新读取</button></div>}
      {user && <>
        <div className="profile-hero"><span className="profile-avatar">{user.face ? <img src={user.face} alt="" /> : <UserRound size={32} />}</span>
          <h3>{user.name}</h3>{user.uid>0 && <button type="button" className="profile-uid" onClick={()=>{void window.api.clipboard.copy(String(user.uid)).then(()=>setCopied(true)).catch(()=>setCopied(false))}}>{copied?<Check size={11}/>:<Copy size={11}/>}UID {user.uid}</button>}
          <div className="profile-badges"><FansMedal medal={user.medal}/>{Boolean(user.wealthLevel) && <span className="chip">荣耀 {user.wealthLevel} 级</span>}{Boolean(user.guardLevel) && <span className="chip">{({1:'总督',2:'提督',3:'舰长'} as Record<number,string>)[user.guardLevel!] ?? '大航海'}</span>}</div>
        </div>
        {!user.mystery && <div className="profile-stats"><div><strong>{number(user.followers)}</strong><span>粉丝</span></div><div><strong>{number(user.following)}</strong><span>关注</span></div></div>}
        <p className="profile-description">{user.description || '这位观众还没有留下个人简介。'}</p>
        {!user.mystery && <div className="profile-actions"><a className="primary" href={`https://space.bilibili.com/${user.uid}`} target="_blank" rel="noreferrer">个人空间<ArrowUpRight size={15}/></a>
          <button type="button" className={blocked?'is-blocked':''} aria-pressed={blocked} disabled={full} title={full?'屏蔽用户已达 200 位，请先在显示设置中调整':''} onClick={()=>onBlock(uid,user.name)}><ShieldOff size={15}/>{blocked?'解除本机屏蔽':'在本机屏蔽'}</button></div>}
        {full && <p className="community-caption">屏蔽用户已达 200 位，可在显示设置中管理。</p>}
        {blocked && <p className="community-caption">已隐藏这位用户的消息和互动提示；已有历史不会被删除。</p>}
      </>}
    </div>
  </CommunityOverlay>
}
