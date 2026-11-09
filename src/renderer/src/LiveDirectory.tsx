import type { FavoriteRoom, FollowingList } from '@shared/community'
import type { RoomInfo } from '@shared/types'
import type { LiveRoomSnapshot } from '@shared/live'
import { ArrowUpRight, ArrowUpToLine, Check, Heart, LoaderCircle, Pencil, Plus, QrCode, RefreshCw, Search, Star, Trash2, X } from '@icons'
import { useEffect, useRef, useState } from 'react'
import { useFavorites, saveFavorites } from './favorites'
import type { RoomContext } from './CommunityPanel'

const errorText=(e:unknown)=>e instanceof Error?e.message:String(e)

/** Stays pinned to the bottom of the scrolling list, as a solid bar, so it never sits on top of a row's own buttons. */
function DirectoryFooter({shown,live}:{shown:number;live:number}) {
  const bar=useRef<HTMLDivElement>(null),[scrolled,setScrolled]=useState(false)
  useEffect(()=>{
    const scroller=bar.current?.parentElement
    if(!scroller)return
    const read=()=>setScrolled(scroller.scrollTop>4)
    read()
    scroller.addEventListener('scroll',read,{passive:true})
    return()=>scroller.removeEventListener('scroll',read)
  },[])
  return <div ref={bar} className="directory-footer"><small>{shown} 个直播间 · {live} 个直播中</small>
    <button type="button" className={scrolled?'is-scrolled':undefined} disabled={!scrolled} onClick={()=>bar.current?.parentElement?.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})}><ArrowUpToLine size={13} aria-hidden/>回到顶部</button>
  </div>
}

export function LiveDirectory({uid,rooms,liveRooms,onAddRoom,onCloseRoom,onLogin,preview=false}:{uid:number;rooms:RoomContext[];liveRooms:Record<number,LiveRoomSnapshot>;onAddRoom:(roomId:number)=>Promise<void>;onCloseRoom?:(roomId:number)=>void;onLogin:()=>void;preview?:boolean}) {
  const [mode,setMode]=useState<'favorites'|'following'>('favorites')
  const favorites=useFavorites(),[following,setFollowing]=useState<FollowingList>()
  const [statuses,setStatuses]=useState<Record<number,RoomInfo|undefined>>({}),[failures,setFailures]=useState<number[]>([])
  const [query,setQuery]=useState(''),[loading,setLoading]=useState(false),[error,setError]=useState('')
  const [revision,setRevision]=useState(0),[busy,setBusy]=useState(false)
  const [editing,setEditing]=useState<number|null|undefined>(),[input,setInput]=useState(''),[name,setName]=useState('')
  const [removeId,setRemoveId]=useState<number>()
  const generation=useRef(0),alive=useRef(true),lock=useRef(false),force=useRef(false)
  const fetchedAt=useRef<Record<number,number>>({}),loadingRef=useRef(false)
  useEffect(()=>{
    // Only mounted while the directory is visible. Hidden windows wait until the user returns.
    const refresh=()=>{if(!loadingRef.current && !lock.current && document.visibilityState==='visible')setRevision(n=>n+1)}
    const timer=setInterval(refresh,60_000)
    document.addEventListener('visibilitychange',refresh)
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',refresh)}
  },[])
  const favoriteContext=mode==='favorites'?favorites:undefined
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++}},[])
  useEffect(()=>{
    const current=++generation.current,forced=force.current;force.current=false
    setError('');setFailures([])
    if(mode==='following' && !uid){setLoading(false);return}
    setLoading(true);loadingRef.current=true
    const work=async()=>{
      if(mode==='following'){
        const value=await window.api.community.following(forced)
        if(current===generation.current)setFollowing(value)
      } else {
        let next=0
        // Visible-only refresh, with at most three room lookups in flight.
        await Promise.all(Array.from({length:Math.min(3,favorites.length)},async()=>{
          while(next<favorites.length && current===generation.current){
            const item=favorites[next++]
            try{
              const info=await window.api.community.room(String(item.roomId),forced)
              if(current===generation.current){fetchedAt.current[item.roomId]=Date.now();setStatuses(s=>({...s,[item.roomId]:info}))}
            }catch{
              if(current===generation.current){setStatuses(s=>({...s,[item.roomId]:undefined}));setFailures(s=>[...s,item.roomId])}
            }
          }
        }))
      }
    }
    work().catch(e=>{if(current===generation.current)setError(errorText(e))}).finally(()=>{if(current===generation.current){setLoading(false);loadingRef.current=false}})
    return()=>{generation.current++;loadingRef.current=false}
  },[mode,uid,favoriteContext,revision])
  const commit=(next:FavoriteRoom[])=>{saveFavorites(next);setRemoveId(undefined)}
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
  const baseItems=mode==='favorites'?favorites.map(f=>({roomId:f.roomId,name:f.name,title:statuses[f.roomId]?.title??'',face:statuses[f.roomId]?.anchorFace,
    liveStatus:statuses[f.roomId]?.liveStatus,area:failures.includes(f.roomId)?'状态获取失败':statuses[f.roomId]?`房间 ${f.roomId}`:'查询中…'})):following?.rooms??[]
  const items=baseItems.map(item=>{
    const opened=rooms.find(r=>r.roomId===item.roomId),snapshot=liveRooms[item.roomId]
    const useSnapshot=snapshot && snapshot.updatedAt>=(mode==='following'?following?.fetchedAt??0:fetchedAt.current[item.roomId]??0)
    return {...item,title:opened?.title || (useSnapshot?snapshot.title:item.title),liveStatus:opened?.liveStatus??(useSnapshot?snapshot.liveStatus:item.liveStatus),
      face:item.face||(useSnapshot?snapshot.anchorFace:undefined)}
  })
  const visible=items.filter(r=>`${r.name} ${r.title} ${r.roomId}`.toLowerCase().includes(query.toLowerCase()))
  return <>
    <div className="directory-modes"><button type="button" aria-pressed={mode==='favorites'} disabled={busy} onClick={()=>{setMode('favorites');setQuery('')}}><Star size={14}/>我的收藏 <small>{favorites.length}</small></button><button type="button" aria-pressed={mode==='following'} disabled={busy} onClick={()=>{setMode('following');setQuery('')}}><Heart size={14}/>B 站关注</button>
      <button type="button" className="icon-btn" disabled={loading||busy} aria-label="刷新直播列表" title="刷新开播状态" onClick={()=>{force.current=true;setRevision(n=>n+1)}}><RefreshCw size={15} className={loading?'spin':undefined}/></button></div>
    <label className="community-search"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索主播、标题或房间号" aria-label="搜索关注直播"/></label>
    {mode==='favorites' && <div className="directory-caption"><small>收藏只保存在本机</small><button type="button" disabled={busy||editing!==undefined} onClick={()=>{setEditing(null);setInput('');setName('')}}><Plus size={13}/>添加收藏</button></div>}
    {editing!==undefined && mode==='favorites' && <form className="favorite-editor" onSubmit={e=>{e.preventDefault();void save()}}><div><strong>{editing===null?'添加直播间':'编辑收藏'}</strong><button type="button" className="icon-btn" aria-label="取消编辑收藏" disabled={busy} onClick={()=>setEditing(undefined)}><X size={14}/></button></div>
      <label>直播间号或链接<input aria-label="收藏直播间号或链接" autoFocus value={input} disabled={busy} onChange={e=>setInput(e.target.value)} maxLength={2048}/></label>
      <label>收藏名称<input aria-label="收藏名称" placeholder="留空使用主播昵称" value={name} disabled={busy} onChange={e=>setName(e.target.value)} maxLength={80}/></label>
      <button type="submit" className="primary" disabled={busy||!input.trim()}>{busy?'查询中…':'保存'}</button></form>}
    {mode==='following' && !uid?<div className="community-empty"><span><Heart size={26}/></span><h3>登录后显示 B 站关注</h3><button type="button" className="primary" onClick={onLogin}><QrCode size={14}/>扫码登录</button></div>:<>
      {mode==='following' && following && <p className="community-caption">{items.filter(r=>r.liveStatus===1).length} 个直播中，{Math.max(0,following.notLiveCount+items.filter(r=>r.liveStatus!==1).length-following.rooms.filter(r=>r.liveStatus!==1).length)} 个未开播</p>}
      {loading && !items.length?<div className="community-loading"><LoaderCircle size={20} className="spin"/>加载中…</div>:<div className="following-list">{visible.map(room=>{
        const opened=rooms.some(r=>r.roomId===room.roomId),saved=favorites.some(f=>f.roomId===room.roomId)
        // Opened rooms toggle closed. The second half of a double click never does: it would undo the open it just caused.
        const closable=opened&&!preview&&onCloseRoom!==undefined
        return <article key={room.roomId} className="directory-row"><button type="button" className={`following-card${closable?' is-opened':''}`} data-live-status={room.liveStatus} disabled={busy||(opened&&!preview&&!closable)}
          aria-label={closable?`关闭直播间 ${room.name}`:undefined} title={closable?'点击关闭这个直播间':undefined}
          onClick={event=>{if(closable){if(event.detail<2)onCloseRoom?.(room.roomId)}else void run(()=>onAddRoom(room.roomId))}}>
          <span className="following-avatar">{room.face?<img src={room.face} alt="" loading="lazy"/>:room.name.slice(0,1)}<i aria-hidden/></span>
          <span className="following-copy"><strong><span className="following-name">{room.name}</span><small>{room.liveStatus===1?'直播中':room.liveStatus===2?'轮播中':room.liveStatus===0?'未开播':'—'}</small></strong><span>{room.title}</span><small>{room.area||`房间 ${room.roomId}`}</small></span>{closable
            ?<span className="following-enter is-toggle"><span className="when-idle"><Check size={15}/><small>已打开</small></span><span className="when-hover"><X size={15}/><small>关闭</small></span></span>
            :<span className="following-enter">{opened?<Check size={15}/>:<ArrowUpRight size={16}/>}<small>{preview?'预览':opened?'已打开':'打开'}</small></span>}
        </button><div className="favorite-tools">{mode==='favorites'?<><button type="button" className="icon-btn" aria-label={`编辑收藏 ${room.name}`} disabled={busy} onClick={()=>{setEditing(room.roomId);setInput(String(room.roomId));setName(room.name)}}><Pencil size={13}/></button><button type="button" className="icon-btn" aria-label={`移除收藏 ${room.name}`} disabled={busy} title={removeId===room.roomId?'再次点击移除收藏':'移除收藏'} onClick={()=>{if(removeId!==room.roomId)setRemoveId(room.roomId);else try{commit(favorites.filter(f=>f.roomId!==room.roomId))}catch(e){setError(errorText(e))}}}>{removeId===room.roomId?<Check size={13}/>:<Trash2 size={13}/>}</button></>:<button type="button" className="icon-btn favorite-star" aria-label={`${saved?'取消收藏':'收藏'} ${room.name}`} aria-pressed={saved} disabled={busy} onClick={()=>addFromFollowing(room.roomId,room.name)}><Star size={15}/></button>}</div></article>
      })}</div>}
      {!visible.length && !loading && <div className="directory-empty"><Star size={24}/><h3>{query?'没有匹配的直播间':mode==='favorites'?'还没有收藏':'没有关注的直播间'}</h3>{!query && mode==='favorites' && <p>点「添加收藏」输入房间号，或在「B 站关注」里点星标。</p>}</div>}
    </>}
    {removeId && <p className="community-caption" role="status">再点一次 ✓ 移除收藏（不影响 B 站关注）</p>}
    {error && <div className="community-error" role="alert">{error}</div>}
    {visible.length>0 && <DirectoryFooter shown={visible.length} live={visible.filter(room=>room.liveStatus===1).length}/>}
  </>
}
