import type { EmoticonCatalog, LiveEmoticon } from '@shared/types'
import { LockKeyhole, RefreshCw, X } from '@icons'
import { useEffect, useId, useRef, useState } from 'react'
import { useSwapIn } from './useSwapIn'

interface Props {
  roomId: number
  open: boolean
  busy: boolean
  /** During the send interval stickers wait; inline emoticons only edit the draft and stay usable. */
  cooling?: boolean
  replying?: boolean
  selection?: boolean
  onCatalog?: (catalog: EmoticonCatalog) => void
  onSelect: (emoticon: LiveEmoticon) => void
  onClose: () => void
}

/** Follows the web's pack covers, recent row, locked items and two different selection actions. */
const CACHE_TTL = 5 * 60_000

export function EmoticonPicker({ roomId, open, busy, cooling = false, replying = false, selection = false, onCatalog, onSelect, onClose }: Props) {
  const [catalog, setCatalog] = useState<EmoticonCatalog>()
  const [activeId, setActiveId] = useState('')
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>()
  const fetchedAt = useRef(0)
  const manualRefresh = useRef(false)
  const pane = useRef<HTMLDivElement>(null)
  const tabs = useRef<HTMLDivElement>(null)
  const scope = useId()
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(undefined)
    const refresh = manualRefresh.current
    manualRefresh.current = false
    window.api.rooms.emoticons(roomId, refresh).then((value) => {
      if (cancelled) return
      fetchedAt.current = Date.now()
      setCatalog(value)
      onCatalog?.(value)
      let saved: string | null = null
      try { saved = localStorage.getItem(`emoticonPack:${value.uid}`) } catch { /* optional preference */ }
      setActiveId((current) => value.packs.find((p) => p.id === current)?.id ?? value.packs.find((p) => p.id === saved)?.id ?? value.packs[0]?.id ?? '')
    }).catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : String(err)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [roomId, revision, onCatalog])
  useEffect(() => {
    const strip = tabs.current
    if (!strip || !open) return
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY) || strip.scrollWidth <= strip.clientWidth) return
      const delta = event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? strip.clientWidth : 1)
      const next = Math.max(0, Math.min(strip.scrollWidth - strip.clientWidth, strip.scrollLeft + delta))
      if (next === strip.scrollLeft) return
      event.preventDefault()
      strip.scrollLeft = next
    }
    strip.addEventListener('wheel', wheel, { passive: false })
    return () => strip.removeEventListener('wheel', wheel)
  }, [open, Boolean(catalog)])
  // The account-scoped composer keeps this picker mounted. Reopening uses its catalog and images immediately.
  // Only a stale reopen refreshes in the background. The main process shares its shorter cache with the sender.
  useEffect(() => {
    if (open && fetchedAt.current && Date.now() - fetchedAt.current >= CACHE_TTL) {
      fetchedAt.current = 0
      setRevision((current) => current + 1)
    }
  }, [open])
  useEffect(() => { if (pane.current) pane.current.scrollTop = 0 }, [activeId])
  useEffect(() => { if (open) tabs.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus() }, [open, Boolean(catalog)])
  const pack = catalog?.packs.find((p) => p.id === activeId)
  useSwapIn(pane, activeId)
  const recent = pack?.recentIds.flatMap((id) => pack.emoticons.find((e) => e.id === id) ?? []) ?? []
  const renderItem = (emoticon: LiveEmoticon, prefix: string) => (
    <button type="button" key={`${prefix}-${emoticon.id}`} className={`emoticon-item ${!emoticon.allowed ? 'locked' : ''}`}
      disabled={busy || !emoticon.allowed || ((cooling || replying) && emoticon.kind === 'standalone')} aria-label={emoticon.name}
      title={emoticon.allowed ? `${emoticon.name} · ${selection ? '选用此表情' : emoticon.kind === 'inline' ? '插入到输入框' : replying ? '回复时仅支持行内表情' : '直接发送'}` : `${emoticon.name} · ${emoticon.unlockText}`}
      onClick={() => onSelect(emoticon)}>
      <img src={emoticon.image} alt="" loading="lazy" draggable={false} />
      {!emoticon.allowed && <span className="emoticon-lock"><LockKeyhole size={12} />{emoticon.unlockText}</span>}
    </button>
  )
  return (
    <section className="emoticon-picker" hidden={!open} inert={!open} role="dialog" aria-label="直播表情" onKeyDown={(event) => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose() }
    }}>
      <header className="emoticon-picker-head">
        <span>{pack ? pack.name : '表情'}</span>
        <button type="button" className="icon-btn" disabled={loading || busy} aria-label="刷新表情" onClick={() => {
          manualRefresh.current = true
          setRevision(n => n + 1)
        }}><RefreshCw size={14} className={loading ? 'spin' : undefined} /></button>
        <button type="button" className="icon-btn" aria-label="关闭表情面板" onClick={onClose}><X size={14} /></button>
      </header>
      {error && (
        <div className="emoticon-status" role="alert"><p>{error}</p><button type="button" onClick={() => setRevision((n) => n + 1)}>重试</button></div>
      )}
      {!catalog && loading ? <p className="emoticon-status" role="status">加载中…</p> : !catalog?.packs.length ? (!error && <p className="emoticon-status">本直播间没有可用的表情。</p>) : <>
        <div ref={tabs} className="emoticon-tabs" role="tablist" aria-label="表情包分组" onKeyDown={(event) => {
          const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
          const at = items.indexOf(document.activeElement as HTMLButtonElement)
          const to = event.key === 'ArrowRight' ? (at + 1) % items.length : event.key === 'ArrowLeft' ? (at + items.length - 1) % items.length : -1
          if (to >= 0) { event.preventDefault(); items[to].click(); items[to].focus() }
        }}>
          {catalog.packs.map((item, index) => <button type="button" key={item.id} role="tab" id={`${scope}-tab-${index}`}
            aria-controls={`${scope}-items`} aria-selected={item.id === activeId} tabIndex={item.id === activeId ? 0 : -1}
            title={item.name} aria-label={item.name} onClick={() => {
              setActiveId(item.id)
              try { localStorage.setItem(`emoticonPack:${catalog.uid}`, item.id) } catch { /* optional preference */ }
            }}>
            {item.cover ? <img src={item.cover} alt="" draggable={false} /> : <span>{item.name.slice(0, 2)}</span>}
          </button>)}
        </div>
        <div className="emoticon-scroll" ref={pane} id={`${scope}-items`} role="tabpanel"
          aria-labelledby={`${scope}-tab-${catalog.packs.findIndex((p) => p.id === activeId)}`}>
          {recent.length > 0 && <><div className="emoticon-section-label">最近使用</div><div className="emoticon-grid recent">{recent.map((e) => renderItem(e, 'recent'))}</div><div className="emoticon-section-label">全部表情</div></>}
          <div className={`emoticon-grid ${pack?.emoticons[0]?.kind === 'inline' ? 'inline-pack' : ''}`}>{pack?.emoticons.map((e) => renderItem(e, 'all'))}</div>
          {!pack?.emoticons.length && <p className="emoticon-status">这一组是空的。</p>}
        </div>
        <footer className="emoticon-hint">{selection ? '点击选择，不会立即发送' : pack?.emoticons[0]?.kind === 'inline' ? '点击插入到输入框' : '点击直接发送；带锁的需要先解锁'}</footer>
      </>}
    </section>
  )
}
