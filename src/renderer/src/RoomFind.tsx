import { ArrowDown, X } from '@icons'
import type { ChatEvent } from '@shared/types'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { momentLabel } from './historyMarks'

type Line = Extract<ChatEvent, { kind: 'danmaku' | 'superchat' }>

function mark(value: string, query: string) {
  const index = value.toLowerCase().indexOf(query)
  return index < 0 ? value : <>{value.slice(0, index)}<mark>{value.slice(index, index + query.length)}</mark>{value.slice(index + query.length)}</>
}

/** An independent reading window. Incoming rows never shift the matches or change the underlying list's scroll. */
export const RoomFind = memo(function RoomFind({ snapshot, list, deleted, close }: {
  snapshot: readonly ChatEvent[]
  list: RefObject<HTMLUListElement | null>
  deleted: ReadonlySet<string>
  close: () => void
}) {
  const panel = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(''), [index, setIndex] = useState(0)
  const query = text.trim().toLowerCase()
  const lines = useMemo(() => snapshot.filter((e): e is Line =>
    e.kind === 'danmaku' || (e.kind === 'superchat' && !deleted.has(e.id))), [snapshot, deleted])
  const matches = useMemo(() => {
    const result: number[] = []
    if (query) for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].uname.toLowerCase().includes(query) || lines[i].text.toLowerCase().includes(query)) result.push(i)
    }
    return result
  }, [query, lines])
  const at = Math.min(index, matches.length - 1), row = matches[at], start = Math.max(0, row - 2)
  const step = (by: number) => { if (matches.length) setIndex((at + by + matches.length) % matches.length) }
  useLayoutEffect(() => {
    const el = list.current, box = panel.current
    if (!el || !box) return
    const size = () => { box.style.height = el.offsetHeight + 'px' }
    const observer = new ResizeObserver(size)
    size(); observer.observe(el)
    input.current?.focus({ preventScroll: true })
    el.inert = true
    return () => { observer.disconnect(); el.inert = false }
  }, [list])
  useLayoutEffect(() => {
    const found = panel.current?.querySelector<HTMLElement>('[aria-current]')
    if (found && found.parentElement) found.parentElement.scrollTop = found.offsetTop - (found.parentElement.clientHeight - found.offsetHeight) / 2
  }, [row, query])
  useEffect(() => {
    const dismiss = (event: PointerEvent) => { if (!panel.current?.contains(event.target as Node)) close() }
    document.addEventListener('pointerdown', dismiss, true)
    return () => document.removeEventListener('pointerdown', dismiss, true)
  }, [close])
  const finish = () => { close(); requestAnimationFrame(() => list.current?.focus({ preventScroll: true })) }
  return <div className="room-find-anchor"><div className="room-find" ref={panel} role="search" onKeyDown={e => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish() }
    if (e.key === 'Enter' && e.target === input.current) { e.preventDefault(); step(e.shiftKey ? -1 : 1) }
  }}>
    <div className="room-find-bar">
      <input ref={input} aria-label="查找弹幕" placeholder="弹幕或昵称" value={text} onChange={e => { setText(e.target.value); setIndex(0) }}/>
      <small role="status">{query && `${at + 1} / ${matches.length}`}</small>
      <button className="icon-btn" type="button" title="上一条（Shift+Enter）" aria-label="上一条匹配" disabled={matches.length < 2} onClick={() => step(-1)}><ArrowDown size={14} style={{ transform: 'rotate(180deg)' }}/></button>
      <button className="icon-btn" type="button" title="下一条（Enter）" aria-label="下一条匹配" disabled={matches.length < 2} onClick={() => step(1)}><ArrowDown size={14}/></button>
      <button className="icon-btn" type="button" aria-label="关闭查找" title="关闭查找（Esc）" onClick={finish}><X size={14}/></button>
    </div>
    <div className="room-find-lines">
      {row === undefined ? <p>{query ? '没有匹配的弹幕' : `在最近 ${lines.length} 条消息中查找`}</p> :
        lines.slice(start, row + 3).map((line, i) => <p key={line.id} aria-current={i + start === row || undefined}>
          <small>{momentLabel(line.ts, Date.now())}</small> <strong>{mark(line.uname, query)}</strong> {mark(line.text, query)}
        </p>)}
    </div>
  </div></div>
})
