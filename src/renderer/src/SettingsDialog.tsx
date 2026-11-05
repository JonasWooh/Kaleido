import type { AppSettings } from '@shared/types'
import { MIN_SAVE_INTERVAL_SECONDS, MAX_SAVE_INTERVAL_SECONDS } from '@shared/settings'
import { useEffect, useId, useRef, useState } from 'react'
import type { DisplayPreferences } from '@shared/community'
import { HistoryManager } from './HistoryManager'
import { Modal, type ModalHandle } from './Modal'
import { bubbleTextColor, normalizeDisplay, validBubbleColor } from './displayPreferences'
import { Bell, Gift, Layers3, Sparkles } from '@icons'
import { SHORTCUTS } from './shortcuts'
import { MAX_LIVE_POLL_SECONDS, MIN_LIVE_POLL_SECONDS, normalizeLiveReminders, type LiveReminderPosition } from '@shared/live'
import { DEFAULT_LIVE_MESSAGE_LIMIT, estimateMessageMemory, liveMessageLimit, MAX_LIVE_MESSAGE_LIMIT, MIN_LIVE_MESSAGE_LIMIT, memoryRange, validLiveMessageLimit } from '@shared/messageMemory'
import { liveMemorySample } from './useRooms'

export function SettingsDialog({ settings, preferences, onSave, onClose }: {
  settings: AppSettings; preferences: DisplayPreferences; onSave: (patch: Partial<AppSettings>, display: DisplayPreferences) => Promise<void>; onClose: () => void
}) {
  const [enabled, setEnabled] = useState(settings.saveDanmaku)
  const [seconds, setSeconds] = useState(String(settings.saveIntervalSeconds))
  const [messageLimit, setMessageLimit] = useState(() => String(liveMessageLimit(settings.liveMessageLimit)))
  const [memorySample, setMemorySample] = useState(liveMemorySample)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [hints,setHints]=useState(preferences.entryHints),[merge,setMerge]=useState(preferences.mergeRepeated)
  const [mergeSeconds,setMergeSeconds]=useState(String(preferences.mergeWindowSeconds)),[minCount,setMinCount]=useState(String(preferences.mergeMinCount))
  const [maxGap,setMaxGap]=useState(String(preferences.mergeMaxGap))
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
  const memoryHint = useId()
  // The native dialog restores focus on close; start on 取消 so Enter never saves by accident.
  useEffect(() => { cancel.current?.focus() }, [])
  const close = (): void => modal.current?.close()
  const interval = Number(seconds)
  const validInterval = Number.isInteger(interval) && interval >= MIN_SAVE_INTERVAL_SECONDS && interval <= MAX_SAVE_INTERVAL_SECONDS
  const validMerge=Number.isInteger(Number(mergeSeconds)) && Number(mergeSeconds)>=1 && Number(mergeSeconds)<=30 && Number.isInteger(Number(minCount)) && Number(minCount)>=2 && Number(minCount)<=20 && Number.isInteger(Number(maxGap)) && Number(maxGap)>=0 && Number(maxGap)<=20
  const validPoll=Number.isInteger(Number(pollSeconds)) && Number(pollSeconds)>=MIN_LIVE_POLL_SECONDS && Number(pollSeconds)<=MAX_LIVE_POLL_SECONDS
  const validMessageLimit = validLiveMessageLimit(Number(messageLimit))
  const memory = estimateMessageMemory(Number(messageLimit), memorySample)
  const valid=validInterval && (!merge||validMerge) && validPoll && validMessageLimit && (!customBubble || validBubbleColor(bubbleColor))
  const save = async () => {
    if (busy || !valid) return
    setBusy(true); setError(undefined)
    try { await onSave({ saveDanmaku: enabled, saveIntervalSeconds: interval, liveMessageLimit: Number(messageLimit), liveReminders:{...reminders,pollSeconds:Number(pollSeconds)} },normalizeDisplay({...preferences,selfBubbleColor:customBubble?bubbleColor:null,entryHints:hints,mergeRepeated:merge,mergeWindowSeconds:Number(mergeSeconds),mergeMinCount:Number(minCount),mergeMaxGap:Number(maxGap),mergeGifts})); close() }
    catch (err) { setError(String(err)) }
    finally { setBusy(false) }
  }
  return <Modal ref={modal} className="modal settings-modal" labelledBy={title} canClose={() => !busyRef.current} onClose={onClose}>
      <h2 id={title}>设置</h2>
      <div className="settings-body">
      <section className="settings-notifications">
        <h3>开播提醒</h3>
        <label className="entry-setting"><span className="entry-setting-icon"><Bell size={19}/></span><span><strong>接收开播提醒</strong><small>约 7 秒后消失，不抢焦点、不播放声音</small></span><input type="checkbox" aria-label="启用开播提醒" checked={reminders.enabled} disabled={busy} onChange={e=>setReminders({...reminders,enabled:e.target.checked})}/></label>
        <fieldset className="reminder-options" disabled={busy||!reminders.enabled}>
          <legend>提醒范围与方式</legend>
          <label className="revenue-field">应用内弹出位置<select aria-label="开播提醒弹出位置" value={reminders.position} onChange={e=>setReminders({...reminders,position:e.target.value as LiveReminderPosition})}>
            <option value="top-left">左上角</option><option value="top-right">右上角</option><option value="bottom-left">左下角</option><option value="bottom-right">右下角（默认）</option>
          </select></label>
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
        <label className="entry-setting"><span className="entry-setting-icon"><Layers3 size={19}/></span><span><strong>合并重复弹幕与表情</strong><small>相同内容显示为「原文／表情 ×数量」</small></span><input type="checkbox" aria-label="合并重复弹幕与表情" checked={merge} disabled={busy} onChange={e=>setMerge(e.target.checked)}/></label>
        {merge && <div className="merge-options"><label>时间窗口（秒）<input type="number" aria-label="重复弹幕合并时间（秒）" value={mergeSeconds} min={1} max={30} disabled={busy} onChange={e=>setMergeSeconds(e.target.value)}/></label><label>至少几条<input type="number" aria-label="重复弹幕合并门槛" value={minCount} min={2} max={20} disabled={busy} onChange={e=>setMinCount(e.target.value)}/></label><label>允许间隔条数<input type="number" aria-label="重复弹幕允许间隔条数" value={maxGap} min={0} max={20} disabled={busy} onChange={e=>setMaxGap(e.target.value)}/></label><p className="hint">0 表示必须相邻；例如 2 表示两次相同内容之间可夹 2 条消息。时间从第一条算起，其他消息保留，本地记录仍逐条保存。</p>{!validMerge && <p className="error">时间 1–30 秒，门槛 2–20 条，间隔 0–20 条，均为整数。</p>}</div>}
        <label className="entry-setting"><span className="entry-setting-icon"><Gift size={19}/></span><span><strong>合并连击礼物</strong><small>同一人连续送同一礼物时合成一行</small></span><input type="checkbox" aria-label="合并连击礼物" checked={mergeGifts} disabled={busy} onChange={e=>setMergeGifts(e.target.checked)}/></label>
      </section>
      <section className="settings-memory">
        <h3>实时消息缓存</h3>
        <label className="revenue-field">每个房间保留条数<input type="number" min={MIN_LIVE_MESSAGE_LIMIT} max={MAX_LIVE_MESSAGE_LIMIT} step={1} disabled={busy}
          aria-label="每房间实时缓存条数" aria-describedby={memoryHint} value={messageLimit} onChange={e => setMessageLimit(e.target.value)}/></label>
        <div className="memory-presets">{[1000, DEFAULT_LIVE_MESSAGE_LIMIT, 10000, MAX_LIVE_MESSAGE_LIMIT].map(n => <button type="button" key={n} disabled={busy} aria-pressed={Number(messageLimit) === n} onClick={() => setMessageLimit(String(n))}>{n.toLocaleString()} 条{n === DEFAULT_LIVE_MESSAGE_LIMIT ? '（默认）' : ''}</button>)}</div>
        {!validMessageLimit && <p className="error">请输入 100–50,000 的整数。</p>}
        <div id={memoryHint} className="memory-estimate" aria-live="polite">
          {validMessageLimit && <><p>缓存满载后，每个房间约 <strong>{memoryRange(memory.perRoomLow, memory.perRoomHigh)}</strong>。</p>
            <p>当前打开 {memorySample.roomCount} 个房间，满载合计约 <strong>{memoryRange(memory.allRoomsLow, memory.allRoomsHigh)}</strong>。</p></>}
          <p>当前实时缓存：{memorySample.currentMessages.toLocaleString()} 条。{memorySample.sampleCount ? `按 ${memorySample.sampleCount} 条实际消息样本估算` : '暂无消息样本，按普通文字消息模型估算'}。<button type="button" disabled={busy} onClick={() => setMemorySample(liveMemorySample())}>刷新样本</button></p>
        </div>
        <p className="hint">这是消息缓存的粗略范围，不代表应用总内存；界面、视频、图片、SC 板和历史阅读等还会占用内存。长消息、表情和徽章较多时，估算会升高。</p>
        <p className="hint">默认每房间 5,000 条，100–50,000 可调。保存后立即生效；调低会移出较旧的实时缓存，调高不会恢复已丢弃的消息。其余缓存可上滑按页读取，不会一次铺开几万行拖慢界面。</p>
        <p className="hint">缓存条数与磁盘记录分别设置。需要长期回看时，仍需开启下面的“保存收到的消息”。</p>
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
