import type { RoomSendConfig } from '@shared/types'
import { LoaderCircle, SendHorizontal } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, useEffect, useState } from 'react'

interface Props {
  roomId: number
  loggedIn: boolean
}

type Feedback = { tone: 'error' | 'warn'; text: string }

export function DanmakuInput({ roomId, loggedIn }: Props) {
  const [config, setConfig] = useState<RoomSendConfig>()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [feedback, setFeedback] = useState<Feedback>()

  useEffect(() => {
    let cancelled = false
    setConfig(undefined)
    window.api.rooms
      .sendConfig(roomId)
      .then((c) => !cancelled && setConfig(c))
      .catch((err) => !cancelled && setFeedback({ tone: 'error', text: err instanceof Error ? err.message : String(err) }))
    return () => {
      cancelled = true
    }
  }, [roomId, loggedIn])

  const length = [...text.trim()].length
  const maxLength = config?.maxLength ?? 20
  const tooLong = length > maxLength
  const canSend = Boolean(config?.canSend) && length > 0 && !tooLong && !sending

  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!canSend) return
    setSending(true)
    setFeedback(undefined)
    try {
      const result = await window.api.rooms.sendDanmaku(roomId, text)
      setText('')
      if (result.warning) setFeedback({ tone: 'warn', text: result.warning })
    } catch (err) {
      setFeedback({ tone: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSending(false)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Enter while an IME candidate window is open confirms the candidate, not the message.
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) void submit(e)
  }

  const disabled = !config?.canSend
  return (
    <form className="danmaku-input" onSubmit={submit}>
      {feedback && <div className={`send-feedback ${feedback.tone}`} role="status">{feedback.text}</div>}
      <div className={`send-row ${tooLong ? 'over' : ''}`}>
        <input
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            if (feedback) setFeedback(undefined)
          }}
          onKeyDown={onKeyDown}
          disabled={disabled}
          placeholder={config ? (config.canSend ? '发个弹幕吧，回车发送' : (config.reason ?? '无法发送弹幕')) : '加载中…'}
          aria-label="弹幕内容"
        />
        {!disabled && <span className={`send-count ${tooLong ? 'over' : ''}`}>{`${length}/${maxLength}`}</span>}
        <button type="submit" className="primary send-btn" disabled={!canSend} aria-label="发送弹幕">
          {sending ? <LoaderCircle size={16} className="spin" aria-hidden /> : <SendHorizontal size={16} aria-hidden />}
          <span className="send-label">{sending ? '发送中' : '发送'}</span>
        </button>
      </div>
    </form>
  )
}
