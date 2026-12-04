import { Video } from '@icons'
import { clock, megabytes } from '@shared/recorder'
import { toast } from './toasts'
import { recorderAct, useRecorder } from './recorder'

/**
 * 录像 for one room, in its header: starts saving the room's stream to a file, and stops it. While it runs the chip
 * shows a red dot and how much picture has been saved. Where the files go and which rooms record by themselves is in
 * 设置 → 直播画面.
 */
export function RecordVideoButton({ roomId }: { roomId: number }) {
  const recorder = useRecorder()
  const state = recorder?.recordings.find(item => item.roomId === roomId)
  const active = !!state && state.phase !== 'error'
  const start = async (): Promise<void> => {
    if (!await recorderAct(() => window.api.recorder.start(roomId))) return
    const listed = recorder?.settings.autoRooms.includes(roomId)
    toast(`开始录像，保存到 ${recorder?.folder ?? '录像文件夹'}`, 'ok', { duration: 6000,
      ...(listed ? {} : { action: { label: '以后开播自动录', run: () => void recorderAct(() => window.api.recorder.auto(roomId, true)).then(ok => { if (ok) toast('已加入自动录像：开播时自动开始，下播自动结束', 'ok', { duration: 3200 }) }) } }) })
  }
  const label = !state ? '录下这个直播间的画面' : state.phase === 'error' ? `录像已停止：${state.message ?? ''}（点击关闭提示）`
    : state.phase === 'recording' ? `正在录像 ${clock(state.ms)} · ${megabytes(state.bytes)}，点击停止` : state.phase === 'reconnecting' ? '直播流中断，正在重新连接；点击停止录像' : '正在连接直播流；点击取消'
  return <button type="button" className={`chip chip-toggle video-record-toggle${state ? ` is-${state.phase}` : ''}`} aria-pressed={active} aria-label={active ? '停止录像' : '开始录像'} title={label}
    onClick={() => void (state ? recorderAct(() => window.api.recorder.stop(roomId)) : start())}>
    {active ? <span className="video-record-dot" aria-hidden/> : <Video size={12} aria-hidden/>}
    {state?.phase === 'recording' ? <span className="video-record-time">{clock(state.ms)}</span> : state?.phase === 'connecting' ? '连接中' : state?.phase === 'reconnecting' ? '重连中' : state?.phase === 'error' ? '录像出错' : null}
  </button>
}
