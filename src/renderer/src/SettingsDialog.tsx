import type { AppSettings } from '@shared/types'
import { MIN_SAVE_INTERVAL_SECONDS, MAX_SAVE_INTERVAL_SECONDS } from '@shared/settings'
import { useEffect, useId, useRef, useState } from 'react'
import type { DisplayPreferences } from '@shared/community'
import { HistoryManager } from './HistoryManager'
import { normalizeDisplay } from './displayPreferences'
import { Layers3, Sparkles } from 'lucide-react'

export function SettingsDialog({ settings, preferences, onSave, onClose }: {
  settings: AppSettings; preferences: DisplayPreferences; onSave: (patch: Partial<AppSettings>, display: DisplayPreferences) => Promise<void>; onClose: () => void
}) {
  const [enabled, setEnabled] = useState(settings.saveDanmaku)
  const [seconds, setSeconds] = useState(String(settings.saveIntervalSeconds))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [hints,setHints]=useState(preferences.entryHints),[merge,setMerge]=useState(preferences.mergeRepeated)
  const [mergeSeconds,setMergeSeconds]=useState(String(preferences.mergeWindowSeconds)),[minCount,setMinCount]=useState(String(preferences.mergeMinCount))
  const cancel = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const title = useId()
  useEffect(() => { const previous = document.activeElement as HTMLElement; cancel.current?.focus(); return () => previous?.focus() }, [])
  const interval = Number(seconds)
  const validInterval = Number.isInteger(interval) && interval >= MIN_SAVE_INTERVAL_SECONDS && interval <= MAX_SAVE_INTERVAL_SECONDS
  const validMerge=Number.isInteger(Number(mergeSeconds)) && Number(mergeSeconds)>=1 && Number(mergeSeconds)<=30 && Number.isInteger(Number(minCount)) && Number(minCount)>=2 && Number(minCount)<=20
  const valid=validInterval && (!merge||validMerge)
  const save = async () => {
    if (busy || !valid) return
    setBusy(true); setError(undefined)
    try { await onSave({ saveDanmaku: enabled, saveIntervalSeconds: interval },normalizeDisplay({...preferences,entryHints:hints,mergeRepeated:merge,mergeWindowSeconds:Number(mergeSeconds),mergeMinCount:Number(minCount)})); onClose() }
    catch (err) { setError(String(err)) }
    finally { setBusy(false) }
  }
  return <div className="modal-backdrop" onClick={() => { if (!busy) onClose() }}>
    <div className="modal settings-modal" role="dialog" aria-labelledby={title} aria-modal="true" ref={panel}
      onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) { event.stopPropagation(); onClose() }
        if (event.key !== 'Tab') return
        const items = panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)')
        if (!items?.length) return
        if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items[items.length - 1].focus() }
        else if (!event.shiftKey && document.activeElement === items[items.length - 1]) { event.preventDefault(); items[0].focus() }
      }}>
      <h2 id={title}>设置</h2>
      <div className="settings-body">
      <section className="settings-reading">
        <h3>阅读与互动</h3>
        <label className="entry-setting"><span className="entry-setting-icon"><Sparkles size={19}/></span><span><strong>进场与关注提示</strong><small>默认关闭，需要时再开启</small></span><input type="checkbox" aria-label="设置进场与关注提示" checked={hints} disabled={busy} onChange={e=>setHints(e.target.checked)}/></label>
        <label className="entry-setting"><span className="entry-setting-icon"><Layers3 size={19}/></span><span><strong>合并连续重复弹幕</strong><small>完全相同的连续弹幕显示为「原文 × 数量」</small></span><input type="checkbox" aria-label="合并连续重复弹幕" checked={merge} disabled={busy} onChange={e=>setMerge(e.target.checked)}/></label>
        {merge && <div className="merge-options"><label>每段时间（秒）<input type="number" aria-label="重复弹幕合并时间（秒）" value={mergeSeconds} min={1} max={30} disabled={busy} onChange={e=>setMergeSeconds(e.target.value)}/></label><label>达到几条合并<input type="number" aria-label="重复弹幕合并门槛" value={minCount} min={2} max={20} disabled={busy} onChange={e=>setMinCount(e.target.value)}/></label><p className="hint">从每段第一条开始计时；超时另起一条，其他内容会打断连续合并。只影响显示，原始历史逐条保存。</p>{!validMerge && <p className="error">时间为 1–30 秒，门槛为 2–20 条，均需整数。</p>}</div>}
      </section>
      <section className="settings-recording">
      <h3>本地弹幕记录</h3>
      <label className="settings-toggle"><input type="checkbox" checked={enabled} disabled={busy} onChange={(e) => setEnabled(e.target.checked)} />自动保存收到的消息</label>
      <label className="revenue-field">自动保存间隔（秒）
        <input type="number" min={MIN_SAVE_INTERVAL_SECONDS} max={MAX_SAVE_INTERVAL_SECONDS} step={1} value={seconds} disabled={busy}
          aria-label="自动保存间隔（秒）" onChange={(e) => setSeconds(e.target.value)} />
      </label>
      <p className="hint">默认 30 秒，可设置为 5–300 秒。间隔越长，意外断电或强制结束时可能丢失的未保存消息越多。</p>
      <p className="hint">正常退出、关闭房间、暂停记录或读取历史时会先保存；积压达到 20,000 条时会提前分批写入。暂停保存不删除已有历史。</p>
      {!validInterval && <p className="error">请输入 5–300 之间的整数。</p>}
      </section>
      <HistoryManager/>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" ref={cancel} disabled={busy} onClick={onClose}>取消</button><button type="button" className="primary" disabled={!valid || busy} onClick={() => void save()}>{busy ? '保存中…' : '保存设置'}</button></div>
    </div>
  </div>
}
