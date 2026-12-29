import type { FavoriteRoom } from '@shared/community'
import type { LiveRoomSnapshot } from '@shared/live'
import { LIVE_SEARCH_LIMIT, validLiveSearch, type LiveDiscoveryArea, type LiveDiscoveryCard, type LiveDiscoveryQuery, type LiveDiscoveryResult, type LiveSearchMode } from '@shared/liveDiscovery'
import { ArrowUpRight, ChevronLeft, ChevronRight, ExternalLink, LayoutGrid, LoaderCircle, RotateCw, Search, Star } from '@icons'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RoomContext } from './CommunityPanel'
import { readFavorites, saveFavorites } from './favorites'
import { avatarInitial, ThumbnailImage } from './ThumbnailImage'
import { errorMessage, toast } from './toasts'
import { useOpeningRooms } from './useOpeningRooms'

const statusNames = { 0: '未开播', 1: '直播中', 2: '轮播中' }
const searchModes = [{ value: 'all', name: '全部' }, { value: 'anchor', name: '主播' }, { value: 'room', name: '直播间' }] as const

interface DiscoveryRowProps {
  card: LiveDiscoveryCard
  id: number
  title: string
  status: LiveDiscoveryCard['liveStatus']
  entry: '预览' | '定位' | '打开'
  saved: boolean
  /** A favorite is being looked up: the stars wait for it. Opening rooms does not. */
  acting: boolean
  /** This room is being opened; the other cards stay usable meanwhile. */
  opening: boolean
  openRoom: (id: number, name: string) => void
  addFavorite: (card: LiveDiscoveryCard) => void
}

const DiscoveryRow = memo(function DiscoveryRow({ card, id, title, status, entry, saved, acting, opening, openRoom, addFavorite }: DiscoveryRowProps) {
  return <article className="directory-row">
    <button type="button" className="following-card" data-live-status={status} aria-busy={opening || undefined} onClick={() => openRoom(id, card.name)}>
      <span className="following-avatar">{card.picture ? <ThumbnailImage src={card.picture} pixels={96} alt="" loading="lazy"/> : avatarInitial(card.name)}<i aria-hidden/></span>
      <span className="following-copy"><strong><span className="following-name">{card.name}</span><small>{status === undefined ? '状态未知' : statusNames[status]}</small></strong>
        <span>{title}</span><small>{card.area || '房间 ' + card.roomId}</small></span>
      {opening
        ? <span className="following-enter is-opening"><span className="enter-icons"><ArrowUpRight size={16}/><LoaderCircle size={16} className="spin"/></span><small>打开中</small></span>
        : <span className="following-enter"><ArrowUpRight size={16}/><small>{entry}</small></span>}
    </button>
    <div className="favorite-tools"><button type="button" className="icon-btn favorite-star" aria-label={(saved ? '已收藏 ' : '收藏 ') + card.name}
      aria-pressed={saved} disabled={acting || saved} onClick={() => addFavorite(card)}><Star size={16}/></button></div>
  </article>
})

export function LiveDiscovery({ rooms, liveRooms, favorites, onOpen, preview }: {
  rooms: RoomContext[]
  liveRooms: Record<number, LiveRoomSnapshot>
  favorites: FavoriteRoom[]
  onOpen: (roomId: number) => Promise<void>
  preview?: boolean
}) {
  const [scope] = useState(() => crypto.randomUUID())
  const intent = useRef(0)
  const alive = useRef(true)
  const composing = useRef(false)
  const actionLock = useRef(false)
  const onOpenRef = useRef(onOpen)
  useLayoutEffect(() => { onOpenRef.current = onOpen }, [onOpen])
  const [input, setInput] = useState('')
  const [tab, setTab] = useState<'search' | 'area'>('search')
  const [query, setQuery] = useState<LiveDiscoveryQuery>()
  const [areas, setAreas] = useState<LiveDiscoveryArea[]>([])
  const [area, setArea] = useState({ parentId: 0, areaId: 0 })
  const [result, setResult] = useState<LiveDiscoveryResult>()
  const [loading, setLoading] = useState(false)
  const [acting, setActing] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [aliases, setAliases] = useState<Record<number, number>>({})
  const attempted = useRef<LiveDiscoveryQuery>(undefined)

  const cancel = (): void => {
    const current = intent.current++
    if (current) void window.api.community.cancelDiscovery(scope, current).catch(() => {})
  }
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; cancel() }
  }, [scope])

  const fetchPage = async (next: LiveDiscoveryQuery, clear = false): Promise<void> => {
    const id = ++intent.current
    attempted.current = next
    setLoading(true)
    setError('')
    setNotice('')
    if (clear) setResult(undefined)
    try {
      const value = await window.api.community.discover(scope, id, next)
      if (!alive.current || id !== intent.current) return
      if (value.kind === 'areas') {
        setAreas(value.areas)
        if (!value.areas.length) throw new Error('B 站暂未返回分区')
      } else {
        if (value.kind === 'page' && result?.kind === 'page' && !clear && next.kind !== 'areas' && next.page > result.page.page &&
          value.page.cards.length === result.page.cards.length && value.page.cards.length > 0 &&
          value.page.cards.every((card, index) => card.roomId === result.page.cards[index].roomId)) {
          setResult({ kind: 'page', page: { ...result.page, hasMore: false } })
          setNotice('没有更多结果，已停止翻页')
          return
        }
        setQuery(next)
        setResult(value)
      }
    } catch (err) {
      if (alive.current && id === intent.current) setError(errorMessage(err))
    } finally {
      if (alive.current && id === intent.current) setLoading(false)
    }
  }

  const selectTab = (next: typeof tab): void => {
    if (tab === next) return
    cancel()
    setTab(next)
    setLoading(false)
    setError('')
    setNotice('')
    setQuery(undefined)
    setResult(undefined)
    attempted.current = undefined
    if (next === 'area' && !areas.length) void fetchPage({ kind: 'areas' })
    else if (next === 'area' && area.parentId) void fetchPage({ kind: 'area', ...area, page: 1 })
  }
  const search = (mode: LiveSearchMode, keyword = input.trim()): void => {
    if (!keyword || composing.current) return
    if (!validLiveSearch(keyword)) { setError(`关键词最多 ${LIVE_SEARCH_LIMIT} 个字符`); return }
    void fetchPage({ kind: 'search', keyword, mode, page: 1 }, true)
  }
  const pickArea = (parentId: number, areaId: number): void => {
    setArea({ parentId, areaId })
    if (!parentId) { cancel(); setQuery(undefined); setResult(undefined); setLoading(false); return }
    void fetchPage({ kind: 'area', parentId, areaId, page: 1 }, true)
  }

  // What a card's star or a link says comes as a toast, as for the cards of 直播列表: the notice above the results came
  // a moment after the click and moved every card under the pointer, on its way to the next star. The block above the
  // results is left to the query's own failure, which replaces them and offers 重试查询.
  const act = useCallback(async (work: () => Promise<void>): Promise<void> => {
    if (actionLock.current) return
    actionLock.current = true
    setActing(true)
    try { await work() }
    catch (err) { if (alive.current) toast(errorMessage(err)) }
    finally { actionLock.current = false; if (alive.current) setActing(false) }
  }, [])
  // Not through `act`: a room that is opening holds back neither the next card nor the stars.
  const { opening, track } = useOpeningRooms()
  const openRoom = useCallback((id: number, name: string) => {
    const work = track(id, () => onOpenRef.current(id))
    if (!work) return
    work.catch(err => { if (alive.current) toast(`${name} 打开失败：${errorMessage(err)}`) })
  }, [track])
  const addFavorite = useCallback((card: LiveDiscoveryCard) => act(async () => {
    const info = await window.api.community.room(String(card.roomId))
    if (!alive.current) return
    if (info.roomId !== card.roomId) setAliases(previous => ({ ...previous, [card.roomId]: info.roomId }))
    const current = readFavorites()
    if (!current.some(favorite => favorite.roomId === info.roomId)) {
      if (current.length >= 100) throw new Error('最多收藏 100 个直播间')
      saveFavorites([...current, { roomId: info.roomId, name: info.anchorName || card.name }])
    }
    toast(`已收藏 ${info.anchorName || card.name}`, 'ok')
  }), [act])
  const opens = useMemo(() => new Map(rooms.map(room => [room.roomId, room])), [rooms])
  const saved = useMemo(() => new Set(favorites.map(favorite => favorite.roomId)), [favorites])
  const renderCards = (cards: LiveDiscoveryCard[]) => <div className="following-list" aria-busy={loading}>
    {cards.map(card => {
      const id = aliases[card.roomId] ?? card.roomId
      const opened = opens.get(id) ?? (card.shortId ? opens.get(card.shortId) : undefined)
      const live = liveRooms[id]
      const status = opened?.liveStatus ?? live?.liveStatus ?? card.liveStatus
      const isSaved = saved.has(id) || !!(card.shortId && saved.has(card.shortId))
      return <DiscoveryRow key={card.roomId} card={card} id={id} title={(opened?.titleUnavailable ? undefined : opened?.title) ?? (live?.titleUnavailable ? undefined : live?.title) ?? card.title} status={status}
        entry={opened ? preview ? '预览' : '定位' : '打开'} saved={isSaved} acting={acting} opening={!opened && opening.has(id)} openRoom={openRoom} addFavorite={addFavorite}/>
    })}
  </div>
  const page = result?.kind === 'page' ? result.page : undefined
  const keyword = query?.kind === 'search' ? query.keyword : ''
  const subAreas = areas.find(item => item.id === area.parentId)?.children ?? []
  const officialArea = new URL('https://live.bilibili.com/p/eden/area-tags')
  if (area.parentId) {
    officialArea.searchParams.set('parentAreaId', String(area.parentId))
    officialArea.searchParams.set('areaId', String(area.areaId))
  }

  const turnPage = (step: number): void => { if (page && query && query.kind !== 'areas') void fetchPage({ ...query, page: page.page + step }) }
  const empty = (title: string, text: string) => <div className="discovery-hint"><span><Search size={20}/></span><strong>{title}</strong><p>{text}</p></div>
  // The first load of a query replaces the page; turning a page keeps the list in place and only dims it.
  const idle = !loading && !error && !result

  return <section className="live-discovery" aria-label="发现直播">
    <div className="discovery-options discovery-tabs" data-tab={tab}>
      <span className="discovery-tabs-marker" aria-hidden/>
      <button type="button" aria-pressed={tab === 'search'} onClick={() => selectTab('search')}><Search size={14} aria-hidden/>搜索</button>
      <button type="button" aria-pressed={tab === 'area'} onClick={() => selectTab('area')}><LayoutGrid size={14} aria-hidden/>分区</button>
    </div>
    {tab === 'search' ? <>
      <form className="discovery-form" onSubmit={event => { event.preventDefault(); search('all') }}>
        <label className="community-search"><Search size={16}/><input value={input} onChange={event => setInput(event.target.value)}
          onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}
          onKeyDown={event => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault() }}
          maxLength={LIVE_SEARCH_LIMIT * 2} aria-label="搜索全站直播" placeholder="主播名或直播标题"/></label>
        <button type="submit" className="primary" disabled={!input.trim()}>搜索</button>
      </form>
      <div className="discovery-filter">
        {!!keyword && <div className="discovery-options" role="group" aria-label="直播搜索结果类别">{searchModes.map(({ value, name }) =>
          <button key={value} type="button" className="chip chip-toggle" aria-pressed={query?.kind === 'search' && query.mode === value}
            onClick={() => search(value, keyword)}>{name}</button>)}</div>}
        <button className="discovery-external" type="button" onClick={() => void act(() => window.api.appWindow.openLiveSearch(input.trim()))}>
          在 B 站搜索<ExternalLink size={12} aria-hidden/></button>
      </div>
    </> : <>
      {!!areas.length && <div className="discovery-options discovery-areas" role="group" aria-label="一级直播分区">
        {areas.map(item => <button key={item.id} type="button" className="chip chip-toggle" aria-pressed={area.parentId === item.id}
          onClick={() => pickArea(item.id, 0)}>{item.name}</button>)}
      </div>}
      <div className="discovery-filter">
        {!!subAreas.length && <label className="discovery-sub-area">子分区
          <select aria-label="二级直播分区" title={subAreas.find(item => item.id === area.areaId)?.name} value={area.areaId} onChange={event => pickArea(area.parentId, Number(event.target.value))}>
            <option value={0}>全部</option>
            {subAreas.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>}
        <a className="discovery-external" href={area.parentId ? officialArea.href : 'https://live.bilibili.com/'} target="_blank" rel="noreferrer">
          在 B 站浏览分区<ExternalLink size={12} aria-hidden/></a>
      </div>
    </>}
    {loading && !result && <div className="community-loading" role="status"><LoaderCircle size={18} className="spin"/>加载中…</div>}
    {error && <div className="community-error discovery-error" role="alert"><span>{error}</span>{attempted.current && <button type="button" disabled={loading}
      onClick={() => { if (attempted.current) void fetchPage(attempted.current) }}><RotateCw size={12} aria-hidden/>重试查询</button>}</div>}
    {notice && <div className="community-feedback discovery-notice" role="status">{notice}</div>}
    {idle && (tab === 'search' ? empty('搜索全站直播', '按 Enter 搜索主播名或标题；点卡片打开，点星标收藏。')
      : !!areas.length && !area.parentId && empty('按分区浏览', '选择上面的一个分区，查看其中正在直播的房间。'))}
    {result?.kind === 'preview' && <>
      {!!result.anchors.length && <><h3 className="discovery-heading">主播<small>{result.anchors.length}</small></h3>{renderCards(result.anchors)}</>}
      {!!result.rooms.length && <><h3 className="discovery-heading">直播间<small>{result.rooms.length}</small></h3>{renderCards(result.rooms)}</>}
      {!result.anchors.length && !result.rooms.length && empty('没有匹配的直播', '换一个关键词，或到 B 站搜索页看看。')}
    </>}
    {page && <>
      {page.cards.length ? renderCards(page.cards) : empty('此页没有直播间', '可返回上一页，或换一个分区。')}
      {(page.page > 1 || page.hasMore) && <nav className="discovery-options discovery-pagination" aria-label="翻页">
        <button type="button" disabled={loading || page.page <= 1} onClick={() => turnPage(-1)}><ChevronLeft size={14} aria-hidden/>上一页</button>
        <span role="status">{loading ? <LoaderCircle size={14} className="spin"/> : `第 ${page.page} 页`}</span>
        <button type="button" disabled={loading || !page.hasMore} onClick={() => turnPage(1)}>下一页<ChevronRight size={14} aria-hidden/></button>
      </nav>}
    </>}
  </section>
}
