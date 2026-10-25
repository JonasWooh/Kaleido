import type { FavoriteRoom, FollowingList } from '@shared/community'
import type { RoomInfo } from '@shared/types'
import { ArrowUpRight, Check, Heart, LoaderCircle, Pencil, Plus, QrCode, RefreshCw, Search, Star, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { readFavorites, saveFavorites } from './favorites'
import type { RoomContext } from './CommunityPanel'

const errorText=(e:unknown)=>e instanceof Error?e.message:String(e)
export function LiveDirectory({uid,rooms,onAddRoom,onLogin}:{uid:number;rooms:RoomContext[];onAddRoom:(roomId:number)=>Promise<void>;onLogin:()=>void}) {
  const [mode,setMode]=useState<'favorites'|'following'>('favorites')
  const [favorites,setFavorites]=useState(readFavorites),[following,setFollowing]=useState<FollowingList>()
  const [statuses,setStatuses]=useState<Record<number,RoomInfo|undefined>>({}),[failures,setFailures]=useState<number[]>([])
  const [query,setQuery]=useState(''),[loading,setLoading]=useState(false),[error,setError]=useState('')
  const [revision,setRevision]=useState(0),[busy,setBusy]=useState(false)
  const [editing,setEditing]=useState<number|null|undefined>(),[input,setInput]=useState(''),[name,setName]=useState('')
  const [removeId,setRemoveId]=useState<number>()
  const generation=useRef(0),alive=useRef(true),lock=useRef(false),force=useRef(false)
  const favoriteContext=mode==='favorites'?favorites:undefined
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++}},[])
  useEffect(()=>{
    const current=++generation.current,forced=force.current;force.current=false
    setError('');setFailures([])
    if(mode==='following' && !uid){setLoading(false);return}
    setLoading(true)
    const work=async()=>{
      if(mode==='following'){
        const value=await window.api.community.following(forced)
        if(current===generation.current)setFollowing(value)
      } else {
        let next=0
        // Demand-only refresh, with at most three room lookups in flight.
        await Promise.all(Array.from({length:Math.min(3,favorites.length)},async()=>{
          while(next<favorites.length && current===generation.current){
            const item=favorites[next++]
            try{
              const info=await window.api.community.room(String(item.roomId),forced)
              if(current===generation.current)setStatuses(s=>({...s,[item.roomId]:info}))
            }catch{
              if(current===generation.current){setStatuses(s=>({...s,[item.roomId]:undefined}));setFailures(s=>[...s,item.roomId])}
            }
          }
        }))
      }
    }
    work().catch(e=>{if(current===generation.current)setError(errorText(e))}).finally(()=>{if(current===generation.current)setLoading(false)})
    return()=>{generation.current++}
  },[mode,uid,favoriteContext,revision])
  const commit=(next:FavoriteRoom[])=>{saveFavorites(next);setFavorites(next);setRemoveId(undefined)}
  const run=async(task:()=>Promise<void>)=>{
    if(lock.current)return
    lock.current=true;setBusy(true);setError('')
    try{await task()}catch(e){if(alive.current)setError(errorText(e))}finally{lock.current=false;if(alive.current)setBusy(false)}
  }
  const save=()=>run(async()=>{
    if(!input.trim())throw Error('请输入直播间号或链接')
    const info=await window.api.community.room(input)
    if(!alive.current)return
    if(favorites.some(f=>f.roomId===info.roomId && f.roomId!==editing))throw Error('这个直播间已经收藏了')
    if(editing===null && favorites.length>=100)throw Error('最多收藏 100 个直播间')
    const favorite={roomId:info.roomId,name:name.trim()||info.anchorName||`直播间 ${info.roomId}`}
    commit(editing===null?[...favorites,favorite]:favorites.map(f=>f.roomId===editing?favorite:f))
    setStatuses(s=>({...s,[info.roomId]:info}));setEditing(undefined)
  })
  const addFromFollowing=(roomId:number,anchorName:string)=>{
    try{
      const found=favorites.some(f=>f.roomId===roomId)
      if(!found && favorites.length>=100)throw Error('最多收藏 100 个直播间')
      commit(found?favorites.filter(f=>f.roomId!==roomId):[...favorites,{roomId,name:anchorName}])
    }catch(e){setError(errorText(e))}
  }
  const items=mode==='favorites'?favorites.map(f=>({roomId:f.roomId,name:f.name,title:statuses[f.roomId]?.title??'',face:statuses[f.roomId]?.anchorFace,
    liveStatus:statuses[f.roomId]?.liveStatus,area:failures.includes(f.roomId)?'状态读取失败，可手动刷新':statuses[f.roomId]?`房间 ${f.roomId}`:'正在查询状态…'})):following?.rooms??[]
  const visible=items.filter(r=>`${r.name} ${r.title} ${r.roomId}`.toLowerCase().includes(query.toLowerCase()))
  return <>
    <div className="community-section-title"><div><span className="eyebrow">YOUR LIVE ROOMS</span><h3>喜欢的直播，放在手边</h3></div><button type="button" className="icon-btn" disabled={loading||busy} aria-label="刷新直播列表" onClick={()=>{force.current=true;setRevision(n=>n+1)}}><RefreshCw size={16} className={loading?'spin':undefined}/></button></div>
    <div className="directory-modes"><button type="button" aria-pressed={mode==='favorites'} disabled={busy} onClick={()=>{setMode('favorites');setQuery('')}}><Star size={14}/>我的收藏 <small>{favorites.length}</small></button><button type="button" aria-pressed={mode==='following'} disabled={busy} onClick={()=>{setMode('following');setQuery('')}}><Heart size={14}/>B 站关注</button></div>
    <label className="community-search"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索主播、标题或房间号" aria-label="搜索关注直播"/></label>
    {mode==='favorites' && <div className="directory-caption"><small>保存在本机 · 不受 B 站关注数量影响</small><button type="button" disabled={busy||editing!==undefined} onClick={()=>{setEditing(null);setInput('');setName('')}}><Plus size={13}/>添加收藏</button></div>}
    {editing!==undefined && mode==='favorites' && <form className="favorite-editor" onSubmit={e=>{e.preventDefault();void save()}}><div><strong>{editing===null?'添加直播间':'编辑收藏'}</strong><button type="button" className="icon-btn" aria-label="取消编辑收藏" disabled={busy} onClick={()=>setEditing(undefined)}><X size={14}/></button></div>
      <label>直播间号或链接<input aria-label="收藏直播间号或链接" autoFocus value={input} disabled={busy} onChange={e=>setInput(e.target.value)} maxLength={2048}/></label>
      <label>收藏名称<input aria-label="收藏名称" placeholder="留空使用主播昵称" value={name} disabled={busy} onChange={e=>setName(e.target.value)} maxLength={80}/></label>
      <button type="submit" className="primary" disabled={busy||!input.trim()}>{busy?'正在确认房间…':'保存收藏'}</button></form>}
    {mode==='following' && !uid?<div className="community-empty"><span><Heart size={26}/></span><h3>登录后查看 B 站关注</h3><p>本机收藏无需登录，也可以直接添加房间。</p><button type="button" className="primary" onClick={onLogin}><QrCode size={14}/>扫码登录</button></div>:<>
      {mode==='following' && following && <p className="community-caption">{following.rooms.filter(r=>r.liveStatus===1).length} 个房间直播中 · {following.notLiveCount} 位暂未开播</p>}
      {loading && !items.length?<div className="community-loading"><LoaderCircle size={20} className="spin"/>正在读取直播列表…</div>:<div className="following-list">{visible.map(room=>{
        const opened=rooms.some(r=>r.roomId===room.roomId),saved=favorites.some(f=>f.roomId===room.roomId)
        return <article key={room.roomId} className="directory-row"><button type="button" className="following-card" disabled={busy||opened} onClick={()=>void run(()=>onAddRoom(room.roomId))}>
          <span className="following-avatar">{room.face?<img src={room.face} alt="" loading="lazy"/>:room.name.slice(0,1)}<i className={room.liveStatus===1?'live':''}/></span>
          <span className="following-copy"><strong><span className="following-name">{room.name}</span><small>{room.liveStatus===1?'直播中':room.liveStatus===2?'轮播中':room.liveStatus===0?'未开播':'状态待更新'}</small></strong><span>{room.title||'打开直播间看看'}</span><small>{room.area||`房间 ${room.roomId}`}</small></span><span className="following-enter">{opened?<Check size={15}/>:<ArrowUpRight size={16}/>}<small>{opened?'已打开':'打开'}</small></span>
        </button><div className="favorite-tools">{mode==='favorites'?<><button type="button" className="icon-btn" aria-label={`编辑收藏 ${room.name}`} disabled={busy} onClick={()=>{setEditing(room.roomId);setInput(String(room.roomId));setName(room.name)}}><Pencil size={13}/></button><button type="button" className="icon-btn" aria-label={`移除收藏 ${room.name}`} disabled={busy} title={removeId===room.roomId?'再次点击移除收藏':'移除收藏'} onClick={()=>{if(removeId!==room.roomId)setRemoveId(room.roomId);else try{commit(favorites.filter(f=>f.roomId!==room.roomId))}catch(e){setError(errorText(e))}}}>{removeId===room.roomId?<Check size={13}/>:<Trash2 size={13}/>}</button></>:<button type="button" className="icon-btn favorite-star" aria-label={`${saved?'取消收藏':'收藏'} ${room.name}`} aria-pressed={saved} disabled={busy} onClick={()=>addFromFollowing(room.roomId,room.name)}><Star size={15}/></button>}</div></article>
      })}</div>}
      {!visible.length && !loading && <div className="directory-empty"><Star size={24}/><h3>{query?'没有找到匹配的直播间':mode==='favorites'?'把常看的主播收藏在这里':'暂时没有关注的直播'}</h3><p>{mode==='favorites'?'添加房间号或链接，也可从 B 站关注列表点星收藏。':'稍后刷新，或切换到我的收藏。'}</p></div>}
    </>}
    {removeId && <p className="community-caption" role="status">再次点击该收藏的勾选按钮即可移除；不会取消 B 站关注。</p>}
    {error && <div className="community-error" role="alert">{error}</div>}
  </>
}
