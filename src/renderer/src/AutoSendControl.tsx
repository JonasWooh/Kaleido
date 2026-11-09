import { DEFAULT_RISK_DICTIONARY, disableRiskWord, RISK_SOURCE_LABELS, type TextPlan } from '@shared/textPlan'
import { RiskDictionaryEditor } from './RiskDictionaryEditor'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play, Repeat2, Smile, Square } from '@icons'
import { EmoticonPicker } from './EmoticonPicker'
import { autoSendMaxLength, MAX_AUTO_SEND_SECONDS, MAX_AUTO_SEND_TEXT, MAX_BLOCKED_STREAK, MIN_AUTO_SEND_SECONDS, normalizeAutoSendRequest,
  type AutoSendAction, type AutoSendRequest, type AutoSendState } from '@shared/autoSend'
import { MAX_CUSTOM_DANMAKU_LENGTH } from '@shared/danmaku'
import type { EmoticonCatalog, RoomSendConfig } from '@shared/types'
import { Modal, type ModalHandle } from './Modal'
import { markSent } from './sendCooldown'
import { errorMessage } from './toasts'

const phaseLabel = { running: '运行中', paused: '已暂停', stopped: '已停止', completed: '已完成' }
const progress = (state: AutoSendState): string => `${state.totalCount === null ? `已发送 ${state.sentCount} 条` : `${state.sentCount} / ${state.totalCount} 条`}${state.blockedCount ? ` · 被屏蔽 ${state.blockedCount}` : ''}`

/** `extra` is placed at the end of the toolbar row (the room's other composer tools, e.g. 预约弹幕). */
export function AutoSendControl({ roomId, uid, extra, onStateChange }: { roomId: number; uid: number; extra?: ReactNode; onStateChange?: (state: AutoSendState | null) => void }) {
  const [state, setState] = useState<AutoSendState | null>(null)
  useEffect(() => { onStateChange?.(state) }, [state, onStateChange])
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
      <div className="auto-send-actions">{active && <>
        <button type="button" aria-label={state.phase === 'running' ? '暂停独轮车' : '继续独轮车'} disabled={busy || state.replySending || (state.phase !== 'running' && state.sending)}
          onClick={() => { if (state.phase === 'paused' && state.error) setOpen(true); else void control(state.phase === 'running' ? 'pause' : 'resume') }}>
          {state.phase === 'running' ? <Pause size={13}/> : <Play size={13}/>}</button>
        <button type="button" aria-label="停止独轮车" disabled={busy} onClick={() => void control('stop')}><Square size={13}/></button>
      </>}
      {state?.phase === 'stopped' && state.reaction === '等待回复' && <button type="button" onClick={() => void control('stop')}>取消回复</button>}
      {extra}
      </div>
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
      mode: saved.mode === 'emoticon' ? 'emoticon' : saved.mode === 'split' ? 'split' : 'repeat', emoticonId: typeof saved.emoticonId === 'string' ? saved.emoticonId : undefined, intervalMode: saved.intervalMode === 'random' ? 'random' : 'fixed',
      minSeconds: typeof saved.minSeconds === 'number' ? saved.minSeconds : initial.minSeconds,
      maxSeconds: typeof saved.maxSeconds === 'number' ? saved.maxSeconds : initial.maxSeconds,
      rules: Array.isArray(saved.rules) ? saved.rules : [],
      skipBlocked: saved.skipBlocked === true,
      repeatCount: typeof saved.repeatCount === 'number' ? saved.repeatCount : initial.repeatCount,
      ...(Number.isSafeInteger(saved.customMaxLength) && saved.customMaxLength >= 1 && saved.customMaxLength <= MAX_CUSTOM_DANMAKU_LENGTH
        ? { customMaxLength: saved.customMaxLength } : {}) }
  } catch { /* An optional local draft never starts a task on its own. */ }
  return initial
}

function AutoSendDialog({ roomId, state, onState, onClose }: {
  roomId: number; state: AutoSendState | null; onState: (state: AutoSendState) => void; onClose: () => void
}) {
  const [draft, setDraft] = useState(() => readDraft(roomId))
  const [catalog, setCatalog] = useState<EmoticonCatalog>()
  const [pickerOpen, setPickerOpen] = useState(false)
  const pickerButton = useRef<HTMLButtonElement>(null)
  const draftRef = useRef(draft)
  draftRef.current = draft
  const [dictionary, setDictionary] = useState(DEFAULT_RISK_DICTIONARY)
  useEffect(() => { let alive = true; window.api.riskDictionary.get().then(v => { if (alive) setDictionary(v) }).catch(err => setError(errorMessage(err))); const off = window.api.riskDictionary.onChanged(setDictionary); return () => { alive = false; off() } }, [])
  const [config, setConfig] = useState<RoomSendConfig>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [now, setNow] = useState(Date.now)
  const modal = useRef<ModalHandle>(null)
  const busyRef = useRef(busy)
  busyRef.current = busy
  const active = state?.phase === 'running' || state?.phase === 'paused' || state?.sending
  const emoticonMode = draft.mode === 'emoticon'
  const selected = active ? state.emoticon : catalog?.packs.flatMap(pack => pack.emoticons).find(item => item.id === draft.emoticonId)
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
  const input = useMemo((): { limit?: number; validation?: string } => {
    try {
      normalizeAutoSendRequest(draft)
      return { limit: config ? autoSendMaxLength(draft, config.maxLength) : undefined }
    } catch (err) { return { validation: errorMessage(err) } }
  }, [draft, config])
  const [preview, setPreview] = useState<{ draft: AutoSendRequest; dictionary: typeof dictionary; limit: number; plan?: TextPlan; error?: string }>()
  useEffect(() => {
    if (active || input.limit === undefined || input.validation || draft.mode === 'emoticon') return
    let alive = true
    const limit = input.limit, mode = draft.mode
    const timer = setTimeout(() => {
      window.api.riskDictionary.preview(draft.text, limit, mode).then(plan => {
        if (alive) setPreview({ draft, dictionary, limit, plan })
      }).catch(err => { if (alive) setPreview({ draft, dictionary, limit, error: errorMessage(err) }) })
    }, 180)
    return () => { alive = false; clearTimeout(timer) }
  }, [draft, dictionary, input, active])
  const currentPreview = preview?.draft === draft && preview.dictionary === dictionary && preview.limit === input.limit ? preview : undefined
  const chunks = emoticonMode ? selected?.allowed ? [selected.name] : [] : currentPreview?.plan?.chunks ?? []
  const validation = input.validation ?? (emoticonMode ? catalog && !selected?.allowed ? '表情不可用，请重新选择' : undefined : currentPreview?.error)
  const skipped = active ? state.skipped : currentPreview?.plan?.skipped
  const skippedCount = active ? state.skippedCount : currentPreview?.plan?.skippedCount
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
  const disableWord = async (word: string) => {
    setBusy(true); setError(undefined)
    try { setDictionary(await window.api.riskDictionary.update(disableRiskWord(dictionary, word))) }
    catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  return <Modal ref={modal} className="modal auto-send-modal" label="独轮车" canClose={() => !busyRef.current} onClose={onClose}>
    <h2>独轮车</h2>
    <p className="auto-send-room">直播间 {roomId} · {emoticonMode ? '重复发送表情' : active ? `本次每条上限 ${state.maxLength} 字` : `接口参考上限 ${config?.maxLength ?? '…'} 字`}</p>
    <div className="auto-send-body">
      {state && <div className={`auto-send-status phase-${state.phase}`} role="status">
        <strong>{phaseLabel[state.phase]} · {progress(state)}</strong>
        {state.phase === 'running' && <span>{state.sending ? '正在发送…' : `下一条约 ${Math.max(0, Math.ceil(((state.nextAt ?? now) - now) / 1000))} 秒后发送`}</span>}
        {active && state.nextText && <p>下一条{state.mode === 'split' ? `（第 ${state.nextIndex + 1} 段）` : ''}：{state.nextText}</p>}
        {active && state.emoticon && <img className="auto-send-emoticon-image" src={state.emoticon.image} alt={state.emoticon.name}/>}
        {state.reaction && <p>{state.reaction}</p>}
        {state.reason && <p>{state.reason}</p>}
        {state.error && <p className="error">{state.error}</p>}
      </div>}
      <fieldset className="auto-send-fields" disabled={Boolean(active) || busy}>
        <label className="revenue-field">发送方式<select aria-label="独轮车发送方式" value={draft.mode} onChange={e => update({ mode: e.target.value as AutoSendRequest['mode'] })}>
          <option value="repeat">重复文字</option><option value="emoticon">重复表情</option><option value="split">拆分长文本</option>
        </select></label>
        {!emoticonMode && <><div className={draft.customMaxLength === undefined ? undefined : 'auto-send-intervals'}>
          <label className="revenue-field">每条字数<select aria-label="独轮车字数设置" value={draft.customMaxLength === undefined ? 'auto' : 'custom'}
            onChange={e => update({ customMaxLength: e.target.value === 'auto' ? undefined : Math.max(1, Math.min(MAX_CUSTOM_DANMAKU_LENGTH, Math.floor(config?.maxLength || 20))) })}>
            <option value="auto">自动读取账号上限</option><option value="custom">自定义每条字数</option>
          </select></label>
          {draft.customMaxLength !== undefined && <label className="revenue-field">每条字数上限<input type="number" aria-label="独轮车每条字数" min={1} max={MAX_CUSTOM_DANMAKU_LENGTH} step={1}
              value={Number.isNaN(draft.customMaxLength) ? '' : draft.customMaxLength}
              onChange={e => update({ customMaxLength: e.target.value === '' ? Number.NaN : Number(e.target.value) })}/></label>}
        </div>
        {draft.customMaxLength !== undefined && <p className="hint">按自定义字数分段和检查发送内容。B 站仍可能拒绝超过账号实际上限的弹幕，届时任务会暂停。</p>}
        <label className="revenue-field">发送内容（最多 50,000 字符）<textarea aria-label="独轮车发送内容" rows={5} maxLength={MAX_AUTO_SEND_TEXT} value={draft.text} onChange={e => update({ text: e.target.value })} placeholder="输入要重复的内容，或粘贴需要逐段发送的长文本"/></label>
        </>}
        {emoticonMode && <div className="auto-send-emoticon">
          <button ref={pickerButton} type="button" className="auto-send-emoticon-select" aria-label="选择独轮车表情" aria-expanded={pickerOpen} onClick={() => setPickerOpen(value => !value)}>
            {selected ? <img className="auto-send-emoticon-image" src={selected.image} alt=""/> : <Smile size={24}/>}
            <span>{selected?.name ?? '选择表情'}<small>{selected ? '点击更换' : '房间专属与账号表情'}</small></span>
          </button>
          <EmoticonPicker roomId={roomId} open={pickerOpen} busy={busy || Boolean(active)} selection onCatalog={setCatalog}
            onClose={() => { setPickerOpen(false); pickerButton.current?.focus() }}
            onSelect={emoticon => { update({ emoticonId: emoticon.id }); setPickerOpen(false); pickerButton.current?.focus() }}/>
        </div>}
        {draft.mode !== 'split' && <label className="revenue-field">发送次数（0 = 持续发送）<input type="number" aria-label="独轮车发送次数" min={0} max={10000} step={1} value={Number.isNaN(draft.repeatCount) ? '' : draft.repeatCount} onChange={e => update({ repeatCount: e.target.value === '' ? Number.NaN : Number(e.target.value) })}/></label>}
        <label className="revenue-field">发送间隔<select aria-label="独轮车间隔模式" value={draft.intervalMode} onChange={e => update({ intervalMode: e.target.value as AutoSendRequest['intervalMode'] })}>
          <option value="fixed">固定间隔</option><option value="random">随机区间</option>
        </select></label>
        <div className="auto-send-intervals">
          <label className="revenue-field">{draft.intervalMode === 'fixed' ? '间隔（秒）' : '最短间隔（秒）'}<input type="number" aria-label="独轮车最短间隔" min={MIN_AUTO_SEND_SECONDS} max={MAX_AUTO_SEND_SECONDS} step="0.1" value={Number.isNaN(draft.minSeconds) ? '' : draft.minSeconds} onChange={e => update({ minSeconds: e.target.value === '' ? Number.NaN : Number(e.target.value) })}/></label>
          {draft.intervalMode === 'random' && <label className="revenue-field">最长间隔（秒）<input type="number" aria-label="独轮车最长间隔" min={MIN_AUTO_SEND_SECONDS} max={MAX_AUTO_SEND_SECONDS} step="0.1" value={Number.isNaN(draft.maxSeconds) ? '' : draft.maxSeconds} onChange={e => update({ maxSeconds: e.target.value === '' ? Number.NaN : Number(e.target.value) })}/></label>}
        </div>
        {draft.mode === 'split' && <label className="auto-send-skip"><input type="checkbox" aria-label="句子被屏蔽时自动跳过" checked={draft.skipBlocked === true} onChange={e => update({ skipBlocked: e.target.checked })}/>
          <span>句子被屏蔽时自动跳过并继续<small>B 站提示含屏蔽词（只有你自己能看到）时不暂停，直接发下一句。连续 {MAX_BLOCKED_STREAK} 句都被屏蔽仍会暂停；其他发送失败也照常暂停。</small></span></label>}
        <p className="hint">条件动作（启动或手动继续后重新监听；每次触发一次）：</p>
        {(['anchor', 'title', 'live'] as const).map(when => {
          const rule = draft.rules?.find(r => r.when === when)
          const change = (patch: Partial<NonNullable<AutoSendRequest['rules']>[number]>) => update({ rules: [...(draft.rules ?? []).filter(r => r.when !== when), { when, action: rule?.action ?? (when === 'anchor' ? 'stop' : 'pause'), reply: rule?.reply, ...patch }] })
          return <div key={when} className="auto-send-intervals">
            <label><input type="checkbox" checked={!!rule} onChange={e => e.target.checked ? change({ reply: when === 'anchor' ? '👀' : '' }) : update({ rules: draft.rules?.filter(r => r.when !== when) })}/>{{ anchor: '主播发送弹幕', title: '标题改变', live: '主播开播' }[when]}</label>
            {rule && <><select aria-label={when + ' 条件动作'} value={rule.action} onChange={e => change({ action: e.target.value as 'pause' | 'stop' })}><option value="pause">暂停</option><option value="stop">停止</option></select><input aria-label={when + ' 条件回复'} placeholder="可选：触发后回复一次" value={rule.reply ?? ''} onChange={e => change({ reply: e.target.value })}/></>}
          </div>
        })}
      </fieldset>
      {!emoticonMode && <RiskDictionaryEditor value={dictionary} onSaved={setDictionary}/>}
      {!emoticonMode && !active && !validation && input.limit !== undefined && !currentPreview && <p role="status">正在后台检查词库并规划发送内容…</p>}
      {!emoticonMode && !active && !!currentPreview?.plan?.matches?.length && <details className="auto-send-preview risk-matches" open>
        <summary>过滤说明 · {currentPreview.plan.replacements} 处替换</summary>
        <p className="hint">最多列出 12 项命中。停用会保存词典并重新预览，其他房间的独轮车会暂停；原始草稿保留。</p>
        <ul>{currentPreview.plan.matches.map((match, i) => <li key={i}>
          <span>{match.original} → ***</span><small> · 命中「{match.word}」 · {match.sources.map(source => RISK_SOURCE_LABELS[source]).join('、')}</small>{' '}
          <button type="button" disabled={busy} aria-label={`停用过滤词 ${match.word}`} onClick={() => void disableWord(match.word)}>停用此词</button>
        </li>)}</ul>
      </details>}
      {!!skippedCount && <details className="auto-send-skipped" open><summary>已跳过 {skippedCount} 句：无法在当前上限内安全拆分</summary><p className="hint">这些句子不会发送；可提高字数上限或修改草稿后重新创建任务。仅展示前 12 句。</p><ul>{skipped?.map((item, i) => <li key={i}>{item.text}<small> · {item.reason}</small></li>)}</ul></details>}
      {!!state?.blockedCount && <details className="auto-send-skipped"><summary>有 {state.blockedCount} 句被 B 站屏蔽，已跳过</summary><p className="hint">这些句子已提交，但只有你自己能看到；仅展示前 12 句。</p><ul>{state.blocked?.map((text, i) => <li key={i}>{text}</li>)}</ul></details>}
      {active && state.preview?.length ? <details className="auto-send-preview"><summary>当前任务后续预览</summary><ol>{state.preview.map((text, i) => <li key={i}>{text}</li>)}</ol></details> : null}
      {!active && (draft.text.trim() || emoticonMode) && validation && <p className="error" role="alert">{validation}</p>}
      {!active && chunks.length > 0 && <details className="auto-send-preview" open>
        <summary>发送预览 · {draft.mode === 'split' ? `${chunks.length} 段` : `${draft.repeatCount || '不限'} 次`}{!emoticonMode && ` · 每条最多 ${autoSendMaxLength(draft, config!.maxLength)} 字`}</summary>
        <ol>{chunks.slice(0, 12).map((text, i) => <li key={i}>{text}</li>)}</ol>
        {chunks.length > 12 && <small>另有 {chunks.length - 12} 段，将按顺序继续发送。</small>}
      </details>}
      <p className="hint">间隔至少 1.5 秒，与手动弹幕和表情共用限速。随机区间每次重新取值，不能保证避开平台风控；发送失败或被拦截时自动暂停。</p>
      {emoticonMode ? <p className="hint">选择表情不会立即发送。每次发送前检查可用性，资格变化或发送失败时暂停。</p> : <p className="hint">长文本优先按句号、分句标点和完整词语切分，也参考助动词、连接词的前后边界；无法安全拆分就跳过整句，不强拆词语。断句保护不会免除风险过滤。</p>}
      <p className="hint">关闭此面板后任务继续，房间输入区可随时暂停或停止。关闭房间、退出登录、刷新窗口或退出应用会停止，重启后不会自动发送。</p>
      {state?.sending && <p className="hint">暂停或停止会取消尚未发出的请求；已经发出的本条请求可能仍会返回结果。</p>}
    </div>
    {(error || (config && !config.canSend)) && <p className="error" role="alert">{error || config?.reason || '当前不能发送弹幕'}</p>}
    <div className="modal-actions">
      <button type="button" disabled={busy} onClick={() => modal.current?.close()}>关闭面板</button>
      {active ? <>
        <button type="button" disabled={busy} onClick={() => void act('stop')}>停止</button>
        {state.phase === 'running' ? <button type="button" className="primary" disabled={busy} onClick={() => void act('pause')}>暂停</button>
          : <button type="button" className="primary" disabled={busy || state.sending || state.replySending} onClick={() => void act('resume')}>{state.retryCurrent ? '重试当前条并继续' : '继续'}</button>}
      </> : <button type="button" className="primary" disabled={busy || state?.replySending || !config?.canSend || Boolean(validation) || !chunks.length} onClick={() => void act('start')}>开始发送</button>}
    </div>
  </Modal>
}
