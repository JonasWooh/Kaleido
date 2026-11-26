import { compareDynamicIds, newerId, type DynamicAuthor, type DynamicItem, type DynamicsState } from '@shared/dynamics'
import type { LiveRoomSnapshot } from '@shared/live'
import { Bell, LoaderCircle, Newspaper, QrCode, RefreshCw, Settings } from '@icons'
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DynamicCard } from './DynamicCard'
import { ThumbnailImage } from './ThumbnailImage'
import { errorMessage } from './toasts'

type KindFilter = 'all' | 'video' | 'draw' | 'forward'
const FILTERS: { id: KindFilter; label: string }[] = [{ id: 'all', label: '全部' }, { id: 'video', label: '视频' }, { id: 'draw', label: '图文' }, { id: 'forward', label: '转发' }]
const matches = (filter: KindFilter, item: DynamicItem): boolean =>
  filter === 'all' || (filter === 'draw' ? item.kind === 'draw' || item.kind === 'word' || item.kind === 'article' : item.kind === filter)
/** Cards rendered at first, and added each time the end of the list scrolls into view. */
const PAGE = 60
/** The top of the list has to stay in view this long before what is shown counts as read. */
const READ_AFTER_MS = 1500
const minute = (at: number): number => Math.floor(at / 60_000) * 60_000
const clock = (at: number): string => new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
/** Every card already put on screen once in this run: reopening the tab never plays their entrance again. */
const shown = new Set<string>()

function Empty({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return <div className="community-empty dynamic-empty"><span><Newspaper size={26}/></span><h3>{title}</h3>{detail && <p>{detail}</p>}{children}</div>
}

function AuthorButton({ author, face, selected, onSelect }: { author: DynamicAuthor; face?: string; selected: boolean; onSelect: (uid: number) => void }) {
  const notes = [author.unread ? `${author.unread} 条新动态` : '', author.followed === false ? '未关注' : '', author.muted ? '已关闭动态提醒' : ''].filter(Boolean)
  const title = author.followed === false ? `${author.name}：未关注，收不到新动态提醒` : author.muted ? `${author.name}：已关闭这个收藏的动态提醒` : author.name
  return <button type="button" className={`dynamic-author${author.followed === false ? ' is-unfollowed' : ''}${author.muted ? ' is-muted' : ''}`} aria-pressed={selected}
    aria-label={[author.name, ...notes].join('，')} title={title} onClick={() => onSelect(author.uid)}>
    {face ? <ThumbnailImage src={face} pixels={80} alt="" loading="lazy" draggable={false}/> : <span aria-hidden>{author.name.slice(0, 1)}</span>}
    {author.unread > 0 && !author.muted && <i aria-hidden/>}
  </button>
}

/** The 动态 tab of the 直播列表 drawer. Read-only: it shows favorites' dynamics and links to them on Bilibili. */
export default function DynamicsFeed({ uid, state, liveRooms, onOpenRoom, onLogin, onOpenSettings, onEnable, onClose }: {
  /** The logged-in account; 0 when nobody is. */
  uid: number
  state?: DynamicsState
  /** Whether a favorite is live right now, from the live monitor. */
  liveRooms: Record<number, LiveRoomSnapshot>
  onOpenRoom: (roomId: number) => Promise<void>
  onLogin: () => void
  onOpenSettings: () => void
  /** Turns the feature on (Settings → 提醒 has the same switch). */
  onEnable: () => Promise<void>
  /** Closes the drawer, after 进入直播间. */
  onClose: () => void
}) {
  const [author, setAuthor] = useState<number>()
  const [filter, setFilter] = useState<KindFilter>('all')
  const [limit, setLimit] = useState(PAGE)
  const [now, setNow] = useState(() => minute(Date.now()))
  const [busy, setBusy] = useState<'refresh' | 'more' | 'enable'>()
  const [message, setMessage] = useState<string>()
  const [error, setError] = useState<string>()
  const [reading, setReading] = useState<number>()
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => { const timer = setInterval(() => setNow(minute(Date.now())), 60_000); return () => clearInterval(timer) }, [])
  useEffect(() => { setLimit(PAGE) }, [author, filter])

  // Where "以上是新动态" goes is fixed when the list first shows: marking read must not move it while it is being read.
  const listing = state?.status === 'ok' || state?.status === 'paused'
  const marks = useRef<Pick<DynamicsState, 'readMark' | 'authorRead'>>(undefined)
  if (state && listing && !marks.current) marks.current = { readMark: state.readMark, authorRead: { ...state.authorRead } }
  const isNew = useCallback((item: DynamicItem): boolean => {
    const mark = marks.current && newerId(marks.current.readMark, marks.current.authorRead[item.uid])
    return mark !== undefined && compareDynamicIds(item.id, mark) > 0
  }, [])

  const authors = state?.authors ?? []
  const byUid = useMemo(() => new Map(authors.map(a => [a.uid, a])), [authors])
  const selected = author === undefined ? undefined : byUid.get(author)
  useEffect(() => { if (author !== undefined && state && !byUid.has(author)) setAuthor(undefined) }, [author, byUid, state])
  const items = useMemo(() => (state?.items ?? []).filter(item => {
    const a = byUid.get(item.uid)
    if (!a || !matches(filter, item)) return false
    // A muted favorite is only listed when it is picked on its own.
    return author === undefined ? !a.muted : item.uid === author
  }), [state?.items, byUid, author, filter])

  // Ids already there when the state first arrived never animate; later ones do, once, while this tab is open.
  // Checked once per items array, so re-renders (and StrictMode's second render) change nothing.
  const arriving = useRef(new Set<string>()), seenItems = useRef<DynamicItem[]>(undefined)
  if (state && listing && seenItems.current !== state.items) {
    const seeded = seenItems.current !== undefined
    seenItems.current = state.items
    for (const item of state.items) {
      if (seeded && !shown.has(item.id)) arriving.current.add(item.id)
      shown.add(item.id)
    }
  }

  // Picking someone with only a few cached items reads their own dynamics once (the main process limits it further).
  useEffect(() => {
    if (author === undefined || state?.status !== 'ok' || state.items.filter(item => item.uid === author).length >= 5) return
    setReading(author)
    window.api.dynamics.author(author).catch(e => { if (alive.current) setError(errorMessage(e)) })
      .finally(() => { if (alive.current) setReading(current => current === author ? undefined : current) })
  }, [author])

  // Read: the top of the list stays in view for 1.5 s. A kind filter leaves the rest of the list unread, so it waits.
  const top = useRef<HTMLDivElement>(null)
  const pendingUnread = author === undefined ? state?.unread ?? 0 : selected && !selected.muted ? selected.unread : 0
  useEffect(() => {
    const el = top.current
    if (!pendingUnread || filter !== 'all' || !el) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const observer = new IntersectionObserver(([entry]) => {
      clearTimeout(timer)
      if (entry.isIntersecting) timer = setTimeout(() => { void window.api.dynamics.read(author).catch(() => {}) }, READ_AFTER_MS)
    })
    observer.observe(el)
    return () => { clearTimeout(timer); observer.disconnect() }
  }, [pendingUnread, author, filter])

  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = end.current
    if (items.length <= limit || !el) return
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setLimit(current => current + PAGE) })
    observer.observe(el)
    return () => observer.disconnect()
  }, [items.length, limit])

  const run = async (kind: 'refresh' | 'more' | 'enable', task: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(kind); setError(undefined); setMessage(undefined)
    try { await task() } catch (e) { if (alive.current) setError(errorMessage(e)) }
    finally { if (alive.current) setBusy(undefined) }
  }
  const more = () => run('more', async () => {
    const result = await window.api.dynamics.more()
    if (alive.current) setMessage(result.added ? `加载了 ${result.added} 条更早的收藏动态` : result.hasMore ? '这几页里没有收藏主播的动态，可以再试一次' : '没有更早的动态了')
  })
  const openRoom = useCallback((roomId: number) => {
    onOpenRoom(roomId).then(onClose).catch(e => { if (alive.current) setError(`打开直播间失败：${errorMessage(e)}`) })
  }, [onOpenRoom, onClose])
  const pick = useCallback((uid: number) => setAuthor(current => current === uid ? undefined : uid), [])

  if (!state) return <div className="community-loading" role="status"><LoaderCircle className="spin" size={20}/>加载中…</div>
  if (state.status === 'off') return <div className="dynamic-intro">
    <span className="dynamic-intro-icon" aria-hidden><Newspaper size={22}/></span>
    <h3>收藏主播的动态</h3>
    <p>开启后，应用会用你的登录信息，每隔一两分钟向 B 站读取一次关注动态，只留下收藏主播发布的内容；有新动态时在角落提示。</p>
    <ul>
      <li>只读：不会点赞、评论、转发或代发任何内容。</li>
      <li>只覆盖已在 B 站关注的收藏主播；请求只从本机发往 B 站。</li>
      <li>默认不提醒转发，可在设置 → 提醒里调整类型和间隔。</li>
    </ul>
    <div className="dynamic-intro-actions">
      <button type="button" className="primary" disabled={busy === 'enable'} onClick={() => void run('enable', onEnable)}><Bell size={15} aria-hidden/>{busy === 'enable' ? '正在开启…' : '开启'}</button>
      <button type="button" onClick={onOpenSettings}><Settings size={15} aria-hidden/>提醒设置</button>
    </div>
    {!uid && <p className="community-caption">开启后还需要扫码登录。</p>}
    {error && <div className="community-error" role="alert">{error}</div>}
  </div>
  if (!uid || state.status === 'login-required') return <Empty title="登录后才能查看动态" detail={uid ? '登录已失效，请重新扫码登录。' : '动态来自你在 B 站的关注动态，需要登录后读取。'}>
    <button type="button" className="primary community-login" onClick={onLogin}><QrCode size={16}/>扫码登录</button>
  </Empty>

  const followedNone = authors.length > 0 && authors.every(a => a.followed === false)
  // After the last new card, and only when older ones follow it.
  let dividerAt = -1
  items.slice(0, limit).forEach((item, index) => { if (isNew(item)) dividerAt = index })
  if (dividerAt === items.length - 1) dividerAt = -1
  const reached = items.length <= limit
  return <div className="dynamics-feed">
    <div className="dynamic-status">
      {state.status === 'paused' && state.pausedUntil
        ? <span role="status" className="dynamic-paused">B 站暂时限制了查询，将在 {clock(state.pausedUntil)} 重试</span>
        : <small>{state.checkedAt ? `上次检查 ${clock(state.checkedAt)}` : '正在读取关注动态…'}{state.resolving ? ` · 正在识别 ${state.resolving} 个收藏` : ''}</small>}
      <button type="button" className="icon-btn" aria-label="立即检查动态" title="立即检查（10 秒内至多一次）" disabled={busy !== undefined || state.status === 'paused'} onClick={() => void run('refresh', () => window.api.dynamics.refresh())}>
        <RefreshCw size={15} className={busy === 'refresh' ? 'spin' : undefined}/></button>
      <button type="button" className="icon-btn" aria-label="动态提醒设置" title="动态提醒设置" onClick={onOpenSettings}><Settings size={15}/></button>
    </div>
    {authors.length > 0 && <div className="dynamic-authors" role="group" aria-label="按主播筛选">
      {authors.map(a => <AuthorButton key={a.uid} author={a} face={a.face ?? liveRooms[a.roomId]?.anchorFace} selected={author === a.uid} onSelect={pick}/>)}
    </div>}
    {selected && <p className="dynamic-author-note" role="status">
      {reading === selected.uid ? `正在读取「${selected.name}」的空间动态…`
        : selected.followed === false ? <>未关注「{selected.name}」，收不到新动态提醒。<a href={`https://space.bilibili.com/${selected.uid}`} target="_blank" rel="noreferrer">去关注</a></>
        : selected.followed === undefined ? `还没有在关注动态里见到「${selected.name}」，暂时无法确认是否已关注。`
        : selected.muted ? `已关闭「${selected.name}」的动态提醒，这里仍可查看。` : `只看「${selected.name}」，再点一次头像取消。`}
    </p>}
    <nav className="dynamic-filters" aria-label="按类型筛选">
      {FILTERS.map(f => <button type="button" key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}
    </nav>
    <div ref={top} className="dynamic-top" aria-hidden/>
    {items.length ? <div className="dynamic-list">
      {items.slice(0, limit).map((item, index) => {
        const a = byUid.get(item.uid)
        return <Fragment key={item.id}>
          <DynamicCard item={item} now={now} unread={isNew(item)} arriving={arriving.current.has(item.id)}
            liveRoomId={a && liveRooms[a.roomId]?.liveStatus === 1 ? a.roomId : undefined} onOpenRoom={openRoom}/>
          {index === dividerAt && <div className="dynamic-divider" role="separator"><span>以上是新动态</span></div>}
        </Fragment>
      })}
      {!reached && <div ref={end} className="dynamic-end" aria-hidden/>}
    </div>
      : !authors.length && !state.resolving ? <Empty title="还没有收藏" detail="在「直播列表 → 我的收藏」添加主播后，这里会显示他们的动态。"/>
      : !authors.length ? <Empty title="正在识别收藏的主播…"/>
      : followedNone && author === undefined ? <Empty title="收藏的账号都未关注" detail="动态来自 B 站关注动态，关注这些主播后才会出现。"/>
      : <Empty title={filter !== 'all' || author !== undefined ? '这个筛选下暂时没有动态' : '暂时没有动态'} detail={state.checkedAt ? undefined : '第一次读取只建立基线，之后的新动态会出现在这里。'}/>}
    {reached && state.hasMore && items.length > 0 && <button type="button" className="community-more" disabled={busy !== undefined || state.status === 'paused'} onClick={() => void more()}>{busy === 'more' ? '加载中…' : '加载更早的动态'}</button>}
    {message && <p className="community-caption" role="status">{message}</p>}
    {error && <div className="community-error" role="alert">{error}</div>}
  </div>
}
