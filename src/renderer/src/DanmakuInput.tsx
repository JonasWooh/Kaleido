import type { LiveEmoticon, RoomSendConfig } from '@shared/types'
import { LoaderCircle, SendHorizontal, Smile } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EmoticonPicker } from './EmoticonPicker'
import { markSent, useSendCooldown } from './sendCooldown'
import { useTransient } from './useTransient'

interface Props {
  roomId: number
  loggedIn: boolean
}

type Feedback = { tone: 'error' | 'warn' | 'ok'; text: string }

export function DanmakuInput({ roomId, loggedIn }: Props) {
  const [config, setConfig] = useState<RoomSendConfig>()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  // Confirmations fade out; warnings and errors stay until the draft changes or the next send.
  const [feedback, setFeedback] = useTransient<Feedback>(2400)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerMounted, setPickerMounted] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const pickerButton = useRef<HTMLButtonElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const sendLock = useRef(false)
  const alive = useRef(true)
  const fitInput = useCallback(() => {
    const field = input.current
    if (!field) return
    field.style.overflowY = 'hidden'
    field.style.height = '0px'
    const max = Number.parseFloat(getComputedStyle(field).maxHeight)
    const height = field.scrollHeight
    field.style.height = `${Math.min(height, max)}px`
    field.style.overflowY = height > max ? 'auto' : 'hidden'
  }, [])
  useLayoutEffect(fitInput, [text, fitInput])
  useLayoutEffect(() => {
    const field = input.current
    if (!field) return
    let width = field.getBoundingClientRect().width
    let frame = 0
    const schedule = (): void => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fitInput) }
    const observer = new ResizeObserver(([entry]) => {
      const next = entry.borderBoxSize[0].inlineSize
      if (Math.abs(next - width) < 0.5) return
      width = next
      schedule()
    })
    observer.observe(field, { box: 'border-box' })
    window.addEventListener('resize', schedule)
    return () => { observer.disconnect(); cancelAnimationFrame(frame); window.removeEventListener('resize', schedule) }
  }, [fitInput])
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    if (!pickerOpen) return
    const outside = (event: PointerEvent) => { if (!form.current?.contains(event.target as Node)) setPickerOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [pickerOpen])
  const closePicker = () => { setPickerOpen(false); pickerButton.current?.focus() }

  useEffect(() => {
    let cancelled = false
    setConfig(undefined)
    window.api.rooms
      .sendConfig(roomId)
      .then((c) => !cancelled && setConfig(c))
      .catch((err) => !cancelled && setFeedback({ tone: 'error', text: err instanceof Error ? err.message : String(err) }, true))
    return () => {
      cancelled = true
    }
  }, [roomId, loggedIn])

  const length = [...text.trim()].length
  const maxLength = config?.maxLength ?? 20
  const tooLong = length > maxLength
  // The shared per-room interval (text, +1 and stickers) shows on the button instead of failing a send.
  const cooldownEndsAt = useSendCooldown(roomId)
  const cooling = cooldownEndsAt > 0
  const canSend = Boolean(config?.canSend) && length > 0 && !tooLong && !sending && !cooling

  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!canSend || sendLock.current) return
    sendLock.current = true
    setSending(true)
    setFeedback(undefined)
    try {
      const result = await window.api.rooms.sendDanmaku(roomId, text)
      markSent(roomId)
      if (!alive.current) return
      setText('')
      if (result.warning) setFeedback({ tone: 'warn', text: result.warning }, true)
    } catch (err) {
      setFeedback({ tone: 'error', text: err instanceof Error ? err.message : String(err) }, true)
    } finally {
      sendLock.current = false
      setSending(false)
    }
  }

  const selectEmoticon = async (emoticon: LiveEmoticon) => {
    if (!emoticon.allowed || sendLock.current || !loggedIn) return
    if (emoticon.kind === 'inline') {
      const field = input.current
      const start = field?.selectionStart ?? text.length, end = field?.selectionEnd ?? text.length
      const token = emoticon.text ?? ''
      const next = text.slice(0, start) + token + text.slice(end)
      if ([...next.trim()].length > maxLength) { setFeedback({ tone: 'error', text: `插入后将超过 ${maxLength} 字上限` }, true); return }
      setText(next)
      setFeedback(undefined)
      setPickerOpen(false)
      requestAnimationFrame(() => { field?.focus(); field?.setSelectionRange(start + token.length, start + token.length) })
      return
    }
    if (cooling) return
    sendLock.current = true
    setSending(true)
    setFeedback(undefined)
    setPickerOpen(false)
    pickerButton.current?.focus()
    try {
      const result = await window.api.rooms.sendEmoticon(roomId, emoticon.id)
      markSent(roomId)
      if (alive.current) {
        if (result.warning) setFeedback({ tone: 'warn', text: result.warning }, true)
        else setFeedback({ tone: 'ok', text: `已发送表情：${emoticon.name}` })
      }
    } catch (err) {
      if (alive.current) setFeedback({ tone: 'error', text: err instanceof Error ? err.message : String(err) }, true)
    } finally { sendLock.current = false; if (alive.current) setSending(false) }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter while an IME candidate window is open confirms the candidate, not the message.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) void submit(e)
  }

  const disabled = !config?.canSend
  return (
    <form className="danmaku-input" onSubmit={submit} ref={form}>
      {pickerMounted && loggedIn && <EmoticonPicker roomId={roomId} open={pickerOpen} busy={sending} cooling={cooling} onSelect={(item) => void selectEmoticon(item)} onClose={closePicker} />}
      {feedback && <div className={`send-feedback ${feedback.tone}`} role="status">{feedback.text}</div>}
      <div className={`send-row ${tooLong ? 'over' : ''}`}>
        <button type="button" ref={pickerButton} className="icon-btn emoticon-toggle" aria-label="打开直播表情" aria-expanded={pickerOpen}
          disabled={!loggedIn || disabled || sending} title={loggedIn ? '直播表情（含账号拥有的表情包）' : '登录后获取直播表情'}
          onPointerEnter={() => { if (loggedIn && !disabled) setPickerMounted(true) }}
          onFocus={() => { if (loggedIn && !disabled) setPickerMounted(true) }}
          onClick={() => { setPickerMounted(true); setPickerOpen((open) => !open) }}><Smile size={17} /></button>
        <textarea
          ref={input}
          rows={1}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            if (feedback) setFeedback(undefined)
          }}
          onKeyDown={onKeyDown}
          disabled={disabled}
          placeholder={config ? (config.canSend ? '发个弹幕吧，回车发送' : (config.reason ?? '无法发送弹幕')) : '加载中…'}
          aria-label="弹幕内容"
          title="回车发送，Shift+回车换行"
        />
        {!disabled && <span className={`send-count ${tooLong ? 'over' : ''}`}>{`${length}/${maxLength}`}</span>}
        <button type="submit" className={`primary send-btn ${cooling ? 'is-cooling' : ''}`} disabled={!canSend} aria-label="发送弹幕"
          title={cooling ? '同一直播间两次发送至少间隔 1.5 秒' : undefined}>
          {sending ? <LoaderCircle size={16} className="spin" aria-hidden />
            : cooling ? <svg key={cooldownEndsAt} className="cooldown-ring" width={16} height={16} viewBox="0 0 16 16" aria-hidden>
              <circle cx="8" cy="8" r="6" pathLength={100} style={{ animationDuration: `${Math.max(0, cooldownEndsAt - Date.now())}ms` }} />
            </svg>
            : <SendHorizontal size={16} aria-hidden />}
          <span className="send-label">{sending ? '发送中' : '发送'}</span>
        </button>
      </div>
    </form>
  )
}
