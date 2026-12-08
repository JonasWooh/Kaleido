import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { FolderOpen, Square, Video } from '@icons'
import { MAX_RECORDINGS, MIN_RECORD_FREE_BYTES, RECORD_QUALITIES, RECORD_SPLIT_MINUTES, clock, megabytes, savedQuality, splitLabel, type RecordPreview, type RecorderSnapshot } from '@shared/recorder'
import { toast } from './toasts'
import { recorderAct, retryOptions, useRecorder } from './recorder'

const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path
const folderOf = (path: string): string => path.replace(/[\\/][^\\/]*$/, '')
const JOINED = '已加入自动录像：以后这个直播间开播时自动录'

/**
 * 录像 for one room, in its header. The chip never starts or stops anything by itself: it opens a small panel. With
 * nothing being recorded the panel asks what this recording is to be (quality, splitting, where it goes, whether the
 * room joins the automatic list), says whether there is a broadcast to record and room to save it, and has the button
 * that starts it; while one runs it says what is being saved (at the quality the room really gave) and has
 * the button that stops it. The quality and splitting chosen here hold for this one recording; what recordings use
 * otherwise is in 设置 → 直播画面.
 */
export function RecordVideoButton({ roomId }: { roomId: number }) {
  const recorder = useRecorder()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false)
  const [qn, setQn] = useState<number>(RECORD_QUALITIES[0].qn), [splitMinutes, setSplitMinutes] = useState(0), [auto, setAuto] = useState(false)
  // The panel opened with what a failed recording was asked to use (see `retryOptions`), and says so.
  const [kept, setKept] = useState(false)
  // Pressing the chip while the panel is open light-dismisses it before `click` fires.
  const openAtPress = useRef(false)
  const state = recorder?.recordings.find(item => item.roomId === roomId)
  const active = !!state && state.phase !== 'error'
  const listed = !!recorder?.settings.autoRooms.includes(roomId)
  const last = recorder?.finished?.find(item => item.roomId === roomId)
  const full = (recorder?.recordings.filter(item => item.phase !== 'error').length ?? 0) >= MAX_RECORDINGS
  // Read each time the form opens, and again when the save location changes: the answer of a minute ago is not shown.
  const [preview, setPreview] = useState<RecordPreview | 'reading' | undefined>(undefined), folder = recorder?.folder
  useEffect(() => {
    if (!open || active) { setPreview(undefined); return }
    let current = true
    setPreview('reading')
    window.api.recorder.preview(roomId).then(found => { if (current) setPreview(found) }, () => { if (current) setPreview({}) })
    return () => { current = false }
  }, [open, active, roomId, folder])
  const place = useCallback((): void => {
    const box = panel.current, anchor = trigger.current
    if (!box?.matches(':popover-open') || !anchor) return
    const rect = anchor.getBoundingClientRect(), width = box.offsetWidth, height = box.scrollHeight + box.offsetHeight - box.clientHeight
    const above = Math.max(0, rect.top - 14), below = Math.max(0, innerHeight - rect.bottom - 14), up = height > below && above > below, room = up ? above : below
    box.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, rect.right - width))}px`
    box.style.top = `${Math.max(8, up ? rect.top - 6 - Math.min(height, room) : Math.min(rect.bottom + 6, innerHeight - 8))}px`
    box.style.maxHeight = `${room}px`
    box.style.transformOrigin = up ? 'bottom right' : 'top right'
    box.dataset.positioned = ''
  }, [])
  useLayoutEffect(() => {
    if (!open) return
    place()
    window.addEventListener('resize', place); window.addEventListener('scroll', place, { capture: true, passive: true })
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open, place])
  useLayoutEffect(() => { if (open) place() }, [open, active, state?.phase, preview, place])
  const close = (): void => { if (panel.current?.matches(':popover-open')) panel.current.hidePopover() }
  // "开始录像" is said when picture is being saved (the first picture or sound is in a file), not when the request was
  // taken: an offline room or a full disk answers a moment later, and that answer must not follow a line that said it
  // worked. It belongs to this one start, known by its session's start time, and is settled by that session's first
  // answer or its end: what a later session does is never said for it, hours on. Where it is saved is the folder its
  // first file is in: until a new save location's room was looked at, files still go to the old one.
  const announce = useRef<{ startedAt: number; joined: boolean } | undefined>(undefined)
  const [announcing, setAnnouncing] = useState<number>()
  useEffect(() => {
    const pending = announce.current
    if (!pending) return
    const ours = state?.startedAt === pending.startedAt ? state : undefined
    if (ours?.phase === 'connecting') return
    announce.current = undefined
    if (ours?.phase === 'recording' && !ours.auto) toast(`开始录像，画质${savedQuality(ours, recorder?.settings.qn ?? RECORD_QUALITIES[0].qn)}，保存到 ${ours.file ? folderOf(ours.file) : recorder?.folder ?? '录像文件夹'}${pending.joined ? '；以后这个直播间开播时自动录' : ''}`, 'ok', { duration: 5000 })
    else if (pending.joined) toast(JOINED, 'ok', { duration: 5000 })
  }, [announcing, state?.phase, state?.startedAt, state?.auto, recorder?.folder])
  // A recording that began by itself while the form was open puts "取消录像" where "开始录像" was: for a moment
  // the buttons take no click, so one already on its way does not stop what just started.
  const [swapped, setSwapped] = useState(false), wasActive = useRef(active), ownStart = useRef(false)
  useEffect(() => {
    const before = wasActive.current
    wasActive.current = active
    if (!open || before === active || !active || ownStart.current) { ownStart.current = false; return }
    setSwapped(true)
    const timer = setTimeout(() => setSwapped(false), 1200)
    return () => clearTimeout(timer)
  }, [active, open])
  useEffect(() => { if (!open) setSwapped(false) }, [open])
  const run = async (action: Parameters<typeof recorderAct>[0]): Promise<boolean> => { setBusy(true); try { return await recorderAct(action) } finally { setBusy(false) } }
  const start = async (): Promise<void> => {
    ownStart.current = true
    let begun: number | undefined
    const asked = async (): Promise<RecorderSnapshot> => { const next = await window.api.recorder.start(roomId, { qn, splitMinutes }); begun = next.recordings.find(item => item.roomId === roomId)?.startedAt; return next }
    if (!await run(asked)) { ownStart.current = false; return }
    close()
    // Before anything else is awaited: the session may already have answered, and is looked at again now.
    const pending = begun === undefined ? undefined : { startedAt: begun, joined: false }
    announce.current = pending; setAnnouncing(begun)
    if (!auto || listed || !await recorderAct(() => window.api.recorder.auto(roomId, true))) return
    // Said with the outcome while that is still to come; on its own when it was said already.
    if (pending && announce.current === pending) pending.joined = true
    else toast(JOINED, 'ok', { duration: 5000 })
  }
  const stop = async (): Promise<void> => { if (await run(() => window.api.recorder.stop(roomId))) close() }
  const title = !state ? '录像：选好画质和分段再开始' : state.phase === 'error' ? `录像已停止：${state.message ?? ''}`
    : state.phase === 'recording' ? `正在录像 ${clock(state.ms)} · ${megabytes(state.bytes)}，点开查看或停止` : state.phase === 'reconnecting' ? '直播流中断，正在重新连接；点开查看或停止' : `正在连接直播流${state.message ? `（${state.message}）` : ''}；点开查看或取消`
  const status = !state ? '' : state.phase === 'recording' ? `正在录像 ${clock(state.ms)} · ${megabytes(state.bytes)}` : state.phase === 'reconnecting' ? `直播流中断，正在重新连接${state.message ? `（${state.message}）` : ''}` : state.message ? `还没有连上直播流，正在重试（${state.message}）` : '正在连接直播流…'
  return <>
    <button type="button" ref={trigger} className={`chip chip-toggle video-record-toggle${state ? ` is-${state.phase}` : ''}`} aria-pressed={active} aria-label={active ? '录像中' : '录像'} title={title}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={id}
      onPointerDown={() => { openAtPress.current = panel.current?.matches(':popover-open') ?? false }}
      onClick={event => {
        const wasOpen = event.detail > 0 && openAtPress.current
        openAtPress.current = false
        if (wasOpen) { close(); return }
        // What the panel starts from each time it opens: the settings, and the room not yet on the automatic list.
        // After a recording that stopped with an error it is what that one was asked to use, also once its note is
        // gone (dismissed, or cleared by a change of the settings), until the room is recorded again: trying again is one click.
        const again = active ? undefined : retryOptions(roomId)
        if (!panel.current?.matches(':popover-open')) { setQn(again?.qn ?? recorder?.settings.qn ?? RECORD_QUALITIES[0].qn); setSplitMinutes(again?.splitMinutes ?? recorder?.settings.splitMinutes ?? 0); setAuto(false); setKept(!!again) }
        panel.current?.togglePopover()
      }}>
      {active ? <span className="video-record-dot" aria-hidden/> : <Video size={12} aria-hidden/>}
      {state?.phase === 'recording' ? <span className="video-record-time">{clock(state.ms)}</span> : state?.phase === 'connecting' ? '连接中' : state?.phase === 'reconnecting' ? '重连中' : state?.phase === 'error' ? '录像出错' : null}
    </button>
    <div id={id} ref={panel} popover="auto" role="dialog" aria-label={active ? '正在录像' : '录像'} className="record-panel"
      onToggle={event => { if (event.newState === 'closed') delete event.currentTarget.dataset.positioned; setOpen(event.newState === 'open') }}>
      {active && state ? <>
        <strong className="record-panel-status" role="status">{status}</strong>
        <dl>
          <div><dt>画质</dt><dd title={savedQuality(state, recorder?.settings.qn ?? RECORD_QUALITIES[0].qn)}>{savedQuality(state, recorder?.settings.qn ?? RECORD_QUALITIES[0].qn)}</dd></div>
          <div><dt>分段</dt><dd>{splitLabel(state.splitMinutes ?? recorder?.settings.splitMinutes ?? 0)}</dd></div>
          {state.file && <div><dt>文件</dt><dd title={state.file}>{fileName(state.file)}{state.files > 1 ? `（第 ${state.files} 个）` : ''}</dd></div>}
          {state.auto && <div><dt>来源</dt><dd>开播自动录像</dd></div>}
        </dl>
        {state.soundOnly && state.phase === 'recording' && <p className="hint record-sound-only" role="status">这个画质的直播流只有声音，没有画面，录下来的也只有声音。停止后换一个画质重新录，可能有画面。</p>}
        {swapped && <p className="hint" role="status">开播自动录像刚刚开始了这一场，用的是设置里的画质和分段。</p>}
        <div className="record-panel-actions">
          {state.file && <button type="button" onClick={() => void recorderAct(() => window.api.recorder.reveal(roomId))}><FolderOpen size={13} aria-hidden/>在文件夹中显示</button>}
          <button type="button" className="is-danger" disabled={busy || swapped} onClick={() => void stop()}><Square size={12} aria-hidden/>{state.phase === 'connecting' ? '取消录像' : '停止录像'}</button>
        </div>
      </> : <>
        <strong>录下这个直播间</strong>
        <p className="hint">保存的是直播流本身，不打开画面也能录。录的时候点这个按钮查看和停止。</p>
        {state?.phase === 'error' && <p className="record-panel-error" role="alert">上一次录像已停止：{state.message ?? '出错'}</p>}
        {kept && <p className="hint">画质和分段沿用了上一次选的。</p>}
        {state?.phase !== 'error' && last && <p className="record-panel-last">上一次录像已保存：{clock(last.ms)} · {megabytes(last.bytes)}{last.files > 1 ? `，${last.files} 个文件` : ''}
          <button type="button" onClick={() => void recorderAct(() => window.api.recorder.reveal(roomId))}><FolderOpen size={12} aria-hidden/>在文件夹中显示</button></p>}
        <ul className="record-panel-facts" aria-label="开始前">
          {preview === 'reading' || !preview ? <li>正在读取直播状态和剩余空间…</li> : <>
            <li className={preview.liveStatus === 1 ? 'is-ok' : preview.liveStatus === undefined ? '' : 'is-warn'}>{preview.liveStatus === 1 ? '正在直播，可以开始' : preview.liveStatus === 2 ? '正在轮播，没有可录的直播' : preview.liveStatus === 0 ? (listed ? '还没有开播：开播时会自动开始录' : '还没有开播：现在开始录不到，勾选下面的自动录可以等开播') : '没有读到直播状态'}</li>
            {preview.freeBytes !== undefined && <li className={preview.freeBytes < MIN_RECORD_FREE_BYTES ? 'is-warn' : ''}>{preview.freeBytes < MIN_RECORD_FREE_BYTES ? `保存位置只剩 ${megabytes(preview.freeBytes)}，不足 1 GB 不录，请更改保存位置` : `保存位置剩余 ${megabytes(preview.freeBytes)}`}</li>}
          </>}
          {full && <li className="is-warn">同时录像已满 {MAX_RECORDINGS} 个，停掉一个才能开始</li>}
        </ul>
        <div className="record-panel-fields">
          <label>画质<select aria-label="这次录像的画质" value={qn} disabled={busy} onChange={event => setQn(Number(event.target.value))}>
            {RECORD_QUALITIES.map(quality => <option key={quality.qn} value={quality.qn}>{quality.name}</option>)}
          </select></label>
          <label>分段<select aria-label="这次录像的分段" value={splitMinutes} disabled={busy} onChange={event => setSplitMinutes(Number(event.target.value))}>
            {[...new Set([...RECORD_SPLIT_MINUTES, splitMinutes])].sort((a, b) => a - b).map(minutes => <option key={minutes} value={minutes}>{splitLabel(minutes)}</option>)}
          </select></label>
        </div>
        <p className="hint">只用于这一次，默认值在 设置 → 直播画面 → 录像。房间没有所选画质时取低一档。</p>
        <div className="record-panel-folder">
          <span>保存到</span><code title={recorder?.folder}>{recorder?.folder ?? '…'}</code>
          <button type="button" disabled={busy} aria-label="更改录像保存位置" title="所有录像共用这个位置" onClick={() => void run(() => window.api.recorder.chooseFolder())}>更改…</button>
        </div>
        {listed ? <p className="hint">这个直播间已在自动录像列表里：开播时自动开始，下播自动结束。</p>
          : <label className="record-panel-check"><input type="checkbox" checked={auto} disabled={busy} onChange={event => setAuto(event.target.checked)}/>以后这个直播间开播时自动录</label>}
        <div className="record-panel-actions">
          {state?.phase === 'error' && <button type="button" disabled={busy} onClick={() => void stop()}>关闭提示</button>}
          <button type="button" onClick={close}>取消</button>
          <button type="button" className="primary" disabled={busy || !recorder || full} onClick={() => void start()}><Video size={13} aria-hidden/>开始录像</button>
        </div>
      </>}
    </div>
  </>
}
