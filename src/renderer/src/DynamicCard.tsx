import { DYNAMIC_KIND_LABELS, type DynamicContent, type DynamicItem } from '@shared/dynamics'
import { ExternalLink, MonitorPlay, Play } from '@icons'
import { type CSSProperties, memo, useLayoutEffect, useRef, useState } from 'react'
import { ThumbnailImage } from './ThumbnailImage'

/** "刚刚", "5 分钟前", "3 小时前", then the date. Refreshed by the feed once a minute, not every second. */
export function relativeTime(at: number, now: number): string {
  if (!at) return ''
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} 小时前`
  const date = new Date(at), today = new Date(now)
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  return date.getFullYear() === today.getFullYear() ? `${date.getMonth() + 1}月${date.getDate()}日 ${time}` : `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}

/** Six lines, then "展开". Only measured text decides whether the button is there. */
function DynamicText({ text }: { text: string }) {
  const box = useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = useState(false), [clamped, setClamped] = useState(false)
  useLayoutEffect(() => {
    const el = box.current
    if (el && !expanded) setClamped(el.scrollHeight > el.clientHeight + 1)
  }, [text, expanded])
  return <>
    <p ref={box} className={`dynamic-text${expanded ? ' is-expanded' : ''}`}>{text}</p>
    {(clamped || expanded) && <button type="button" className="dynamic-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : '展开'}</button>}
  </>
}

/** Pictures and covers open the dynamic itself in the system browser (the main window hands https links over). */
function DynamicMedia({ item }: { item: DynamicContent }) {
  const label = `在 B 站查看 ${item.name} 的${DYNAMIC_KIND_LABELS[item.kind]}`
  if (item.video) return <a className="dynamic-video" href={item.url} target="_blank" rel="noreferrer" aria-label={label}>
    {item.video.cover ? <ThumbnailImage src={item.video.cover} pixels={640} crop={false} alt="" loading="lazy" draggable={false}/> : <span className="dynamic-video-empty"/>}
    <span className="dynamic-video-play" aria-hidden><Play size={18}/></span>
    {item.video.duration && <small>{item.video.duration}</small>}
  </a>
  if (item.live?.cover) return <a className="dynamic-video is-live" href={item.url} target="_blank" rel="noreferrer" aria-label={label}>
    <ThumbnailImage src={item.live.cover} pixels={640} crop={false} alt="" loading="lazy" draggable={false}/>
    <small>直播推荐</small>
  </a>
  if (!item.images.length) return null
  const single = item.images.length === 1
  const cols = single ? 1 : item.images.length <= 4 ? 2 : 3
  return <a className={`dynamic-images${single ? ' is-single' : ''}`} style={{ '--cols': cols } as CSSProperties} href={item.url} target="_blank" rel="noreferrer" aria-label={`${label}（${item.images.length} 张图）`}>
    {item.images.map((image, index) => <ThumbnailImage key={`${index}:${image.url}`} src={image.url} pixels={single ? 640 : 240} crop={!single} alt="" loading="lazy" draggable={false}
      {...(single && image.width && image.height ? { width: image.width, height: image.height } : {})}/>)}
  </a>
}

function DynamicBody({ item }: { item: DynamicContent }) {
  return <>
    {item.title && <h4 className="dynamic-title">{item.title}</h4>}
    {item.text.trim() && <DynamicText text={item.text}/>}
    <DynamicMedia item={item}/>
  </>
}

export const DynamicCard = memo(function DynamicCard({ item, now, unread, arriving, liveRoomId, onOpenRoom }: {
  item: DynamicItem
  /** Minute-rounded, so a card re-renders once a minute at most for its time. */
  now: number
  unread: boolean
  /** Arrived while the tab was open: plays the entrance once. */
  arriving: boolean
  /** The favorite's room when the author is live right now. */
  liveRoomId?: number
  onOpenRoom: (roomId: number) => void
}) {
  const time = relativeTime(item.publishedAt, now)
  return <article className={`dynamic-card${arriving ? ' is-arriving' : ''}`} data-kind={item.kind} data-unread={unread || undefined} data-dynamic-id={item.id}>
    <header className="dynamic-head">
      <span className="dynamic-face" aria-hidden>{item.face ? <ThumbnailImage src={item.face} pixels={72} alt="" loading="lazy" draggable={false}/> : item.name.slice(0, 1)}</span>
      <span className="dynamic-meta">
        <strong>{item.name}</strong>
        <small>{[time, item.kind === 'forward' ? '转发' : DYNAMIC_KIND_LABELS[item.kind], item.pinned ? '置顶' : ''].filter(Boolean).join(' · ')}</small>
      </span>
      {unread && <i className="dynamic-new" title="新动态">新</i>}
    </header>
    <DynamicBody item={item}/>
    {item.kind === 'forward' && <div className="dynamic-origin">
      {item.origin ? <><strong className="dynamic-origin-name">@{item.origin.name}</strong><DynamicBody item={item.origin}/></>
        : <p className="dynamic-missing">{item.origin === null ? '原动态已删除' : '无法显示原动态，可在 B 站查看'}</p>}
    </div>}
    {item.kind === 'other' && !item.text && !item.title && !item.images.length && <p className="dynamic-missing">暂不支持显示这类动态，可在 B 站查看</p>}
    <footer className="dynamic-actions">
      <a href={item.url} target="_blank" rel="noreferrer"><ExternalLink size={13} aria-hidden/>在 B 站打开</a>
      {liveRoomId !== undefined && <button type="button" className="dynamic-live" onClick={() => onOpenRoom(liveRoomId)}><MonitorPlay size={13} aria-hidden/>进入直播间</button>}
    </footer>
  </article>
})
