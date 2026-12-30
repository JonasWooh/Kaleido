import { Segmented } from './Segmented'
import { openRoomMenu } from './roomMenu'
import { onPageVisibility, pageHidden } from './playerMode'
import { byLiveStatus, type FavoriteRoom, type FollowedRoom, type FollowingList } from '@shared/community'
import type { LiveRoomSnapshot } from '@shared/live'
import { ArrowUpRight, ArrowUpToLine, Bell, BellOff, Check, Eye, Heart, LoaderCircle, Pencil, Pin, Plus, QrCode, RefreshCw, Search, Star, Trash2, X } from '@icons'
import { type RefObject, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PopMenu } from './PopMenu'
import { ReminderSettings, useFavorites, readFavorites, saveFavorites } from './favorites'
import { showFavorites } from '@shared/favorites'
import { FavoriteOrder } from './FavoriteOrder'
import { ConfirmActions } from './ConfirmActions'
import { toast } from './toasts'
import { avatarInitial, ThumbnailImage } from './ThumbnailImage'
import type { RoomContext } from './CommunityPanel'
import { useSwapIn } from './useSwapIn'
import { LiveDiscovery } from './LiveDiscovery'
import { useOpeningRooms } from './useOpeningRooms'
import { favoriteLookups, mergeDirectoryStatuses, type DirectoryStatus } from './favoriteLookups'
import { pinnedRow } from './directoryPin'

const errorText=(e:unknown)=>e instanceof Error?e.message:String(e)

/** What scrolls the directory: the whole drawer in the toolbox, its own box in the focus navigation. */
function scrollParent(node:HTMLElement|null):HTMLElement|null {
  for(let element=node?.parentElement??null;element;element=element.parentElement){
    const overflow=getComputedStyle(element).overflowY
    if(overflow==='auto'||overflow==='scroll')return element
  }
  return null
}
const toTop=(node:HTMLElement|null):void=>scrollParent(node)?.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})
/** `scrolled`: away from the top. `pinned`: `row` has reached the top edge and is held there by `position: sticky`. */
function useDirectoryScroll(anchor:RefObject<HTMLElement|null>,row?:RefObject<HTMLElement|null>) {
  const [state,setState]=useState({scrolled:false,pinned:false})
  useEffect(()=>{
    const scroller=scrollParent(anchor.current)
    if(!scroller)return
    const read=()=>{
      const scrolled=scroller.scrollTop>4
      const pinned=!!row?.current&&pinnedRow(row.current.getBoundingClientRect().top,scroller.getBoundingClientRect().top+scroller.clientTop,scroller.scrollTop)
      setState(current=>current.scrolled===scrolled&&current.pinned===pinned?current:{scrolled,pinned})
    }
    read()
    scroller.addEventListener('scroll',read,{passive:true})
    return()=>scroller.removeEventListener('scroll',read)
  },[anchor,row])
  return state
}

/** Stays pinned to the bottom of the scrolling list, as a solid bar, so it never sits on top of a row's own buttons. */
function DirectoryFooter({shown,live}:{shown:number;live:number}) {
  const bar=useRef<HTMLDivElement>(null),{scrolled}=useDirectoryScroll(bar)
  return <div ref={bar} className="directory-footer"><small>{shown} 个直播间 · {live} 个直播中</small>
    <button type="button" className={scrolled?'is-scrolled':undefined} disabled={!scrolled} onClick={()=>toTop(bar.current)}><ArrowUpToLine size={14} aria-hidden/>回到顶部</button>
  </div>
}

export function LiveDirectory({uid,rooms,liveRooms,onAddRoom,onDiscoverOpen,onCloseRoom,onLogin,onClose,preview=false}:{uid:number;rooms:RoomContext[];liveRooms:Record<number,LiveRoomSnapshot>;onAddRoom:(roomId:number)=>Promise<void>;onDiscoverOpen?:(roomId:number)=>Promise<void>;onCloseRoom?:(roomId:number)=>void;onLogin:()=>void
  /** Closes the surrounding drawer. Its own close button scrolls away with the heading, so the pinned row offers one. */
  onClose?:()=>void;preview?:boolean}) {
  const [mode,setMode]=useState<'favorites'|'following'|'discover'>('favorites')
  const modes=useRef<HTMLDivElement>(null),{scrolled,pinned}=useDirectoryScroll(modes,modes)
  // The other list fades in. Nothing moves: the pinned row and the scroll position are worked out from its layout.
  const cards=useRef<HTMLDivElement>(null)
  useSwapIn(cards,mode,0)
  /** Remember the pinned edge before replacing a focused card can reset the drawer's scroll position. */
  const pinnedTop=useRef<number | undefined>(undefined)
  /** Blank height kept under a list that is still loading, so there is enough to scroll for the row to stay pinned. */
  const [hold,setHold]=useState<number>()
  const choose=(next:'favorites'|'following'|'discover'):void=>{
    setRemoveId(undefined)
    // The page you are already on: the button takes you back to its top.
    if(next===mode){toTop(modes.current);return}
    pinnedTop.current=pinned?modes.current?.getBoundingClientRect().top:undefined
    if(pinned)setHold(scrollParent(modes.current)?.clientHeight)
    setMode(next);setQuery('')
  }
  useLayoutEffect(()=>{
    const top=pinnedTop.current
    if(top===undefined)return
    pinnedTop.current=undefined
    const row=modes.current,below=row?.nextElementSibling,scroller=scrollParent(row)
    // Start the new list immediately under the pinned row, even if it briefly became unstuck.
    if(row&&below&&scroller)scroller.scrollTop+=below.getBoundingClientRect().top-top-row.getBoundingClientRect().height-parseFloat(getComputedStyle(row).marginBottom)
  },[mode])
  const favorites=useFavorites(),[following,setFollowing]=useState<FollowingList>()
  const roomsById = useMemo(() => new Map(rooms.map(room => [room.roomId, room])), [rooms])
  const favoritesById = useMemo(() => new Map(favorites.map(f => [f.roomId, f])), [favorites])
  const settings = useContext(ReminderSettings)
  const live = settings?.liveReminders
  const liveNote = !live?.enabled ? '总开关已关闭' : live.favorites ? undefined : live.opened ? '仅已打开的直播间' : '未选择提醒范围'
  const dynamicNote = !settings?.dynamicReminders.enabled ? '总开关已关闭' : !uid ? '登录后生效' : undefined
  // Avatars found by an earlier opening show at once; the lookups that found them are not made again (favoriteLookups.ts).
  const [statuses,setStatuses]=useState<Record<number,DirectoryStatus|undefined>>(()=>favoriteLookups.faces()),[failures,setFailures]=useState<number[]>([])
  const [query,setQuery]=useState(''),[loading,setLoading]=useState(false),[error,setError]=useState(''),[editorError,setEditorError]=useState(''),[offlineError,setOfflineError]=useState('')
  const [revision,setRevision]=useState(0),[busy,setBusy]=useState(false)
  const [editing,setEditing]=useState<number|null|undefined>(),[input,setInput]=useState(''),[name,setName]=useState('')
  const [removeId,setRemoveId]=useState<number>()
  useEffect(()=>setRemoveId(undefined),[uid,favorites])
  // The card that was clicked answers in place: a spinner while its room opens, then one short pulse when it has.
  // Each card on its own: the rest of the list stays usable meanwhile, so several rooms can be opened in a row.
  const {opening,track}=useOpeningRooms(),[landed,setLanded]=useState<ReadonlySet<number>>(()=>new Set())
  const generation=useRef(0),alive=useRef(true),lock=useRef(false),force=useRef(false)
  const openCard=(roomId:number,name:string,fresh:boolean):void=>{
    const work=track(roomId,()=>onAddRoom(roomId))
    if(!work)return
    work.then(()=>{
      if(!fresh||!alive.current)return
      setLanded(current=>new Set(current).add(roomId))
      setTimeout(()=>{if(alive.current)setLanded(current=>{const next=new Set(current);next.delete(roomId);return next})},700)
    // A card's own failures are toasts: the card may be thousands of pixels down the list, far from any fixed place.
    },e=>{if(alive.current)toast(`${name} 打开失败：${errorText(e)}`)})
  }
  const fetchedAt=useRef<Record<number,number>>({}),loadingRef=useRef(false)
  /** What the lookups below need to know of the newest render, without starting again when it changes. */
  const known=useRef({statuses,liveRooms});known.current={statuses,liveRooms}
  useEffect(()=>{
    if (mode === 'discover') return
    // Only mounted while the directory is visible. Hidden windows wait until the user returns.
    const refresh=()=>{if(!loadingRef.current && !lock.current && !pageHidden())setRevision(n=>n+1)}
    const timer=setInterval(refresh,60_000)
    const offVisibility=onPageVisibility(refresh)
    return()=>{clearInterval(timer);offVisibility()}
  },[mode])
  // The rooms, not the list: renaming a favorite or switching its reminders reads nothing again.
  const favoriteKey=mode==='favorites'?favorites.map(f=>f.roomId).sort((a,b)=>a-b).join(','):''
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++}},[])
  // The form says its own failure; one from an earlier opening is not shown again.
  useEffect(()=>setEditorError(''),[editing])
  useEffect(()=>{
    const current=++generation.current,forced=force.current;force.current=false
    setError('');setFailures([])
    if(mode==='discover' || mode==='following' && !uid){setLoading(false);setHold(undefined);return}
    setLoading(true);loadingRef.current=true
    let frame: number | undefined
    // Unset: the read failed.
    const pending = new Map<number, { patch?: DirectoryStatus; at: number }>()
    const publish = () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = undefined
      if (current !== generation.current || !pending.size) return
      const batch = [...pending]
      pending.clear()
      const failed: number[] = []
      for (const [roomId, { patch, at }] of batch) {
        if (patch) fetchedAt.current[roomId] = at
        else failed.push(roomId)
      }
      // A failed read keeps what the card showed; the card says 状态获取失败 beside it.
      setStatuses(previous => mergeDirectoryStatuses(previous, batch.map(([roomId, { patch }]) => [roomId, patch] as const)))
      if (failed.length) setFailures(previous => [...previous, ...failed])
    }
    const updateStatus = (roomId: number, patch?: DirectoryStatus, at = Date.now()) => {
      if (current !== generation.current) return
      pending.set(roomId, { patch, at })
      frame ??= requestAnimationFrame(publish)
    }
    const work=async()=>{
      if(mode==='following'){
        const value=await window.api.community.following(forced)
        if(current===generation.current)setFollowing(value)
        return
      }
      const ids=favoriteKey?favoriteKey.split(',').map(Number):[]
      if(!ids.length)return
      // States twenty rooms to a request, as the 开播提醒 reads them (community.md).
      const states=await window.api.community.roomStates(ids,forced).catch(()=>({rooms:[],failed:ids}))
      if(current!==generation.current)return
      const read=new Set<number>(),failed=new Set(states.failed)
      for(const state of states.rooms){
        read.add(state.roomId)
        updateStatus(state.roomId,{liveStatus:state.liveStatus,...(state.titleUnavailable?{}:{title:state.title})},state.fetchedAt)
      }
      for(const roomId of failed)updateStatus(roomId)
      // A lookup of its own only for a room the batch did not answer, and once for an avatar nothing here knows yet,
      // each at most every ten minutes across openings of the list (or when 刷新 is pressed); meanwhile a room the
      // batch did not answer shows its last answer. A failed batch is not asked again room by room.
      const {statuses:shown,liveRooms:live}=known.current
      const {single,reuse}=favoriteLookups.plan({ids,read,failed,forced,now:Date.now(),hasFace:roomId=>!!(shown[roomId]?.anchorFace||live[roomId]?.anchorFace)})
      for(const {roomId,status,at} of reuse)updateStatus(roomId,status,at)
      let next=0
      // At most three lookups in flight.
      await Promise.all(Array.from({length:Math.min(3,single.length)},async()=>{
        while(next<single.length && current===generation.current){
          const roomId=single[next++]
          favoriteLookups.started(roomId,Date.now())
          let status:DirectoryStatus|undefined
          try{
            const info=await window.api.community.room(String(roomId),forced)
            status={liveStatus:info.liveStatus,...(info.titleUnavailable?{}:{title:info.title}),...(info.anchorFace?{anchorFace:info.anchorFace}:{})}
          }catch{/* Recorded as failed below. */}
          // Kept even if this list was closed meanwhile: the next opening uses it instead of asking again.
          favoriteLookups.finished(roomId,status)
          // The batch's answer stands when this fails; only a room it did not answer has nothing to show.
          if(status||!read.has(roomId))updateStatus(roomId,status)
        }
      }))
    }
    work().catch(e=>{if(current===generation.current)setError(errorText(e))}).finally(()=>{
      if(current===generation.current){publish();setLoading(false);setHold(undefined);loadingRef.current=false}
    })
    return()=>{
      if (frame !== undefined) cancelAnimationFrame(frame)
      generation.current++;loadingRef.current=false
    }
  },[mode,uid,favoriteKey,revision])
  /** The followed rooms that are not live, read a few pages at a time once asked for. Unset: not shown. */
  const [offline,setOffline]=useState<{rooms:FollowedRoom[];page:number;hasMore:boolean}>(),[offlineBusy,setOfflineBusy]=useState(false)
  const offlineRun=useRef(0)
  useEffect(()=>{offlineRun.current++;setOffline(undefined);setOfflineBusy(false)},[uid])
  useEffect(()=>()=>{offlineRun.current++},[])
  /** Bilibili lists the live rooms first, nine a page, so one press reads on until about two screens of new rooms are in. */
  const loadOffline=async(start?:{rooms:FollowedRoom[];page:number}):Promise<void>=>{
    const run=++offlineRun.current,known=new Set(following?.rooms.map(room=>room.roomId))
    const rooms=[...start?.rooms??[]]
    for(const room of rooms)known.add(room.roomId)
    let page=start?.page??0,hasMore=true,added=0
    setOfflineBusy(true);setOfflineError('')
    // The switch answers at once; the rooms follow, with 读取中… at the end of the list until they do.
    if(!start)setOffline({rooms:[],page:0,hasMore:true})
    try{
      for(let read=0;hasMore&&read<6&&added<18;read++){
        const value=await window.api.community.followingPage(page+1)
        if(run!==offlineRun.current)return
        page=value.page;hasMore=value.hasMore
        for(const room of value.rooms)if(!known.has(room.roomId)){known.add(room.roomId);rooms.push(room);added++}
      }
    }catch(e){if(run===offlineRun.current)setOfflineError(errorText(e))}
    if(run!==offlineRun.current)return
    // What was read before a failed page stays; the button tries that page again.
    setOffline({rooms,page,hasMore});setOfflineBusy(false)
  }
  const commit=(next:FavoriteRoom[])=>{saveFavorites(next);setRemoveId(undefined)}
  const run=async(task:()=>Promise<void>)=>{
    if(lock.current)return
    lock.current=true;setBusy(true);setEditorError('')
    try{await task()}catch(e){if(alive.current)setEditorError(errorText(e))}finally{lock.current=false;if(alive.current)setBusy(false)}
  }
  const save=()=>run(async()=>{
    if(!input.trim())throw Error('请输入直播间号或链接')
    const info=await window.api.community.room(input)
    if(!alive.current)return
    if(favorites.some(f=>f.roomId===info.roomId && f.roomId!==editing))throw Error('该直播间已收藏')
    if(editing===null && favorites.length>=100)throw Error('最多收藏 100 个直播间')
    const favorite:FavoriteRoom={...(editing ? favoritesById.get(editing) : undefined),roomId:info.roomId,name:name.trim()||info.anchorName||`直播间 ${info.roomId}`}
    commit(editing===null?[...favorites,favorite]:favorites.map(f=>f.roomId===editing?favorite:f))
    // The room was just read in full: its avatar needs no lookup of its own, now or when the list is opened again.
    favoriteLookups.started(info.roomId,Date.now())
    favoriteLookups.finished(info.roomId,{liveStatus:info.liveStatus,...(info.titleUnavailable?{}:{title:info.title}),...(info.anchorFace?{anchorFace:info.anchorFace}:{})})
    setStatuses(s=>({...s,[info.roomId]:info}));setEditing(undefined)
  })
  const updateFavorite=(favorite:FavoriteRoom, patch:Partial<FavoriteRoom>)=>{
    try{commit(favorites.map(f=>f.roomId===favorite.roomId?{...f,...patch}:f))}
    catch(e){toast(errorText(e))}
  }
  const addFromFollowing=(roomId:number,anchorName:string)=>{
    try{
      if(favorites.length>=100)throw Error('最多收藏 100 个直播间')
      commit([...favorites,{roomId,name:anchorName}])
    }catch(e){toast(errorText(e))}
  }
  const removeFavorite=(roomId:number)=>{
    try{
      commit(favorites.filter(f=>f.roomId!==roomId))
      if(editing===roomId)setEditing(undefined)
    }catch(e){setRemoveId(undefined);toast(`移除收藏失败：${errorText(e)}`)}
  }
  const liveIds = useMemo(() => new Set(following?.rooms.map(room => room.roomId)), [following])
  const items = useMemo(() => {
    const failed = new Set(failures)
    const baseItems=mode==='favorites'?favorites.map(f=>({roomId:f.roomId,name:f.name,title:statuses[f.roomId]?.title??'',face:statuses[f.roomId]?.anchorFace,
      liveStatus:statuses[f.roomId]?.liveStatus,area:failed.has(f.roomId)?'状态获取失败':statuses[f.roomId]?.liveStatus!==undefined?`房间 ${f.roomId}`:'查询中…'}))
      // A room that went live since its page was read is already in the live list, which is the newer answer.
      :[...following?.rooms??[],...(following&&offline?offline.rooms.filter(room=>!liveIds.has(room.roomId)):[])]
    // Sorted after the open rooms' own status is laid over the looked-up one, so the order matches the labels shown.
    const rows = baseItems.map(item=>{
      const opened=roomsById.get(item.roomId),snapshot=liveRooms[item.roomId]
      const useSnapshot=snapshot && snapshot.updatedAt>=(mode==='following'?following?.fetchedAt??0:fetchedAt.current[item.roomId]??0)
      return {...item,title:(opened?.titleUnavailable ? undefined : opened?.title) ?? (useSnapshot && !snapshot.titleUnavailable ? snapshot.title : item.title),liveStatus:opened?.liveStatus??(useSnapshot?snapshot.liveStatus:item.liveStatus),
        // An avatar does not go out of date with the state: the 开播提醒's one saves this list a lookup.
        face:item.face||snapshot?.anchorFace}
    })
    return mode === 'favorites' ? showFavorites(rows, favorites) : byLiveStatus(rows)
  }, [mode, favorites, statuses, failures, following, offline, liveIds, roomsById, liveRooms])
  // Bilibili's own count, corrected by the rooms of the live list that are known here to have ended since.
  const notLive=following?Math.max(0,following.notLiveCount+items.filter(r=>liveIds.has(r.roomId)&&r.liveStatus!==1).length-following.rooms.filter(r=>r.liveStatus!==1).length):0
  const needle = query.toLowerCase()
  const visible=items.filter(r=>`${r.name} ${r.title} ${r.roomId}`.toLowerCase().includes(needle))
  const listed=items.length>0
  // A list that is already there needs no blank space to hold the scroll position.
  useEffect(()=>{if(listed)setHold(undefined)},[listed,mode])
  const [order,setOrder] = useState<{ base: FavoriteRoom[]; rows: (FavoriteRoom & {liveStatus?:number})[]; scroller: HTMLElement }>()
  const sortButton = useRef<HTMLButtonElement>(null), returning = useRef(false)
  useLayoutEffect(() => {
    if (order || !returning.current) return
    returning.current = false
    scrollParent(modes.current)?.scrollTo({ top: 0, behavior: 'instant' })
    sortButton.current?.focus({ preventScroll: true })
  }, [order])
  const finish = () => { returning.current = true; setOrder(undefined) }
  if (order) return <FavoriteOrder initial={order.rows} scroller={order.scroller} onCancel={finish} onSave={next => {
    if (JSON.stringify(order.base) !== JSON.stringify(readFavorites())) {
      toast('收藏已变化，请重新排序')
      finish()
      return
    }
    try { commit(next); finish() } catch (e) { toast(errorText(e)) }
  }}/>
  return <>
    <div ref={modes} className={`directory-modes${pinned?' is-pinned':''}`}>
      <Segmented label="直播列表页面" value={mode} disabled={busy} onChange={choose} options={[
        { value: 'favorites', label: <><Star size={14}/>我的收藏 <small>{favorites.length}</small></>, title: mode==='favorites'&&scrolled?'回到顶部':undefined },
        { value: 'following', label: <><Heart size={14}/>B 站关注</>, title: mode==='following'&&scrolled?'回到顶部':undefined },
        { value: 'discover', label: <><Search size={14}/>发现</> }]}/>
      {mode!=='discover' && <button type="button" className="icon-btn" disabled={loading||busy} aria-label="刷新直播列表" title="刷新开播状态" onClick={()=>{force.current=true;setRevision(n=>n+1)}}><RefreshCw size={16} className={loading?'spin':undefined}/></button>}
      {pinned&&onClose&&<button type="button" className="icon-btn directory-close" aria-label="关闭" title="关闭（Esc）" onClick={onClose}><X size={16}/></button>}</div>
    {mode === 'discover' ? <LiveDiscovery key={uid} rooms={rooms} liveRooms={liveRooms} favorites={favorites} onOpen={onDiscoverOpen ?? onAddRoom} preview={preview} /> : <>
    <label className="community-search"><Search size={16}/><input value={query} onChange={e=>{setRemoveId(undefined);setQuery(e.target.value)}} placeholder="搜索主播、标题或房间号" aria-label="搜索关注直播"/></label>
    {mode==='favorites' && <div className="directory-caption"><small>收藏只保存在本机</small>
      {favorites.length > 0 && <button ref={sortButton} type="button" className="favorite-sort" aria-label="置顶与排序" disabled={busy||editing!==undefined} onClick={() => {
        const scroller = scrollParent(modes.current)
        if (!scroller) return
        setRemoveId(undefined)
        const statuses = new Map(items.map(r => [r.roomId, r.liveStatus]))
        setOrder({ base: favorites, rows: favorites.map(r => ({ ...r, liveStatus: statuses.get(r.roomId) })), scroller })
      }}>置顶与排序</button>}
      <button type="button" disabled={busy||editing!==undefined} onClick={()=>{setEditing(null);setInput('');setName('')}}><Plus size={14}/>添加收藏</button></div>}
    {editing!==undefined && mode==='favorites' && <form className="favorite-editor" onSubmit={e=>{e.preventDefault();void save()}}><div><strong>{editing===null?'添加直播间':'编辑收藏'}</strong><button type="button" className="icon-btn" aria-label="取消编辑收藏" disabled={busy} onClick={()=>setEditing(undefined)}><X size={14}/></button></div>
      <label>直播间号或链接<input aria-label="收藏直播间号或链接" autoFocus value={input} disabled={busy} onChange={e=>setInput(e.target.value)} maxLength={2048}/></label>
      <label>收藏名称<input aria-label="收藏名称" placeholder="留空使用主播昵称" value={name} disabled={busy} onChange={e=>setName(e.target.value)} maxLength={80}/></label>
      {editorError && <div className="community-error" role="alert">{editorError}</div>}
      <button type="submit" className="primary" disabled={busy||!input.trim()}>{busy?'查询中…':'保存'}</button></form>}
    {/* A failed read, above the list it would have filled (as 发现 says its own): below it, it was out of sight. */}
    {error && <div className="community-error" role="alert">{error}</div>}
    {mode==='following' && !uid?<div className="community-empty"><span><Heart size={24}/></span><h3>登录后显示 B 站关注</h3><button type="button" className="primary" onClick={onLogin}><QrCode size={14}/>扫码登录</button></div>:<>
      {mode==='following' && following && <div className="directory-caption"><small>{items.filter(r=>r.liveStatus===1).length} 个直播中，{notLive} 个未开播</small>
        {/* A switch with one fixed label: on means they are listed. (It was a button whose label named the next action.) */}
        {(notLive>0||offline) && <label className="settings-toggle directory-offline" title="同时显示未开播的关注">显示未开播<input type="checkbox" aria-label="显示未开播的关注" checked={!!offline}
          onChange={event=>{if(event.target.checked)void loadOffline();else{offlineRun.current++;setOffline(undefined);setOfflineBusy(false)}}}/></label>}</div>}
      {loading && !items.length?<div className="community-loading"><LoaderCircle size={20} className="spin"/>加载中…</div>:<div className="following-list" ref={cards}>{visible.map(room=>{
        const opened=roomsById.has(room.roomId),saved=favoritesById.get(room.roomId)
        const avatar=<span className="following-avatar">{room.face?<ThumbnailImage src={room.face} pixels={96} alt="" loading="lazy"/>:avatarInitial(room.name)}<i aria-hidden/></span>
        // Replace the open/close target too: neither its check mark nor its click belongs to the question.
        if(saved && removeId===room.roomId)return <article key={room.roomId} className="directory-row favorite-removal" data-live-status={room.liveStatus}>
          {avatar}
          <span className="following-copy">
            <strong><span className="following-name" title={room.name}>{room.name}</span></strong>
            <span>移除本机收藏？</span>
            <small>不影响 B 站关注</small>
          </span>
          <ConfirmActions label={`移除收藏 ${room.name}（房间 ${room.roomId}）`} action="确认移除"
            onCancel={()=>setRemoveId(undefined)} onConfirm={()=>removeFavorite(room.roomId)}/>
        </article>
        // Opened rooms toggle closed. The second half of a double click never does: it would undo the open it just caused.
        const closable=opened&&!preview&&onCloseRoom!==undefined
        // In the focus navigation an open room's card leads to its preview instead; nothing is closed from there.
        const previewable=opened&&preview
        const isOpening=!opened&&opening.has(room.roomId)
        return <article key={room.roomId} className="directory-row"><button type="button" className={`following-card${closable||previewable?' is-opened':''}${landed.has(room.roomId)?' just-opened':''}`} data-live-status={room.liveStatus} disabled={busy||(opened&&!preview&&!closable)}
          aria-label={closable?`关闭直播间 ${room.name}`:undefined} title={closable?'点击关闭':undefined} aria-busy={isOpening||undefined}
          onContextMenu={opened?event=>openRoomMenu(room.roomId,event):undefined}
          onClick={event=>{
            if(closable){if(event.detail<2)onCloseRoom?.(room.roomId);return}
            if(lock.current)return
            openCard(room.roomId,room.name,!opened)
          }}>
          {avatar}
          <span className="following-copy"><strong>{mode==='favorites' && saved?.pinned && <Pin className="favorite-pin-mark" size={12} aria-label="已置顶"/>}<span className="following-name" title={room.name}>{room.name}</span><small>{room.liveStatus===1?'直播中':room.liveStatus===2?'轮播中':room.liveStatus===0?'未开播':'—'}</small></strong><span>{room.title}</span><small>{room.area||`房间 ${room.roomId}`}</small></span>{closable
            ?<span className="following-enter is-toggle"><span className="when-idle"><Check size={16}/><small>已打开</small></span><span className="when-hover"><X size={16}/><small>关闭</small></span></span>
            :previewable?<span className="following-enter is-toggle is-preview"><span className="when-idle"><Check size={16}/><small>已打开</small></span><span className="when-hover"><Eye size={16}/><small>预览</small></span></span>
            :isOpening?<span className="following-enter is-opening"><span className="enter-icons"><ArrowUpRight size={16}/><LoaderCircle size={16} className="spin"/></span><small>打开中</small></span>
            :<span className="following-enter">{opened?<Check size={16}/>:<ArrowUpRight size={16}/>}<small>{opened?'已打开':'打开'}</small></span>}
        </button>
        <div className="favorite-tools">{mode==='favorites'&&saved?<>
          <button type="button" className="icon-btn" aria-label={`编辑收藏 ${room.name}`} disabled={busy} onClick={()=>{setEditing(room.roomId);setInput(String(room.roomId));setName(room.name)}}><Pencil size={14}/></button>
          <PopMenu className="favorite-reminders" label={`${room.name} 的提醒`} disabled={busy}
            title={saved.appOnly?'开播与动态提醒（仅应用内）':'设置开播与动态提醒'}
            items={[
              {label:'开播提醒',checked:saved.live!==false,note:liveNote,keepOpen:true,onSelect:()=>updateFavorite(saved,{live:saved.live===false})},
              {label:'动态提醒',checked:saved.dynamics!==false,note:dynamicNote,keepOpen:true,onSelect:()=>updateFavorite(saved,{dynamics:saved.dynamics===false})},
              {label:'仅在应用内提醒',checked:!!saved.appOnly,keepOpen:true,onSelect:()=>updateFavorite(saved,{appOnly:!saved.appOnly})},
            ]}>{(saved.live===false || !live?.enabled || (!live.favorites && !live.opened)) && (saved.dynamics===false || !settings?.dynamicReminders.enabled)?<BellOff size={14}/>:<Bell size={14}/>}<span>提醒</span></PopMenu>
          <button type="button" className="icon-btn danger" aria-label={`移除收藏 ${room.name}`} disabled={busy} title="移除收藏" onClick={()=>setRemoveId(room.roomId)}><Trash2 size={14}/></button>
        </>:<button type="button" className="icon-btn favorite-star" aria-label={`${saved?'取消收藏':'收藏'} ${room.name}`} aria-pressed={!!saved} disabled={busy}
          onClick={()=>saved?setRemoveId(room.roomId):addFromFollowing(room.roomId,room.name)}><Star size={16}/></button>}</div></article>
      })}</div>}
      {!visible.length && !loading && !offlineBusy && <div className="directory-empty"><Star size={24}/><h3>{query?'没有匹配的直播间':mode==='favorites'?'暂无收藏':notLive>0&&!offline?'关注的主播都没在直播':'没有关注的直播间'}</h3>{!query && mode==='favorites' && <p>点「添加收藏」输入房间号，或在「B 站关注」里点星标。</p>}
        {!query && mode==='following' && notLive>0 && !offline && <p>打开上面的「显示未开播」查看他们的直播间。</p>}</div>}
      {mode==='following' && offline && (offline.hasMore||offlineBusy) && <button type="button" className="directory-more" disabled={offlineBusy} onClick={()=>void loadOffline(offline)}>{offlineBusy?<><LoaderCircle size={14} className="spin"/>读取中…</>:'加载更多未开播'}</button>}
      {mode==='following' && offline && offlineError && <div className="community-error" role="alert">{offlineError}</div>}
    </>}
    {hold!==undefined && <div aria-hidden style={{height:hold}}/>}
    {visible.length>0 && <DirectoryFooter shown={visible.length} live={visible.filter(room=>room.liveStatus===1).length}/>}
    </>}
  </>
}
