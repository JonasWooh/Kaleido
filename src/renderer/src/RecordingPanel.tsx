import { ChevronLeft, ChevronRight, FolderOpen, LoaderCircle, Play, RefreshCw, Search } from '@icons'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { clock, megabytes } from '@shared/recorder'
import { dayRange, RECORDING_PARTS_PAGE, type RecordingDetails, type RecordingFile, type RecordingItem, type RecordingPage, type RecordingQuery } from '@shared/recordingLibrary'
import { FloatingPanel } from './FloatingPanel'
import { RecordingPlayer, retireRecording, type LocalVolume } from './RecordingPlayer'
import { useRecordingRevision } from './recorder'
import { usePlayback } from './usePlayback'
import { useSwapIn } from './useSwapIn'
import { errorMessage, toast } from './toasts'

const kind = { auto: '自动录像', manual: '手动录像', clip: '片段', legacy: '旧录像' }
const state = { ready: '', missing: '找不到文件', changed: '文件已更改', writing: '写入中' }
const date = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
const name = (item: RecordingItem) => item.name || '直播间'
const size = (bytes: number) => bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : megabytes(bytes)
function description(item: RecordingItem): string {
  return [kind[item.kind], `${item.files} 段`, item.ms > 0 && clock(item.ms), item.bytes > 0 && size(item.bytes)].filter(Boolean).join(' · ')
}
function Status({ item }: { item: RecordingItem }) {
  if (item.phase === 'interrupted') return <span className="recording-warning">录制中断</span>
  if (item.gaps) return <span className="recording-warning">中断 {item.gaps} 次</span>
  return item.phase === 'recording' ? <span className="recording-active">录像中</span> : null
}

function Pager({ page, more, go }: { page: number; more: boolean; go: (next: number) => void }) {
  return page || more ? <div className="recording-pages">
    <button type="button" className="icon-btn" aria-label="上一页" disabled={!page} onClick={() => go(page - 1)}><ChevronLeft size={16}/></button>
    <span role="status">第 {page + 1} 页</span>
    <button type="button" className="icon-btn" aria-label="下一页" disabled={!more} onClick={() => go(page + 1)}><ChevronRight size={16}/></button>
  </div> : null
}

function RecordingParts({ show, back }: { show: RecordingItem; back: () => void }) {
  const [page, setPage] = useState(0)
  const [details, setDetails] = useState<RecordingDetails>()
  // A continuous sequence is one sound source, including a page turn.
  // Picking a part by hand starts a new source, even on the same file.
  const [sequence, setSequence] = useState<{ id: string; file?: RecordingFile }>()
  const playing = sequence?.file, source = sequence?.id
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const revision = useRecordingRevision(), playback = usePlayback()
  const content = useRef<HTMLDivElement>(null), backButton = useRef<HTMLButtonElement>(null)
  const screen = useRef<HTMLDivElement>(null), focusVideo = useRef(false)
  const level = useRef<LocalVolume | undefined>(undefined)
  const item = details?.item ?? show
  useLayoutEffect(() => { backButton.current?.focus({ preventScroll: true }) }, [])
  useLayoutEffect(() => {
    if (source) return () => retireRecording(source)
  }, [source])
  useEffect(() => {
    let current = true
    window.api.recorder.recordingFiles(show.id, page * RECORDING_PARTS_PAGE).then(next => {
      if (!current) return
      setError('')
      setDetails(next)
      const first = next.files[0]
      setSequence(old => !old || old.file ? old
        : first?.state === 'ready' && !first.gap ? { ...old, file: first } : undefined)
    }, err => {
      if (current) {
        setSequence(old => old?.file ? old : undefined)
        setError(errorMessage(err))
      }
    })
    return () => { current = false }
  }, [show.id, page, revision, reload])
  function go(next: number, autoplay = false) {
    setDetails(undefined)
    setSequence(autoplay && source ? { id: source } : undefined)
    setPage(next)
  }
  function play(file: RecordingFile, keyboard: boolean) {
    focusVideo.current = keyboard
    level.current ??= { volume: 0.6, muted: playback.rooms.some(room => room.listening) }
    if (playback.canRestoreSound) level.current.muted = true
    setSequence({ id: crypto.randomUUID(), file })
  }
  function advance(): boolean {
    if (!playing || !details || !source) return false
    const next = details.files.find(file => file.number === playing.number + 1)
    focusVideo.current = screen.current?.contains(document.activeElement) === true
    if (next?.state === 'ready' && !next.gap) setSequence({ id: source, file: next })
    else if (!next && details.more) go(page + 1, true)
    else return false
    return true
  }
  useLayoutEffect(() => {
    const list = content.current
    if (!playing) { if (list) list.scrollTop = 0; return }
    // First follow the selected part within its list. At large zoom the
    // body also scrolls and the picture may need the whole visible height.
    list?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    const player = screen.current
    if (!player?.parentElement) return
    const reveal = () => player.scrollIntoView({ block: 'start', behavior: 'instant' })
    reveal()
    if (focusVideo.current) player.querySelector('video')?.focus({ preventScroll: true })
    // Zoom, a resize or dragging the panel can change the space left below
    // the heading. Keep the picture in view without tracking manual scroll.
    const observer = new ResizeObserver(reveal)
    observer.observe(player.parentElement)
    return () => observer.disconnect()
  }, [playing, source, page])
  useSwapIn(content, page, 0)

  return <>
    <div className="recording-heading">
      <button ref={backButton} type="button" className="icon-btn" aria-label="返回录像列表" title="返回录像列表" onClick={back}><ChevronLeft size={16}/></button>
      <div className="recording-summary">
        <div className="recording-by"><strong title={name(item)}>{name(item)}</strong><small>{item.roomId}</small><Status item={item}/></div>
        {item.title && <span className="recording-title" title={item.title}>{item.title}</span>}
        <small>{date.format(item.startedAt)} · {description(item)}</small>
      </div>
      <button type="button" className="icon-btn" aria-label="刷新分段" title="刷新分段" onClick={() => setReload(n => n + 1)}><RefreshCw size={14}/></button>
    </div>
    {item.error && <div role="status" className="recording-warning recording-note">{item.error}</div>}
    {error && <div role="alert" className="error recording-note">{error}</div>}
    {playing && source && <div className="recording-player" ref={screen}>
      <RecordingPlayer key={playing.id + source} source={source} file={playing} level={level.current!} title={`${name(item)} · 第 ${playing.number} 段`} advance={advance}/>
    </div>}
    <div className="recording-list" ref={content}>
      {!details && !error && <p className="hint" role="status">正在检查分段文件…</p>}
      {details?.files.map(file => {
        const enabled = file.state === 'ready'
        const label = `第 ${file.number} 段`, here = playing?.id === file.id
        return <div key={file.id} className="recording-part" aria-current={here || undefined}>
          <button type="button" className="recording-play" disabled={!enabled} aria-label={enabled ? `${here ? '重新播放' : '播放'}${label}` : label}
            title={here ? '重新播放' : file.filename} onClick={event => play(file, !event.detail)}>
            {here ? <RefreshCw size={14} aria-hidden/> : <Play size={14} aria-hidden/>}
            <span><span className="recording-file"><b>{label}</b>
              {file.gap && <span className="recording-warning">中断后继续</span>}
              {!enabled && <span className="recording-warning">{state[file.state]}</span>}
              <small>{[time.format(file.startedAt), file.format.toUpperCase(), file.ms > 0 && clock(file.ms), file.bytes > 0 && size(file.bytes)].filter(Boolean).join(' · ')}</small>
            </span><small className="recording-filename">{file.filename}</small></span>
          </button>
          <button type="button" className="icon-btn" disabled={!enabled} aria-label={`在文件夹中显示${label}`} title={`在文件夹中显示 · ${file.folder}`}
            onClick={() => void window.api.recorder.recordingReveal(file.id).catch(err => { toast(errorMessage(err)); setReload(n => n + 1) })}><FolderOpen size={16}/></button>
        </div>
      })}
    </div>
    <Pager page={page} more={!!details?.more} go={go}/>
  </>
}

export default function RecordingPanel({ onClose }: { onClose: () => void }) {
  const titleId = useId(), revision = useRecordingRevision()
  const [text, setText] = useState(''), [day, setDay] = useState('')
  const [show, setShow] = useState<RecordingItem>()
  const [page, setPage] = useState<RecordingPage>()
  const [cursors, setCursors] = useState<NonNullable<RecordingQuery['before']>[]>([])
  const [error, setError] = useState(''), [feedback, setFeedback] = useState('')
  const [reload, setReload] = useState(0), [scanning, setScanning] = useState(false)
  const [composing, setComposing] = useState(false)
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), opener = useRef<HTMLButtonElement | null>(null)
  const before = cursors.at(-1)
  const changed = useRef(false)
  const [resultsKey, setResultsKey] = useState('')
  const filter = () => { setCursors([]); changed.current = true }
  const reset = () => { filter(); setText(''); setDay(''); input.current?.focus() }

  useEffect(() => {
    if (composing || show) return
    let current = true
    const fetch = () => {
      changed.current = false
      window.api.recorder.recordings({ text, day: dayRange(day), before }).then(result => {
        if (!current) return
        setPage(result)
        setError('')
        setResultsKey(JSON.stringify([text, day, before]))
      }, err => { if (current) { setError(errorMessage(err)); setPage(undefined) } })
    }
    const timer = setTimeout(fetch, changed.current && text ? 180 : 0)
    return () => { current = false; clearTimeout(timer) }
  }, [text, day, before, composing, reload, revision, show])
  useLayoutEffect(() => {
    if (show) return
    const frame = requestAnimationFrame(() => (opener.current?.isConnected ? opener.current : input.current)?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [show])
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = 0 }, [resultsKey])
  useSwapIn(list, resultsKey, 0)

  async function scan() {
    setScanning(true)
    setFeedback('')
    try {
      const { added, failed } = await window.api.recorder.findRecordings()
      setFeedback((added ? `已添加 ${added} 个文件` : '没有找到更多录像') + (failed ? `，${failed} 个文件无法读取` : ''))
      if (added) { setCursors([]); setReload(n => n + 1) }
    } catch (err) { setFeedback(errorMessage(err)) }
    finally { setScanning(false) }
  }
  const filtered = !!(text || day)
  // Leave room for the title bar, video controls and the TS playback hint
  // even after dragging the panel down or increasing the window zoom.
  return <FloatingPanel className="recording-panel" minVisible={208} title="本地录像" titleId={titleId} storageKey="recordings.position" onClose={onClose}>
    <div className="recording-browser" hidden={!!show}>
      <div className="history-search recording-search">
        <label><Search size={14} aria-hidden/><input type="search" ref={input} aria-label="搜索录像" maxLength={200} value={text}
          placeholder="主播、房间号或标题" onChange={e => { filter(); setText(e.target.value) }}
          onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}/></label>
        <input type="date" min="1970-01-01" aria-label="录像开始日期" title="录像开始日期" value={day} onChange={e => { filter(); setDay(e.target.value) }}/>
        {filtered && <button type="button" className="text-btn" onClick={reset}>清空筛选</button>}
        <button type="button" className="icon-btn" title="刷新录像列表" aria-label="刷新录像列表" onClick={() => { setFeedback(''); setCursors([]); setReload(n => n + 1) }}><RefreshCw size={14}/></button>
      </div>
      {(error || page?.issue) && <div className="error recording-note" role="alert">{error || page?.issue}</div>}
      <div className="recording-list" ref={list}>
        {!error && !page?.items.length && <p role="status" className="hint">{!page ? '正在读取录像…' : filtered ? '没有符合条件的录像' : '录像和保存的片段会出现在这里'}</p>}
        {page?.items.map(item => <button type="button" key={item.id} className="recording-row"
          onClick={e => { opener.current = e.currentTarget; setShow(item) }}>
          <span className="recording-summary">
            <span className="recording-by"><strong title={name(item)}>{name(item)}</strong><small>{item.roomId}</small><Status item={item}/>
              <time>{date.format(item.startedAt)}</time></span>
            {item.title && <span className="recording-title" title={item.title}>{item.title}</span>}
            <small>{description(item)}</small>
          </span>
          <ChevronRight size={14} aria-hidden/>
        </button>)}
      </div>
      <div className="recording-footer">
        <Pager page={cursors.length} more={!!page?.more} go={next => {
          const last = page?.items.at(-1)
          if (last && next > cursors.length) setCursors([...cursors, { at: last.startedAt, id: last.id }])
          else setCursors(cursors.slice(0, next))
        }}/>
        <button type="button" className="text-btn" disabled={scanning} title="在当前录像文件夹中查找" onClick={() => void scan()}>
          {scanning && <LoaderCircle size={14} className="spin"/>}{scanning ? '正在查找…' : '查找旧录像'}
        </button>
        {feedback && <span className="hint" role="status">{feedback}</span>}
      </div>
    </div>
    {show && <RecordingParts show={show} back={() => setShow(undefined)}/>}
  </FloatingPanel>
}
