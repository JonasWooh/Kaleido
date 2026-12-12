import { FolderOpen, Plus, Square, Trash2, Video } from '@icons'
import { useState } from 'react'
import { MAX_AUTO_RECORD_ROOMS, MAX_RECORDINGS, RECORD_QUALITIES, RECORD_SPLIT_MINUTES, clock, megabytes, recordQualityName, savedQuality, splitLabel, takesPlace, type RecordingState } from '@shared/recorder'
import { recorderAct, useRecorder } from './recorder'

const PHASE: Record<RecordingState['phase'], string> = { waiting: '等待开播', connecting: '连接中', recording: '录像中', reconnecting: '重连中', error: '已停止' }

/** 设置 → 直播画面 → 录像. Everything here applies at once: none of it waits for the dialog's 保存. */
export function RecorderSettings() {
  const recorder = useRecorder()
  const [room, setRoom] = useState(''), [busy, setBusy] = useState(false)
  if (!recorder) return <section className="settings-group settings-recorder"><h4>录像</h4><p className="hint">正在读取…</p></section>
  const { settings, recordings } = recorder
  const act = async (action: Parameters<typeof recorderAct>[0]): Promise<boolean> => { setBusy(true); try { return await recorderAct(action) } finally { setBusy(false) } }
  const roomId = /^\s*(?:https?:\/\/live\.bilibili\.com\/(?:blanc\/)?)?(\d{1,16})\b/.exec(room)?.[1]
  const add = async (): Promise<void> => { if (roomId && await act(() => window.api.recorder.auto(Number(roomId), true))) setRoom('') }
  const stateOf = (id: number): RecordingState | undefined => recordings.find(item => item.roomId === id)
  const lastOf = (id: number) => recorder.finished?.find(item => item.roomId === id)
  const crowded = (id: number): string | undefined => recorder.crowded?.includes(id) ? `已开播，同时录像已满 ${MAX_RECORDINGS} 个，有空位时自动开始` : undefined
  const describe = (state: RecordingState | undefined, id: number): string => !state ? (crowded(id) ?? `等待开播${lastOf(id) ? ` · 上一场已保存 ${clock(lastOf(id)!.ms)} · ${megabytes(lastOf(id)!.bytes)}` : ''}`) :
    // Started by hand before the broadcast: its next one is recorded once, at what that start chose.
    state.phase === 'waiting' ? (crowded(id) ?? `等待开播 · 手动开始的，只录下一场 · ${recordQualityName(state.qn ?? settings.qn)} · ${splitLabel(state.splitMinutes ?? settings.splitMinutes)}`) :
    state.phase !== 'recording' && state.phase !== 'error' && state.message ? `${PHASE[state.phase]}：${state.message}` : state.phase === 'recording' ? `录像中 ${clock(state.ms)} · ${megabytes(state.bytes)}${state.actualQn ? ` · ${savedQuality(state, settings.qn)}` : ''}${state.soundOnly ? ' · 这条直播流只有声音' : ''}` : state.phase === 'error' ? `已停止：${state.message ?? ''}` : PHASE[state.phase]
  const manual = recordings.filter(item => !settings.autoRooms.includes(item.roomId))
  const row = (id: number, state: RecordingState | undefined, listed: boolean) => <li key={id} className={`recorder-room${state ? ` is-${state.phase}` : ''}`} data-recorder-room={id}>
    <div><strong>{state?.name || `直播间 ${id}`}</strong><small>房间 {id} · {describe(state, id)}</small></div>
    {state?.phase === 'waiting' && <button type="button" disabled={busy} aria-label={`取消等待 ${id}`} title={listed ? '不再按这一次选的录下一场；自动录像照常' : '不再等这个直播间开播'} onClick={() => void act(() => window.api.recorder.stop(id))}>取消等待</button>}
    {state && takesPlace(state) && <button type="button" disabled={busy} aria-label={`停止录像 ${id}`} onClick={() => void act(() => window.api.recorder.stop(id))}><Square size={12} aria-hidden/>停止</button>}
    {state?.phase === 'error' && <button type="button" disabled={busy} aria-label={`关闭提示 ${id}`} onClick={() => void act(() => window.api.recorder.stop(id))}>知道了</button>}
    {(state?.file ?? (!state && lastOf(id)?.file)) && <button type="button" className="icon-btn" aria-label={`在文件夹中显示 ${id} 的录像`} title="在文件夹中显示" onClick={() => void act(() => window.api.recorder.reveal(id))}><FolderOpen size={14}/></button>}
    {listed && <button type="button" className="icon-btn" disabled={busy} aria-label={`不再自动录像 ${id}`} title="从自动录像中移除（正在录的这一场不受影响）" onClick={() => void act(() => window.api.recorder.auto(id, false))}><Trash2 size={14}/></button>}
  </li>
  return <section className="settings-group settings-recorder">
    <h4>录像</h4>
    <p className="hint">把直播间的画面和声音原样保存成视频文件，不重新编码，不打开画面也能录。在直播间标题栏点 <Video size={12} aria-hidden/> 开始或停止；这里的改动立即生效。</p>
    {/* recording-awake.ts. Waiting for a broadcast holds nothing, so the automatic list still needs the Mac to be awake. */}
    {window.api.platform === 'darwin' && <p className="hint">正在录像时，这台 Mac 不会因为没人操作而自动睡眠（屏幕仍可熄灭），录完就恢复原样。合上屏幕或手动睡眠仍会中断录像；只是等待开播时不阻止睡眠，要等开播自动录像，请让 Mac 保持唤醒。</p>}
    <dl className="about-facts">
      <div><dt>保存位置</dt><dd className="about-path" title={recorder.folder}>{recorder.folder}{settings.folder ? '' : '（默认）'}</dd></div>
    </dl>
    <div className="about-actions">
      <button type="button" disabled={busy} onClick={() => void act(() => window.api.recorder.chooseFolder())}><FolderOpen size={14} aria-hidden/>更改保存位置…</button>
      {settings.folder && <button type="button" disabled={busy} onClick={() => void act(() => window.api.recorder.resetFolder())}>恢复默认位置</button>}
      <button type="button" onClick={() => void act(() => window.api.recorder.reveal())}>打开文件夹</button>
    </div>
    <div className="recorder-options">
      <label className="revenue-field">画质<select aria-label="录像画质" value={settings.qn} disabled={busy} onChange={event => void act(() => window.api.recorder.configure({ qn: Number(event.target.value) }))}>
        {RECORD_QUALITIES.map(quality => <option key={quality.qn} value={quality.qn}>{quality.name}</option>)}
      </select></label>
      <label className="revenue-field">分段<select aria-label="录像分段" value={settings.splitMinutes} disabled={busy} onChange={event => void act(() => window.api.recorder.configure({ splitMinutes: Number(event.target.value) }))}>
        {[...new Set([...RECORD_SPLIT_MINUTES, settings.splitMinutes])].sort((a, b) => a - b).map(minutes => <option key={minutes} value={minutes}>{splitLabel(minutes)}</option>)}
      </select></label>
    </div>
    <p className="hint">房间没有所选画质时，取低于它的最高一档。分段改了对正在写的文件立即生效；新位置查过剩余空间后从下一个文件开始用，查过之前或不足 1 GB 时继续写原来的位置；画质从下一次连接开始；保存位置剩余不足 1 GB 时不录。直播流中断后重新连上会另起一个文件。</p>
    <h4>开播自动录像</h4>
    <form className="recorder-add" onSubmit={event => { event.preventDefault(); void add() }}>
      <input aria-label="要自动录像的房间号" placeholder="房间号或直播间链接" value={room} disabled={busy} onChange={event => setRoom(event.target.value)}/>
      <button type="submit" disabled={busy || !roomId || settings.autoRooms.length >= MAX_AUTO_RECORD_ROOMS}><Plus size={14} aria-hidden/>添加</button>
    </form>
    {settings.autoRooms.length ? <ul className="recorder-rooms" aria-label="自动录像的直播间">{settings.autoRooms.map(id => row(id, stateOf(id), true))}</ul>
      : <p className="hint">还没有直播间。加进来的房间，应用开着时一开播就开始录，下播自动结束；不用打开这个直播间。</p>}
    {settings.autoRooms.length > 0 && <p className="hint">应用开着时每 10 秒看一次这些房间是否开播（已打开的直播间开播时立刻开始）。一场直播里手动停止后，这一场不再自动开始。最多同时录 {MAX_RECORDINGS} 个。</p>}
    {/* A listed room that also waits for a start made by hand is in the list above, where its line says so. */}
    {manual.length > 0 && <><h4>手动开始的录像</h4><ul className="recorder-rooms" aria-label="手动开始的录像">{manual.map(item => row(item.roomId, item, false))}</ul></>}
  </section>
}
