import { DYNAMIC_KIND_LABELS, dynamicUrl } from '@shared/dynamics'
import { RECENT_NOTICE_LIMIT, type RecentNotice } from '@shared/live'
import { Bell, ChevronRight, ExternalLink, LoaderCircle, Newspaper, Radio, Settings } from '@icons'
import { useEffect, useMemo, useState } from 'react'
import { errorMessage } from './toasts'
import { useDynamicDetail, type DetailHost } from './useDynamicDetail'
import { useDynamicsState } from './useDynamics'

const PAGE = 40
const statuses = { live: '直播中', ended: '已下播', unknown: '曾开播' }
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })

/** Only while the tab is on screen. A batch of room updates needs at most one read per frame. */
function useRecent(uid: number) {
  const [items, setItems] = useState<RecentNotice[]>()
  const [error, setError] = useState<string>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let frame = 0, version = 0
    const read = () => {
      frame = 0
      const id = ++version
      void window.api.live.recent(uid).then(result => {
        if (version === id) { setItems(result); setError(undefined) }
      }).catch(reason => { if (version === id) setError(errorMessage(reason)) })
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(read) }
    const stopLive = window.api.live.onStarted(schedule)
    const stopDynamics = window.api.dynamics.onNotice(schedule)
    const stopRooms = window.api.live.onRooms(schedule)
    schedule()
    return () => { version++; cancelAnimationFrame(frame); stopLive(); stopDynamics(); stopRooms() }
  }, [uid, retry])
  return { items, error, reload: () => setRetry(n => n + 1) }
}

export default function RecentReminders(props: DetailHost & { onOpenSettings: () => void; onImportant: () => void }) {
  const { items, error, reload } = useRecent(props.uid)
  // Observe the existing cache for exact card targets and changes to likes. This never refreshes the feed or marks it read.
  const state = useDynamicsState()
  const cards = useMemo(() => new Map(state?.items.map(item => [item.id, item])), [state?.items])
  const { root, now, openRoom, openDetail, layer } = useDynamicDetail(state, props)
  const [limit, setLimit] = useState(PAGE)
  const today = new Date(now).toDateString()
  return <div ref={root} className="recent-reminders">
    {layer}
    <div className="recent-heading"><span>本次运行的最近 {RECENT_NOTICE_LIMIT} 条提醒</span>
      <button type="button" className="recent-important" onClick={() => props.onImportant()}>重要消息</button>
      <button type="button" className="icon-btn" aria-label="提醒设置" title="提醒设置" onClick={props.onOpenSettings}><Settings size={16}/></button>
    </div>
    {error && <div role="alert" className="recent-error">读取提醒失败，{error}<button type="button" onClick={reload}>重试</button></div>}
    {!items && !error && <div className="community-loading" role="status"><LoaderCircle className="spin" size={20}/>加载中…</div>}
    {items?.length === 0 && !error && <div className="community-empty"><span><Bell size={24}/></span><h3>暂无提醒</h3><p>开播和动态提醒会显示在这里。</p></div>}
    {items?.slice(0, limit).map(item => {
      const live = item.type === 'live'
      const Icon = live ? Radio : Newspaper
      const label = live ? statuses[item.status] : (item.summary ? '离线期间 · ' : '') + DYNAMIC_KIND_LABELS[item.kind]
      const title = item.title || (live ? `直播间 ${item.roomId}` : '查看动态')
      const at = new Date(item.at)
      const day = today === at.toDateString() ? '' : `${at.getMonth()+1}月${at.getDate()}日 `
      const card = live ? undefined : cards.get(item.id)
      const external = !live && !card && !!state
      const body = <>
        <Icon className="recent-kind" size={16} aria-hidden/>
        <span className="recent-copy"><span className="recent-line"><strong>{item.name}</strong><span>{label}</span>
          <time dateTime={at.toISOString()}>{day}{clock.format(at)}</time></span>
          <span className="recent-title">{title}</span></span>
        {external ? <ExternalLink size={14} aria-hidden/> : <ChevronRight size={14} aria-hidden/>}
      </>
      const hint = `${item.name} · ${title}`
      if (external) return <a key={item.key} className="recent-notice" data-dynamic-id={item.id} href={dynamicUrl(item.id)}
        title={`${hint}（在 B 站打开）`} aria-label={`${hint}，在 B 站打开`} target="_blank" rel="noreferrer">{body}</a>
      return <button type="button" key={item.key} className="recent-notice" data-status={live ? item.status : undefined}
        data-dynamic-id={live ? undefined : item.id} title={live ? `${hint}（直播间 ${item.roomId}）` : hint}
        disabled={!live && !card} onClick={() => { if (live) openRoom(item.roomId); else if (card) openDetail(card) }}>{body}</button>
    })}
    {items && items.length > limit && <button type="button" className="recent-more" onClick={() => setLimit(n => n + PAGE)}>显示更多提醒</button>}
  </div>
}
