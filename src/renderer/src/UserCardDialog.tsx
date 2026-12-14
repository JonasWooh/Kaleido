import type { CommunityUser, DisplayPreferences } from '@shared/community'
import { ArrowUpRight, Check, Copy, LoaderCircle, ShieldOff, UserRound } from '@icons'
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
  return <CommunityOverlay open={open} title="用户资料" kind="profile" onClose={onClose}>
    <div className="profile-body">
      {!user && !error && <div className="community-loading" role="status"><LoaderCircle className="spin" size={24} />加载中…</div>}
      {error && <div className="community-error" role="alert"><p>{error}</p><button type="button" onClick={()=>setRevision(n=>n+1)}>重试</button></div>}
      {user && <>
        <div className="profile-hero"><span className="profile-avatar">{user.face ? <img src={user.face} alt="" /> : <UserRound size={32} />}</span>
          <h3>{user.name}</h3>{user.uid>0 && <button type="button" className="profile-uid" onClick={()=>{void window.api.clipboard.copy(String(user.uid)).then(()=>setCopied(true)).catch(()=>setCopied(false))}}>{copied?<Check size={12}/>:<Copy size={12}/>}UID {user.uid}</button>}
          <div className="profile-badges"><FansMedal medal={user.medal}/>{Boolean(user.wealthLevel) && <span className="chip">荣耀 {user.wealthLevel} 级</span>}{Boolean(user.guardLevel) && <span className="chip">{({1:'总督',2:'提督',3:'舰长'} as Record<number,string>)[user.guardLevel!] ?? '大航海'}</span>}</div>
        </div>
        {!user.mystery && <div className="profile-stats"><div><strong>{number(user.followers)}</strong><span>粉丝</span></div><div><strong>{number(user.following)}</strong><span>关注</span></div></div>}
        <p className="profile-description">{user.description || '没有简介'}</p>
        {!user.mystery && <div className="profile-actions"><a className="primary" href={`https://space.bilibili.com/${user.uid}`} target="_blank" rel="noreferrer">个人空间<ArrowUpRight size={16}/></a>
          <button type="button" className={blocked?'is-blocked':''} aria-pressed={blocked} disabled={full} title={full?'屏蔽列表已满（200 人）':'只在本机隐藏，不会影响 B 站'} onClick={()=>onBlock(uid,user.name)}><ShieldOff size={16}/>{blocked?'取消屏蔽':'屏蔽'}</button></div>}
        {full && <p className="community-caption">屏蔽列表已满（200 人），可在「设置 → 屏蔽与高亮」中清理。</p>}
        {blocked && <p className="community-caption">已屏蔽，这个用户的消息和进场提示不再显示。</p>}
      </>}
    </div>
  </CommunityOverlay>
}
