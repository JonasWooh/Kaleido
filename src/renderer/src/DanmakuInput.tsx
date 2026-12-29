import type { LiveEmoticon, RoomSendConfig } from '@shared/types'
import { History, LoaderCircle, SendHorizontal, Smile, Star, X } from '@icons'
import { type CSSProperties, type FormEvent, type KeyboardEvent, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { EmoticonPicker } from './EmoticonPicker'
import { markSent, useSendCooldown } from './sendCooldown'
import { type EchoSeen, rememberSent, SEND_PROBLEM_MS, sentHistory, UNCONFIRMED, UNCONFIRMED_SAME, UNCONFIRMED_WAIT, watchForEcho } from './sendEcho'
import { useTransient } from './useTransient'
import type { ComposerInputState } from './RoomComposer'
import { errorMessage } from './errorText'
import { useDismissable } from './dismissStack'
import { POPOVER_EXIT_MS, useLingering, usePresence } from './usePresence'
import { MAX_QUICK_PHRASES, toggleSavedPhrase, useQuickPhrases } from './quickPhrases'
import { cancelReply, editDraft as editRoomDraft, putDraft, readDraft, readReply, submitDraft, touchDraft, useDraft, useReply } from './drafts'
import { toast } from './toasts'

interface Props {
  roomId: number
  /** 0 when logged out. */
  selfUid: number
  historyLimit: number
  collapsed?: boolean
  onStateChange?: (state: ComposerInputState) => void
  /** The result of a +1 sent from the message list; shown in the same places as this input's own results. */
  notice?: Feedback
  /** An element in the row above the input (beside 独轮车 and 预约) that the 常用语 button is drawn into. */
  historySlot?: HTMLElement | null
  /** Where the input's surroundings clip (a wall tile): the emoticon panel opens in the top layer, on the side with room. */
  floatPicker?: boolean
  /**
   * Changes when the field should take the keyboard; it does once its send config has loaded and allows sending.
   * Back to 0, the request is withdrawn: a field that could not take it yet no longer does.
   */
  focusRequest?: number
  /** The room's name, for a send that ends after this input has gone (a wall tile's card closed meanwhile). */
  roomName?: string
}

export type Feedback = { tone: 'error' | 'warn' | 'ok' | 'pending'; text: string }
const NO_ECHO = '已发送，暂未收到回显（可能延迟或被屏蔽）'
const PLACEHOLDER = '发个弹幕（Enter 发送）', SHORT_PLACEHOLDER = '发个弹幕'
/** Field width the full placeholder needs at the composer's font, with a little to spare. */
const PLACEHOLDER_PX = 158
const isProblem = (value?: Feedback): value is Feedback => value?.tone === 'warn' || value?.tone === 'error'

export function DanmakuInput({ roomId, selfUid, historyLimit, collapsed = false, onStateChange, notice, historySlot, floatPicker = false, focusRequest = 0, roomName }: Props) {
  const loggedIn = selfUid !== 0
  const [config, setConfig] = useState<RoomSendConfig>()
  const [configError, setConfigError] = useState<string>()
  const [configAttempt, setConfigAttempt] = useState(0)
  // The room's draft, not this input's: the room's column and its wall tile show the same one (drafts.ts).
  const text = useDraft(selfUid, roomId)
  const reply = useReply(selfUid, roomId)
  const composing = useRef(false)
  /** What this input last put in the draft: a draft that differs was changed by the room's other input. */
  const written = useRef(text)
  const editDraft = (value: string, beforeRecall?: string): void => { written.current = value; editRoomDraft(selfUid, roomId, value, beforeRecall) }
  const [sending, setSending] = useState(false)
  // Send feedback fades out; config failures stay in the composer until the next read.
  const [feedback, setFeedback] = useTransient<Feedback>(2400)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerMounted, setPickerMounted] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const historyList = useRef<HTMLUListElement>(null)
  const historyPanel = useRef<HTMLDivElement>(null)
  const [historyPosition, setHistoryPosition] = useState({ left: 0, bottom: 0, width: 0, maxHeight: 0 })
  const historyId = useId()
  const upStreak = useRef(0)
  const input = useRef<HTMLTextAreaElement>(null)
  const pickerButton = useRef<HTMLButtonElement>(null)
  const historyButton = useRef<HTMLButtonElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const sendLock = useRef(false)
  const alive = useRef(true)
  /** Only the latest send reports its echo. */
  const sendSeq = useRef(0)
  /** Position while walking through earlier messages with ↑ / ↓; the unsent draft waits in `draft`. */
  const recall = useRef<{ index: number; draft: string } | undefined>(undefined)
  const history = sentHistory(selfUid, roomId)
  const phrases = useQuickPhrases()
  const togglePhrase = (value: string): void => {
    if (!toggleSavedPhrase(value)) setFeedback({ tone: 'warn', text: `常用语最多 ${MAX_QUICK_PHRASES} 条，每条不超过 200 字` }, SEND_PROBLEM_MS)
  }
  useLayoutEffect(() => { recall.current = undefined; upStreak.current = 0; setHistoryOpen(false); setPickerOpen(false) }, [roomId, historyLimit, reply])
  // The draft is the room's: typed into in the room's other input (column or wall tile) while this one was walking
  // through earlier lines, it is no longer a recalled line, and the draft kept aside for ↓ is out of date.
  useEffect(() => {
    if (text === written.current) return
    written.current = text
    if (recall.current) { recall.current = undefined; upStreak.current = 0; setHistoryOpen(false) }
  }, [text])
  // Gone while showing an earlier line (a wall card closes on a press elsewhere), the draft goes back to what was
  // typed: the recalled line was only being looked at.
  useEffect(() => () => {
    const walking = recall.current
    if (walking && readReply(selfUid, roomId) === reply && readDraft(selfUid, roomId) === written.current) putDraft(selfUid, roomId, walking.draft)
  }, [selfUid, roomId, reply])
  useLayoutEffect(() => {
    if (historyOpen && recall.current) historyList.current?.children[recall.current.index]?.scrollIntoView({ block: 'nearest' })
    // Opened from its button, with nothing recalled: the newest lines are at the end of the list.
    else if (historyOpen && historyList.current) historyList.current.scrollTop = historyList.current.scrollHeight
  }, [historyOpen, text, historyPosition.maxHeight])
  const closeHistory = (restoreDraft = false): void => {
    if (restoreDraft && recall.current) editDraft(recall.current.draft)
    recall.current = undefined; upStreak.current = 0; setHistoryOpen(false)
  }
  const blocked = Boolean(config && !config.canSend) || Boolean(configError)
  const hasDraft = Boolean(text || reply)
  useEffect(() => { onStateChange?.({ hasDraft, sending, feedback, blocked }) }, [hasDraft, sending, feedback, blocked, onStateChange])
  useEffect(() => { if (collapsed) { setPickerOpen(false); closeHistory(true) } }, [collapsed])
  const selectHistory = (value: string): void => {
    editDraft(value); closeHistory(); setFeedback(undefined)
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(value.length, value.length) })
  }
  /** `sent`: what is said when only a hidden sender's copy came back (EchoSeen 'same'), which may not be this one. */
  const watchEcho = (echoed: Promise<EchoSeen>, success: string, sent: string, seq: number): void => {
    setFeedback({ tone: 'pending', text: '已发送，等待回显…' }, true)
    void echoed.then(seen => {
      if (!alive.current || seq !== sendSeq.current) return
      if (seen) setFeedback({ tone: 'ok', text: seen === 'own' ? success : sent })
      else setFeedback({ tone: 'warn', text: NO_ECHO }, SEND_PROBLEM_MS)
    })
  }
  const animateRecall = (): void => {
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) input.current?.animate([{ opacity: 0.35, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], { duration: 140, easing: 'ease-out' })
  }
  const fitInput = useCallback(() => {
    const field = input.current
    if (!field || CSS.supports('field-sizing', 'content')) return
    field.style.overflowY = 'hidden'
    field.style.height = '0px'
    const max = Number.parseFloat(getComputedStyle(field).maxHeight)
    const height = field.scrollHeight
    field.style.height = `${Math.min(height, max)}px`
    field.style.overflowY = height > max ? 'auto' : 'hidden'
  }, [])
  useLayoutEffect(fitInput, [text, fitInput])
  // A narrow column (many columns, a small window) leaves the field too little room for the full placeholder, which
  // would be cut mid-character; the keys are still in the field's title.
  const [roomy, setRoomy] = useState(true)
  useLayoutEffect(() => {
    const field = input.current
    if (!field) return
    const observer = new ResizeObserver(([entry]) => setRoomy(entry.contentBoxSize[0].inlineSize >= PLACEHOLDER_PX))
    observer.observe(field)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const panel = historyPanel.current, anchor = form.current
    if (!historyOpen || !panel || !anchor) return
    // Top-layer popovers stay above the video and escape the column's overflow clipping.
    panel.showPopover()
    // The list opens above the row its own button sits in (独轮车 / 常用语 / 预约), so the button that closes it stays in view.
    const tools = historySlot?.closest<HTMLElement>('.auto-send-toolbar')
    const position = (): void => {
      const r = anchor.getBoundingClientRect(), width = Math.min(r.width, innerWidth - 16)
      const top = Math.min(r.top, tools?.getBoundingClientRect().top ?? r.top)
      const next = { left: Math.max(8, Math.min(r.left, innerWidth - width - 8)), bottom: innerHeight - top + 6, width, maxHeight: Math.max(60, Math.min(320, innerHeight * 0.4, top - 16)) }
      setHistoryPosition(old => Object.keys(next).every(key => old[key as keyof typeof old] === next[key as keyof typeof next]) ? old : next)
    }
    position()
    const observer = new ResizeObserver(position); observer.observe(anchor)
    window.addEventListener('resize', position); window.addEventListener('scroll', position, true)
    return () => { observer.disconnect(); window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true); if (panel.matches(':popover-open')) panel.hidePopover() }
  }, [historyOpen, historySlot])
  useLayoutEffect(() => {
    const field = input.current
    if (!field || CSS.supports('field-sizing', 'content')) return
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
  useEffect(() => { alive.current = true; return () => { alive.current = false; sendSeq.current++ } }, [])
  useEffect(() => {
    if (!pickerOpen && !historyOpen) return
    // The 常用语 button is drawn outside the form: a press on it is its own toggle, not a press elsewhere.
    const outside = (event: PointerEvent) => { if (!form.current?.contains(event.target as Node) && !historyButton.current?.contains(event.target as Node)) { setPickerOpen(false); closeHistory() } }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [pickerOpen, historyOpen])
  // Top-layer panels escape a clipping ancestor; this one is placed from the row, above it unless there is more room below.
  const pickerFloat = useRef<HTMLDivElement>(null)
  const [pickerPlace, setPickerPlace] = useState<CSSProperties>()
  useLayoutEffect(() => {
    const panel = pickerFloat.current, anchor = form.current
    if (!floatPicker || !pickerOpen || !panel || !anchor) return
    const position = (): void => {
      const r = anchor.getBoundingClientRect(), width = Math.min(360, innerWidth - 16)
      const above = r.top - 16, below = innerHeight - r.bottom - 16, up = above >= 340 || above >= below
      setPickerPlace({ left: Math.max(8, Math.min(r.left, innerWidth - width - 8)), width, ...(up ? { bottom: innerHeight - r.top + 8 } : { top: r.bottom + 8 }), ['--picker-room' as string]: `${Math.max(0, up ? above : below)}px` })
    }
    position()
    panel.showPopover()
    const observer = new ResizeObserver(position); observer.observe(anchor)
    window.addEventListener('resize', position)
    return () => { observer.disconnect(); window.removeEventListener('resize', position); if (panel.matches(':popover-open')) panel.hidePopover() }
  }, [floatPicker, pickerOpen, pickerMounted])
  const closePicker = () => { setPickerOpen(false); pickerButton.current?.focus() }
  // Escape pressed with focus elsewhere (for example back in the text field) still closes the picker first.
  useDismissable(pickerOpen, () => setPickerOpen(false))
  // Waiting for the echo and its arrival happen on every send. They ride on the input's edge and take no layout space,
  // so the chat above does not move; warnings and errors are rare and keep the full-width bar.
  const problem = [feedback, notice].find(isProblem)
  const routine = problem ? undefined : feedback ?? notice
  // Both leave with a short fade, still showing what they said.
  const problemView = useLingering(problem), routineView = useLingering(routine)
  // The list stays mounted while its popover plays the closing transition (styles/composer.css).
  const historyPresence = usePresence(historyOpen, POPOVER_EXIT_MS)

  useEffect(() => {
    let cancelled = false
    setConfig(undefined)
    setConfigError(undefined)
    window.api.rooms
      .sendConfig(roomId)
      .then((c) => !cancelled && setConfig(c))
      .catch((err) => !cancelled && setConfigError(errorMessage(err)))
    return () => {
      cancelled = true
    }
  }, [roomId, selfUid, configAttempt])

  const length = [...text.trim()].length
  // The shared per-room interval (text, +1 and stickers) shows on the button instead of failing a send.
  const cooldownEndsAt = useSendCooldown(roomId)
  const cooling = cooldownEndsAt > 0
  const canSend = Boolean(config?.canSend) && length > 0 && !sending && !cooling

  // A result with no input left to show it on (the wall card it was sent from has closed, the room's column was closed)
  // goes to the app's notices, with the room's name, since it no longer stands beside the room it is about (below).
  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    if (collapsed || !canSend || sendLock.current || composing.current) return
    const restore = submitDraft(selfUid, roomId, text, reply)
    if (!restore) return
    sendLock.current = true
    const seq = ++sendSeq.current
    setSending(true)
    setFeedback(undefined)
    closeHistory()
    const echo = watchForEcho(roomId, selfUid, { text, replyUid: reply?.target.uid })
    try {
      const result = await window.api.rooms.sendDanmaku(roomId, text, reply?.target)
      markSent(roomId)
      if (result.unconfirmed) {
        // It may have gone out: the echo decides whether the text goes back into the field. One seen at any point since
        // the send began counts, and the full wait runs from this answer.
        echo.answered()
        if (alive.current) setFeedback({ tone: 'pending', text: UNCONFIRMED_WAIT }, true)
        void echo.seen.then(seen => {
          const current = alive.current && seq === sendSeq.current
          // A hidden sender's copy is likely this one: the text is not offered again, but the result is left to check.
          if (seen) {
            rememberSent(selfUid, roomId, text.trim())
            if (current) setFeedback(seen === 'own' ? { tone: 'ok', text: '已出现在直播间' } : { tone: 'warn', text: UNCONFIRMED_SAME }, seen === 'own' ? undefined : SEND_PROBLEM_MS)
            else if (seen === 'same') toast(roomName ? `「${roomName}」${UNCONFIRMED_SAME}` : UNCONFIRMED_SAME)
            return
          }
          restore()
          // Superseded by another send (a sticker) or closed: the reason the text came back still has to be said.
          if (current) setFeedback({ tone: 'warn', text: UNCONFIRMED }, SEND_PROBLEM_MS)
          else toast(roomName ? `「${roomName}」${UNCONFIRMED}` : UNCONFIRMED)
        })
        return
      }
      rememberSent(selfUid, roomId, text.trim())
      if (result.warning || !alive.current) echo.stop()
      else echo.answered()
      if (!alive.current) { if (result.warning) toast(roomName ? `「${roomName}」${result.warning}` : result.warning, 'info'); return }
      if (result.warning) setFeedback({ tone: 'warn', text: result.warning }, SEND_PROBLEM_MS)
      else watchEcho(echo.seen, '已出现在直播间', '已发送', seq)
    } catch (err) {
      echo.stop()
      // The draft outlives this input (a wall tile's card closes on a press elsewhere), so the text goes back either way.
      restore()
      if (alive.current) setFeedback({ tone: 'error', text: errorMessage(err) }, SEND_PROBLEM_MS)
      else toast(roomName ? `「${roomName}」弹幕未发出：${errorMessage(err)}` : `弹幕未发出：${errorMessage(err)}`)
    } finally {
      sendLock.current = false
      if (alive.current) setSending(false)
    }
  }

  const selectEmoticon = async (emoticon: LiveEmoticon) => {
    if (collapsed || !emoticon.allowed || sendLock.current || !loggedIn) return
    if (emoticon.kind === 'inline') {
      const field = input.current
      const start = field?.selectionStart ?? text.length, end = field?.selectionEnd ?? text.length
      const token = emoticon.text ?? ''
      const next = text.slice(0, start) + token + text.slice(end)
      editDraft(next)
      setFeedback(undefined)
      setPickerOpen(false)
      requestAnimationFrame(() => { field?.focus(); field?.setSelectionRange(start + token.length, start + token.length) })
      return
    }
    if (cooling || reply || readReply(selfUid, roomId)) return
    sendLock.current = true
    const seq = ++sendSeq.current
    setSending(true)
    setFeedback(undefined)
    setPickerOpen(false)
    pickerButton.current?.focus()
    const echo = watchForEcho(roomId, selfUid, { emoteId: emoticon.id })
    try {
      const result = await window.api.rooms.sendEmoticon(roomId, emoticon.id)
      markSent(roomId)
      if (result.unconfirmed) {
        echo.answered()
        if (alive.current) setFeedback({ tone: 'pending', text: UNCONFIRMED_WAIT }, true)
        void echo.seen.then(seen => {
          const current = alive.current && seq === sendSeq.current
          if (seen) {
            if (current) setFeedback(seen === 'own' ? { tone: 'ok', text: `表情「${emoticon.name}」已出现在直播间` } : { tone: 'warn', text: UNCONFIRMED_SAME }, seen === 'own' ? undefined : SEND_PROBLEM_MS)
            else if (seen === 'same') toast(roomName ? `「${roomName}」${UNCONFIRMED_SAME}` : UNCONFIRMED_SAME)
            return
          }
          if (current) setFeedback({ tone: 'warn', text: UNCONFIRMED }, SEND_PROBLEM_MS)
          else toast(roomName ? `「${roomName}」${UNCONFIRMED}` : UNCONFIRMED)
        })
      } else if (alive.current && !result.warning) {
        echo.answered()
        watchEcho(echo.seen, `表情「${emoticon.name}」已出现在直播间`, `表情「${emoticon.name}」已发送`, seq)
      } else {
        // A warning says what happened, and a closed input has nothing to show the echo on.
        echo.stop()
        if (result.warning && alive.current) setFeedback({ tone: 'warn', text: result.warning }, SEND_PROBLEM_MS)
        else if (result.warning) toast(roomName ? `「${roomName}」${result.warning}` : result.warning, 'info')
      }
    } catch (err) {
      echo.stop()
      if (alive.current) setFeedback({ tone: 'error', text: err instanceof Error ? err.message : String(err) }, SEND_PROBLEM_MS)
      else toast(roomName ? `「${roomName}」表情未发出：${errorMessage(err)}` : `表情未发出：${errorMessage(err)}`)
    } finally { sendLock.current = false; if (alive.current) setSending(false) }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter while an IME candidate window is open confirms the candidate, not the message.
    if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) { upStreak.current = 0; return }
    if (e.key !== 'ArrowUp') upStreak.current = 0
    if (historyOpen && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); closeHistory(); return }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!e.repeat) void submit(); return }
    // ↑ / ↓ walk through what was sent here, but only from the edge of the text, so normal cursor movement still works.
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) { upStreak.current = 0; return }
    const field = e.currentTarget, history = sentHistory(selfUid, roomId), walking = recall.current
    const atEdge = e.key === 'ArrowUp' ? field.selectionStart === 0 && field.selectionEnd === 0 || !text : field.selectionStart === text.length
    if (!atEdge && !walking) { upStreak.current = 0; return }
    if (e.key === 'ArrowUp') {
      // Nothing sent here yet: the list still has the phrases.
      if (!history.length) { if (phrases.length) { setPickerOpen(false); setHistoryOpen(true); e.preventDefault() } return }
      const index = walking ? Math.max(0, walking.index - 1) : history.length - 1
      recall.current = { index, draft: walking?.draft ?? text }
      editDraft(history[index], recall.current.draft)
      if (++upStreak.current >= 3) { setPickerOpen(false); setHistoryOpen(true) }
    } else {
      if (!walking) return
      const index = walking.index + 1
      if (index >= history.length) { recall.current = undefined; editDraft(walking.draft); setHistoryOpen(false) }
      else { recall.current = { ...walking, index }; editDraft(history[index], recall.current.draft) }
    }
    e.preventDefault()
    animateRecall()
    requestAnimationFrame(() => { const end = field.value.length; field.setSelectionRange(end, end) })
  }

  const disabled = !config?.canSend
  // The field can be typed in while the send config is on its way (signing in is checked first, which can take a
  // moment); only sending waits for it. Closed when nothing can be sent: logged out, the config says so, or it failed to load.
  const fieldDisabled = !loggedIn || blocked
  const focusWanted = useRef(0), focusSeen = useRef(0)
  const configKnown = Boolean(config || configError)
  useEffect(() => {
    // A new request is kept until the field can take it; a withdrawn one (back to 0) is dropped, so a field whose send
    // config arrives late does not take the keyboard from wherever it went since. It waits for the config even though
    // the field is already editable: a field that took the keyboard and then turned disabled (the room cannot send)
    // would drop it to the page, where whoever asked (a wall tile's card) can no longer hold it.
    if (focusRequest !== focusSeen.current) focusWanted.current = focusSeen.current = focusRequest
    if (!focusWanted.current || !configKnown || fieldDisabled || collapsed) return
    focusWanted.current = 0
    input.current?.focus({ preventScroll: true })
  }, [focusRequest, configKnown, fieldDisabled, collapsed])
  return (
    <form className="danmaku-input" onSubmit={submit} ref={form} onKeyDown={e => {
      if (e.key !== 'Escape' || e.defaultPrevented || composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
      if (historyOpen) { e.preventDefault(); closeHistory(true); input.current?.focus() }
      else if (reply && !pickerOpen) { e.preventDefault(); e.stopPropagation(); cancelReply(selfUid, roomId); input.current?.focus() }
    }}>
      {historyPresence.mounted && <div ref={historyPanel} popover="manual" className="sent-history-picker" aria-label="最近发送" style={historyPosition} inert={historyPresence.closing}>
        <div className="sent-history-head"><strong>{phrases.length ? '常用语与最近发送' : '最近发送'} <small>{history.length} / {historyLimit}</small></strong><button type="button" className="icon-btn" aria-label="关闭发送历史" onClick={() => { closeHistory(); input.current?.focus() }}><X size={14}/></button></div>
        {phrases.length > 0 && <div className="quick-phrases" role="group" aria-label="常用语">
          {phrases.map(value => <span key={value} className="quick-phrase">
            <button type="button" className="quick-phrase-text" title={value} onClick={() => selectHistory(value)}>{value}</button>
            <button type="button" className="quick-phrase-remove" aria-label={`移除常用语：${value}`} title="移除这条常用语" onClick={() => togglePhrase(value)}><X size={12} aria-hidden/></button>
          </span>)}
        </div>}
        {!history.length && <p className="sent-history-empty">暂无发送记录，发送后可在这里设为常用语。</p>}
        <ul ref={historyList} id={historyId} role="listbox" aria-label="本房间最近发送的内容">
          {history.map((value, index) => <li key={value} role="presentation"><button type="button" role="option" id={`${historyId}-${index}`} aria-selected={recall.current?.index === index} tabIndex={recall.current?.index === index ? 0 : -1} onClick={() => selectHistory(value)} onKeyDown={e => {
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
            e.preventDefault()
            const next = Math.max(0, Math.min(history.length - 1, index + (e.key === 'ArrowUp' ? -1 : 1)))
            recall.current = { index: next, draft: recall.current?.draft ?? text }; editDraft(history[next], recall.current.draft)
            ;(historyList.current?.children[next]?.firstElementChild as HTMLButtonElement | undefined)?.focus()
          }}>{value}</button><button type="button" className="quick-phrase-pin" aria-pressed={phrases.includes(value)} aria-label={phrases.includes(value) ? `取消常用语：${value}` : `设为常用语：${value}`}
            title={phrases.includes(value) ? '取消常用语' : '设为常用语，所有直播间通用'} onClick={() => togglePhrase(value)}><Star size={14} aria-hidden/></button></li>)}
        </ul>
        <p>↑ ↓ 选择 · Enter 填入 · Esc 恢复草稿 · ☆ 设为常用语</p>
      </div>}
      {pickerMounted && loggedIn && (floatPicker
        ? <div ref={pickerFloat} popover="manual" className="emoticon-float" style={pickerPlace}><EmoticonPicker roomId={roomId} open={pickerOpen} busy={sending} cooling={cooling} replying={Boolean(reply)} onSelect={(item) => void selectEmoticon(item)} onClose={closePicker} /></div>
        : <EmoticonPicker roomId={roomId} open={pickerOpen} busy={sending} cooling={cooling} replying={Boolean(reply)} onSelect={(item) => void selectEmoticon(item)} onClose={closePicker} />)}
      {configError && <div className="send-feedback error">
        <span role="alert">读取发送配置失败：{configError}</span>{' '}
        <button type="button" onClick={() => { setConfigError(undefined); setConfigAttempt(attempt => attempt + 1) }}>重试读取</button>
      </div>}
      {problemView.value && <div className={`send-feedback ${problemView.value.tone}`} role="status" data-leaving={problemView.leaving || undefined}>{problemView.value.text}</div>}
      {reply && <div className="reply-target" role="status">
        <span>回复</span><bdi title={reply.name}>{reply.name}</bdi>
        <small title={`UID ${reply.target.uid} · 房间 ${roomId}`}>UID {reply.target.uid} · 房间 {roomId}</small>
        <button type="button" className="icon-btn" aria-label="取消回复" title="取消回复，恢复原草稿（Esc）"
          onClick={() => { cancelReply(selfUid, roomId); input.current?.focus() }}><X size={14}/></button>
      </div>}
      <div className="send-row">
        {routineView.value && <span className={`send-feedback send-status ${routineView.value.tone}`} role="status" data-leaving={routineView.leaving || undefined}>{routineView.value.text}</span>}
        {historySlot && createPortal(<button type="button" ref={historyButton} className="sent-history-toggle" aria-label="常用语和最近发送" aria-expanded={historyOpen} title="常用语和最近发送（↑）" disabled={disabled}
          onClick={() => { setPickerOpen(false); if (historyOpen) closeHistory(); else setHistoryOpen(true) }}><History size={14} aria-hidden/><span>常用语</span></button>, historySlot)}
        <button type="button" ref={pickerButton} className="icon-btn emoticon-toggle" aria-label="打开直播表情" aria-expanded={pickerOpen}
          disabled={!loggedIn || disabled || sending} title={loggedIn ? '表情' : '登录后可用'}
          onPointerEnter={() => { if (loggedIn && !disabled) setPickerMounted(true) }}
          onFocus={() => { if (loggedIn && !disabled) setPickerMounted(true) }}
          onClick={() => { closeHistory(); setPickerMounted(true); setPickerOpen((open) => !open) }}><Smile size={16} /></button>
        <textarea
          ref={input}
          rows={1}
          value={text}
          onChange={(e) => {
            editDraft(e.target.value)
            recall.current = undefined
            upStreak.current = 0; setHistoryOpen(false)
            if (feedback && feedback.tone !== 'pending') setFeedback(undefined)
          }}
          onCompositionStart={() => { composing.current = true; touchDraft(selfUid, roomId) }}
          onCompositionEnd={() => { composing.current = false }}
          onKeyDown={onKeyDown}
          onPointerDown={() => closeHistory()}
          aria-controls={historyOpen ? historyId : undefined}
          aria-activedescendant={historyOpen && recall.current ? `${historyId}-${recall.current.index}` : undefined}
          disabled={fieldDisabled}
          placeholder={config && !config.canSend ? (config.reason ?? '无法发送弹幕') : configError ? '发送配置读取失败' : !loggedIn ? '登录后才能发送弹幕' : reply ? '输入回复' : roomy ? PLACEHOLDER : SHORT_PLACEHOLDER}
          aria-label={reply ? `回复 ${reply.name}，房间 ${roomId}` : "弹幕内容"}
          title="Shift+Enter 换行，↑ 调出最近发送"
        />
        {/* A count only: how long a danmaku may be differs per account and no API says it reliably, so B 站 decides on sending. */}
        {!fieldDisabled && <span className="send-count" title="已输入的字数">{length}</span>}
        <button type="submit" className={`primary send-btn ${cooling ? 'is-cooling' : ''}`} disabled={!canSend} aria-label="发送弹幕"
          title={cooling ? '两次发送至少间隔 1.5 秒' : undefined}>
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
