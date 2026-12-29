import { compareDynamicIds, matchesDynamic, newerId, pollInterval, type DynamicAuthor, type DynamicFilter, type DynamicItem, type DynamicsState } from '@shared/dynamics'
import type { LiveRoomSnapshot } from '@shared/live'
import { Bell, Newspaper, QrCode, RefreshCw, Settings } from '@icons'
import { type CSSProperties, Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { DynamicCard } from './DynamicCard'
import DynamicDetail from './DynamicDetail'
import { avatarInitial, ThumbnailImage } from './ThumbnailImage'
import { errorMessage, toast } from './toasts'
import { showListTop, useDynamicsState } from './useDynamics'
import { usePresence } from './usePresence'

/** Matches `detail-out` in dynamics.css. */
const DETAIL_EXIT_MS = 180

const FILTERS: { id: DynamicFilter; label: string }[] = [{ id: 'all', label: '全部' }, { id: 'video', label: '视频' }, { id: 'draw', label: '图文' }, { id: 'forward', label: '转发' }]
/** Cards rendered at first, and added each time the end of the list scrolls into view. */
const PAGE = 60
/** The top of the list has to stay in view this long before what is shown counts as read. */
const READ_AFTER_MS = 1500
const minute = (at: number): number => Math.floor(at / 60_000) * 60_000
const clock = (at: number): string => new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
/** Every card already put on screen once in this run: reopening the tab never plays their entrance again. */
const shown = new Set<string>()

function Empty({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return <div className="community-empty dynamic-empty"><span><Newspaper size={24}/></span><h3>{title}</h3>{detail && <p>{detail}</p>}{children}</div>
}

/** The shape of the cards to come, while the first check (or a person's dynamics) is loading. */
function Skeleton() {
  return <div className="dynamic-list dynamic-skeleton" role="status" aria-label="正在加载动态">
    {[0, 1, 2].map(index => <div key={index} className="dynamic-card is-skeleton" aria-hidden>
      <div className="dynamic-head"><span className="dynamic-face"/><span className="dynamic-meta"><i/><i/></span></div>
      <i className="dynamic-skeleton-line"/><i className="dynamic-skeleton-line is-short"/>
      {index === 0 && <i className="dynamic-skeleton-media"/>}
    </div>)}
  </div>
}

/** 立即检查. Between two checks (ten seconds, counted by the main process) it is greyed out and says how long is left. */
function RefreshButton({ until, disabled, spinning, onClick }: { until?: number; disabled: boolean; spinning: boolean; onClick: () => void }) {
  const [, tick] = useState(0)
  useEffect(() => {
    if (until === undefined || until <= Date.now()) return
    const timer = setInterval(() => { tick(value => value + 1); if (Date.now() >= until) clearInterval(timer) }, 1000)
    return () => clearInterval(timer)
  }, [until])
  const wait = until === undefined ? 0 : Math.ceil((until - Date.now()) / 1000)
  return <button type="button" className="icon-btn" aria-label="立即检查" title={wait > 0 ? `${wait} 秒后可再次检查` : '立即检查'} disabled={disabled || wait > 0} onClick={onClick}>
    <RefreshCw size={16} className={spinning ? 'spin' : undefined}/></button>
}

function AuthorButton({ author, face, selected, onSelect }: { author: DynamicAuthor; face?: string; selected: boolean; onSelect: (uid: number) => void }) {
  const notes = [author.unread ? `${author.unread} 条新动态` : '', author.followed === false ? '未关注' : '', author.muted ? '已关闭提醒' : ''].filter(Boolean)
  const title = author.followed === false ? `${author.name} · 未关注` : author.muted ? `${author.name} · 已关闭提醒` : author.name
  return <button type="button" className={`dynamic-author${author.followed === false ? ' is-unfollowed' : ''}${author.muted ? ' is-muted' : ''}`} aria-pressed={selected}
    aria-label={[author.name, ...notes].join('，')} title={title} onClick={() => onSelect(author.uid)}>
    {face ? <ThumbnailImage src={face} pixels={80} alt="" loading="lazy" draggable={false}/> : <span aria-hidden>{avatarInitial(author.name)}</span>}
    {author.unread > 0 && !author.muted && <i aria-hidden/>}
  </button>
}

/**
 * The 动态 tab of the 直播列表 drawer: favorites' dynamics, with likes and comments. The list itself only reads; a
 * like or a comment is sent only when the user clicks.
 */
export default function DynamicsFeed({ uid, pollSeconds, liveRooms, onOpenRoom, onLogin, onOpenSettings, onEnable, onClose }: {
  /** The logged-in account; 0 when nobody is. */
  uid: number
  /** The check interval in the settings, kept while the feature is off: the introduction says it. */
  pollSeconds: number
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
  const state = useDynamicsState()
  const [author, setAuthor] = useState<number>()
  const [filter, setFilter] = useState<DynamicFilter>('all')
  const [limit, setLimit] = useState(PAGE)
  const [now, setNow] = useState(() => minute(Date.now()))
  const [busy, setBusy] = useState<'refresh' | 'more' | 'enable'>()
  const [message, setMessage] = useState<string>()
  const [error, setError] = useState<string>()
  const [reading, setReading] = useState<number>()
  // Comments slide over the list instead of replacing it, so the list keeps its scroll position underneath.
  const [detail, setDetail] = useState<DynamicItem>()
  const lastDetail = useRef<DynamicItem>(undefined)
  if (detail) lastDetail.current = detail
  const detailPresence = usePresence(detail !== undefined, DETAIL_EXIT_MS)
  const root = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const [panel, setPanel] = useState<HTMLElement | null>(null)
  const openDetail = useCallback((item: DynamicItem) => {
    opener.current = document.activeElement as HTMLElement | null
    setPanel(root.current?.closest<HTMLElement>('.community-panel') ?? null)
    setDetail(item)
  }, [])
  const closeDetail = useCallback(() => {
    const id = lastDetail.current?.id
    setDetail(undefined)
    // Back to that card's comment button (what opened it), or whatever had focus if the card is gone.
    requestAnimationFrame(() => {
      const button = root.current?.querySelector<HTMLElement>(`.dynamic-card[data-dynamic-id="${id}"] .dynamic-action:not(.dynamic-like)`)
        ?? (opener.current?.isConnected ? opener.current : undefined)
      button?.focus({ preventScroll: true })
    })
  }, [])
  // While comments are open, what is underneath is out of reach for Tab and clicks.
  useEffect(() => {
    if (!detail || !panel) return
    const others = [...panel.children].filter((el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains('dynamic-detail'))
    for (const el of others) el.inert = true
    return () => { for (const el of others) el.inert = false }
  }, [detail, panel])
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => { const timer = setInterval(() => setNow(minute(Date.now())), 60_000); return () => clearInterval(timer) }, [])
  const listingRevision = useRef(0)
  useEffect(() => {
    listingRevision.current++
    setLimit(PAGE); setMessage(undefined); setError(undefined)
  }, [author, filter, uid])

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
    return a && matchesDynamic(item, filter, author, a.muted)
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

  // A long history says nothing about freshness. Skip avatars passed over in rapid succession.
  useEffect(() => {
    if (author === undefined || state?.status !== 'ok') { setReading(undefined); return }
    let active = true
    setReading(author)
    setError(undefined)
    const timer = setTimeout(() => {
      // A notice: the avatar pressed is at the top, and below the list (where it was said) is out of sight.
      window.api.dynamics.author(author).catch(e => { if (active) toast(`读取动态失败：${errorMessage(e)}`) })
        .finally(() => { if (active) setReading(undefined) })
    }, 180)
    return () => { active = false; clearTimeout(timer) }
  }, [author, state?.status, uid])

  // Whether the top of the list is on screen, from one observer: staying there marks what is shown read, and there a
  // notice needs no toast (useDynamics). Under the comments page it counts as out of view.
  const top = useRef<HTMLDivElement>(null)
  const [topInView, setTopInView] = useState(false)
  const listed = !!state && state.status !== 'off' && state.status !== 'login-required' && !!uid
  useEffect(() => {
    const el = top.current
    if (!el) return
    const observer = new IntersectionObserver(entries => setTopInView(entries[entries.length - 1].isIntersecting))
    observer.observe(el)
    return () => { observer.disconnect(); setTopInView(false) }
  }, [listed])
  const topVisible = topInView && !detail
  // Read: the top of the list stays in view for 1.5 s. A kind filter leaves the rest of the list unread, so it waits.
  const pendingUnread = author === undefined ? state?.unread ?? 0 : selected && !selected.muted ? selected.unread : 0
  useEffect(() => {
    if (!topVisible || !pendingUnread || filter !== 'all') return
    const timer = setTimeout(() => { void window.api.dynamics.read(author).catch(() => {}) }, READ_AFTER_MS)
    return () => clearTimeout(timer)
  }, [topVisible, pendingUnread, author, filter])
  // Anything new comes in right there only when nothing narrows the list.
  const front = topVisible && author === undefined && filter === 'all'
  useEffect(() => { showListTop(front); return () => showListTop(false) }, [front])

  // Opening the tab checks now when the last check is more than a minute old (the main process allows one manual
  // check per 10 seconds), so what is shown is current instead of up to one interval behind.
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current || state?.status !== 'ok') return
    opened.current = true
    if (!state.checking && (!state.checkedAt || Date.now() - state.checkedAt > 60_000)) void window.api.dynamics.refresh().catch(() => {})
  }, [state?.status])

  // The cards on screen ask for current counts (older cards were cached before counts were kept). The main process
  // reads each at most every 10 minutes, one at a time; this only says which cards are in view.
  const shownKey = useMemo(() => items.slice(0, limit).map(item => item.id).join(','), [items, limit])
  useEffect(() => {
    const list = root.current?.querySelector('.dynamic-list')
    if (!list || detail || state?.status !== 'ok') return
    const visible = new Set<string>()
    let timer: ReturnType<typeof setTimeout> | undefined
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.dynamicId
        if (!id) continue
        if (entry.isIntersecting) visible.add(id); else visible.delete(id)
      }
      clearTimeout(timer)
      timer = setTimeout(() => { if (visible.size) void window.api.dynamics.stats([...visible]).catch(() => {}) }, 400)
    }, { root: root.current?.closest('.community-body') ?? null })
    for (const card of list.querySelectorAll<HTMLElement>('.dynamic-card[data-dynamic-id]')) observer.observe(card)
    return () => { clearTimeout(timer); observer.disconnect() }
  }, [shownKey, detail, state?.status])

  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = end.current
    if (items.length <= limit || !el) return
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setLimit(current => current + PAGE) })
    observer.observe(el)
    return () => observer.disconnect()
  }, [items.length, limit])

  /** `failed`: where its failure is said; by default under the list, beside 加载更早的动态 (or under 开启). */
  const run = async (kind: 'refresh' | 'more' | 'enable', task: () => Promise<void>, failed: (message: string) => void = setError): Promise<void> => {
    if (busy) return
    setBusy(kind); setError(undefined); setMessage(undefined)
    try { await task() } catch (e) { if (alive.current) failed(errorMessage(e)) }
    finally { if (alive.current) setBusy(undefined) }
  }
  const more = () => {
    const revision = listingRevision.current
    return run('more', async () => {
      const result = await window.api.dynamics.more(author, filter)
      if (!alive.current || revision !== listingRevision.current) return
      setMessage(result.added ? `又加载了 ${result.added} 条` : result.full ? '最多保留最近 300 条动态' : result.hasMore ? '这几页没有符合条件的动态，可继续加载' : '没有更早的动态了')
    }, message => { if (revision === listingRevision.current) setError(message) })
  }
  const openRoom = useCallback((roomId: number) => {
    // A toast: the press is on a card anywhere down the list, or in the comments page, which covers the list.
    onOpenRoom(roomId).then(onClose).catch(e => { if (alive.current) toast(`打开直播间失败：${errorMessage(e)}`) })
  }, [onOpenRoom, onClose])
  const pick = useCallback((uid: number) => setAuthor(current => current === uid ? undefined : uid), [])

  if (!state) return <Skeleton/>
  if (state.status === 'off') return <div className="dynamic-intro">
    <span className="dynamic-intro-icon" aria-hidden><Newspaper size={24}/></span>
    <h3>收藏主播的动态</h3>
    <p>收藏的主播发新视频、图文或专栏时弹出提醒。</p>
    <ul>
      <li>使用当前账号每 {pollInterval(pollSeconds)}检查一次新动态</li>
      <li>支持直接点赞和评论</li>
      <li>仅支持已在 B 站关注的收藏主播</li>
      <li>转发默认不提醒，可在设置里调整</li>
    </ul>
    <div className="dynamic-intro-actions">
      <button type="button" className="primary" disabled={busy === 'enable'} onClick={() => void run('enable', onEnable)}><Bell size={16} aria-hidden/>{busy === 'enable' ? '正在开启…' : '开启'}</button>
      <button type="button" onClick={onOpenSettings}><Settings size={16} aria-hidden/>提醒设置</button>
    </div>
    {!uid && <p className="community-caption">开启后需要扫码登录。</p>}
    {error && <div className="community-error" role="alert">{error}</div>}
  </div>
  if (!uid || state.status === 'login-required') return <Empty title="登录后查看动态" detail={uid ? '登录已失效，请重新登录。' : '需登录后读取 B 站关注动态。'}>
    <button type="button" className="primary community-login" onClick={onLogin}><QrCode size={16}/>扫码登录</button>
  </Empty>

  const followedNone = authors.length > 0 && authors.every(a => a.followed === false)
  // After the last new card, and only when older ones follow it.
  let dividerAt = -1
  items.slice(0, limit).forEach((item, index) => { if (isNew(item)) dividerAt = index })
  if (dividerAt === items.length - 1) dividerAt = -1
  const reached = items.length <= limit
  const hasMore = selected ? selected.hasMore : state.hasMore && authors.some(a => !a.muted)
  const shownDetail = detail ?? lastDetail.current
  const detailAuthor = shownDetail && byUid.get(shownDetail.uid)
  const checking = selected ? reading === selected.uid || busy === 'refresh' : state.checking
  const checkedAt = selected ? selected.checkedAt : state.checkedAt
  // The last round failed (network, a changed response): said until the next one succeeds. A person's own read or check
  // says its failure in a notice instead.
  const failedAt = !selected && !checking ? state.failedAt : undefined
  return <div className="dynamics-feed" ref={root}>
    {detailPresence.mounted && shownDetail && panel && createPortal(<DynamicDetail key={shownDetail.id} item={shownDetail}
      cached={state.items.find(item => item.id === shownDetail.id)} uid={uid} now={now} leaving={detailPresence.closing}
      liveRoomId={detailAuthor && liveRooms[detailAuthor.roomId]?.liveStatus === 1 ? detailAuthor.roomId : undefined}
      onBack={closeDetail} onClose={onClose} onOpenRoom={openRoom} onLogin={onLogin}/>, panel)}
    <div className="dynamic-status">
      {state.status === 'paused' && state.pausedUntil
        ? <span role="status" className="dynamic-paused">B 站暂时限制了查询，{clock(state.pausedUntil)} 后重试</span>
        : failedAt !== undefined ? <span role="status" className="dynamic-failed">检查失败 {clock(failedAt)}{state.error ? `：${state.error}` : ''}</span>
        : <small>{checking ? '正在检查…' : checkedAt ? `上次检查 ${clock(checkedAt)}` : selected ? '尚未检查' : state.resolving ? '正在读取收藏的主播…' : '正在读取动态…'}</small>}
      <RefreshButton until={selected ? selected.refreshAt : state.refreshAt} disabled={busy !== undefined || state.status === 'paused'} spinning={busy === 'refresh' || !!checking}
        onClick={() => void run('refresh', async () => {
          if (author !== undefined) return window.api.dynamics.refresh(author)
          // A failed check is on the status line (it comes with the state); not said a second time below the list.
          await window.api.dynamics.refresh().catch(() => {})
        }, message => toast(`检查失败：${message}`))}/>
      <button type="button" className="icon-btn" aria-label="提醒设置" title="提醒设置" onClick={onOpenSettings}><Settings size={16}/></button>
    </div>
    {authors.length > 0 && <div className="dynamic-authors" role="group" aria-label="按主播筛选">
      {authors.map(a => <AuthorButton key={a.uid} author={a} face={a.face ?? liveRooms[a.roomId]?.anchorFace} selected={author === a.uid} onSelect={pick}/>)}
    </div>}
    {selected && <p className="dynamic-author-note" role="status">
      {reading === selected.uid ? `正在加载「${selected.name}」的动态…`
        : selected.followed === false ? <>未关注「{selected.name}」，不会收到提醒。<a href={`https://space.bilibili.com/${selected.uid}`} target="_blank" rel="noreferrer">去关注</a></>
        : selected.followed === undefined ? `正在确认「${selected.name}」的关注状态`
        : selected.muted ? `已关闭「${selected.name}」的提醒（动态仍会显示）` : `只看「${selected.name}」，再次点击头像取消`}
    </p>}
    <nav className="dynamic-filters" aria-label="按类型筛选">
      <i className="dynamic-filters-marker" aria-hidden style={{ '--at': FILTERS.findIndex(f => f.id === filter) } as CSSProperties}/>
      {FILTERS.map(f => <button type="button" key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}
    </nav>
    <div ref={top} className="dynamic-top" aria-hidden/>
    {items.length ? <div className="dynamic-list">
      {items.slice(0, limit).map((item, index) => {
        const a = byUid.get(item.uid)
        return <Fragment key={item.id}>
          <DynamicCard item={item} now={now} unread={isNew(item)} arriving={arriving.current.has(item.id)}
            liveRoomId={a && liveRooms[a.roomId]?.liveStatus === 1 ? a.roomId : undefined} onOpenRoom={openRoom} onComments={openDetail}/>
          {index === dividerAt && <div className="dynamic-divider" role="separator"><span>以上是新动态</span></div>}
        </Fragment>
      })}
      {!reached && <div ref={end} className="dynamic-end" aria-hidden/>}
    </div>
      : !authors.length && !state.resolving ? <Empty title="暂无收藏的主播" detail="在「直播列表 → 我的收藏」添加主播后，即可在这里看动态。"/>
      : !state.checkedAt && failedAt !== undefined ? <Empty title="读取动态失败"/>
      : !state.checkedAt || reading !== undefined ? <Skeleton/>
      : followedNone && author === undefined ? <Empty title="收藏的主播都未关注" detail="在 B 站关注对应主播后才能看到动态。"/>
      : <Empty title={filter !== 'all' || author !== undefined ? '没有符合条件的动态' : '暂时没有动态'}/>}
    {reached && hasMore && <button type="button" className="community-more" disabled={busy !== undefined || reading !== undefined || state.status === 'paused'} onClick={() => void more()}>{busy === 'more' ? '加载中…' : '加载更早的动态'}</button>}
    {reached && state.full && !message && <p className="community-caption dynamic-limit">最多保留最近 300 条动态</p>}
    {message && <p className="community-caption" role="status">{message}</p>}
    {error && <div className="community-error" role="alert">{error}</div>}
  </div>
}
