import { HISTORY_KINDS, type ExportFormat, type HistoryExportState, type HistoryContext, type HistoryKind, type HistorySearchHit, type HistorySearchQuery, type HistorySearchResult, type HistorySession } from '@shared/history'
import { Yen } from './Yen'
import { yuan } from '@shared/money'
import type { ArchivedRoom, ChatEvent } from '@shared/types'
import { ArrowUpRight, Download, LoaderCircle, Search, Trash2 } from '@icons'
import { joinHistoryPage, type HistoryWindow } from './historyWindow'
import { showInColumn } from './historyJump'
import { memo, type CSSProperties, type FormEvent, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FloatingPanel, type FloatingActions } from './FloatingPanel'
import { ConfirmActions } from './ConfirmActions'
import { highlightParts } from './displayPreferences'
import { errorMessage, toast } from './toasts'
import { useSwapIn } from './useSwapIn'

type Tab = 'search' | 'stats' | 'export' | 'manage'
const KIND_LABEL: Record<HistoryKind, string> = { danmaku: '弹幕', superchat: 'SC', gift: '礼物', guard: '大航海' }
const fullTime = (ts: number): string => new Date(ts).toLocaleString('zh-CN', { hour12: false })
const dayTime = (ts: number): string => new Date(ts).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
const duration = (ms: number): string => {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  return minutes >= 60 ? `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟` : `${minutes} 分钟`
}
/** `datetime-local` value (local time, no zone) to a timestamp. */
const timeValue = (value: string): number | undefined => {
  const parsed = value ? new Date(value).getTime() : NaN
  return Number.isFinite(parsed) ? parsed : undefined
}

function eventText(event: ChatEvent): string {
  switch (event.kind) {
    case 'danmaku': case 'superchat': return event.text
    case 'gift': return `赠送了 ${event.giftName} ×${event.num}`
    case 'guard': return `开通大航海 ×${event.num}${event.unit}`
    case 'system': return event.text
    default: return ''
  }
}
const eventName = (event: ChatEvent): string => 'uname' in event ? event.uname : ''

const SearchHitPreview = memo(function SearchHitPreview({ hit, words }: { hit: HistorySearchHit; words: readonly string[] }) {
  return <>
    <small>{fullTime(hit.event.ts)} · {hit.roomName || `直播间 ${hit.roomId}`}</small>
    <span><b>{eventName(hit.event)}</b>：{highlightParts(eventText(hit.event), words).map((part, i) => part.hit ? <mark key={i} className="text-mark">{part.text}</mark> : part.text)}</span>
  </>
})

/** Requests one search runs by itself while they find nothing (each reads for at most about 0.25 s, see archive.ts). */
const SEARCH_ROUNDS = 4
type SearchDirection = 'first' | 'older' | 'newer'

const roomLabel = (room: ArchivedRoom): string => `${room.name || `直播间 ${room.roomId}`} · ${room.count.toLocaleString('zh-CN')} 条`

const RoomSelect = memo(function RoomSelect({ rooms, value, onChange, allowAll }: { rooms: ArchivedRoom[]; value: number; onChange: (roomId: number) => void; allowAll?: boolean }) {
  const selected = rooms.find(room => room.roomId === value)
  // A long name ends in … in a narrow panel; the title has all of it.
  return <label className="revenue-field">直播间
    <select aria-label="选择直播间" title={selected ? roomLabel(selected) : undefined} value={value} onChange={event => onChange(Number(event.target.value))}>
      {allowAll && <option value={0}>全部直播间</option>}
      {!allowAll && !selected && <option value={0}>请选择直播间</option>}
      {rooms.map(room => <option key={room.roomId} value={room.roomId}>{roomLabel(room)}</option>)}
    </select>
  </label>
})

function SearchTab({ rooms, onShown }: { rooms: ArchivedRoom[]; onShown: (roomId: number) => void }) {
  const [text, setText] = useState(''), [roomId, setRoomId] = useState(0)
  const [kinds, setKinds] = useState<'all' | 'danmaku' | 'superchat'>('all')
  // `idle`: the last request found nothing new and stopped before the oldest record.
  const [result, setResult] = useState<HistoryWindow>()
  const hits = useRef<HTMLUListElement>(null)
  const reading = useRef<{ row: Element; top: number; forward: boolean; keyboard: boolean }>(undefined)
  useLayoutEffect(() => {
    const anchor = reading.current
    reading.current = undefined
    const body = hits.current?.closest<HTMLElement>('.history-tools')
    if (!body || !anchor?.row.isConnected) return
    // A context has variable height. Keep the old boundary in place when rows above it change.
    body.scrollTop += anchor.row.getBoundingClientRect().top - body.getBoundingClientRect().top - anchor.top
    if (anchor.keyboard) {
      const next = anchor.forward ? anchor.row.nextElementSibling : anchor.row.previousElementSibling
      const button = next?.querySelector<HTMLButtonElement>('.history-hit')
      button?.focus({ preventScroll: true })
      button?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    }
  }, [result])
  const [direction, setDirection] = useState<SearchDirection>(), [error, setError] = useState<string>()
  const busy = direction !== undefined
  const [context, setContext] = useState<{ seq: number; result?: HistoryContext; error?: string }>()
  const contextRequest = useRef(0)
  const selected = useRef<number>(undefined)
  const closeContext = () => { contextRequest.current++; selected.current = undefined; setContext(undefined) }
  const generation = useRef(0)
  const reset = () => {
    generation.current++
    setResult(undefined); closeContext(); setError(undefined); setDirection(undefined)
  }
  useEffect(() => () => { generation.current++; contextRequest.current++ }, [])
  const run = async (way: SearchDirection, from?: HTMLButtonElement) => {
    const previous = way === 'first' ? undefined : result
    const query: HistorySearchQuery = previous?.query ?? { text: text.trim(), ...(roomId ? { roomId } : {}), ...(kinds === 'all' ? {} : { kinds: [kinds] }) }
    if (!query.text || busy) return
    const request = ++generation.current, newer = way === 'newer'
    const keyboard = from?.matches(':focus-visible') ?? false
    setDirection(way); setError(undefined)
    if (!previous) { closeContext(); setResult(undefined) }
    try {
      // Each request reads for a limited time; one that found nothing goes on by itself a few times before asking.
      let cursor = newer ? previous?.newer?.cursor : previous?.older?.cursor, next: HistorySearchResult, rounds = 0
      do {
        const range = newer ? { after: cursor, before: previous!.newest! + 1 } : cursor !== undefined ? { before: cursor } : {}
        next = await window.api.history.search({ ...query, ...range })
        if (request !== generation.current) return
        cursor = newer ? next.after : next.before
      } while (!next.hits.length && next.hasMore && ++rounds < SEARCH_ROUNDS)
      const page = joinHistoryPage(query, next, previous, newer)
      if (selected.current !== undefined && !page.hits.some(hit => hit.seq === selected.current)) closeContext()
      const row = newer ? hits.current?.firstElementChild : hits.current?.lastElementChild
      const body = row?.closest('.history-tools')
      if (previous && row && body && next.hits.length) reading.current = {
        row, top: row.getBoundingClientRect().top - body.getBoundingClientRect().top,
        forward: !newer, keyboard: keyboard && document.activeElement === from,
      }
      setResult(page)
    } catch (err) { if (request === generation.current) setError(errorMessage(err)) }
    finally { if (request === generation.current) setDirection(undefined) }
  }
  const showContext = async (hitRoom: number, seq: number) => {
    if (selected.current === seq) { closeContext(); return }
    selected.current = seq
    const request = ++contextRequest.current
    setContext({ seq })
    try {
      const result = await window.api.history.context(hitRoom, seq)
      if (request === contextRequest.current) setContext({ seq, result })
    } catch (err) { if (request === contextRequest.current) setContext({ seq, error: errorMessage(err) }) }
  }
  const words = useMemo(() => result?.query.text.split(/\s+/).filter(Boolean) ?? [], [result?.query.text])
  return <>
    <form className="history-search" onSubmit={(event: FormEvent) => { event.preventDefault(); void run('first') }}>
      <input aria-label="搜索内容" value={text} maxLength={200} placeholder="弹幕、SC 或昵称，空格分隔多个词" onChange={event => { reset(); setText(event.target.value) }}/>
      <button type="submit" className="primary" disabled={busy || !text.trim()}>{direction === 'first' ? <LoaderCircle size={14} className="spin"/> : <Search size={14}/>}搜索</button>
    </form>
    <div className="history-filters">
      <RoomSelect rooms={rooms} value={roomId} onChange={value => { reset(); setRoomId(value) }} allowAll/>
      <label className="revenue-field">类型<select aria-label="消息类型" value={kinds} onChange={event => { reset(); setKinds(event.target.value as typeof kinds) }}>
        <option value="all">全部</option><option value="danmaku">弹幕</option><option value="superchat">SC</option>
      </select></label>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {result?.indexing && <p className="hint">较早记录正在后台建立索引，结果可能暂不全。</p>}
    {result && !result.hits.length && !result.older && <p className="hint">未找到「{result.query.text}」。</p>}
    {result?.newer && <button type="button" className="community-more history-newer" aria-disabled={busy} onClick={e => void run('newer', e.currentTarget)}>
      {direction === 'newer' ? '加载中…' : result.newer.idle ? '继续查找较新结果' : '查看较新结果'}
    </button>}
    <ul className="history-hits" ref={hits}>
      {result?.hits.map(hit => <li key={hit.seq} data-seq={hit.seq}>
        <button type="button" className="history-hit" aria-expanded={context?.seq === hit.seq} onClick={() => void showContext(hit.roomId, hit.seq)}>
          <SearchHitPreview hit={hit} words={words} />
        </button>
        {context?.seq === hit.seq && !context.result && (context.error
          ? <p className="history-context error" role="alert">{context.error}</p>
          : <p className="history-context" role="status">读取上下文…</p>)}
        {context?.seq === hit.seq && context.result && <button type="button" className="history-show" title="在弹幕栏查看上下文" onClick={() => void showInColumn(hit.roomId, hit.seq).then(() => onShown(hit.roomId))}><ArrowUpRight size={14} aria-hidden/>在弹幕栏查看</button>}
        {context?.seq === hit.seq && context.result && <ol className="history-context">{context.result.events.map(event => <li key={event.id} className={event.id === context.result?.hitId ? 'is-hit' : undefined}>
          <small>{new Date(event.ts).toLocaleTimeString('zh-CN', { hour12: false })}</small> {eventName(event) && <b>{eventName(event)}：</b>}{eventText(event)}
        </li>)}</ol>}
      </li>)}
    </ul>
    {result?.older?.idle && <p className="hint" role="status">{result.older.reached ? `已查到 ${new Date(result.older.reached).toLocaleDateString('zh-CN')}，` : ''}暂无{result.hits.length ? '更多' : ''}结果</p>}
    {result?.older && <button type="button" className="community-more history-older" aria-disabled={busy} onClick={e => void run('older', e.currentTarget)}>
      {direction === 'older' ? '加载中…' : result.older.idle ? '继续查找' : '加载更多'}
    </button>}
  </>
}

function Curve({ session }: { session: HistorySession }) {
  const peak = Math.max(1, ...session.curve), last = Math.max(1, session.curve.length - 1)
  // The moments are marked where they fall on the curve: its first point is the session's first minute.
  const first = Math.floor(session.startedAt / 60_000), span = Math.max(1, last * session.bucketMinutes)
  const marks = (session.moments ?? []).map(moment => ({ key: moment.seq, x: Math.max(0, Math.min(300, ((moment.at / 60_000 - first - 0.5) / span) * 300)), width: Math.max(2, (moment.minutes / span) * 300) }))
  const points = session.curve.map((value, index) => `${(index / last) * 300},${60 - (value / peak) * 56}`).join(' ')
  return <figure className="stats-curve">
    <svg key={session.startedAt} viewBox="0 0 300 60" preserveAspectRatio="none" role="img" aria-label={`弹幕速率，峰值每 ${session.bucketMinutes} 分钟 ${peak} 条`}>{marks.map(mark => <rect key={mark.key} className="stats-curve-moment" x={mark.x} y="0" width={mark.width} height="60"/>)}<polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke"/></svg>
    <figcaption>弹幕速率 · 峰值每 {session.bucketMinutes} 分钟 {peak.toLocaleString('zh-CN')} 条</figcaption>
  </figure>
}

function StatsTab({ rooms, onShown }: { rooms: ArchivedRoom[]; onShown: (roomId: number) => void }) {
  const [roomId, setRoomId] = useState(rooms[0]?.roomId ?? 0)
  const [sessions, setSessions] = useState<HistorySession[]>(), [index, setIndex] = useState(0)
  const [error, setError] = useState<string>()
  useEffect(() => {
    if (!roomId) return
    let alive = true
    setSessions(undefined); setError(undefined); setIndex(0)
    window.api.history.sessions(roomId).then(next => { if (alive) setSessions(next) }).catch(err => { if (alive) setError(errorMessage(err)) })
    return () => { alive = false }
  }, [roomId])
  const session = sessions?.[index]
  const sessionLabel = (item: HistorySession) => `${dayTime(item.startedAt)} · ${duration(item.endedAt - item.startedAt)}`
  return <>
    <RoomSelect rooms={rooms} value={roomId} onChange={setRoomId}/>
    {error && <p className="error" role="alert">{error}</p>}
    {!sessions && !error && <p className="hint" role="status"><LoaderCircle size={14} className="spin"/> 正在统计，请稍候…</p>}
    {sessions && !sessions.length && <p className="hint">该直播间没有可统计的记录。</p>}
    {sessions && sessions.length > 0 && <label className="revenue-field">场次<select aria-label="选择场次" title={session && sessionLabel(session)} value={index} onChange={event => setIndex(Number(event.target.value))}>
      {sessions.map((item, i) => <option key={item.startedAt} value={i}>{sessionLabel(item)}</option>)}
    </select></label>}
    {session && <>
      <dl className="stats-grid">
        <div><dt>弹幕</dt><dd>{session.danmaku.toLocaleString('zh-CN')}</dd></div>
        <div><dt>发言人数</dt><dd>{session.senders.toLocaleString('zh-CN')}</dd></div>
        <div><dt>礼物</dt><dd><Yen/>{yuan(session.giftGold)}<small>{session.gifts} 次</small></dd></div>
        <div><dt>SC</dt><dd><Yen/>{yuan(session.superChatGold)}<small>{session.superChats} 条</small></dd></div>
        <div><dt>大航海</dt><dd><Yen/>{yuan(session.guardGold)}<small>{session.guards} 次</small></dd></div>
      </dl>
      {session.curve.length > 1 && <Curve session={session}/>}
      {(session.moments ?? []).length > 0 && <section className="stats-section"><h3>高能时刻</h3>
        <ul className="stats-moments">{session.moments.map(moment => <li key={moment.seq}>
          <button type="button" className="stats-moment" title="在弹幕栏定位到此时刻" onClick={() => void showInColumn(roomId, moment.seq).then(() => onShown(roomId))}>
            <b>{new Date(moment.at).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })}</b>
            <span>{moment.minutes > 1 ? `持续 ${moment.minutes} 分钟 · ` : ''}最高每分钟 {moment.peak.toLocaleString('zh-CN')} 条</span>
            <ArrowUpRight size={14} aria-hidden/>
          </button>
        </li>)}</ul>
        <p className="hint">弹幕密集时段（最多 6 个），点击查看当时的弹幕。</p>
      </section>}
      {session.payers.length > 0 && <section className="stats-section"><h3>付费排行（本地记录）</h3><ol className="rank-list">{session.payers.map((payer, i) => <li key={`${payer.uid}:${payer.name}`} className="rank-row" style={{ '--n': i } as CSSProperties}>
        <span className={`rank-place place-${i + 1}`}>{i + 1}</span><span className="rank-name" title={payer.name}>{payer.name}</span><span className="rank-value"><Yen/>{yuan(payer.gold)}</span>
      </li>)}</ol></section>}
      {session.words.length > 0 && <section className="stats-section"><h3>热词</h3><p className="stats-words">{session.words.map(item => <span key={item.word}>{item.word}<small>{item.count}</small></span>)}</p></section>}
      <p className="hint">仅统计已保存消息，不含断线和暂停时段（旧版记录礼物金额可能偏低）。</p>
    </>}
  </>
}

const exportTime = (time?: number): string => {
  if (time === undefined) return ''
  const date = new Date(time)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}
const rows = (n: number): string => n.toLocaleString('zh-CN')

function ExportTab({ rooms }: { rooms: ArchivedRoom[] }) {
  const [roomId, setRoomId] = useState(rooms[0]?.roomId ?? 0), [format, setFormat] = useState<ExportFormat>('csv')
  const [kinds, setKinds] = useState<HistoryKind[]>(['danmaku', 'superchat'])
  const [from, setFrom] = useState(''), [to, setTo] = useState(''), [includeUid, setIncludeUid] = useState(true)
  const [job, setJob] = useState<HistoryExportState | null>()
  const [requesting, setRequesting] = useState(false)
  const actions = useRef<HTMLDivElement>(null)
  const outcome = useRef<HTMLParagraphElement>(null)
  const running = job?.phase === 'writing' || job?.phase === 'cancelling'
  const busy = requesting || job === undefined || job?.phase === 'choosing' || running
  const stopping = job?.phase === 'cancelling'
  const progress = running ? job.progress : undefined
  const begin = timeValue(from), end = timeValue(to)
  const badRange = begin !== undefined && end !== undefined && begin > end

  useEffect(() => {
    let open = true, pushed = false, last = 0
    const receive = (next: HistoryExportState | null) => {
      if (!open) return
      // A reopened panel shows the options that are actually running. Don't
      // reset the controls for each progress update.
      if (next && next.id !== last) {
        const { options } = next
        last = next.id
        setRoomId(options.roomId); setFormat(options.format)
        setKinds(options.kinds); setIncludeUid(options.includeUid)
        setFrom(exportTime(options.from)); setTo(exportTime(options.to))
      }
      setJob(next)
    }
    const off = window.api.history.onExportChanged(value => { pushed = true; receive(value) })
    void window.api.history.exportState().then(value => { if (!pushed) receive(value) }).catch(error => {
      if (open && !pushed) { receive(null); toast(errorMessage(error)) }
    })
    return () => { open = false; off() }
  }, [])
  // The floating panel has a scrolling body. Keep the progress and Cancel
  // together on zoom and resize, without pulling the scrollbar on every push.
  useLayoutEffect(() => {
    const line = actions.current, body = line?.closest('.history-tools')
    if (!running || !line || !body) return
    const reveal = () => line.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(body); observer.observe(line)
    return () => observer.disconnect()
  }, [running])
  const wasRunning = useRef(false)
  useLayoutEffect(() => {
    if (wasRunning.current && !running) outcome.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    wasRunning.current = running
  }, [running])
  const run = async () => {
    if (busy || badRange) return
    setRequesting(true)
    try {
      await window.api.history.exportFile({ roomId, format, kinds, includeUid, from: begin, to: end })
    } catch (err) { toast(`导出失败：${errorMessage(err)}`) }
    finally { setRequesting(false) }
  }
  const cancel = async () => {
    if (job?.phase !== 'writing') return
    try { await window.api.history.cancelExport(job.id) }
    catch (err) { toast(errorMessage(err)) }
  }
  const found = useMemo(() => rooms.some(room => room.roomId === roomId), [rooms, roomId])
  const saved = job?.phase === 'saved' ? job : null
  if (!rooms.length && !running && !saved) return <p className="hint">暂无本地记录。可在直播间标题栏或「工具」菜单中开启保存。</p>
  return <>
    <fieldset className="history-export-options" aria-label="导出设置" disabled={busy}
      onChange={() => { if (!busy && job) setJob(null) }}>
      {running && !found ? <p className="hint">正在导出直播间 {roomId} 的记录</p>
        : <RoomSelect rooms={rooms} value={found ? roomId : 0} onChange={setRoomId}/>}
      <label className="revenue-field">格式<select aria-label="导出格式" value={format} onChange={event => setFormat(event.target.value as ExportFormat)}>
        <option value="csv">CSV（表格）</option><option value="txt">TXT（纯文本）</option><option value="jsonl">JSONL（逐行）</option>
      </select></label>
      <fieldset className="history-kinds"><legend>内容</legend>{HISTORY_KINDS.map(kind => <label key={kind} className="settings-toggle"><input type="checkbox" aria-label={`导出${KIND_LABEL[kind]}`} checked={kinds.includes(kind)}
        onChange={event => setKinds(event.target.checked ? [...kinds, kind] : kinds.filter(item => item !== kind))}/>{KIND_LABEL[kind]}</label>)}</fieldset>
      <div className="history-filters">
        <label className="revenue-field">开始时间<input type="datetime-local" aria-label="开始时间" value={from} onChange={event => setFrom(event.target.value)}/></label>
        <label className="revenue-field">结束时间<input type="datetime-local" aria-label="结束时间" value={to} onChange={event => setTo(event.target.value)}/></label>
      </div>
      <label className="settings-toggle"><input type="checkbox" aria-label="导出包含 UID" checked={includeUid} onChange={event => setIncludeUid(event.target.checked)}/>包含用户 UID</label>
    </fieldset>
    <p className="hint">导出文件包含其他观众的昵称和发言，分享前请留意。</p>
    {badRange && <p className="error" role="alert">结束时间不能早于开始时间</p>}
    <div className={`modal-actions${running ? ' history-export-running' : ''}`} ref={actions}>
      {running && <div className="history-export-progress">
        {progress ? <>
          <div>
            <span>已检查 {rows(progress.scanned)} 条</span>
            <span>已写入 {rows(progress.count)} 条</span>
          </div>
          {!!progress.total && <progress className="about-progress" aria-label="记录检查进度" value={progress.scanned} max={progress.total}/>}
        </> : <span role="status">正在准备导出…</span>}
      </div>}
      {running
        ? <button type="button" disabled={stopping} onClick={() => void cancel()}>{stopping ? '正在取消…' : '取消导出'}</button>
        : <button type="button" className="primary" disabled={busy || !found || !kinds.length || badRange} onClick={() => void run()}>
          {requesting ? <LoaderCircle size={14} className="spin"/> : <Download size={14}/>}导出文件…
        </button>}
    </div>
    {saved && <p ref={outcome} className="hint history-export-result" role="status">已导出 {rows(saved.count)} 条
      <span className="selectable" title={saved.path}>{saved.path}</span>
    </p>}
    {job?.phase === 'cancelled' && <p ref={outcome} className="hint" role="status">已取消导出</p>}
  </>
}

/** Saved records per room, and clearing them (moved here from the room column; each room's record switch is in its header). */
function ManageTab({ rooms, onChanged }: { rooms: ArchivedRoom[]; onChanged: () => void }) {
  const [asking, setAsking] = useState<number>()
  const [busy, setBusy] = useState<number>()
  async function clear(roomId: number): Promise<void> {
    setAsking(undefined)
    setBusy(roomId)
    try { await window.api.history.clear(roomId); toast(rooms.some(room => room.temporary) ? '仅清空了临时记录' : '已清空该房间的本地记录', 'ok', { duration: 2400 }); onChanged() }
    catch (err) { toast(`清空失败：${errorMessage(err)}`) }
    finally { setBusy(undefined) }
  }
  return <>
    {rooms.some(room => room.temporary) && <p className="hint">仅删除临时记录，原记录盘未连接</p>}
    <ul className="history-manage">{rooms.map(room => <li key={room.roomId}>
      {/* While asked, the row says what goes, as 设置 → 记录与缓存 does for the same deletion. */}
      <span><strong title={room.name || `直播间 ${room.roomId}`}>{room.name || `直播间 ${room.roomId}`}</strong>{asking === room.roomId
        ? <small role="status">{room.temporary ? '仅删除临时记录，无法恢复' : `删除全部 ${room.count.toLocaleString('zh-CN')} 条记录，无法恢复`}</small>
        : <small>{room.count.toLocaleString('zh-CN')} 条{room.lastTs ? ` · 最近 ${fullTime(room.lastTs)}` : ''}</small>}</span>
      {asking === room.roomId
        ? <ConfirmActions label={`清空 ${room.name || room.roomId} 的本地记录`} action="确认清空"
            onCancel={() => setAsking(undefined)} onConfirm={() => void clear(room.roomId)}/>
        : <button type="button" className="history-clear" aria-label={`清空 ${room.name || room.roomId} 的本地记录`} disabled={busy !== undefined} onClick={() => setAsking(room.roomId)}>
            <Trash2 size={12} aria-hidden/>{busy === room.roomId ? '清空中…' : '清空'}</button>}
    </li>)}</ul>
  </>
}

/** Everything here reads the local history only and asks nothing of Bilibili. */
export function HistoryToolsPanel({ onClose }: { onClose: () => void }) {
  const titleId = useId()
  const [tab, setTab] = useState<Tab>('search')
  const [rooms, setRooms] = useState<ArchivedRoom[]>()
  const [error, setError] = useState<string>()
  const readRooms = (): void => { window.api.history.rooms().then(setRooms).catch(err => setError(errorMessage(err))) }
  useEffect(readRooms, [])
  const page = useRef<HTMLDivElement>(null)
  useSwapIn(page, tab)
  // The record was asked for to be looked at: the panel steps off its column (a newly opened one is laid out by the next frame).
  const actions = useRef<FloatingActions>(null)
  const stepAside = (roomId: number, tries = 30): void => { requestAnimationFrame(() => {
    const column = document.querySelector(`.room-slot[data-room-id="${roomId}"] .event-list`)?.getBoundingClientRect()
    if (column?.width) actions.current?.avoid(column)
    else if (tries > 0) stepAside(roomId, tries - 1)
  }) }
  return <FloatingPanel className="history-tools" minVisible={208} title="本地记录工具" subtitle="搜索、统计、导出和清理本机保存的记录" titleId={titleId} storageKey="historyTools.position" actions={actions} onClose={onClose}>
    <div className="revenue-tabs" role="tablist" aria-label="工具">
      {([['search', '搜索'], ['stats', '单场统计'], ['export', '导出'], ['manage', '管理']] as const).map(([id, label]) => <button type="button" role="tab" key={id} aria-selected={tab === id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {!rooms && !error && <p className="hint" role="status">读取中…</p>}
    {rooms && !rooms.length && tab !== 'export' && <p className="hint">暂无本地记录。可在直播间标题栏或「工具」菜单中开启保存。</p>}
    {rooms && (rooms.length > 0 || tab === 'export') && <div ref={page}>{tab === 'search' ? <SearchTab rooms={rooms} onShown={roomId => stepAside(roomId)}/> : tab === 'stats' ? <StatsTab rooms={rooms} onShown={roomId => stepAside(roomId)}/> : tab === 'export' ? <ExportTab rooms={rooms}/> : <ManageTab rooms={rooms} onChanged={readRooms}/>}</div>}
  </FloatingPanel>
}
