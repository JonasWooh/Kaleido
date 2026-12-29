import { DYNAMIC_KIND_LABELS, type DynamicContent, type DynamicItem } from '@shared/dynamics'
import { ExternalLink, MonitorPlay, Play } from '@icons'
import { type CSSProperties, memo, type SyntheticEvent, useEffect, useRef, useState } from 'react'
import { DynamicCommentButton, DynamicLikeButton } from './DynamicActions'
import { EmoteText } from './EmoteText'
import { showImages } from './ImageViewer'
import { avatarInitial, ThumbnailImage } from './ThumbnailImage'

/** Pictures fade in once decoded. A DOM attribute, so loading never re-renders the card. */
const shown = (event: SyntheticEvent<HTMLImageElement>): void => { event.currentTarget.setAttribute('data-loaded', '') }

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
function DynamicText({ text, emotes, full = false }: { text: string; emotes?: DynamicContent['emotes']; full?: boolean }) {
  const box = useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = useState(full), [clamped, setClamped] = useState(false)
  // Measured once the text has real layout: a card scrolled out of view skips layout (content-visibility), and a
  // forced read there can report a clamp that is not on screen.
  useEffect(() => {
    const el = box.current
    if (!el || expanded) return
    const check = (): void => { if (el.clientHeight > 0) setClamped(el.scrollHeight > el.clientHeight + 1) }
    const observer = new ResizeObserver(check)
    observer.observe(el)
    return () => observer.disconnect()
  }, [text, expanded])
  return <>
    <p ref={box} className={`dynamic-text${expanded ? ' is-expanded' : ''}`}><EmoteText text={text} emotes={emotes} className="dynamic-emote"/></p>
    {!full && (clamped || expanded) && <button type="button" className="dynamic-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : '展开'}</button>}
  </>
}

/**
 * A video cover opens the dynamic in the system browser (the main window hands https links over). A 直播推荐 cover
 * opens its room here, like 进入直播间: the room is what the card points at, and this app is where rooms are watched.
 */
function DynamicMedia({ item, onOpenRoom }: { item: DynamicContent; onOpenRoom: (roomId: number) => void }) {
  const label = `在 B 站查看 ${item.name} 的${DYNAMIC_KIND_LABELS[item.kind]}`
  if (item.video) return <a className="dynamic-video" href={item.url} target="_blank" rel="noreferrer" aria-label={label}>
    {item.video.cover ? <ThumbnailImage src={item.video.cover} pixels={640} crop={false} alt="" loading="lazy" draggable={false} onLoad={shown}/> : <span className="dynamic-video-empty"/>}
    <span className="dynamic-video-play" aria-hidden><Play size={18}/></span>
    {item.video.duration && <small>{item.video.duration}</small>}
  </a>
  const live = item.live
  if (live?.cover) return <button type="button" className="dynamic-video is-live" aria-label={`打开 ${item.name} 的直播间`} title="打开直播间" onClick={() => onOpenRoom(live.roomId)}>
    <ThumbnailImage src={live.cover} pixels={640} crop={false} alt="" loading="lazy" draggable={false} onLoad={shown}/>
    <span className="dynamic-video-play" aria-hidden><MonitorPlay size={16}/></span>
    <small>直播推荐</small>
  </button>
  if (!item.images.length) return null
  const single = item.images.length === 1
  const cols = single ? 1 : item.images.length <= 4 ? 2 : 3
  const urls = item.images.map(image => image.url)
  // Pictures open in the viewer, growing out of the one clicked; the post itself is 「在 B 站打开」.
  return <div className={`dynamic-images${single ? ' is-single' : ''}`} style={{ '--cols': cols } as CSSProperties} role="group" aria-label={`${label}（${item.images.length} 张图）`}>
    {item.images.map((image, index) => <button type="button" key={`${index}:${image.url}`} aria-label={`查看第 ${index + 1} 张图片`} title="查看大图"
      onClick={event => showImages(urls, index, [...(event.currentTarget.parentElement?.children ?? [])].map(button => button.querySelector('img') ?? button))}>
      <ThumbnailImage src={image.url} pixels={single ? 640 : 240} crop={!single} alt="" loading="lazy" draggable={false} onLoad={shown}
        {...(single && image.width && image.height ? { width: image.width, height: image.height } : {})}/>
    </button>)}
  </div>
}

function DynamicBody({ item, full = false, onOpenRoom }: { item: DynamicContent; full?: boolean; onOpenRoom: (roomId: number) => void }) {
  return <>
    {item.title && <h4 className="dynamic-title">{item.title}</h4>}
    {item.text.trim() && <DynamicText text={item.text} emotes={item.emotes} full={full}/>}
    <DynamicMedia item={item} onOpenRoom={onOpenRoom}/>
    {item.partial && !item.text.trim() && !item.title && !item.images.length && <p className="dynamic-missing">未能读取正文，可在 B 站查看</p>}
  </>
}

export const DynamicCard = memo(function DynamicCard({ item, now, unread, arriving, liveRoomId, full = false, onOpenRoom, onComments }: {
  item: DynamicItem
  /** Minute-rounded, so a card re-renders once a minute at most for its time. */
  now: number
  unread: boolean
  /** Arrived while the tab was open: plays the entrance once. */
  arriving: boolean
  /** The favorite's room when the author is live right now. */
  liveRoomId?: number
  /** All of the text at once (the comments page), instead of six lines and 展开. */
  full?: boolean
  onOpenRoom: (roomId: number) => void
  /** Opens the comments. Full cards without a comment target still have their like button. */
  onComments?: (item: DynamicItem) => void
}) {
  const time = relativeTime(item.publishedAt, now)
  return <article className={`dynamic-card${arriving ? ' is-arriving' : ''}`} data-kind={item.kind} data-unread={unread || undefined} data-dynamic-id={item.id}>
    <header className="dynamic-head">
      <span className="dynamic-face" aria-hidden>{item.face ? <ThumbnailImage src={item.face} pixels={72} alt="" loading="lazy" draggable={false} onLoad={shown}/> : avatarInitial(item.name)}</span>
      <span className="dynamic-meta">
        <strong>{item.name}</strong>
        <small>{[time, item.kind === 'forward' ? '转发' : DYNAMIC_KIND_LABELS[item.kind], item.pinned ? '置顶' : ''].filter(Boolean).join(' · ')}</small>
      </span>
      {unread && <i className="dynamic-new" title="新动态">新</i>}
    </header>
    <DynamicBody item={item} full={full} onOpenRoom={onOpenRoom}/>
    {item.kind === 'forward' && <div className="dynamic-origin">
      {item.origin ? <><strong className="dynamic-origin-name">@{item.origin.name}</strong><DynamicBody item={item.origin} full={full} onOpenRoom={onOpenRoom}/></>
        : <p className="dynamic-missing">{item.origin === null ? '原动态已删除' : '原动态无法显示'}</p>}
    </div>}
    {item.kind === 'other' && !item.text && !item.title && !item.images.length && <p className="dynamic-missing">暂不支持这类动态，可在 B 站查看</p>}
    <footer className="dynamic-actions">
      {(full || onComments) && <DynamicLikeButton item={item}/>}
      {onComments && <DynamicCommentButton item={item} onOpen={onComments}/>}
      <span className="dynamic-actions-end">
        {liveRoomId !== undefined && <button type="button" className="dynamic-live" onClick={() => onOpenRoom(liveRoomId)}><MonitorPlay size={14} aria-hidden/>进入直播间</button>}
        <a href={item.url} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden/>在 B 站打开</a>
      </span>
    </footer>
  </article>
})
