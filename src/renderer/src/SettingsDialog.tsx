import type { AppSettings } from '@shared/types'
import { MIN_SAVE_INTERVAL_SECONDS, MAX_SAVE_INTERVAL_SECONDS } from '@shared/settings'
import { useEffect, useId, useRef, useState } from 'react'
import type { DisplayPreferences } from '@shared/community'
import { HistoryManager } from './HistoryManager'
import { Modal, type ModalHandle } from './Modal'
import { bubbleTextColor, normalizeDisplay, validBubbleColor } from './displayPreferences'
import { Bell, Gift, Layers3, Sparkles } from 'lucide-react'
import { SHORTCUTS } from './shortcuts'
import { MAX_LIVE_POLL_SECONDS, MIN_LIVE_POLL_SECONDS, normalizeLiveReminders } from '@shared/live'

export function SettingsDialog({ settings, preferences, onSave, onClose }: {
  settings: AppSettings; preferences: DisplayPreferences; onSave: (patch: Partial<AppSettings>, display: DisplayPreferences) => Promise<void>; onClose: () => void
}) {
  const [enabled, setEnabled] = useState(settings.saveDanmaku)
  const [seconds, setSeconds] = useState(String(settings.saveIntervalSeconds))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [hints,setHints]=useState(preferences.entryHints),[merge,setMerge]=useState(preferences.mergeRepeated)
  const [mergeSeconds,setMergeSeconds]=useState(String(preferences.mergeWindowSeconds)),[minCount,setMinCount]=useState(String(preferences.mergeMinCount))
  const [mergeGifts,setMergeGifts]=useState(preferences.mergeGifts)
  const [customBubble, setCustomBubble] = useState(Boolean(preferences.selfBubbleColor))
  const [bubbleColor, setBubbleColor] = useState(preferences.selfBubbleColor || '#264a60')
  const [reminders,setReminders]=useState(()=>normalizeLiveReminders(settings.liveReminders))
  const [pollSeconds,setPollSeconds]=useState(()=>String(normalizeLiveReminders(settings.liveReminders).pollSeconds))
  const cancel = useRef<HTMLButtonElement>(null)
  const modal = useRef<ModalHandle>(null)
  const busyRef = useRef(busy)
  busyRef.current = busy
  const title = useId()
  // The native dialog restores focus on close; start on 取消 so Enter never saves by accident.
  useEffect(() => { cancel.current?.focus() }, [])
  const close = (): void => modal.current?.close()
  const interval = Number(seconds)
  const validInterval = Number.isInteger(interval) && interval >= MIN_SAVE_INTERVAL_SECONDS && interval <= MAX_SAVE_INTERVAL_SECONDS
  const validMerge=Number.isInteger(Number(mergeSeconds)) && Number(mergeSeconds)>=1 && Number(mergeSeconds)<=30 && Number.isInteger(Number(minCount)) && Number(minCount)>=2 && Number(minCount)<=20
  const validPoll=Number.isInteger(Number(pollSeconds)) && Number(pollSeconds)>=MIN_LIVE_POLL_SECONDS && Number(pollSeconds)<=MAX_LIVE_POLL_SECONDS
  const valid=validInterval && (!merge||validMerge) && validPoll && (!customBubble || validBubbleColor(bubbleColor))
  const save = async () => {
    if (busy || !valid) return
    setBusy(true); setError(undefined)
    try { await onSave({ saveDanmaku: enabled, saveIntervalSeconds: interval, liveReminders:{...reminders,pollSeconds:Number(pollSeconds)} },normalizeDisplay({...preferences,selfBubbleColor:customBubble?bubbleColor:null,entryHints:hints,mergeRepeated:merge,mergeWindowSeconds:Number(mergeSeconds),mergeMinCount:Number(minCount),mergeGifts})); close() }
    catch (err) { setError(String(err)) }
    finally { setBusy(false) }
  }
  return <Modal ref={modal} className="modal settings-modal" labelledBy={title} canClose={() => !busyRef.current} onClose={onClose}>
      <h2 id={title}>设置</h2>
      <div className="settings-body">
      <section className="settings-notifications">
        <h3>开播提醒</h3>
        <label className="entry-setting"><span className="entry-setting-icon"><Bell size={19}/></span><span><strong>接收开播提醒</strong><small>右下角轻提示，约 7 秒后消失，不抢焦点、不播放声音</small></span><input type="checkbox" aria-label="启用开播提醒" checked={reminders.enabled} disabled={busy} onChange={e=>setReminders({...reminders,enabled:e.target.checked})}/></label>
        <fieldset className="reminder-options" disabled={busy||!reminders.enabled}>
          <legend>提醒范围与方式</legend>
          <label className="settings-toggle"><input type="checkbox" aria-label="收藏直播间开播提醒" checked={reminders.favorites} onChange={e=>setReminders({...reminders,favorites:e.target.checked})}/>我的收藏 <small>列表收起后仍检查</small></label>
          <label className="settings-toggle"><input type="checkbox" aria-label="已打开直播间开播提醒" checked={reminders.opened} onChange={e=>setReminders({...reminders,opened:e.target.checked})}/>已打开的直播间 <small>优先使用实时开播消息</small></label>
          <label className="settings-toggle"><input type="checkbox" aria-label="后台系统开播通知" checked={reminders.system} onChange={e=>setReminders({...reminders,system:e.target.checked})}/>应用在后台时，另发静音系统通知</label>
          <label className="revenue-field">检查间隔（秒）<input type="number" min={MIN_LIVE_POLL_SECONDS} max={MAX_LIVE_POLL_SECONDS} step={1} aria-label="开播检查间隔（秒）" value={pollSeconds} onChange={e=>setPollSeconds(e.target.value)}/></label>
        </fieldset>
        {!validPoll && <p className="error">检查间隔请输入 30–300 的整数。</p>}
        <p className="hint">首次读取时已在直播的房间不提醒；轮播不算开播。同一房间 5 分钟内最多提醒一次。应用需保持运行，退出后不检查；系统通知受安装方式及 Windows 通知设置影响。</p>
      </section>
      <section className="settings-reading">
        <h3>显示</h3>
        <div className="self-bubble-setting">
          <label className="settings-toggle"><input type="checkbox" aria-label="自定义我的气泡颜色" checked={customBubble} disabled={busy} onChange={e=>setCustomBubble(e.target.checked)}/>自定义我的气泡背景色</label>
          {customBubble && <div className="self-bubble-inputs">
            <input type="color" aria-label="我的气泡背景色" value={validBubbleColor(bubbleColor)?bubbleColor:'#264a60'} disabled={busy} onChange={e=>setBubbleColor(e.target.value)}/>
            <input type="text" aria-label="气泡颜色十六进制" value={bubbleColor} maxLength={7} placeholder="#264a60" disabled={busy} onChange={e=>setBubbleColor(e.target.value)}/>
            <button type="button" disabled={busy} onClick={()=>setCustomBubble(false)}>恢复默认</button>
          </div>}
          {customBubble && !validBubbleColor(bubbleColor) && <p className="error">请输入 # 加六位十六进制颜色。</p>}
          {customBubble && validBubbleColor(bubbleColor) && <div className="self-bubble-preview" style={{background:bubbleColor,color:bubbleTextColor(bubbleColor)}}>我：这是一条气泡预览</div>}
          <p className="hint">只改变本机自己消息的背景色，适用于所有房间和本地历史；文字自动使用深色或白色。</p>
        </div>
        <label className="entry-setting"><span className="entry-setting-icon"><Sparkles size={19}/></span><span><strong>进场和关注提示</strong><small>在弹幕区上方显示</small></span><input type="checkbox" aria-label="设置进场与关注提示" checked={hints} disabled={busy} onChange={e=>setHints(e.target.checked)}/></label>
        <label className="entry-setting"><span className="entry-setting-icon"><Layers3 size={19}/></span><span><strong>合并连续重复弹幕</strong><small>显示为「原文 ×数量」</small></span><input type="checkbox" aria-label="合并连续重复弹幕" checked={merge} disabled={busy} onChange={e=>setMerge(e.target.checked)}/></label>
        {merge && <div className="merge-options"><label>时间窗口（秒）<input type="number" aria-label="重复弹幕合并时间（秒）" value={mergeSeconds} min={1} max={30} disabled={busy} onChange={e=>setMergeSeconds(e.target.value)}/></label><label>至少几条<input type="number" aria-label="重复弹幕合并门槛" value={minCount} min={2} max={20} disabled={busy} onChange={e=>setMinCount(e.target.value)}/></label><p className="hint">从第一条开始计时，超时或中间夹了别的消息就重新计数。本地记录仍逐条保存。</p>{!validMerge && <p className="error">时间 1–30 秒，条数 2–20，都要是整数。</p>}</div>}
        <label className="entry-setting"><span className="entry-setting-icon"><Gift size={19}/></span><span><strong>合并连击礼物</strong><small>同一人连续送同一礼物时合成一行</small></span><input type="checkbox" aria-label="合并连击礼物" checked={mergeGifts} disabled={busy} onChange={e=>setMergeGifts(e.target.checked)}/></label>
      </section>
      <section className="settings-recording">
      <h3>本地记录</h3>
      <label className="settings-toggle"><input type="checkbox" checked={enabled} disabled={busy} onChange={(e) => setEnabled(e.target.checked)} />保存收到的消息</label>
      <label className="revenue-field">写入间隔（秒）
        <input type="number" min={MIN_SAVE_INTERVAL_SECONDS} max={MAX_SAVE_INTERVAL_SECONDS} step={1} value={seconds} disabled={busy}
          aria-label="自动保存间隔（秒）" onChange={(e) => setSeconds(e.target.value)} />
      </label>
      <p className="hint">5–300 秒，默认 30。间隔越长，程序意外退出时丢的消息越多；正常退出会先写完。</p>
      {!validInterval && <p className="error">请输入 5–300 的整数。</p>}
      </section>
      <section className="settings-shortcuts">
        <h3>快捷键</h3>
        <dl className="shortcut-list">{SHORTCUTS.map(([keys, action]) => <div key={keys}><dt><kbd>{keys}</kbd></dt><dd>{action}</dd></div>)}</dl>
      </section>
      <HistoryManager/>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" ref={cancel} disabled={busy} onClick={close}>取消</button><button type="button" className="primary" disabled={!valid || busy} onClick={() => void save()}>{busy ? '保存中…' : '保存'}</button></div>
  </Modal>
}
