import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play, Repeat2, Square } from 'lucide-react'
import { autoSendChunks, MAX_AUTO_SEND_SECONDS, MAX_AUTO_SEND_TEXT, MIN_AUTO_SEND_SECONDS, normalizeAutoSendRequest,
  type AutoSendAction, type AutoSendRequest, type AutoSendState } from '@shared/autoSend'
import type { RoomSendConfig } from '@shared/types'
import { Modal, type ModalHandle } from './Modal'
import { markSent } from './sendCooldown'
import { errorMessage } from './toasts'

const phaseLabel = { running: '运行中', paused: '已暂停', stopped: '已停止', completed: '已完成' }
const progress = (state: AutoSendState): string => state.totalCount === null ? `已发送 ${state.sentCount} 条` : `${state.sentCount} / ${state.totalCount} 条`

/** `extra` is placed at the end of the toolbar row (the room's other composer tools, e.g. 预约弹幕). */
export function AutoSendControl({ roomId, uid, extra }: { roomId: number; uid: number; extra?: ReactNode }) {
  const [state, setState] = useState<AutoSendState | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const received = useRef(0)
  const revision = useRef(0)
  const accept = useCallback((next: AutoSendState) => {
    if (next.roomId !== roomId || next.revision < revision.current) return
    revision.current = next.revision
    if (next.sentCount > received.current) markSent(roomId)
    received.current = next.sentCount
    setState(current => !current || next.revision >= current.revision ? next : current)
  }, [roomId])
  useEffect(() => {
    if (!uid) return
    let alive = true
    const off = window.api.autoSend.onChanged(next => { if (alive) accept(next) })
    window.api.autoSend.state(roomId).then(next => { if (alive && next) accept(next) }).catch(err => { if (alive) setError(errorMessage(err)) })
    return () => { alive = false; off() }
  }, [uid, roomId, accept])
  const control = async (action: AutoSendAction) => {
    if (busy) return
    setBusy(true); setError(undefined)
    try { accept(await window.api.autoSend.control(roomId, action)) }
    catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  const active = state?.phase === 'running' || state?.phase === 'paused' || state?.sending
  return <>
    <div className={`auto-send-toolbar ${state?.phase === 'running' ? 'is-running' : ''}`}>
      <button type="button" className="auto-send-trigger" aria-label="打开独轮车" disabled={!uid} onClick={() => setOpen(true)}>
        <Repeat2 size={14}/><span>独轮车</span>{state && <small>{phaseLabel[state.phase]} · {progress(state)}</small>}
      </button>
      {active && <>
        <button type="button" aria-label={state.phase === 'running' ? '暂停独轮车' : '继续独轮车'} disabled={busy || (state.phase !== 'running' && state.sending)}
          onClick={() => { if (state.phase === 'paused' && state.error) setOpen(true); else void control(state.phase === 'running' ? 'pause' : 'resume') }}>
          {state.phase === 'running' ? <Pause size={13}/> : <Play size={13}/>}</button>
        <button type="button" aria-label="停止独轮车" disabled={busy} onClick={() => void control('stop')}><Square size={13}/></button>
      </>}
      {extra}
    </div>
    {(error || state?.error) && <div className="send-feedback error" role="status">{error || state?.error}</div>}
    {open && uid > 0 && <AutoSendDialog roomId={roomId} state={state} onState={accept} onClose={() => setOpen(false)}/>}
  </>
}

function readDraft(roomId: number): AutoSendRequest {
  const initial: AutoSendRequest = { roomId, mode: 'repeat', text: '', intervalMode: 'fixed', minSeconds: 5, maxSeconds: 10, repeatCount: 0 }
  try {
    const saved = JSON.parse(localStorage.getItem(`autoSendDraft.v1:${roomId}`) || 'null')
    if (saved && typeof saved.text === 'string') return { ...initial, text: saved.text,
      mode: saved.mode === 'split' ? 'split' : 'repeat', intervalMode: saved.intervalMode === 'random' ? 'random' : 'fixed',
      minSeconds: typeof saved.minSeconds === 'number' ? saved.minSeconds : initial.minSeconds,
      maxSeconds: typeof saved.maxSeconds === 'number' ? saved.maxSeconds : initial.maxSeconds,
      repeatCount: typeof saved.repeatCount === 'number' ? saved.repeatCount : initial.repeatCount }
  } catch { /* An optional local draft never starts a task on its own. */ }
  return initial
}

function AutoSendDialog({ roomId, state, onState, onClose }: {
  roomId: number; state: AutoSendState | null; onState: (state: AutoSendState) => void; onClose: () => void
}) {
  const [draft, setDraft] = useState(() => readDraft(roomId))
  const draftRef = useRef(draft)
  draftRef.current = draft
  const [config, setConfig] = useState<RoomSendConfig>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [now, setNow] = useState(Date.now)
  const modal = useRef<ModalHandle>(null)
  const busyRef = useRef(busy)
  busyRef.current = busy
  const active = state?.phase === 'running' || state?.phase === 'paused' || state?.sending
  useEffect(() => {
    let alive = true
    window.api.rooms.sendConfig(roomId).then(value => { if (alive) setConfig(value) }).catch(err => { if (alive) setError(errorMessage(err)) })
    return () => { alive = false }
  }, [roomId])
  useEffect(() => {
    const timer = setTimeout(() => { try { localStorage.setItem(`autoSendDraft.v1:${roomId}`, JSON.stringify(draft)) } catch { /* optional */ } }, 250)
    return () => clearTimeout(timer)
  }, [draft, roomId])
  useEffect(() => () => {
    try { localStorage.setItem(`autoSendDraft.v1:${roomId}`, JSON.stringify(draftRef.current)) } catch { /* optional */ }
  }, [roomId])
  useEffect(() => {
    if (state?.phase !== 'running' || !state.nextAt) return
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [state?.phase, state?.nextAt])
  const { chunks, validation } = useMemo((): { chunks: string[]; validation?: string } => {
    try {
      const request = normalizeAutoSendRequest(draft)
      return { chunks: config ? autoSendChunks(request, config.maxLength) : [] }
    } catch (err) { return { chunks: [], validation: errorMessage(err) } }
  }, [draft, config])
  const act = async (action: 'start' | AutoSendAction) => {
    if (busy) return
    setBusy(true); setError(undefined)
    try {
      if (action === 'start') {
        // Save the visible plan before starting; saving a draft never auto-resumes after restart.
        try { localStorage.setItem(`autoSendDraft.v1:${roomId}`, JSON.stringify(draft)) } catch { /* optional */ }
        onState(await window.api.autoSend.start(normalizeAutoSendRequest(draft)))
      } else onState(await window.api.autoSend.control(roomId, action))
    } catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  const update = (patch: Partial<AutoSendRequest>) => { setDraft(current => ({ ...current, ...patch })); setError(undefined) }
  return <Modal ref={modal} className="modal auto-send-modal" label="独轮车" canClose={() => !busyRef.current} onClose={onClose}>
    <h2>独轮车</h2>
    <p className="auto-send-room">直播间 {roomId} · 每条上限 {config?.maxLength ?? '…'} 字</p>
    <div className="auto-send-body">
      {state && <div className={`auto-send-status phase-${state.phase}`} role="status">
        <strong>{phaseLabel[state.phase]} · {progress(state)}</strong>
        {state.phase === 'running' && <span>{state.sending ? '正在发送…' : `下一条约 ${Math.max(0, Math.ceil(((state.nextAt ?? now) - now) / 1000))} 秒后发送`}</span>}
        {active && state.nextText && <p>下一条{state.mode === 'split' ? `（第 ${state.nextIndex + 1} 段）` : ''}：{state.nextText}</p>}
        {state.error && <p className="error">{state.error}</p>}
      </div>}
      <fieldset className="auto-send-fields" disabled={Boolean(active) || busy}>
        <label className="revenue-field">发送方式<select aria-label="独轮车发送方式" value={draft.mode} onChange={e => update({ mode: e.target.value as AutoSendRequest['mode'] })}>
          <option value="repeat">重复同一段内容</option><option value="split">拆分长文本，按顺序发完</option>
        </select></label>
        <label className="revenue-field">发送内容（最多 50,000 字符）<textarea aria-label="独轮车发送内容" rows={5} maxLength={MAX_AUTO_SEND_TEXT} value={draft.text} onChange={e => update({ text: e.target.value })} placeholder="输入要重复的内容，或粘贴需要逐段发送的长文本"/></label>
        {draft.mode === 'repeat' && <label className="revenue-field">发送次数（0 = 持续发送）<input type="number" aria-label="独轮车发送次数" min={0} max={10000} step={1} value={Number.isNaN(draft.repeatCount) ? '' : draft.repeatCount} onChange={e => update({ repeatCount: e.target.value === '' ? Number.NaN : Number(e.target.value) })}/></label>}
        <label className="revenue-field">发送间隔<select aria-label="独轮车间隔模式" value={draft.intervalMode} onChange={e => update({ intervalMode: e.target.value as AutoSendRequest['intervalMode'] })}>
          <option value="fixed">固定间隔</option><option value="random">随机区间</option>
        </select></label>
        <div className="auto-send-intervals">
          <label className="revenue-field">{draft.intervalMode === 'fixed' ? '间隔（秒）' : '最短间隔（秒）'}<input type="number" aria-label="独轮车最短间隔" min={MIN_AUTO_SEND_SECONDS} max={MAX_AUTO_SEND_SECONDS} step="0.1" value={Number.isNaN(draft.minSeconds) ? '' : draft.minSeconds} onChange={e => update({ minSeconds: e.target.value === '' ? Number.NaN : Number(e.target.value) })}/></label>
          {draft.intervalMode === 'random' && <label className="revenue-field">最长间隔（秒）<input type="number" aria-label="独轮车最长间隔" min={MIN_AUTO_SEND_SECONDS} max={MAX_AUTO_SEND_SECONDS} step="0.1" value={Number.isNaN(draft.maxSeconds) ? '' : draft.maxSeconds} onChange={e => update({ maxSeconds: e.target.value === '' ? Number.NaN : Number(e.target.value) })}/></label>}
        </div>
      </fieldset>
      {!active && draft.text.trim() && validation && <p className="error" role="alert">{validation}</p>}
      {!active && chunks.length > 0 && <details className="auto-send-preview" open>
        <summary>发送预览 · {draft.mode === 'repeat' ? `${draft.repeatCount || '不限'} 次` : `${chunks.length} 段`}</summary>
        <ol>{chunks.slice(0, 12).map((text, i) => <li key={i}>{text}</li>)}</ol>
        {chunks.length > 12 && <small>另有 {chunks.length - 12} 段，将按顺序继续发送。</small>}
      </details>}
      <p className="hint">间隔至少 1.5 秒，与手动弹幕和表情共用限速。随机区间每次重新取值，不能保证避开平台风控；发送失败或被拦截时自动暂停。</p>
      <p className="hint">关闭此面板后任务继续，房间输入区可随时暂停或停止。关闭房间、退出登录、刷新窗口或退出应用会停止，重启后不会自动发送。</p>
      {state?.sending && <p className="hint">暂停或停止会取消尚未发出的请求；已经发出的本条请求可能仍会返回结果。</p>}
    </div>
    {(error || (config && !config.canSend)) && <p className="error" role="alert">{error || config?.reason || '当前不能发送弹幕'}</p>}
    <div className="modal-actions">
      <button type="button" disabled={busy} onClick={() => modal.current?.close()}>关闭面板</button>
      {active ? <>
        <button type="button" disabled={busy} onClick={() => void act('stop')}>停止</button>
        {state.phase === 'running' ? <button type="button" className="primary" disabled={busy} onClick={() => void act('pause')}>暂停</button>
          : <button type="button" className="primary" disabled={busy || state.sending} onClick={() => void act('resume')}>{state.retryCurrent ? '重试当前条并继续' : '继续'}</button>}
      </> : <button type="button" className="primary" disabled={busy || !config?.canSend || Boolean(validation) || !chunks.length} onClick={() => void act('start')}>开始发送</button>}
    </div>
  </Modal>
}
