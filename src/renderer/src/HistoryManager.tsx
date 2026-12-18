import type { ArchivedRoom } from '@shared/types'
import { Database, LoaderCircle, RefreshCw, Trash2 } from '@icons'
import { useEffect, useRef, useState } from 'react'
import { errorMessage } from './toasts'
import { ConfirmActions } from './ConfirmActions'
import { HISTORY_KEEP_DAYS, keepChangeRemoves } from '../../shared/settings'
type Question = { roomId: number; kind: 'delete' } | { roomId: number; kind: 'keep'; days: number | null }
const bytes=(n:number)=>n<1024?`${n} B`:n<1048576?`${(n/1024).toFixed(1)} KB`:`${(n/1048576).toFixed(1)} MB`
/** `keepDays`: the limit for every room as it is saved now, which a room without one of its own follows. */
export function HistoryManager({keepDays}:{keepDays:number}) {
  const [keepRooms,setKeepRooms]=useState<Record<string,number>>({}),[question,setQuestion]=useState<Question>()
  useEffect(()=>{let live=true;window.api.settings.get().then(s=>{if(live)setKeepRooms(s.historyKeepRooms??{})}).catch(()=>{});return()=>{live=false}},[])
  const keep=async(roomId:number,days:number|null,sure=false)=>{
    const before=keepRooms[roomId]??keepDays,after=days??keepDays
    // A shorter limit removes records at once and for good, so it is asked about first; anything else just applies.
    if(!sure&&keepChangeRemoves(before,after)){setQuestion({kind:'keep',roomId,days});return}
    setQuestion(undefined);setError('')
    try{setKeepRooms((await window.api.settings.keepRoom(roomId,days)).historyKeepRooms??{})}catch(e){setError(errorMessage(e))}
  }
  const [rooms,setRooms]=useState<ArchivedRoom[]>(),[error,setError]=useState(''),[revision,setRevision]=useState(0)
  const [loading,setLoading]=useState(false),[deleting,setDeleting]=useState<number>()
  const [query,setQuery]=useState(''),[limit,setLimit]=useState(50)
  const generation=useRef(0),lock=useRef(false)
  const refresh=()=>{setQuestion(undefined);generation.current++;setRevision(n=>n+1)}
  useEffect(()=>{
    const current=++generation.current;setLoading(true);setError('')
    window.api.history.rooms().then(value=>{if(current===generation.current)setRooms(value)})
      .catch(e=>{if(current===generation.current)setError(errorMessage(e))}).finally(()=>{if(current===generation.current)setLoading(false)})
    return()=>{generation.current++}
  },[revision])
  const clear=async(roomId:number)=>{
    if(lock.current)return
    lock.current=true;setQuestion(undefined);setDeleting(roomId);setError('')
    const current=generation.current
    try{
      await window.api.history.clear(roomId)
      if(current===generation.current)refresh()
    }catch(e){if(current===generation.current)setError(errorMessage(e))}
    finally{lock.current=false;setDeleting(undefined)}
  }
  const visible=rooms?.filter(r=>`${r.name} ${r.roomId}`.toLowerCase().includes(query.toLowerCase()))??[]
  return <section className="archive-manager">
    <div className="settings-section-heading"><div><Database size={16}/><h3>已保存的直播间</h3>{rooms && <small>{rooms.length} 个 · {rooms.reduce((n,r)=>n+r.count,0).toLocaleString()} 条</small>}</div><button type="button" className="icon-btn" aria-label="刷新本地存储列表" disabled={loading||Boolean(deleting)} onClick={refresh}><RefreshCw size={16} className={loading?'spin':undefined}/></button></div>
    <p className="hint">包括已关闭的直播间。</p>
    {rooms && (rooms.length>5 || query) && <input className="archive-search" aria-label="搜索已存储直播间" placeholder="搜索主播或房间号" value={query} onChange={e=>{setQuestion(undefined);setQuery(e.target.value);setLimit(50)}}/>}
    {!rooms && loading && <p className="archive-empty"><LoaderCircle size={16} className="spin"/>加载中…</p>}
    {rooms && !visible.length && <p className="archive-empty">{query?'没有匹配的直播间':'暂无已保存的记录'}</p>}
    <div className="archive-room-list">{visible.slice(0,limit).map(room=><article className="archive-room" key={room.roomId} data-archive-room={room.roomId}>
      {question?.roomId===room.roomId ? <div className="archive-confirm">
        <div className="archive-info">
          <strong title={room.name||`直播间 ${room.roomId}`}>{room.name||`直播间 ${room.roomId}`}</strong>
          <small>{room.count.toLocaleString()} 条 · {bytes(room.contentBytes)}</small>
          <small role="status">{question.kind==='keep'
            ? <>房间 {room.roomId} 早于 {question.days??keepDays} 天的记录会被删除，无法恢复。</>
            : room.temporary ? <>原记录盘未连接，仅删除房间 {room.roomId} 的临时记录，无法恢复。</>
            : <>删除房间 {room.roomId} 的全部记录，无法恢复。</>}</small>
        </div>
        <ConfirmActions label={`房间 ${room.roomId} 的本地记录`} action={question.kind==='keep'?'确认更改':'确认删除'}
          onCancel={()=>setQuestion(undefined)}
          onConfirm={()=>question.kind==='keep'?void keep(room.roomId,question.days,true):void clear(room.roomId)}/>
      </div> : <>
      <div className="archive-info"><strong title={room.name||`直播间 ${room.roomId}`}>{room.name||`直播间 ${room.roomId}`}</strong><small>房间 {room.roomId} · {room.count.toLocaleString()} 条 · {bytes(room.contentBytes)}</small><small>最后一条 {room.lastTs?new Date(room.lastTs).toLocaleString('zh-CN'):'未知'}</small></div>
      <select className="archive-keep" aria-label={`房间 ${room.roomId} 的保留期限`} value={keepRooms[room.roomId]??-1} disabled={Boolean(deleting)||loading} onChange={e=>void keep(room.roomId,Number(e.target.value)<0?null:Number(e.target.value))}>
        <option value={-1}>跟随全局（{keepDays?`${keepDays} 天`:'全部保留'}）</option>
        {[...new Set([...HISTORY_KEEP_DAYS,...(keepRooms[room.roomId]!==undefined?[keepRooms[room.roomId]]:[])])].sort((a,b)=>a-b).map(days=><option key={days} value={days}>{days?`最近 ${days} 天`:'永久保留'}</option>)}
      </select>
      <button type="button" disabled={Boolean(deleting)||loading} aria-label={`清理房间 ${room.roomId} 的历史`} onClick={()=>setQuestion({kind:'delete',roomId:room.roomId})}><Trash2 size={14}/>{deleting===room.roomId?'删除中…':'删除'}</button>
      </>}
    </article>)}</div>
    {visible.length>limit && <button type="button" className="community-more" onClick={()=>setLimit(n=>n+50)}>显示更多</button>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>
}
