import { MAX_SLEEP_MINUTES, validMinutes, type SleepAction, type SleepRequest, type SleepTimer } from '@shared/sleep'
import { ChevronLeft } from '@icons'
import { useLayoutEffect, useRef, useState } from 'react'
import { Segmented } from './Segmented'
import { errorMessage } from './toasts'

const durations = [
  { value: '15', label: '15' }, { value: '30', label: '30' }, { value: '60', label: '60' }, { value: 'other', label: '自定义' },
]
const actions = [{ value: 'mute', label: '全部静音' }, { value: 'stop', label: '停止播放' }] as const

export function describeSleep(timer: SleepTimer): string {
  const at = new Date(timer.at)
  const clock = at.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  const date = at.toDateString() === new Date().toDateString() ? '' : (at.getMonth() + 1) + '/' + at.getDate() + ' '
  return date + clock + (timer.action === 'stop' ? ' 停止播放' : ' 静音')
}

/** A single page of the existing playback popover. Changing choices leaves the current deadline intact. */
export function SleepTimerForm({ timer, instant, onBack }: { timer?: SleepTimer; instant: boolean; onBack: () => void }) {
  const original = String(timer?.minutes ?? 30)
  const [duration, setDuration] = useState(durations.some(d => d.value === original) ? original : 'other')
  const [custom, setCustom] = useState(original)
  const [action, setAction] = useState<SleepAction>(timer?.action ?? 'mute')
  const [fade, setFade] = useState(timer?.fade ?? false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const back = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const focusCustom = useRef(false)
  const minutes = duration === 'other' ? Number(custom) : Number(duration)
  const valid = validMinutes(minutes)
  useLayoutEffect(() => { back.current?.focus({ preventScroll: true }) }, [])
  useLayoutEffect(() => {
    if (duration === 'other' && focusCustom.current) { input.current?.focus(); input.current?.select() }
    focusCustom.current = false
  }, [duration])
  async function apply(request: SleepRequest | null) {
    if (busy) return
    setBusy(true)
    try {
      await window.api.player.sleep(request, timer?.id ?? null)
      if (back.current?.isConnected) onBack()
    } catch (err) { setError(errorMessage(err)); setBusy(false) }
  }
  return <form className="sleep-timer" data-instant={instant || undefined}
    onSubmit={e => { e.preventDefault(); if (valid) void apply({ minutes, action, fade }) }}
    onKeyDown={e => {
      if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); onBack() }
    }}>
    <header><button ref={back} type="button" className="icon-btn" title="返回播放模式（Esc）" aria-label="返回播放模式" onClick={onBack}><ChevronLeft size={16}/></button>
      <strong>睡眠定时</strong>
      {timer && <button type="button" className="text-btn sleep-cancel" disabled={busy} onClick={() => void apply(null)}>取消定时</button>}
    </header>
    {timer && <div className="sleep-current" role="status">已设定 {describeSleep(timer)}{timer.fade && ' · 渐弱'}</div>}
    <div className="sleep-group"><span>时长（分钟）</span>
      <Segmented label="时长（分钟）" options={durations} value={duration} disabled={busy} onChange={value => {
        if (value === 'other' && duration === value) { input.current?.focus(); input.current?.select(); return }
        focusCustom.current = value === 'other'
        setDuration(value)
      }}/>
      {duration === 'other' && <label className="sleep-minutes"><input type="number" ref={input} min={1} max={MAX_SLEEP_MINUTES} step={1}
        aria-invalid={!valid} value={custom} disabled={busy} aria-label="自定义定时分钟数" onChange={e => setCustom(e.target.value)}/>
        <span>{valid ? '分钟' : '1–1440 分钟'}</span></label>}
    </div>
    <div className="sleep-group"><span>到时</span><Segmented label="到时" options={actions} value={action} onChange={setAction} disabled={busy}/></div>
    <label className="sleep-fade"><input type="checkbox" checked={fade} disabled={busy} onChange={e => setFade(e.target.checked)}/>最后一分钟音量渐弱</label>
    <p>录像和其他任务继续运行</p>
    {error && <div role="alert">{error}</div>}
    <button type="submit" className="primary" disabled={!valid || busy}>{timer ? '重新计时' : '开始计时'}</button>
  </form>
}
