import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AudioLines, CircleAlert, CircleCheck, FolderOpen, HardDrive, Info, LoaderCircle, RotateCcw, Square, Timer, Video } from '@icons'
import { MAX_RECORDINGS, MIN_RECORD_FREE_BYTES, RECORD_QUALITIES, RECORD_SPLIT_MINUTES, clock, megabytes, recordQualityName, savedQuality, splitLabel, takesPlace, type RecordPreview, type RecorderSnapshot } from '@shared/recorder'
import { toast } from './toasts'
import { recorderAct, retryOptions, useRecorder } from './recorder'

const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path
const folderOf = (path: string): string => path.replace(/[\\/][^\\/]*$/, '')

/**
 * 录像 for one room, in its header. The chip never starts or stops anything by itself: it opens a small panel. With
 * nothing being recorded the panel asks what this recording is to be (quality, splitting, where it goes), says whether
 * there is a broadcast to record and room to save it, and has the button that starts it; while one runs it says what
 * is being saved (at the quality the room really gave) and has the button that stops it. The quality and splitting
 * chosen here hold for this one recording; what recordings use otherwise is in 设置 → 直播画面.
 *
 * Started while the room has no broadcast, the recording is not refused: the room waits, and its next broadcast is
 * recorded once with what was chosen (2026-12-09; before, the start came back as "主播未开播"). While it waits the
 * panel says so and has the button that ends the wait.
 *
 * Whether the room is on the automatic list is a switch in every state of the panel, on or off at once, whatever else
 * the panel is doing (2026-12-09; before, a box that could only add the room, and only together with a start).
 */
export function RecordVideoButton({ roomId }: { roomId: number }) {
  const recorder = useRecorder()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false)
  const [qn, setQn] = useState<number>(RECORD_QUALITIES[0].qn), [splitMinutes, setSplitMinutes] = useState(0)
  // The panel opened with what a failed recording was asked to use (see `retryOptions`), and says so.
  const [kept, setKept] = useState(false)
  // Pressing the chip while the panel is open light-dismisses it before `click` fires.
  const openAtPress = useRef(false)
  const state = recorder?.recordings.find(item => item.roomId === roomId)
  // `engaged`: the panel shows what is going on rather than the form. `active`: a stream is being saved or connected to.
  const engaged = !!state && state.phase !== 'error', waiting = state?.phase === 'waiting', active = !!state && takesPlace(state)
  const listed = !!recorder?.settings.autoRooms.includes(roomId)
  const last = recorder?.finished?.find(item => item.roomId === roomId)
  const full = (recorder?.recordings.filter(takesPlace).length ?? 0) >= MAX_RECORDINGS
  const crowded = !!recorder?.crowded?.includes(roomId)
  const settingsQn = recorder?.settings.qn ?? RECORD_QUALITIES[0].qn
  // Read each time the form opens, and again when the save location changes: the answer of a minute ago is not shown.
  const [preview, setPreview] = useState<RecordPreview | 'reading' | undefined>(undefined), folder = recorder?.folder
  useEffect(() => {
    if (!open || engaged) { setPreview(undefined); return }
    let current = true
    setPreview('reading')
    window.api.recorder.preview(roomId).then(found => { if (current) setPreview(found) }, () => { if (current) setPreview({}) })
    return () => { current = false }
  }, [open, engaged, roomId, folder])
  const liveStatus = preview && preview !== 'reading' ? preview.liveStatus : undefined
  // No broadcast to record now: what the button does is wait for the next one, and it says so.
  const early = liveStatus === 0 || liveStatus === 2
  // The room was put on the automatic list here while it was live and not being recorded: this broadcast is left to
  // the button below (the main process keeps the list off it), which the line under the switch has to say.
  const [joinedLive, setJoinedLive] = useState(false)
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
  useLayoutEffect(() => { if (open) place() }, [open, engaged, state?.phase, preview, listed, joinedLive, crowded, place])
  const close = (): void => { if (panel.current?.matches(':popover-open')) panel.current.hidePopover() }
  // What came of a start is said when it is known, not when the request was taken: "开始录像" once picture is being
  // saved (the first picture or sound is in a file), "等开播" once the room was found to have no broadcast. A full disk
  // answers a moment later too, and that answer must not follow a line that said it worked. The line belongs to this
  // one start, known by its session's start time, and is settled by that session's first answer or its end: what a
  // later session does is never said for it, hours on. Where it is saved is the folder its first file is in: until a
  // new save location's room was looked at, files still go to the old one.
  const announce = useRef<number | undefined>(undefined)
  const [announcing, setAnnouncing] = useState<number>()
  useEffect(() => {
    const pending = announce.current
    if (pending === undefined) return
    const ours = state?.startedAt === pending ? state : undefined
    if (ours?.phase === 'connecting') return
    announce.current = undefined
    if (ours?.phase === 'recording' && !ours.auto) toast(`开始录像，画质${savedQuality(ours, settingsQn)}，保存到 ${ours.file ? folderOf(ours.file) : recorder?.folder ?? '录像文件夹'}`, 'ok', { duration: 5000 })
    else if (ours?.phase === 'waiting') toast(`还没有开播：开播时自动开始录这一场（${recordQualityName(ours.qn ?? settingsQn)}，${splitLabel(ours.splitMinutes ?? recorder?.settings.splitMinutes ?? 0)}）`, 'ok', { duration: 6000 })
  }, [announcing, state?.phase, state?.startedAt, state?.auto, recorder?.folder])
  // A recording that began by itself while the form was open puts "取消录像" where "开始录像" was: for a moment
  // the buttons take no click, so one already on its way does not stop what just started. A wait that turns into its
  // recording changes no button's place: the panel was showing the wait, and its button meant the same.
  const [swapped, setSwapped] = useState(false), wasEngaged = useRef(engaged), ownStart = useRef(false)
  useEffect(() => {
    const before = wasEngaged.current
    wasEngaged.current = engaged
    if (!open || before === engaged || !engaged || ownStart.current) { ownStart.current = false; return }
    setSwapped(true)
    const timer = setTimeout(() => setSwapped(false), 1200)
    return () => clearTimeout(timer)
  }, [engaged, open])
  useEffect(() => { if (!open) setSwapped(false) }, [open])
  const run = async (action: Parameters<typeof recorderAct>[0]): Promise<boolean> => { setBusy(true); try { return await recorderAct(action) } finally { setBusy(false) } }
  const start = async (): Promise<void> => {
    ownStart.current = true
    let begun: number | undefined
    const asked = async (): Promise<RecorderSnapshot> => { const next = await window.api.recorder.start(roomId, { qn, splitMinutes }); begun = next.recordings.find(item => item.roomId === roomId)?.startedAt; return next }
    if (!await run(asked)) { ownStart.current = false; return }
    close()
    announce.current = begun; setAnnouncing(begun)
  }
  const stop = async (): Promise<void> => { if (await run(() => window.api.recorder.stop(roomId))) close() }
  // The automatic list, on or off at once: nothing else in the panel is changed by it, and it waits for no other button.
  const setAuto = async (on: boolean): Promise<void> => {
    const live = on && !engaged && liveStatus === 1
    if (await run(() => window.api.recorder.auto(roomId, on, true))) setJoinedLive(live)
  }
  const title = !state ? (listed ? '录像：开播时自动录已开启；点开调整，或选好画质和分段现在开始' : '录像：选好画质和分段再开始') : state.phase === 'error' ? `录像已停止：${state.message ?? ''}`
    : state.phase === 'waiting' ? '等待开播：开播时自动录下一场；点开查看或取消'
    : state.phase === 'recording' ? `正在录像 ${clock(state.ms)} · ${megabytes(state.bytes)}，点开查看或停止` : state.phase === 'reconnecting' ? '直播流中断，正在重新连接；点开查看或停止' : `正在连接直播流${state.message ? `（${state.message}）` : ''}；点开查看或取消`
  const status = !state ? '' : state.phase === 'waiting' ? '等待开播' : state.phase === 'recording' ? `正在录像 ${clock(state.ms)} · ${megabytes(state.bytes)}` : state.phase === 'reconnecting' ? `直播流中断，正在重新连接${state.message ? `（${state.message}）` : ''}` : state.message ? `还没有连上直播流，正在重试（${state.message}）` : '正在连接直播流…'
  // The same words as `status`, with the running time and size set as numbers.
  const statusLine = state?.phase === 'recording' ? <>正在录像 <span className="record-panel-meter">{clock(state.ms)} · {megabytes(state.bytes)}</span></> : status
  const low = !!preview && preview !== 'reading' && preview.freeBytes !== undefined && preview.freeBytes < MIN_RECORD_FREE_BYTES
  // Every view opens the same way: a badge for what is going on, what it is, and a line on what that means.
  const head = (tone: string, badge: ReactNode, title: ReactNode, note?: ReactNode) => <div className={`record-panel-head is-${tone}`}>
    <span className="record-panel-badge" aria-hidden>{badge}</span>
    <div>{title}{note && <p className="hint">{note}</p>}</div>
  </div>
  // The one thing in the panel that outlasts it, so it sits apart, under the buttons, in every view.
  const autoHint = `${id}-auto`
  const autoSwitch = <div className="record-panel-auto">
    <label className="record-panel-check menu-switch"><span>开播时自动录这个直播间</span>
      <input type="checkbox" role="switch" aria-describedby={autoHint} checked={listed} disabled={busy || !recorder} onChange={event => void setAuto(event.target.checked)}/></label>
    <p className="hint" id={autoHint}>{!listed ? '开启后，只要应用开着，每次开播都自动录，下播自动结束。'
      : joinedLive && !engaged ? '从下一场开播起自动录。正在播的这一场不会自动开始，要录请点「开始录像」。'
      : active ? '以后每次开播都自动录。现在关掉，不影响正在录的这一场。'
      : '应用开着时，每次开播自动开始、下播自动结束，用设置里的画质和分段。'}</p>
  </div>
  return <>
    <button type="button" ref={trigger} className={`chip chip-toggle video-record-toggle${state ? ` is-${state.phase}` : ''}${listed ? ' has-auto' : ''}`} aria-pressed={active} aria-label={active ? '录像中' : waiting ? '录像：等待开播' : '录像'} title={title}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={id}
      onPointerDown={() => { openAtPress.current = panel.current?.matches(':popover-open') ?? false }}
      onClick={event => {
        const wasOpen = event.detail > 0 && openAtPress.current
        openAtPress.current = false
        if (wasOpen) { close(); return }
        // What the form starts from each time it opens: the settings. After a recording that stopped with an error it
        // is what that one was asked to use, also once its note is gone (dismissed, or cleared by a change of the
        // settings), until the room is recorded again: trying again is one click.
        const again = engaged ? undefined : retryOptions(roomId)
        if (!panel.current?.matches(':popover-open')) { setQn(again?.qn ?? recorder?.settings.qn ?? RECORD_QUALITIES[0].qn); setSplitMinutes(again?.splitMinutes ?? recorder?.settings.splitMinutes ?? 0); setKept(!!again); setJoinedLive(false) }
        panel.current?.togglePopover()
      }}>
      {active ? <span className="video-record-dot" aria-hidden/> : waiting ? <Timer size={12} aria-hidden/> : state?.phase === 'error' ? <CircleAlert size={12} aria-hidden/> : <Video size={12} aria-hidden/>}
      {state?.phase === 'recording' ? <span className="video-record-time">{clock(state.ms)}</span> : state?.phase === 'waiting' ? '等开播' : state?.phase === 'connecting' ? '连接中' : state?.phase === 'reconnecting' ? '重连中' : state?.phase === 'error' ? '录像出错' : null}
    </button>
    <div id={id} ref={panel} popover="auto" role="dialog" aria-label={active ? '正在录像' : waiting ? '等待开播后录像' : '录像'} className="record-panel"
      onToggle={event => { if (event.newState === 'closed') delete event.currentTarget.dataset.positioned; setOpen(event.newState === 'open') }}>
      {waiting && state ? <>
        <div className="record-panel-body">
          {head('waiting', <Timer size={15}/>, <strong className="record-panel-status" role="status">{status}</strong>,
            crowded ? `已经开播，但同时录像已满 ${MAX_RECORDINGS} 个，有空位时自动开始。` : '开播时自动开始录，录完这一场就结束。应用要开着，关掉再打开会接着等。')}
          <dl className="record-panel-details">
            <div><dt>画质</dt><dd>{recordQualityName(state.qn ?? settingsQn)}</dd></div>
            <div><dt>分段</dt><dd>{splitLabel(state.splitMinutes ?? recorder?.settings.splitMinutes ?? 0)}</dd></div>
          </dl>
          <div className="record-panel-actions">
            <button type="button" onClick={close}>关闭</button>
            <button type="button" className="is-danger" disabled={busy} onClick={() => void stop()}>取消等待</button>
          </div>
        </div>
        {autoSwitch}
      </> : engaged && state ? <>
        <div className="record-panel-body">
          {head(state.phase, <i/>, <strong className="record-panel-status" role="status">{statusLine}</strong>)}
          <dl className="record-panel-details">
            <div><dt>画质</dt><dd title={savedQuality(state, settingsQn)}>{savedQuality(state, settingsQn)}</dd></div>
            <div><dt>分段</dt><dd>{splitLabel(state.splitMinutes ?? recorder?.settings.splitMinutes ?? 0)}</dd></div>
            {state.file && <div><dt>文件</dt><dd className="is-file" title={state.file}>{fileName(state.file)}{state.files > 1 ? `（第 ${state.files} 个）` : ''}</dd></div>}
            {state.auto && <div><dt>来源</dt><dd>开播自动录像</dd></div>}
          </dl>
          {state.soundOnly && state.phase === 'recording' && <p className="record-panel-note is-warn record-sound-only" role="status"><AudioLines size={13} aria-hidden/><span>这个画质的直播流只有声音，没有画面，录下的也只有声音。停止后换个画质重新录，可能会有画面。</span></p>}
          {swapped && <p className="hint record-panel-note" role="status"><Info size={13} aria-hidden/><span>开播自动录像刚刚开始了这一场，用的是设置里的画质和分段。</span></p>}
          <div className="record-panel-actions">
            {state.file && <button type="button" onClick={() => void recorderAct(() => window.api.recorder.reveal(roomId))}><FolderOpen size={13} aria-hidden/>在文件夹中显示</button>}
            <button type="button" className="is-danger" disabled={busy || swapped} onClick={() => void stop()}><Square size={12} aria-hidden/>{state.phase === 'connecting' ? '取消录像' : '停止录像'}</button>
          </div>
        </div>
        {autoSwitch}
      </> : <>
        <div className="record-panel-body">
          {head('idle', <Video size={15}/>, <strong>录下这个直播间</strong>, '保存直播流本身，不打开画面也能录。录制时点这个按钮查看和停止。')}
          {state?.phase === 'error' && <p className="record-panel-error" role="alert"><CircleAlert size={13} aria-hidden/><span>上一次录像已停止：{state.message ?? '出错'}</span></p>}
          {state?.phase !== 'error' && last && <p className="record-panel-last"><CircleCheck size={13} aria-hidden/><span><b>上一次录像已保存</b><small>{clock(last.ms)} · {megabytes(last.bytes)}{last.files > 1 ? `，${last.files} 个文件` : ''}</small></span>
            <button type="button" onClick={() => void recorderAct(() => window.api.recorder.reveal(roomId))}><FolderOpen size={12} aria-hidden/>在文件夹中显示</button></p>}
          <ul className="record-panel-facts" aria-label="开始前">
            {preview === 'reading' || !preview ? <li className="is-reading"><LoaderCircle size={13} className="spin" aria-hidden/><span>正在读取直播状态和剩余空间…</span></li> : <>
              <li className={liveStatus === 1 ? 'is-ok' : early ? 'is-early' : ''}><i className="record-panel-dot" aria-hidden/>{liveStatus === 1 ? <span>正在直播，可以开始</span> : !early ? <span>没有读到直播状态</span>
                : <span><b>{liveStatus === 2 ? '正在轮播，没有直播' : '还没有开播'}</b><small>{listed ? '自动录像已开启，开播时会录。要让下一场用这里选的画质和分段，点「开播后录像」' : '点「开播后录像」，开播时自动开始录这一场'}</small></span>}</li>
              {preview.freeBytes !== undefined && <li className={low ? 'is-warn' : ''}><HardDrive size={13} aria-hidden/>{low
                ? <span><b>保存位置只剩 {megabytes(preview.freeBytes)}</b><small>不足 1 GB 不录，请更改保存位置</small></span>
                : <span>保存位置剩余 <b>{megabytes(preview.freeBytes)}</b></span>}</li>}
            </>}
            {full && <li className="is-warn"><CircleAlert size={13} aria-hidden/><span>同时录像已满 {MAX_RECORDINGS} 个，停掉一个才能开始</span></li>}
          </ul>
          <div className="record-panel-options">
            <div className="record-panel-fields">
              <label>画质<select aria-label="这次录像的画质" value={qn} disabled={busy} onChange={event => setQn(Number(event.target.value))}>
                {RECORD_QUALITIES.map(quality => <option key={quality.qn} value={quality.qn}>{quality.name}</option>)}
              </select></label>
              <label>分段<select aria-label="这次录像的分段" value={splitMinutes} disabled={busy} onChange={event => setSplitMinutes(Number(event.target.value))}>
                {[...new Set([...RECORD_SPLIT_MINUTES, splitMinutes])].sort((a, b) => a - b).map(minutes => <option key={minutes} value={minutes}>{splitLabel(minutes)}</option>)}
              </select></label>
            </div>
            {kept && <p className="hint record-panel-kept"><RotateCcw size={11} aria-hidden/>画质和分段沿用了上一次选的。</p>}
            <p className="hint">只用于这一次，默认值在 设置 → 直播画面 → 录像。没有所选画质时取低一档。</p>
            <div className="record-panel-folder">
              <span>保存到</span><code title={recorder?.folder}><span dir="ltr">{recorder?.folder ?? '…'}</span></code>
              <button type="button" disabled={busy} aria-label="更改录像保存位置" title="所有录像共用这个位置" onClick={() => void run(() => window.api.recorder.chooseFolder())}>更改…</button>
            </div>
          </div>
          <div className="record-panel-actions">
            {state?.phase === 'error' && <button type="button" disabled={busy} onClick={() => void stop()}>关闭提示</button>}
            <button type="button" onClick={close}>取消</button>
            <button type="button" className="primary" disabled={busy || !recorder || full} title={early ? '现在没有直播：开播时自动开始录这一场，录完就结束' : undefined} onClick={() => void start()}>{early ? <Timer size={13} aria-hidden/> : <Video size={13} aria-hidden/>}{early ? '开播后录像' : '开始录像'}</button>
          </div>
        </div>
        {autoSwitch}
      </>}
    </div>
  </>
}
