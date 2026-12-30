import { replyAction } from './liveReply'
import { ArrowUpRight, Reply, ChevronDown, ChevronLeft, ChevronRight, RefreshCw, Settings } from '@icons'
import { Highlight, displayFilter, highlightMatcher, highlightParts } from '@shared/display'
import type { DisplayPreferences } from '@shared/community'
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { FloatingPanel } from './FloatingPanel'
import type { ModalHandle } from './Modal'
import { Segmented } from './Segmented'
import { momentLabel } from './historyMarks'
import { useSwapIn } from './useSwapIn'
import { liveMessageRoom, liveMessageRooms, watchMessageRoom } from './useRooms'
import { nearbyMessages, type ImportantHit, type ImportantMessages } from './importantMessages'
import { errorMessage, toast } from './toasts'

const kinds = [
  { value: 'mention', label: '提到我' }, { value: 'user', label: '高亮用户' }, { value: 'keyword', label: '关键词' }
] as const
const choices = [{ value: 'all', label: '全部' }, ...kinds] as const
type Choice = typeof choices[number]['value']
type Filter = ReturnType<typeof displayFilter>
const PAGE = 30

function Hit({ hit, inbox, filter, words, expanded, onToggle, onVisit, selfUid, onReply }: {
  hit: ImportantHit; inbox: ImportantMessages; filter: Filter; words: readonly string[]
  selfUid: number; onReply: (roomId: number) => void
  expanded: boolean; onToggle: () => void; onVisit: (roomId: number) => void
}) {
  const subscribe = useCallback((notify: () => void) => watchMessageRoom(hit.roomId, notify), [hit.roomId])
  // Only the expanded row follows its neighbours. A collapsed row changes when the original is evicted or deleted.
  const current = useSyncExternalStore(subscribe, () => {
    const room = liveMessageRoom(hit.roomId)
    return expanded ? room : inbox.line(room, hit)
  })
  const room = current && 'events' in current ? current : undefined
  const line = current && 'kind' in current ? current : inbox.line(room, hit)
  const context = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const box = context.current, viewport = box?.closest('.important-list')
    if (!expanded || !box || !viewport) return
    const target = box.querySelector<HTMLElement>('.is-hit')
    const view = viewport.getBoundingClientRect(), bounds = box.getBoundingClientRect()
    if (bounds.height <= view.height) {
      box.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    } else if (target && box.lastElementChild) {
      // Keep the hit centred, or start at its first line if it fills the viewport. When the
      // following messages and actions also fit, bring the whole action row into reach.
      const line = target.getBoundingClientRect()
      const end = box.lastElementChild.getBoundingClientRect().bottom
      const centred = line.top + Math.min(0, (line.height - view.height) / 2)
      const top = end - line.top <= view.height
        ? Math.max(centred, Math.min(line.top, bounds.bottom - view.height))
        : centred
      viewport.scrollBy({ top: top - view.top, behavior: 'instant' })
    }
  }, [expanded])
  const categories = kinds.filter(k => hit.reasons & Highlight[k.value]).map(k => k.label).join('、')
  const show = line && filter.event(line)
  const reply = expanded && show && replyAction(line, selfUid, onReply)
  const time = momentLabel(hit.at, Date.now())
  const label = `${hit.name} · ${hit.roomId}`
  return <li>
    <button className="important-hit" type="button" disabled={!show} aria-expanded={show ? expanded : undefined} onClick={onToggle}>
      <span className="important-by"><strong title={label}>{hit.name}</strong><small>{hit.roomId}</small>
        <span title={categories}>{categories}</span>
        <time title={time}>{time.replace(/^今天 /, '')}</time></span>
      <span className="important-preview">{show ? <><b>{line.uname}</b> {line.kind === 'danmaku' && line.replyTo && `@${line.replyTo.name} `}{line.text}</> : '原句已不在缓存中'}</span>
      {show && <ChevronDown size={14} aria-hidden/>}
    </button>
    {expanded && show && room && <div className="important-context" ref={context}>
      <ol className="history-context">{nearbyMessages(room, hit, filter.event).map(item =>
        <li key={item.id} className={item === line ? 'is-hit' : undefined}>
          <small title={item.uname}>{item.kind === 'superchat' && 'SC · '}{item.uname}</small> {item.kind === 'danmaku' && item.replyTo && `@${item.replyTo.name} `}{item === line
            ? highlightParts(item.text, words).map((part, i) => part.hit ? <mark key={i}>{part.text}</mark> : part.text)
            : item.text}
        </li>)}</ol>
      {reply && <button type="button" className="history-show" title={`回复 ${line.uname} · ${label}`} onClick={reply}><Reply size={12}/>回复</button>}
      <button className="history-show" type="button" title={label} onClick={() => onVisit(hit.roomId)}>转到直播间 <ArrowUpRight size={12}/></button>
    </div>}
  </li>
}

export default function ImportantPanel({ inbox, preferences, name, initialRoom, onClose, onVisit, onSettings, selfUid, onReply }: {
  inbox: ImportantMessages; preferences: DisplayPreferences; name: string; initialRoom?: number
  selfUid: number; onReply: (roomId: number) => void
  onClose: () => void; onVisit: (roomId: number) => Promise<void>; onSettings: () => void
}) {
  const titleId = useId(), panel = useRef<ModalHandle>(null), toolbar = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null)
  const [kind, setKind] = useState<Choice>('all')
  const [room, setRoom] = useState(initialRoom ?? 0)
  const [page, setPage] = useState(0)
  const [expanded, setExpanded] = useState<number>()
  const [revision, setRevision] = useState(0)
  const filter = useMemo(() => displayFilter(preferences), [preferences.blockedKeywords, preferences.blockedUsers])
  const words = useMemo(() => highlightMatcher(preferences, name).words, [preferences, name])
  const { hits, rooms, newest } = useMemo(() => {
    const hits = inbox.list(liveMessageRooms(), filter.event)
    const rooms = new Map<number, string>()
    for (const r of liveMessageRooms()) rooms.set(r.info.roomId, r.info.anchorName)
    for (const hit of hits) if (!rooms.has(hit.roomId)) rooms.set(hit.roomId, hit.name)
    return { hits, rooms, newest: inbox.newest }
  }, [inbox, revision, filter])
  const fresh = useSyncExternalStore(inbox.subscribe, () => inbox.newest !== newest)
  const selected = room && rooms.has(room) ? room : 0
  const results = useMemo(() => hits.filter(hit => (!selected || hit.roomId === selected) &&
    (kind === 'all' || hit.reasons & Highlight[kind])), [hits, kind, selected])
  const pages = Math.ceil(results.length / PAGE), at = Math.max(0, Math.min(pages - 1, page))
  const go = (next = 0) => { setPage(next); setExpanded(undefined) }
  // FloatingPanel is hidden until it has measured its title and placed the window.
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => toolbar.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [])
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = 0 }, [results, at])
  useSwapIn(list, `${kind}-${selected}-${at}-${revision}`, 0)
  const reply = (id: number) => panel.current?.close(() => { onClose(); onReply(id) })
  const visit = (id: number) => panel.current?.close(() => { onClose(); void onVisit(id).catch(err => toast(errorMessage(err))) })
  return <FloatingPanel ref={panel} className="important-panel" title="重要消息" titleId={titleId}
    subtitle="本次运行收到的弹幕和 SC" storageKey="important.position" onClose={onClose}>
    <div ref={toolbar} className="important-toolbar">
      <Segmented label="重要消息分类" options={choices} value={kind} onChange={value => { setKind(value); go() }}/>
      <div className="important-scope">
        <select aria-label="筛选直播间" value={selected} onChange={e => { setRoom(Number(e.target.value)); go() }}>
          <option value={0}>全部直播间</option>
          {[...rooms].map(([id, title]) => <option key={id} value={id}>{id} · {title}</option>)}
        </select>
        <button type="button" className="important-refresh" aria-label="刷新重要消息" onClick={() => { setRevision(n => n + 1); go() }}>
          <RefreshCw size={14}/>{fresh ? '有新消息' : '刷新'}
        </button>
        <button type="button" className="icon-btn" title="屏蔽与高亮" aria-label="屏蔽与高亮" onClick={onSettings}><Settings size={16}/></button>
      </div>
    </div>
    <div className="important-list" ref={list}>
      {results.length === 0 ? <p className="hint" role="status">{hits.length ? '没有符合条件的消息' : '收到的高亮消息会出现在这里'}</p> :
        <ul>{results.slice(at * PAGE, (at + 1) * PAGE).map(hit => <Hit key={hit.key} hit={hit} inbox={inbox} filter={filter} words={words}
          expanded={expanded === hit.key} onToggle={() => setExpanded(old => old === hit.key ? undefined : hit.key)} onVisit={visit} selfUid={selfUid} onReply={reply}/>)}</ul>}
    </div>
    {pages > 1 && <div className="important-pages">
      <button type="button" className="icon-btn" aria-label="上一页" disabled={!at} onClick={() => go(at - 1)}><ChevronLeft size={16}/></button>
      <span role="status">{at + 1} / {pages}</span>
      <button type="button" className="icon-btn" aria-label="下一页" disabled={at + 1 === pages} onClick={() => go(at + 1)}><ChevronRight size={16}/></button>
    </div>}
  </FloatingPanel>
}
