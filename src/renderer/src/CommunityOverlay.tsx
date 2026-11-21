import { usePlayerPresentation } from './playerPresentation'
import { X } from '@icons'
import { type ReactNode, useEffect, useRef } from 'react'

export function CommunityOverlay({ open, title, header, kind = 'drawer', side='right', scrollHeading = false, onClose, children }: {
  open: boolean
  /** Accessible name; also shown as the heading unless `header` replaces it. */
  title: string
  header?: ReactNode
  kind?: 'drawer' | 'profile'; side?: 'left'|'right'
  /** The heading scrolls away with the content instead of staying on top; the content brings its own pinned row. */
  scrollHeading?: boolean
  onClose: () => void; children: ReactNode
}) {
  usePlayerPresentation('blur', open)
  const panel = useRef<HTMLElement>(null), close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const previous = document.activeElement as HTMLElement | null
    close.current?.focus()
    return () => { if (previous?.isConnected) previous.focus() }
  }, [open])
  return <div className={`community-backdrop ${kind}-backdrop side-${side}`} hidden={!open} inert={!open}
    onClick={e => { if (e.target === e.currentTarget) onClose() }}>
    <aside className={`community-panel ${kind}-panel${scrollHeading ? ' scrolls-heading' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={panel}
      onKeyDown={e => {
        if (e.key === 'Escape') { e.stopPropagation(); onClose() }
        if (e.key !== 'Tab') return
        const elements = [...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href]') ?? [])]
          .filter(item => item.getClientRects().length > 0 && !item.closest('[hidden]'))
        const first = elements[0], last = elements.at(-1)
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
      }}>
      <header className={`community-heading ${header ? 'has-tabs' : ''}`}>{header ?? <h2>{title}</h2>}
        <button type="button" className="icon-btn" ref={close} onClick={onClose} aria-label="关闭" title="关闭（Esc）"><X size={18} /></button>
      </header>
      {children}
    </aside>
  </div>
}
