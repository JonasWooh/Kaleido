import { ChevronDown } from '@icons'
import type { AutoSendState } from '@shared/autoSend'
import { memo, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { COMPOSER_FOCUS_INPUT } from './composerFocus'

export interface ComposerInputState {
  hasDraft: boolean
  sending: boolean
  feedback?: { tone: 'error' | 'warn' | 'ok' | 'pending'; text: string }
  /** The send config came back saying no (logged out, not allowed here), or could not be read: nothing can be typed. */
  blocked?: boolean
}
export interface ComposerControls {
  collapsed: boolean
  onInputState: (state: ComposerInputState) => void
  onAutoSendState: (state: AutoSendState | null) => void
}

/** Collapsing changes layout, never the lifetime of a draft, sender or scheduled task. */
export const RoomComposer = memo(function RoomComposer({ roomId, children }: { roomId: number; children: (controls: ComposerControls) => ReactNode }) {
  const key = `composer.collapsed.v1:${roomId}`
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(key) === '1' } catch { return false } })
  const [input, setInput] = useState<ComposerInputState>({ hasDraft: false, sending: false })
  const [auto, setAuto] = useState<AutoSendState | null>(null)
  const [focusRequest, setFocusRequest] = useState(0)
  const focusPending = useRef(false)
  const root = useRef<HTMLElement>(null)
  const bodyId = useId()
  const change = useCallback((next: boolean) => {
    setCollapsed(next)
    try { if (next) localStorage.setItem(key, '1'); else localStorage.removeItem(key) } catch { /* Optional layout memory. */ }
  }, [key])
  useLayoutEffect(() => {
    const element = root.current!
    const focus = (): void => {
      focusPending.current = true; change(false); setFocusRequest(value => value + 1)
    }
    element.addEventListener(COMPOSER_FOCUS_INPUT, focus)
    return () => element.removeEventListener(COMPOSER_FOCUS_INPUT, focus)
  }, [change])
  useLayoutEffect(() => {
    if (collapsed || !focusPending.current) return
    focusPending.current = false
    // React has removed inert in this commit. Give the field the keyboard before the next
    // input event, including when a different room's composer held the suspended draft.
    const target = root.current?.querySelector<HTMLTextAreaElement>('.danmaku-input textarea:not(:disabled)')
      ?? root.current?.querySelector<HTMLButtonElement>('.composer-toggle')
    target?.focus({ preventScroll: true })
    // Keep the recipient and the send button in view together, including in a short column.
    const row = target?.closest('.danmaku-input') ?? target
    row?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
  }, [collapsed, focusRequest])
  useEffect(() => {
    // A programmatic collapse must not leave focus in an inert descendant.
    if (collapsed && root.current?.querySelector('.composer-reveal')?.contains(document.activeElement))
      root.current.querySelector<HTMLButtonElement>('.composer-toggle')?.focus({ preventScroll: true })
  }, [collapsed])
  const feedback = input.feedback
  const label = input.sending ? '发送中…' : feedback?.tone === 'error' && input.hasDraft ? '发送失败 · 草稿保留'
    : input.hasDraft ? '草稿已保留' : feedback?.text ?? ''
  const autoLabel = auto?.phase === 'running' ? '独轮车运行中' : auto?.phase === 'paused' ? '独轮车已暂停' : auto?.sending ? '独轮车发送中' : ''
  return <footer ref={root} className={`composer${collapsed ? ' is-collapsed' : ''}`}>
    <div className="composer-seam">
      <span className={`composer-summary${feedback ? ` ${feedback.tone}` : ''}`} title={collapsed ? feedback?.text : undefined} role="status">{collapsed && label}</span>
      <button type="button" className="composer-toggle" aria-label={collapsed ? '展开输入区' : '收起输入区'} aria-expanded={!collapsed} aria-controls={bodyId}
        title={collapsed ? '展开输入区' : '收起输入区'} onClick={() => change(!collapsed)}>
        {collapsed && <span className="composer-toggle-label">发弹幕</span>}
        <span className="composer-handle-line" aria-hidden/>
        <ChevronDown size={12} aria-hidden/>
        <span className="composer-handle-line" aria-hidden/>
      </button>
      <span className="composer-auto-summary" role="status">{collapsed && autoLabel}</span>
    </div>
    <div className="composer-reveal" id={bodyId} inert={collapsed} aria-hidden={collapsed}>
      <div className="composer-clip"><div className="composer-body">
        {children({ collapsed, onInputState: setInput, onAutoSendState: setAuto })}
      </div></div>
    </div>
  </footer>
})
