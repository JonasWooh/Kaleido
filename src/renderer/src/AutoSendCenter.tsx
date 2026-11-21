import type { AutoSendState } from '@shared/autoSend'
import { Pause, Play, Repeat2, Square } from '@icons'
import { useEffect, useRef, useState } from 'react'
import { errorMessage, toast } from './toasts'
import { useDismissable } from './dismissStack'
import { POPOVER_EXIT_MS, usePresence } from './usePresence'

const isActive = (state: AutoSendState): boolean => state.phase === 'running' || state.phase === 'paused'

/** 独轮车 keeps sending while its column is hidden or scrolled away, so its state and an off switch stay in the top bar. */
export function AutoSendCenter({ names, onGoTo }: { names: (roomId: number) => string; onGoTo: (roomId: number) => void }) {
  const [tasks, setTasks] = useState<ReadonlyMap<number, AutoSendState>>(new Map())
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let alive = true, pushed = false
    const off = window.api.autoSend.onChanged(state => {
      pushed = true
      setTasks(current => {
        const known = current.get(state.roomId)
        if (known && known.revision > state.revision) return current
        const next = new Map(current)
        if (isActive(state)) next.set(state.roomId, state); else next.delete(state.roomId)
        return next
      })
    })
    window.api.autoSend.list().then(list => { if (alive && !pushed) setTasks(new Map(list.filter(isActive).map(state => [state.roomId, state]))) }).catch(() => {})
    return () => { alive = false; off() }
  }, [])
  const active = [...tasks.values()]
  const running = active.filter(state => state.phase === 'running').length
  useEffect(() => { if (!active.length) setOpen(false) }, [active.length])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent): void => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  useDismissable(open, () => setOpen(false))
  const presence = usePresence(open, POPOVER_EXIT_MS)
  const control = (roomId: number, action: 'pause' | 'resume' | 'stop'): void => {
    window.api.autoSend.control(roomId, action).catch(err => toast(`独轮车：${errorMessage(err)}`))
  }
  if (!active.length) return null
  return <div className="reserve-center auto-send-center" ref={root} onKeyDown={event => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false) } }}>
    <button type="button" className={`chip auto-send-chip${running ? ' is-running' : ''}`} aria-expanded={open} aria-label={`独轮车：${running} 个发送中，共 ${active.length} 个`} title="正在运行的独轮车" onClick={() => setOpen(value => !value)}>
      <Repeat2 size={13} aria-hidden/><span>独轮车 {active.length}</span>
    </button>
    {presence.mounted && <div className="reserve-popover" role="dialog" aria-label="独轮车任务" data-closing={presence.closing || undefined} inert={presence.closing}>
      <div className="reserve-popover-head"><strong>独轮车</strong><span>关闭窗口或房间时会停止</span></div>
      <ul className="auto-send-tasks">
        {active.map(state => <li key={state.roomId} className={`auto-send-task phase-${state.phase}`}>
          <button type="button" className="auto-send-task-name" title="转到这个直播间" onClick={() => { setOpen(false); onGoTo(state.roomId) }}>
            <b>{names(state.roomId)}</b>
            <small>{state.phase === 'paused' ? '已暂停' : '发送中'} · 已发 {state.sentCount}{state.totalCount ? ` / ${state.totalCount}` : ''} 条</small>
          </button>
          <button type="button" className="icon-btn" aria-label={state.phase === 'running' ? '暂停' : '继续'} title={state.phase === 'running' ? '暂停' : '继续'} onClick={() => control(state.roomId, state.phase === 'running' ? 'pause' : 'resume')}>
            {state.phase === 'running' ? <Pause size={15}/> : <Play size={15}/>}
          </button>
          <button type="button" className="icon-btn danger" aria-label="停止" title="停止" onClick={() => control(state.roomId, 'stop')}><Square size={14}/></button>
        </li>)}
      </ul>
      {active.length > 1 && <button type="button" className="auto-send-stop-all" onClick={() => { for (const state of active) control(state.roomId, 'stop') }}><Square size={13} aria-hidden/>全部停止</button>}
    </div>}
  </div>
}
