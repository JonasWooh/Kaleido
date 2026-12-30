import { FolderOpen, Plus, Square, Trash2, Video } from '@icons'
import { useState } from 'react'
import { MAX_AUTO_RECORD_ROOMS, MAX_RECORDINGS, RECORD_QUALITIES, RECORD_SPLIT_MINUTES, clock, megabytes, recordQualityName, savedQuality, splitLabel, takesPlace, type RecordingState } from '@shared/recorder'
import { parseRoomInput } from '@shared/roomInput'
import { spaceLine } from './recorderRoom'
import { recorderAct, useRecorder } from './recorder'

const PHASE: Record<RecordingState['phase'], string> = { waiting: '等待开播', connecting: '连接中', recording: '录像中', reconnecting: '重连中', error: '已停止' }

/** 设置 → 直播画面 → 录像. Everything here applies at once: none of it waits for the dialog's 保存. */
export function RecorderSettings() {
  const recorder = useRecorder()
  const [room, setRoom] = useState(''), [busy, setBusy] = useState(false)
  if (!recorder) return <section className="settings-group settings-recorder"><h4>录像</h4><p className="hint">正在读取…</p></section>
  const { settings, recordings } = recorder
  const act = async (action: Parameters<typeof recorderAct>[0]): Promise<boolean> => { setBusy(true); try { return await recorderAct(action) } finally { setBusy(false) } }
  // The same reading as 打开直播间; a short number is turned into the real one where it is kept (main process).
  const roomId = (() => { try { return parseRoomInput(room) } catch { return undefined } })()
  const add = async (): Promise<void> => { if (roomId && await act(() => window.api.recorder.auto(roomId, true))) setRoom('') }
  const stateOf = (id: number): RecordingState | undefined => recordings.find(item => item.roomId === id)
  const lastOf = (id: number) => recorder.finished?.find(item => item.roomId === id)
  const crowded = (id: number): string | undefined => recorder.crowded?.includes(id) ? `已开播，同时录像已满 ${MAX_RECORDINGS} 个，空闲后自动开始` : undefined
  // What the looks found of a listed room not being recorded (main process): its name, and why nothing is recorded.
  const watchedOf = (id: number) => recorder.watched?.find(item => item.roomId === id)
  const idle = (id: number): string => {
    const seen = watchedOf(id)?.state, last = lastOf(id), size = last ? `${clock(last.ms)} · ${megabytes(last.bytes)}` : ''
    return seen === 'stopped' ? `本场已停止，下一场自动录${last ? ` · 已保存 ${size}` : ''}`
      : seen === 'next' ? '从下一场开始录'
      : `${seen === 'offline' ? '未开播' : '等待开播'}${last ? ` · 上一场已保存 ${size}` : ''}`
  }
  const describe = (state: RecordingState | undefined, id: number): string => !state ? (crowded(id) ?? idle(id)) :
    // Started by hand before the broadcast: its next one is recorded once, at what that start chose.
    state.phase === 'waiting' ? (crowded(id) ?? `等待开播（仅录下一场）· ${recordQualityName(state.qn ?? settings.qn)} · ${splitLabel(state.splitMinutes ?? settings.splitMinutes)}`) :
    state.phase !== 'recording' && state.phase !== 'error' && state.message ? `${PHASE[state.phase]}：${state.message}` : state.phase === 'recording' ? `录像中 ${clock(state.ms)} · ${megabytes(state.bytes)}${state.actualQn ? ` · ${savedQuality(state, settings.qn)}` : ''}${state.soundOnly ? ' · 仅音频' : ''}` : state.phase === 'error' ? `已停止：${state.message ?? ''}` : PHASE[state.phase]
  const manual = recordings.filter(item => !settings.autoRooms.includes(item.roomId))
  const row = (id: number, state: RecordingState | undefined, listed: boolean) => <li key={id} className={`recorder-room${state ? ` is-${state.phase}` : ''}`} data-recorder-room={id}>
    <div><strong>{state?.name || watchedOf(id)?.name || `直播间 ${id}`}</strong><small>房间 {id} · {describe(state, id)}</small></div>
    {state?.phase === 'waiting' && <button type="button" disabled={busy} aria-label={`取消等待 ${id}`} title={listed ? '取消本次预约，不影响自动录像' : '不再等该直播间开播'} onClick={() => void act(() => window.api.recorder.stop(id))}>取消等待</button>}
    {state && takesPlace(state) && <button type="button" disabled={busy} aria-label={`停止录像 ${id}`} onClick={() => void act(() => window.api.recorder.stop(id))}><Square size={12} aria-hidden/>停止</button>}
    {state?.phase === 'error' && <button type="button" disabled={busy} aria-label={`关闭提示 ${id}`} onClick={() => void act(() => window.api.recorder.stop(id))}>知道了</button>}
    {(state?.file ?? (!state && lastOf(id)?.file)) && <button type="button" className="icon-btn" aria-label={`在文件夹中显示 ${id} 的录像`} title="在文件夹中显示" onClick={() => void act(() => window.api.recorder.reveal(id))}><FolderOpen size={14}/></button>}
    {listed && <button type="button" className="icon-btn" disabled={busy} aria-label={`不再自动录像 ${id}`} title="移出自动录像（不影响当前录制）" onClick={() => void act(() => window.api.recorder.auto(id, false))}><Trash2 size={14}/></button>}
  </li>
  return <section className="settings-group settings-recorder">
    <h4>录像</h4>
    {settings.lastCloseError && <p className="hint about-path" role="alert">上次退出时录像保存失败<br/>{settings.lastCloseError}</p>}
    <p className="hint">原样录制直播流，不打开画面也能录。点直播间标题栏 <Video size={12} aria-hidden/> 开始或停止。</p>
    {/* recording-awake.ts. Waiting for a broadcast holds nothing, so the automatic list still needs the Mac to be awake. */}
    {window.api.platform === 'darwin' && <p className="hint">录像时 Mac 不自动睡眠，等待开播时不阻止。</p>}
    <dl className="about-facts">
      <div><dt>保存位置</dt><dd className="about-path" title={recorder.folder}>{recorder.folder}{settings.folder ? '' : '（默认）'}</dd></div>
      {recorder.space?.map(space => {
        const { time, tone, detail } = spaceLine(space)
        const names = space.rooms.map(id => {
          const name = stateOf(id)?.name
          return name ? `${name}（${id}）` : `直播间 ${id}`
        }).join('、')
        return <div key={space.rooms[0]}>
          <dt>{space.unavailable ? '录像' : space.rooms.length > 1 ? `同盘 ${space.rooms.length} 路` : '单路录像'}</dt>
          <dd className={`recorder-space${tone}`} title={names}>
            {space.remainingMs !== undefined && '还可录'}{time}{detail && <small>{detail}</small>}
            <span>{names}</span>
          </dd>
        </div>
      })}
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
    <p className="hint">无所选画质时自动降档；磁盘剩余不足 1 GB 时不录。</p>
    <h4>开播自动录像</h4>
    {/* Open rooms are still found live by their own connection; only the rooms that are not open go unwatched. */}
    {recorder.liveCheck && <p className="hint" role="status" data-recorder-live-check="">{recorder.liveCheck.resumeAt !== undefined
      ? `开播检测暂停至 ${new Date(recorder.liveCheck.resumeAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}（仅未打开的直播间）`
      : '开播检测失败，重试中（仅未打开的直播间）'}</p>}
    <form className="recorder-add" onSubmit={event => { event.preventDefault(); void add() }}>
      <input aria-label="要自动录像的房间号" placeholder="房间号或直播间链接" value={room} disabled={busy} onChange={event => setRoom(event.target.value)}/>
      <button type="submit" disabled={busy || !roomId || settings.autoRooms.length >= MAX_AUTO_RECORD_ROOMS}><Plus size={14} aria-hidden/>添加</button>
    </form>
    {settings.autoRooms.length ? <ul className="recorder-rooms" aria-label="自动录像的直播间">{settings.autoRooms.map(id => row(id, stateOf(id), true))}</ul>
      : <p className="hint">暂无自动录像房间。添加后，应用运行期间开播即录，下播自动结束。</p>}
    {settings.autoRooms.length > 0 && <p className="hint">手动停止后本场不再自动开始；最多同时录 {MAX_RECORDINGS} 个。</p>}
    {/* A listed room that also waits for a start made by hand is in the list above, where its line says so. */}
    {manual.length > 0 && <><h4>手动开始的录像</h4><ul className="recorder-rooms" aria-label="手动开始的录像">{manual.map(item => row(item.roomId, item, false))}</ul></>}
  </section>
}
