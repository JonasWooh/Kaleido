import { keyLabel } from './keyLabel'
import { ClipboardPaste, Plus, Search } from '@icons'
import { type FormEvent, memo, type RefObject, useState } from 'react'
import { errorMessage, toast } from './toasts'

interface Props {
  inputRef: RefObject<HTMLInputElement | null>
  /** Opens the room the text refers to (or shows it when already open); rejects with the reason when it cannot. */
  onJoin: (input: string) => Promise<void>
}

/**
 * The room number box in the top bar. The typed text lives here rather than in App, so a keystroke renders this form
 * and not the whole window with every open room.
 */
export const JoinForm = memo(function JoinForm({ inputRef, onJoin }: Props) {
  const [roomInput, setRoomInput] = useState('')
  const [joining, setJoining] = useState(false)
  const [pasting, setPasting] = useState(false)

  const pasteRoom = async (): Promise<void> => {
    if (joining || pasting) return
    setPasting(true)
    try {
      const text = (await window.api.clipboard.read()).trim()
      if (text) setRoomInput(text)
      else toast('剪贴板中没有可粘贴的文字', 'info')
      inputRef.current?.focus()
    } catch (err) { toast(`读取剪贴板失败：${errorMessage(err)}`) }
    finally { setPasting(false) }
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (!roomInput.trim() || joining || pasting) return
    setJoining(true)
    try {
      await onJoin(roomInput)
      setRoomInput('')
    } catch (err) {
      toast(`打开直播间失败：${errorMessage(err)}`)
    } finally {
      setJoining(false)
    }
  }

  return (
    <form className="join-form" onSubmit={event => void submit(event)}>
      <Search size={16} className="join-icon" aria-hidden />
      <input
        ref={inputRef}
        title={`直播间号或链接（${keyLabel('join')}）`}
        value={roomInput}
        onChange={(e) => setRoomInput(e.target.value)}
        placeholder="直播间号或链接"
        aria-label="直播间号或链接"
      />
      <button type="button" className="icon-btn join-paste" aria-label="从剪贴板粘贴直播间号或链接" title="从剪贴板粘贴" disabled={joining || pasting} onClick={() => void pasteRoom()}><ClipboardPaste size={16}/></button>
      <button type="submit" className="primary" aria-label={joining ? '正在添加直播间' : '添加直播间'} disabled={joining || pasting || !roomInput.trim()}>
        <Plus size={16} aria-hidden /><span className="join-submit-label">{joining ? '连接中…' : '添加直播间'}</span>
      </button>
    </form>
  )
})
