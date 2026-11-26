import type { ReplyEmote, ReplyEmoteCatalog } from '@shared/dynamics'
import { History, LockKeyhole, RefreshCw, X } from '@icons'
import { type RefObject, useEffect, useId, useRef, useState } from 'react'
import { STORAGE_KEYS } from '../../shared/storageKeys'
import { errorMessage } from './toasts'

const RECENT_LIMIT = 16
const RECENT = 'recent'

/** One catalog per window: every comment page opens the picker at once after the first read. */
let catalog: ReplyEmoteCatalog | undefined
let pending: Promise<ReplyEmoteCatalog> | undefined
let lastTab: string | undefined
function loadCatalog(refresh = false): Promise<ReplyEmoteCatalog> {
  if (catalog && !refresh) return Promise.resolve(catalog)
  pending ??= window.api.replies.emotes().then(value => { catalog = value; return value }).finally(() => { pending = undefined })
  return pending
}

/** Emote code → picture for the codes in `text` the panel knows, so a comment just posted shows its emotes at once. */
export function knownEmotes(text: string): Record<string, string> {
  const found: Record<string, string> = {}
  for (const emote of [...(catalog?.packs.flatMap(pack => pack.emotes) ?? []), ...readRecent()])
    if (emote.url && text.includes(emote.code)) found[emote.code] = emote.url
  return found
}

function readRecent(): ReplyEmote[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEYS.replyRecentEmotes) ?? '[]')
    if (!Array.isArray(value)) return []
    return value.flatMap((entry): ReplyEmote[] => {
      const code = entry?.code, url = entry?.url
      if (typeof code !== 'string' || !code || code.length > 60) return []
      return [{ code, ...(typeof url === 'string' && url.startsWith('https://') && new URL(url).hostname.endsWith('hdslb.com') ? { url } : {}) }]
    }).slice(0, RECENT_LIMIT)
  } catch { return [] }
}
function remember(emote: ReplyEmote): ReplyEmote[] {
  const next = [{ code: emote.code, ...(emote.url ? { url: emote.url } : {}) }, ...readRecent().filter(item => item.code !== emote.code)].slice(0, RECENT_LIMIT)
  try { localStorage.setItem(STORAGE_KEYS.replyRecentEmotes, JSON.stringify(next)) } catch { /* Optional preference. */ }
  return next
}

/**
 * The comment emote panel: the account's packs (or the default ones), plus the most recently used. Picking an emote
 * inserts its code (e.g. `[doge]`) into the comment; Bilibili turns codes into pictures. Locked emotes are shown, not
 * offered.
 */
export function ReplyEmotePicker({ open, toggle, onPick, onClose }: {
  open: boolean
  /** The button that opens it: pressing it again is not an outside click. */
  toggle: RefObject<HTMLElement | null>
  onPick: (emote: ReplyEmote) => void
  onClose: () => void
}) {
  const [value, setValue] = useState(catalog)
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(false)
  const [recent, setRecent] = useState(readRecent)
  const [tab, setTab] = useState(lastTab)
  const root = useRef<HTMLElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  const scope = useId()

  const load = (refresh = false): void => {
    setLoading(true); setError(undefined)
    loadCatalog(refresh).then(next => setValue(next)).catch(e => setError(errorMessage(e))).finally(() => setLoading(false))
  }
  useEffect(() => { if (open && !value && !loading) load() }, [open])

  // A press anywhere else closes it, like the other pop-ups.
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node
      if (!root.current?.contains(target) && !toggle.current?.contains(target)) onClose()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [open, onClose, toggle])

  const packs = value?.packs ?? []
  const tabs = [...(recent.length ? [RECENT] : []), ...packs.map(pack => String(pack.id))]
  const active = tab && tabs.includes(tab) ? tab : tabs[recent.length && packs.length ? 1 : 0]
  const pack = packs.find(item => String(item.id) === active)
  const emotes = active === RECENT ? recent : pack?.emotes ?? []
  const textOnly = emotes.length > 0 && emotes.every(emote => !emote.url)
  useEffect(() => { if (pane.current) pane.current.scrollTop = 0 }, [active])

  function choose(next: string): void { lastTab = next; setTab(next) }
  function pick(emote: ReplyEmote): void {
    if (emote.locked) return
    setRecent(remember(emote))
    onPick(emote)
  }

  return <section ref={root} className="emoticon-picker reply-emote-picker" hidden={!open} inert={!open} role="dialog" aria-label="评论表情"
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() } }}>
    <header className="emoticon-picker-head">
      <span>{active === RECENT ? '最近使用' : pack?.name ?? '表情'}</span>
      <button type="button" className="icon-btn" disabled={loading} aria-label="刷新表情" title="刷新表情" onClick={() => load(true)}><RefreshCw size={13} className={loading ? 'spin' : undefined}/></button>
      <button type="button" className="icon-btn" aria-label="关闭表情面板" title="关闭（Esc）" onClick={onClose}><X size={14}/></button>
    </header>
    {error && <div className="emoticon-status" role="alert"><p>{error}</p><button type="button" onClick={() => load(true)}>重试</button></div>}
    {!value && loading ? <p className="emoticon-status" role="status">加载中…</p> : !tabs.length ? (!error && <p className="emoticon-status">没有可用的表情。</p>) : <>
      <div className="emoticon-tabs" role="tablist" aria-label="表情包" onKeyDown={event => {
        const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
        const at = items.indexOf(document.activeElement as HTMLButtonElement)
        const to = event.key === 'ArrowRight' ? (at + 1) % items.length : event.key === 'ArrowLeft' ? (at + items.length - 1) % items.length : -1
        if (to >= 0) { event.preventDefault(); items[to].click(); items[to].focus() }
      }}>
        {tabs.map((id, index) => {
          const item = packs.find(entry => String(entry.id) === id)
          const label = id === RECENT ? '最近使用' : item?.name ?? ''
          return <button type="button" key={id} role="tab" id={`${scope}-tab-${index}`} aria-controls={`${scope}-items`} aria-selected={id === active}
            tabIndex={id === active ? 0 : -1} title={label} aria-label={label} onClick={() => choose(id)}>
            {id === RECENT ? <History size={18}/> : item?.icon ? <img src={item.icon} alt="" draggable={false}/> : <span>{label.slice(0, 2)}</span>}
          </button>
        })}
      </div>
      <div className="emoticon-scroll" ref={pane} id={`${scope}-items`} role="tabpanel" aria-labelledby={`${scope}-tab-${Math.max(0, tabs.indexOf(active ?? ''))}`}>
        <div className={`emoticon-grid reply-emote-grid${textOnly ? ' is-text' : pack?.large && active !== RECENT ? ' is-large' : ' is-small'}`}>
          {emotes.map(emote => <button type="button" key={emote.code} className={`emoticon-item${emote.locked ? ' locked' : ''}${emote.url ? '' : ' is-text'}`}
            disabled={emote.locked} aria-label={emote.name ?? emote.code} title={emote.locked ? `${emote.name ?? emote.code} · 未解锁` : emote.name ?? emote.code} onClick={() => pick(emote)}>
            {emote.url ? <img src={emote.url} alt="" loading="lazy" draggable={false}/> : <span>{emote.code}</span>}
            {emote.locked && <span className="emoticon-lock"><LockKeyhole size={10}/></span>}
          </button>)}
        </div>
        {!emotes.length && <p className="emoticon-status">这一组是空的。</p>}
      </div>
      <footer className="emoticon-hint">{value?.fallback ? '没能读取账号的表情面板，先显示默认表情' : '点击插入到评论，可以连续选'}</footer>
    </>}
  </section>
}
