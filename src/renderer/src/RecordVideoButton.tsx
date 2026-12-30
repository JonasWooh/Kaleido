import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AudioLines, CircleAlert, CircleCheck, FolderOpen, HardDrive, Info, LoaderCircle, RotateCcw, Save, Square, Timer, Video } from '@icons'
import { REPLAY_SECONDS, MAX_RECORDINGS, MIN_RECORD_FREE_BYTES, RECORD_QUALITIES, RECORD_SPLIT_MINUTES, clock, megabytes, recordQualityName, savedQuality, splitLabel, takesPlace, type RecordPreview, type RecordingSpace, type RecorderSnapshot, type ReplaySeconds } from '@shared/recorder'
import { toast } from './toasts'
import { spaceLine } from './recorderRoom'
import { recorderAct, retryOptions, useRecorderRoom, useReplayState, useRoomReplay } from './recorder'
import { usePlayback } from './usePlayback'
import { ConfirmActions } from './ConfirmActions'

// Each panel has its own invoker. Opening 回看 never reads the recording
// folder or mutates recording options. Only the open panel follows its anchor.
function useRoomPanel() {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const place = useCallback((): void => {
    const box = panel.current, anchor = trigger.current
    if (!box?.matches(':popover-open') || !anchor) return
    const rect = anchor.getBoundingClientRect(), width = box.offsetWidth, height = box.scrollHeight + box.offsetHeight - box.clientHeight
    const above = Math.max(0, rect.top - 14), below = Math.max(0, innerHeight - rect.bottom - 14), up = height > below && above > below, room = up ? above : below
    const previousHeight = box.clientHeight
    box.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, rect.right - width))}px`
    box.style.top = `${Math.max(8, up ? rect.top - 6 - Math.min(height, room) : Math.min(rect.bottom + 6, innerHeight - 8))}px`
    box.style.maxHeight = `${room}px`
    box.style.transformOrigin = up ? 'bottom right' : 'top right'
    box.dataset.positioned = ''
    // Keyboard focus can survive a zoom or a switch to a shorter screen while
    // the action it belongs to moves below the new viewport. Respect normal
    // scrolling and keep the question with its buttons whenever they fit.
    const focused = document.activeElement
    if (box.clientHeight < previousHeight && focused instanceof HTMLElement && box.contains(focused)) {
      const group = focused.closest('.record-replay')
      const target = group && group.clientHeight <= box.clientHeight ? group : focused
      const outer = box.getBoundingClientRect(), inner = target.getBoundingClientRect()
      if (inner.bottom > outer.bottom) box.scrollTop += inner.bottom - outer.bottom + 8
      else if (inner.top < outer.top) box.scrollTop -= outer.top - inner.top + 8
    }
  }, [])
  useLayoutEffect(() => {
    if (!open) return
    place()
    const observer = new ResizeObserver(place)
    for (const child of panel.current?.children ?? []) observer.observe(child)
    window.addEventListener('resize', place); window.addEventListener('scroll', place, { capture: true, passive: true })
    return () => { observer.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open, place])
  const close = (): void => { if (panel.current?.matches(':popover-open')) panel.current.hidePopover() }
  return { id, trigger, panel, open, setOpen, place, close }
}

interface ReplayProps {
  roomId: number
  liveStatus?: number
  showPicture?: () => void
}

export function ReplayButton(props: ReplayProps) {
  const { id, trigger, panel, open, setOpen, close } = useRoomPanel()
  const here = useRoomReplay(props.roomId)
  return <>
    <button type="button" ref={trigger} className="chip chip-toggle replay-toggle" aria-label="临时回看" title="临时回看与保存片段"
      aria-pressed={here} popoverTarget={id} aria-haspopup="dialog" aria-expanded={open} aria-controls={id}>
      <RotateCcw size={12} aria-hidden/>回看
    </button>
    <div id={id} ref={panel} popover="auto" role="dialog" aria-label="临时回看与保存片段" className="record-panel replay-panel"
      onToggle={event => { if (event.newState === 'closed') delete event.currentTarget.dataset.positioned; setOpen(event.newState === 'open') }}>
      {open && <TemporaryReplay {...props} close={close}/>}
    </div>
  </>
}

function TemporaryReplay({ roomId, liveStatus, showPicture, close }: ReplayProps & { close: () => void }) {
  const { ready, state } = useRecorderRoom(roomId)
  const picture = usePlayback().rooms.find(room => room.roomId === roomId)
  const [busy, setBusy] = useState(false)
  const run = async (action: Parameters<typeof recorderAct>[0]): Promise<boolean> => {
    setBusy(true)
    try { return await recorderAct(action) } finally { setBusy(false) }
  }
  const replay = useReplayState()
  const current = replay?.roomId === roomId ? replay : undefined
  // A retained clip stays accessible while the picture is stopped or
  // a recording is connecting. The recorder clears it on the first write.
  const recording = state && takesPlace(state)
  const offline = !picture?.playing && (liveStatus === 0 || liveStatus === 2)
  const reason = !ready ? '正在读取回看状态…'
    : recording ? state.phase === 'recording' ? '录像中可直接拖动进度条回看' : '录像连接中，录制后可直接回看'
    : offline ? '开播并播放画面后可开启回看'
    : !picture?.playing ? '请先播放本房间的直播画面' : undefined
  const hint = useId()
  const field = useRef<HTMLSelectElement>(null)
  const [change, setChange] = useState<{ seconds: ReplaySeconds; tape: string }>()
  const asking = change && replay && replay.tape === change.tape
  const apply = async (seconds: ReplaySeconds | 0): Promise<void> => {
    if (await run(() => window.api.recorder.replay(roomId, seconds, replay?.tape)) && seconds && !current)
      toast('缓存满 10 秒后可拖动回看', 'ok')
    setChange(undefined)
    field.current?.focus({ preventScroll: true })
  }
  const duration = current?.clipMs ?? 0
  const available = Math.min(duration, (current?.seconds ?? 0) * 1000)
  const saveLabel = available >= 60_000 ? '保存刚才一分钟' : available >= 1000 ? `保存刚才 ${Math.floor(available / 1000)} 秒` : '保存片段'
  const save = async (): Promise<void> => {
    if (!current || !duration || busy || current.saving) return
    await run(async () => {
      const clip = await window.api.recorder.saveClip(roomId, current.tape)
      close()
      toast(`已保存片段 · ${clock(clip.ms)} · ${megabytes(clip.bytes)}`, 'ok', {
        duration: 8000, action: { label: '在文件夹中显示', run: () => void recorderAct(() => window.api.recorder.reveal(roomId, clip.id)) },
      })
    })
  }
  const other = replay?.name || `直播间 ${replay?.roomId}`
  return <div className="record-replay">
    <label className="record-replay-choice">
      临时回看
      <select aria-label="临时回看" ref={field} aria-describedby={hint} disabled={busy || (!current && !!reason)}
        value={asking ? change.seconds : current?.message ? 'ended' : current?.seconds ?? 0}
        onChange={event => {
          const seconds = Number(event.target.value) as ReplaySeconds | 0
          if (seconds && replay && (!current || current.message)) setChange({ seconds, tape: replay.tape })
          else void apply(seconds)
        }}>
        {current?.message && <option value="ended" disabled>已停止</option>}
        <option value={0}>{current ? '关闭并清除' : '关闭'}</option>
        {REPLAY_SECONDS.map(n => <option key={n} value={n} disabled={!!reason && (!!current?.message || !!recording)}>{n < 60 ? `最近 ${n} 秒` : `最近 ${n / 60} 分钟`}</option>)}
      </select>
    </label>
    <p id={hint} className="hint">
      {asking ? current ? '重新开启会清除之前的缓存。' : <>将清除「<bdi title={`${other}（房间 ${replay.roomId}）`}>{other}</bdi>」的临时回看。</> :
        current ? current.message ?? (current.ms >= 10_000 ? '拖动进度条回看，关房或开始录像后清除缓存' : '正在缓存，满 10 秒可回看')
          : reason ?? '选择保留时长，满 10 秒可拖动回看。关房后清除缓存'}
    </p>
    {!current && !offline && ready && !picture?.playing && showPicture && <button type="button" className="replay-show" onClick={showPicture}>显示直播画面</button>}
    {asking ? <ConfirmActions label="清除旧缓存并开启临时回看" action={current ? '重新开启' : '换到这里'}
      onCancel={() => { setChange(undefined); field.current?.focus({ preventScroll: true }) }} onConfirm={() => void apply(change.seconds)}/>
      : <div className="record-replay-save">
        {current ? <span className="record-panel-meter">{clock(current.ms)} · {megabytes(current.bytes)}</span>
          : <span className="hint">{recording ? '从「工具」查看本地录像' : '开启后可保存最近一分钟'}</span>}
        <button type="button" disabled={!duration} aria-disabled={!duration || busy || current?.saving} aria-busy={current?.saving}
          title={duration ? `从关键帧开始，约 ${clock(duration)}` : '正在等待画面'} onClick={() => void save()}>
          {current?.saving ? <><LoaderCircle size={14} aria-hidden className="spin"/>正在保存</>
            : <><Save size={14} aria-hidden/>{saveLabel}</>}
        </button>
      </div>}
  </div>
}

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
  // This room's part only: a push about another room's growing file does not draw this button again.
  const { ready, state, space, listed, last, full, crowded, qn: settingsQn, splitMinutes: settingsSplit, folder, held } = useRecorderRoom(roomId)
  const { id, trigger, panel, open, setOpen, place, close } = useRoomPanel()
  const [busy, setBusy] = useState(false)
  const [qn, setQn] = useState<number>(RECORD_QUALITIES[0].qn), [splitMinutes, setSplitMinutes] = useState(0)
  // The panel opened with what a failed recording was asked to use (see `retryOptions`), and says so.
  const [kept, setKept] = useState(false)
  // Pressing the chip while the panel is open light-dismisses it before `click` fires.
  const openAtPress = useRef(false)
  // `engaged`: the panel shows what is going on rather than the form. `active`: a stream is being saved or connected to.
  const engaged = !!state && state.phase !== 'error', waiting = state?.phase === 'waiting', active = !!state && takesPlace(state)
  // Read each time the form opens, and again when the save location changes: the answer of a minute ago is not shown.
  const [preview, setPreview] = useState<RecordPreview | 'reading' | undefined>(undefined)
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
  // Why the list leaves this broadcast alone, as the main process keeps it: also after the panel was closed and opened.
  // `next`: put on the list here while live and not recorded, so this broadcast is the button's (the main process
  // decides that by its own read; when that read is refused the list takes this broadcast, and the line says so).
  useLayoutEffect(() => { if (open) place() }, [open, engaged, state?.phase, preview, listed, crowded, held, place])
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
    if (ours?.phase === 'recording' && !ours.auto) toast(`已开始录像，画质${savedQuality(ours, settingsQn)}，保存至 ${ours.file ? folderOf(ours.file) : folder ?? '录像文件夹'}`, 'ok', { duration: 5000 })
    else if (ours?.phase === 'waiting') toast(`已预约开播后录制本场（${recordQualityName(ours.qn ?? settingsQn)} · ${splitLabel(ours.splitMinutes ?? settingsSplit)}）`, 'ok', { duration: 6000 })
  }, [announcing, state?.phase, state?.startedAt, state?.auto, folder])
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
  const setAuto = async (on: boolean): Promise<void> => { await run(() => window.api.recorder.auto(roomId, on, true)) }
  const title = !state ? (listed ? '录像（已开启自动录像），点击管理' : '录像设置与开始') : state.phase === 'error' ? `录像已停止：${state.message ?? ''}`
    : state.phase === 'waiting' ? '等待开播录像，点击查看或取消'
    : state.phase === 'recording' ? `录像中 ${clock(state.ms)} · ${megabytes(state.bytes)}，点击管理` : state.phase === 'reconnecting' ? '录像断流重连中，点击管理' : `正在连接直播流${state.message ? `（${state.message}）` : ''}，点击管理`
  const status = !state ? '' : state.phase === 'waiting' ? '等待开播' : state.phase === 'recording' ? `正在录像 ${clock(state.ms)} · ${megabytes(state.bytes)}` : state.phase === 'reconnecting' ? `直播流中断，正在重新连接${state.message ? `（${state.message}）` : ''}` : state.message ? `直播流连接失败，重试中（${state.message}）` : '正在连接直播流…'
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
    <label className="record-panel-check menu-switch"><span>开播自动录像</span>
      <input type="checkbox" role="switch" aria-describedby={autoHint} checked={listed} disabled={busy || !ready} onChange={event => void setAuto(event.target.checked)}/></label>
    <p className="hint" id={autoHint}>{!listed ? '应用运行期间，开播自动录制、下播自动结束。'
      : held === 'next' && !engaged ?'从下一场生效；录制本场请点「开始录像」。'
      : active ? '已开启，现在关闭不影响正在录制的这一场。'
      : held === 'stopped' && !engaged ? '本场已停止，下一场自动录制。'
      : '按默认画质和分段自动录制，下播自动结束。'}</p>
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
        if (!panel.current?.matches(':popover-open')) { setQn(again?.qn ?? settingsQn); setSplitMinutes(again?.splitMinutes ?? settingsSplit); setKept(!!again) }
        panel.current?.togglePopover()
      }}>
      {active ? <span className="video-record-dot" aria-hidden/> : waiting ? <Timer size={12} aria-hidden/> : state?.phase === 'error' ? <CircleAlert size={12} aria-hidden/> : <Video size={12} aria-hidden/>}
      {state?.phase === 'recording' ? <span className="video-record-time">{clock(state.ms)}</span> : state?.phase === 'waiting' ? '等开播' : state?.phase === 'connecting' ? '连接中' : state?.phase === 'reconnecting' ? '重连中' : state?.phase === 'error' ? '录像出错' : '录像'}
    </button>
    <div id={id} ref={panel} popover="auto" role="dialog" aria-label={active ? '正在录像' : waiting ? '等待开播后录像' : '录像'} className="record-panel"
      onToggle={event => { if (event.newState === 'closed') delete event.currentTarget.dataset.positioned; setOpen(event.newState === 'open') }}>
      {waiting && state ? <>
        <div className="record-panel-body">
          {head('waiting', <Timer size={16}/>, <strong className="record-panel-status" role="status">{status}</strong>,
            crowded ? `已开播，同时录像已满 ${MAX_RECORDINGS} 个，空闲后自动开始。` : '开播后自动录制本场，重启应用后仍会继续等待。')}
          <dl className="record-panel-details">
            <div><dt>画质</dt><dd>{recordQualityName(state.qn ?? settingsQn)}</dd></div>
            <div><dt>分段</dt><dd>{splitLabel(state.splitMinutes ?? settingsSplit)}</dd></div>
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
            <div><dt>分段</dt><dd>{splitLabel(state.splitMinutes ?? settingsSplit)}</dd></div>
            {state.phase === 'recording' && <SpaceLine space={space}/>}
            {state.file && <div><dt>文件</dt><dd className="is-file" title={state.file}>{fileName(state.file)}{state.files > 1 ? `（第 ${state.files} 个）` : ''}</dd></div>}
            {state.auto && <div><dt>来源</dt><dd>开播自动录像</dd></div>}
          </dl>
          {state.soundOnly && state.phase === 'recording' && <p className="record-panel-note is-warn record-sound-only" role="status"><AudioLines size={14} aria-hidden/><span>当前画质仅有声音，建议切换画质后重录。</span></p>}
          {swapped && <p className="hint record-panel-note" role="status"><Info size={14} aria-hidden/><span>已按默认设置自动开始录制本场。</span></p>}
          <div className="record-panel-actions">
            {state.file && <button type="button" onClick={() => void recorderAct(() => window.api.recorder.reveal(roomId))}><FolderOpen size={14} aria-hidden/>在文件夹中显示</button>}
            <button type="button" className="is-danger" disabled={busy || swapped} onClick={() => void stop()}><Square size={12} aria-hidden/>{state.phase === 'connecting' ? '取消录像' : '停止录像'}</button>
          </div>
        </div>
        {autoSwitch}
      </> : <>
        <div className="record-panel-body">
          {head('idle', <Video size={16}/>, <strong>录制直播</strong>, '录制时可拖画面进度条回看。')}
          {state?.phase === 'error' && <p className="record-panel-error" role="alert"><CircleAlert size={14} aria-hidden/><span>上一次录像已停止：{state.message ?? '出错'}</span></p>}
          {state?.phase !== 'error' && last && <p className="record-panel-last"><CircleCheck size={14} aria-hidden/><span><b>上一次录像已保存</b><small>{clock(last.ms)} · {megabytes(last.bytes)}{last.files > 1 ? `，${last.files} 个文件` : ''}</small></span>
            <button type="button" onClick={() => void recorderAct(() => window.api.recorder.reveal(roomId))}><FolderOpen size={12} aria-hidden/>在文件夹中显示</button></p>}
          <ul className="record-panel-facts" aria-label="开始前">
            {preview === 'reading' || !preview ? <li className="is-reading"><LoaderCircle size={14} className="spin" aria-hidden/><span>正在读取直播状态和剩余空间…</span></li> : <>
              <li className={liveStatus === 1 ? 'is-ok' : early ? 'is-early' : ''}><i className="record-panel-dot" aria-hidden/>{liveStatus === 1 ? <span>正在直播，可开始</span> : !early ? <span>没有读到直播状态</span>
                : <span><b>{liveStatus === 2 ? '正在轮播，没有直播' : '未开播'}</b><small>{listed ? '已开启自动录像；如需单独指定下一场参数，请点「开播后录像」。' : '点「开播后录像」预约录制下一场'}</small></span>}</li>
              {preview.freeBytes !== undefined && <li className={low ? 'is-warn' : ''}><HardDrive size={14} aria-hidden/>{low
                ? <span><b>保存位置只剩 {megabytes(preview.freeBytes)}</b><small>{liveStatus === 1 ? '剩余空间不足 1 GB，无法录像，请更换位置' : '不足 1 GB，开播时仍不足则不录'}</small></span>
                : <span>保存位置剩余 <b>{megabytes(preview.freeBytes)}</b></span>}</li>}
            </>}
            {full && <li className="is-warn"><CircleAlert size={14} aria-hidden/><span>{early ? `同时录像已满 ${MAX_RECORDINGS} 个，开播后等空位` : `同时录像已满 ${MAX_RECORDINGS} 个，请先停掉一个`}</span></li>}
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
            {kept && <p className="hint record-panel-kept"><RotateCcw size={12} aria-hidden/>已沿用上次选择的画质和分段。</p>}
            <p className="hint">仅本次生效。默认值见「设置 → 直播画面 → 录像」</p>
            <div className="record-panel-folder">
              <span>保存到</span><code title={folder}><span dir="ltr">{folder ?? '…'}</span></code>
              <button type="button" disabled={busy} aria-label="更改录像保存位置" title="所有录像共用该位置" onClick={() => void run(() => window.api.recorder.chooseFolder())}>更改…</button>
            </div>
          </div>
          <div className="record-panel-actions">
            {state?.phase === 'error' && <button type="button" disabled={busy} onClick={() => void stop()}>关闭提示</button>}
            <button type="button" onClick={close}>取消</button>
            {/* With no broadcast now a full disk or every place taken does not stop the wait: the start of the broadcast decides. */}
            <button type="button" className="primary" disabled={busy || !ready || (full && !early) || (low && liveStatus === 1)} title={early ? '预约在开播时自动录制本场' : undefined} onClick={() => void start()}>{early ? <Timer size={14} aria-hidden/> : <Video size={14} aria-hidden/>}{early ? '开播后录像' : '开始录像'}</button>
          </div>
        </div>
        {autoSwitch}
      </>}
    </div>
  </>
}

function SpaceLine({ space }: { space?: RecordingSpace }) {
  const { time, tone, detail } = spaceLine(space)
  return <div><dt>可录</dt>
    <dd className={`recorder-space${tone}`} title={detail && `${detail}，已预留 1 GB`}>
      {time}{space && space.rooms.length > 1 && ` · 同盘 ${space.rooms.length} 路`}
    </dd>
  </div>
}
