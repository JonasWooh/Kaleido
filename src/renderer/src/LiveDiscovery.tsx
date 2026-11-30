import type { FavoriteRoom } from '@shared/community'
import type { LiveRoomSnapshot } from '@shared/live'
import { LIVE_SEARCH_LIMIT, validLiveSearch, type LiveDiscoveryArea, type LiveDiscoveryCard, type LiveDiscoveryQuery, type LiveDiscoveryResult, type LiveSearchMode } from '@shared/liveDiscovery'
import { ArrowUpRight, ExternalLink, LoaderCircle, Search, Star } from '@icons'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RoomContext } from './CommunityPanel'
import { readFavorites, saveFavorites } from './favorites'
import { ThumbnailImage } from './ThumbnailImage'
import { errorMessage } from './toasts'

const statusNames = { 0: '未开播', 1: '直播中', 2: '轮播中' }
const searchModes = [{ value: 'all', name: '全部' }, { value: 'anchor', name: '主播' }, { value: 'room', name: '直播间' }] as const

interface DiscoveryRowProps {
  card: LiveDiscoveryCard
  id: number
  title: string
  status: LiveDiscoveryCard['liveStatus']
  entry: '预览' | '定位' | '打开'
  saved: boolean
  acting: boolean
  openRoom: (id: number) => void
  addFavorite: (card: LiveDiscoveryCard) => void
}

const DiscoveryRow = memo(function DiscoveryRow({ card, id, title, status, entry, saved, acting, openRoom, addFavorite }: DiscoveryRowProps) {
  return <article className="directory-row">
    <button type="button" className="following-card" data-live-status={status} disabled={acting} onClick={() => openRoom(id)}>
      <span className="following-avatar">{card.picture ? <ThumbnailImage src={card.picture} pixels={96} alt="" loading="lazy"/> : card.name.slice(0, 1)}<i aria-hidden/></span>
      <span className="following-copy"><strong><span className="following-name">{card.name}</span><small>{status === undefined ? '状态未知' : statusNames[status]}</small></strong>
        <span>{title}</span><small>{card.area || '房间 ' + card.roomId}</small></span>
      <span className="following-enter"><ArrowUpRight size={15}/><small>{entry}</small></span>
    </button>
    <div className="favorite-tools"><button type="button" className="icon-btn favorite-star" aria-label={(saved ? '已收藏 ' : '收藏 ') + card.name}
      aria-pressed={saved} disabled={acting || saved} onClick={() => addFavorite(card)}><Star size={15}/></button></div>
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
          setNotice('B 站返回了相同的一页，已停止继续翻页。')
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

  const act = useCallback(async (work: () => Promise<void>): Promise<void> => {
    if (actionLock.current) return
    actionLock.current = true
    setActing(true)
    setError('')
    setNotice('')
    try { await work() }
    catch (err) { if (alive.current) setError(errorMessage(err)) }
    finally { actionLock.current = false; if (alive.current) setActing(false) }
  }, [])
  const openRoom = useCallback((id: number) => void act(() => onOpenRef.current(id)), [act])
  const addFavorite = useCallback((card: LiveDiscoveryCard) => act(async () => {
    const info = await window.api.community.room(String(card.roomId))
    if (!alive.current) return
    if (info.roomId !== card.roomId) setAliases(previous => ({ ...previous, [card.roomId]: info.roomId }))
    const current = readFavorites()
    if (!current.some(favorite => favorite.roomId === info.roomId)) {
      if (current.length >= 100) throw new Error('最多收藏 100 个直播间')
      saveFavorites([...current, { roomId: info.roomId, name: info.anchorName || card.name }])
    }
    setNotice(`已收藏 ${info.anchorName || card.name}`)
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
      return <DiscoveryRow key={card.roomId} card={card} id={id} title={opened?.title || live?.title || card.title} status={status}
        entry={opened ? preview ? '预览' : '定位' : '打开'} saved={isSaved} acting={acting} openRoom={openRoom} addFavorite={addFavorite}/>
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

  return <section className="live-discovery" aria-label="发现直播">
    <div className="discovery-options">
      <button type="button" aria-pressed={tab === 'search'} onClick={() => selectTab('search')}>搜索</button>
      <button type="button" aria-pressed={tab === 'area'} onClick={() => selectTab('area')}>分区</button>
    </div>
    {tab === 'search' ? <>
      <form className="discovery-form" onSubmit={event => { event.preventDefault(); search('all') }}>
        <label className="community-search"><Search size={15}/><input value={input} onChange={event => setInput(event.target.value)}
          onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}
          onKeyDown={event => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault() }}
          maxLength={LIVE_SEARCH_LIMIT * 2} aria-label="搜索全站直播" placeholder="主播名或直播标题"/></label>
        <button type="submit" disabled={!input.trim()}>搜索</button>
      </form>
      {!!keyword && <div className="discovery-options" aria-label="直播搜索结果类别">{searchModes.map(({ value, name }) =>
        <button key={value} type="button" aria-pressed={query?.kind === 'search' && query.mode === value}
          onClick={() => search(value, keyword)}>{name}</button>)}</div>}
      <button className="discovery-external" type="button" onClick={() => void act(() => window.api.appWindow.openLiveSearch(input.trim()))}>
        <ExternalLink size={13}/>在 B 站搜索</button>
    </> : <>
      <div className="discovery-options">
        <select aria-label="一级直播分区" value={area.parentId} onChange={event => pickArea(Number(event.target.value), 0)}>
          <option value={0}>选择直播分区</option>
          {areas.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        {!!subAreas.length && <select aria-label="二级直播分区" value={area.areaId} onChange={event => pickArea(area.parentId, Number(event.target.value))}>
          <option value={0}>全部子分区</option>
          {subAreas.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>}
      </div>
      <a className="discovery-external" href={area.parentId ? officialArea.href : 'https://live.bilibili.com/'} target="_blank" rel="noreferrer"><ExternalLink size={13}/>在 B 站浏览分区</a>
    </>}
    {loading && <div className="community-loading" role="status"><LoaderCircle size={18} className="spin"/>加载中…</div>}
    {error && <div className="community-error" role="alert">{error} {attempted.current && <button type="button" disabled={loading}
      onClick={() => { if (attempted.current) void fetchPage(attempted.current) }}>重试查询</button>}</div>}
    {notice && <div className="community-caption" role="status">{notice}</div>}
    {result?.kind === 'preview' && <>
      {!!result.anchors.length && <><h3>主播</h3>{renderCards(result.anchors)}</>}
      {!!result.rooms.length && <><h3>直播间</h3>{renderCards(result.rooms)}</>}
      {!result.anchors.length && !result.rooms.length && <p className="community-caption">没有匹配的直播。</p>}
    </>}
    {page && <>
      {page.cards.length ? renderCards(page.cards) : <p className="community-caption">此页没有直播间。</p>}
      <div className="discovery-options discovery-pagination">
        <button type="button" disabled={loading || page.page <= 1} onClick={() => { if (query && query.kind !== 'areas') void fetchPage({ ...query, page: page.page - 1 }) }}>上一页</button>
        <span>第 {page.page} 页</span>
        <button type="button" disabled={loading || !page.hasMore} onClick={() => { if (query && query.kind !== 'areas') void fetchPage({ ...query, page: page.page + 1 }) }}>下一页</button>
      </div>
    </>}
  </section>
}
