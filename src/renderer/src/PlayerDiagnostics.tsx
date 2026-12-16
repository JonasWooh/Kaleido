import { streamCodecName, streamLabel, type PlayerUiState, type StreamCodecPreference, type StreamDiagnosticEvent, type StreamDiagnostics } from '@shared/player'
import { Activity, ChevronDown, Copy, LoaderCircle, RotateCw } from '@icons'
import { memo, useEffect, useMemo, useState } from 'react'
import { onPageVisibility, pageHidden } from './playerMode'
import { playerRoom } from './playerRegistry'
import { errorMessage, toast } from './toasts'

const phaseNames: Record<PlayerUiState['phase'], string> = {
  loading: '连接中', playing: '播放中', paused: '已暂停', offline: '未开播', error: '播放错误', yielded: '已让出画面', popped: '小窗播放',
}
const eventNames: Record<StreamDiagnosticEvent['kind'], string> = {
  selecting: '开始选流', 'empty-live': '直播流列表为空', unavailable: '选流失败', connected: '线路已就绪', failed: '线路失败', 'first-frame': '首帧到达', 'media-error': '媒体播放失败', 'no-picture': '当前流无画面，已自动切换格式',
  'from-recording': '从录像连接起播', 'own-connection': '已换到自己的连接', 'stay-on-recording': '继续用录像连接',
}
interface Counts { total: number; dropped: number }

export function PlayerDiagnostics({ roomId, state, menuOpen }: { roomId: number; state?: PlayerUiState; menuOpen: boolean }) {
  // The popout is drawn by this page in a different document. Its menu can be visible while the main window is minimized.
  const [expandedIn, setExpandedIn] = useState<Document>()
  const doc = menuOpen ? expandedIn : undefined
  return <details className="player-diagnostics" onToggle={event => setExpandedIn(event.currentTarget.open ? event.currentTarget.ownerDocument : undefined)}>
    <summary><Activity size={16} aria-hidden/><span>播放诊断</span><ChevronDown size={14} aria-hidden/></summary>
    <DiagnosticContent roomId={roomId} doc={doc} state={doc ? state : undefined}/>
  </details>
}

// Keep pending actions and notices across menu closes, without rendering on buffer updates while the panel is hidden.
const DiagnosticContent = memo(function DiagnosticContent({ roomId, state, doc }: { roomId: number; state?: PlayerUiState; doc?: Document }) {
  const [diagnostic, setDiagnostic] = useState<StreamDiagnostics>()
  const [frames, setFrames] = useState<Counts>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState<{ source: string; type: 'line' | 'codec'; codec?: StreamCodecPreference }>()

  useEffect(() => {
    if (!doc) return
    const hidden = doc === document ? pageHidden : () => doc.hidden
    let alive = true
    let sampling = false
    let timer: ReturnType<typeof setInterval> | undefined
    let previousVideo: HTMLVideoElement | null | undefined
    let previous: Counts | undefined
    let previousSource: string | undefined
    let previousDiagnostic: StreamDiagnostics | undefined
    let generation = 0
    const sample = async (): Promise<void> => {
      if (sampling || hidden()) return
      sampling = true
      const current = generation
      try {
        const next = await window.api.player.diagnostics(roomId, previousDiagnostic?.revision)
        if (!alive || current !== generation) return
        if (next !== null) { previousDiagnostic = next; setDiagnostic(next) }
        const video = playerRoom(roomId)?.container.querySelector('video')
        const quality = video?.getVideoPlaybackQuality()
        const counts = quality && { total: quality.totalVideoFrames, dropped: quality.droppedVideoFrames }
        const source = previousDiagnostic?.source
        const delta = counts && previous && previousVideo === video && previousSource === source && counts.total >= previous.total && counts.dropped >= previous.dropped
          ? { total: counts.total - previous.total, dropped: counts.dropped - previous.dropped } : undefined
        setFrames(old => old?.total === delta?.total && old?.dropped === delta?.dropped ? old : delta)
        previousVideo = video
        previous = counts
        previousSource = source
      } catch {
        if (alive && current === generation) { previousDiagnostic = undefined; setDiagnostic(undefined) }
      }
      finally { sampling = false }
    }
    const visibility = (): void => {
      if (hidden()) {
        clearInterval(timer)
        timer = undefined
        generation++
        previous = undefined
      } else if (timer === undefined) {
        void sample()
        timer = setInterval(() => void sample(), 1000)
      }
    }
    const off = doc === document ? onPageVisibility(visibility) : () => doc.removeEventListener('visibilitychange', visibility)
    if (doc !== document) doc.addEventListener('visibilitychange', visibility)
    visibility()
    return () => { alive = false; clearInterval(timer); off() }
  }, [doc, roomId])

  useEffect(() => {
    if (!pending || !doc) return
    if (state?.phase === 'error' || state?.phase === 'paused' || state?.phase === 'offline') {
      setNotice('切换未完成')
      setPending(undefined)
      return
    }
    if (!diagnostic?.firstFrame || diagnostic.source === pending.source) return
    if (pending.type === 'line') {
      setNotice(diagnostic.lineChanged === true ? '已切换线路' : diagnostic.lineChanged === false ? '已重新连接，仍使用原线路' : '已重新连接')
    } else setNotice(diagnostic.codec === pending.codec ? '已切换编码策略' : '已回退到自动选择')
    setPending(undefined)
  }, [pending, diagnostic, state?.phase, doc])

  const history = useMemo(() => diagnostic?.events.slice(-6).reverse().map(event =>
    [new Date(event.at).toLocaleTimeString('zh-CN', { hour12: false }), eventNames[event.kind], event.kind] as const) ?? [], [diagnostic])
  if (!doc) return null
  const isAvailable = state?.phase === 'playing' && !state.audioOnly && !state.round && !!diagnostic?.firstFrame && !pending
  const change = async (type: 'line' | 'codec', codec?: StreamCodecPreference): Promise<void> => {
    if (!diagnostic || !isAvailable) return
    setError('')
    setNotice('')
    setPending({ source: diagnostic.source, type, codec })
    try {
      if (type === 'line') await window.api.player.command({ action: 'switch-line', roomId, source: diagnostic.source })
      else if (codec) await window.api.player.command({ action: 'codec', roomId, source: diagnostic.source, value: codec })
    } catch (reason) { setPending(undefined); setError(errorMessage(reason)) }
  }
  const quality = (qn?: number): string => qn === undefined ? '—' : state?.qualities.find(item => item.qn === qn)?.name ?? String(qn)
  // Label, value and what the value's two halves are. The copied summary keeps the note in the label.
  const values: [label: string, value: string, note?: string][] = [
    ['状态', state ? phaseNames[state.phase] : '—'],
    ['清晰度', `${quality(state?.requestedQuality)}／${quality(state?.current)}`, '请求／实际'],
    ['格式', state?.stream ? streamLabel(state.stream) : '—'],
    ['分辨率', state?.videoSize ? `${state.videoSize.width} × ${state.videoSize.height}` : '—'],
    ['缓冲时长', state?.buffer ? `${state.buffer.ahead.toFixed(2)} 秒` : '—'],
    ['最近一次采样', frames ? `${frames.dropped}／${frames.total}` : '—', '丢帧／总帧'],
    [state?.stream?.format === 'hls' ? '播放列表线路' : '线路', diagnostic?.host ?? '—'],
  ]
  if (state?.stream?.format === 'hls' && diagnostic?.segmentHost) values.push(['最近分段线路', diagnostic.segmentHost])
  const copy = async (): Promise<void> => {
    try {
      const info = await window.api.appWindow.info()
      await window.api.clipboard.copy([`Kaleido ${info.version} · 房间 ${roomId}`,
        ...values.map(([k, v, note]) => `${k}${note ? `（${note}）` : ''}  ${v}`), ...history.map(([time, name]) => `${time} ${name}`)].join('\n'))
      toast('已复制播放诊断')
    } catch (reason) { toast(errorMessage(reason)) }
  }
  const [, phaseName] = values[0], [, format] = values[2]
  const hasCodecs = !!diagnostic && (diagnostic.codecs.length > 1 || diagnostic.codec !== 'auto')

  return <div className="player-diagnostics-content">
      <div className="player-diagnostics-status" data-phase={state?.phase}><i aria-hidden/><strong>{phaseName}</strong>{format !== '—' && <span>{format}</span>}</div>
      <dl>{values.filter(([k]) => k !== '状态' && k !== '格式').map(([k, v, note]) =>
        <div key={k}><dt>{k}{note && <small>{note}</small>}</dt><dd>{v}</dd></div>)}</dl>
      {!!history.length && <ol aria-label="最近的线路事件">{history.map(([time, name, kind], index) =>
        <li key={index} data-kind={kind}><time>{time}</time>{name}</li>)}</ol>}
      {(diagnostic?.canSwitchLine || hasCodecs) && <div className="player-diagnostics-actions">
        {diagnostic?.canSwitchLine && <button type="button" disabled={!isAvailable} onClick={() => void change('line')}><RotateCw size={14} aria-hidden/>换一条线路</button>}
        {diagnostic && hasCodecs && <label>编码<select aria-label="播放编码" disabled={!isAvailable} value={diagnostic.codec}
          onChange={event => void change('codec', event.target.value as StreamCodecPreference)}>
          {(['auto', ...diagnostic.codecs] as const).map(codec => <option key={codec} value={codec}>{streamCodecName(codec)}</option>)}
        </select></label>}
      </div>}
      {(pending || error || notice) && <p role={error ? 'alert' : 'status'} data-tone={error ? 'error' : undefined}>
        {pending && !error && <LoaderCircle size={12} className="spin" aria-hidden/>}{error || (pending ? '正在切换…' : notice)}</p>}
      <button type="button" className="player-diagnostics-copy" onClick={() => void copy()}><Copy size={14} aria-hidden/>复制播放诊断</button>
    </div>
})
