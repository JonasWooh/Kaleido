import type { AutoSendState } from '@shared/autoSend'
import { Pause, Play, Repeat2, Square } from '@icons'
import { useEffect, useRef, useState } from 'react'
import { errorMessage, toast } from './toasts'
import { useDismissable } from './dismissStack'
import { POPOVER_EXIT_MS, usePresence } from './usePresence'
import { ConfirmActions } from './ConfirmActions'

const isActive = (state: AutoSendState): boolean => state.phase === 'running' || state.phase === 'paused'

/** 独轮车 keeps sending while its column is hidden or scrolled away, so its state and an off switch stay in the top bar. */
export function AutoSendCenter({ names, onGoTo }: { names: (roomId: number) => string; onGoTo: (roomId: number) => void }) {
  const [tasks, setTasks] = useState<ReadonlyMap<number, AutoSendState>>(new Map())
  const [open, setOpen] = useState(false)
  /**
   * A task paused by an error resumes only after a second, deliberate choice beside its reason, as in its room's panel.
   * Kept with the error it answers: a newer error (or none) closes it.
   */
  const [confirming, setConfirming] = useState<{ roomId: number; error: string }>()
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
  useEffect(() => { if (!open) setConfirming(undefined) }, [open])
  // Continued, stopped or failed again elsewhere: the question no longer stands, and must not come back by itself for a
  // later task that happens to fail the same way.
  useEffect(() => {
    if (!confirming) return
    const state = tasks.get(confirming.roomId)
    if (state?.phase !== 'paused' || state.error !== confirming.error) setConfirming(undefined)
  }, [tasks, confirming])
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
      <Repeat2 size={14} aria-hidden/><span><span className="task-label">独轮车 </span>{active.length}</span>
    </button>
    {presence.mounted && <div className="reserve-popover" role="dialog" aria-label="独轮车任务" data-closing={presence.closing || undefined} inert={presence.closing}>
      <div className="reserve-popover-head"><strong>独轮车</strong><span>关闭窗口或房间时会停止</span></div>
      <ul className="auto-send-tasks">
        {active.map(state => {
          const paused = state.phase === 'paused'
          // Why it stopped: an error (the same text its room shows) or the rule that paused it.
          const note = paused ? state.error ?? state.reason : undefined
          const asking = paused && state.error !== undefined && confirming?.roomId === state.roomId && confirming.error === state.error
          return <li key={state.roomId} className={`auto-send-task phase-${state.phase}`}>
            <button type="button" className="auto-send-task-name" title="转到该直播间" onClick={() => { setOpen(false); onGoTo(state.roomId) }}>
              <b>{names(state.roomId)}</b>
              <small>{paused ? '已暂停' : '发送中'} · 已发 {state.sentCount}{state.totalCount ? ` / ${state.totalCount}` : ''} 条</small>
            </button>
            <button type="button" className="icon-btn" aria-label={paused ? '继续' : '暂停'} title={paused ? '继续' : '暂停'} disabled={asking || (paused && (state.sending || state.replySending))}
              onClick={() => {
                if (!paused) control(state.roomId, 'pause')
                else if (state.error) setConfirming({ roomId: state.roomId, error: state.error })
                else control(state.roomId, 'resume')
              }}>
              {paused ? <Play size={16}/> : <Pause size={16}/>}
            </button>
            <button type="button" className="icon-btn danger" aria-label="停止" title="停止" onClick={() => control(state.roomId, 'stop')}><Square size={14}/></button>
            {note && <p className={`auto-send-task-note${state.error ? ' is-error' : ''}`}>{note}</p>}
            {asking && <ConfirmActions label={`继续「${names(state.roomId)}」的独轮车`} action={state.retryCurrent ? '重试当前条并继续' : '继续'} tone="primary"
              onCancel={() => setConfirming(undefined)} onConfirm={() => { setConfirming(undefined); control(state.roomId, 'resume') }}/>}
          </li>
        })}
      </ul>
      {active.length > 1 && <button type="button" className="auto-send-stop-all" onClick={() => { for (const state of active) control(state.roomId, 'stop') }}><Square size={14} aria-hidden/>全部停止</button>}
    </div>}
  </div>
}
