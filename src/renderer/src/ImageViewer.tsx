import { ChevronLeft, ChevronRight, ExternalLink, LoaderCircle, X } from '@icons'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { usePlayerPresentation } from './playerPresentation'
import { usePresence } from './usePresence'

/** Matches `image-viewer-out` in viewer.css. */
const EXIT_MS = 180
const ZOOM_MS = 280

interface Viewing { images: string[]; index: number; origin?: DOMRect; key: number }
let viewing: Viewing | undefined
let opens = 0
const listeners = new Set<() => void>()
const emit = (): void => { for (const listener of listeners) listener() }
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

/** Opens the pictures full size, starting at `index`; `from` is the thumbnail it grows out of. */
export function showImages(images: string[], index: number, from?: Element): void {
  if (!images.length) return
  viewing = { images, index: Math.max(0, Math.min(images.length - 1, index)), origin: from?.getBoundingClientRect(), key: ++opens }
  emit()
}
function closeImages(): void { viewing = undefined; emit() }

/**
 * Pictures from dynamics and comments, over everything. The first picture grows out of its thumbnail; ← / → page,
 * a click toggles fit and full size (a long picture then scrolls), Esc or a click beside it closes. Mounted once in App.
 */
export function ImageViewer() {
  const state = useSyncExternalStore(subscribe, () => viewing)
  const last = useRef<Viewing | undefined>(undefined)
  if (state) last.current = state
  const presence = usePresence(state !== undefined, EXIT_MS)
  usePlayerPresentation('blur', state !== undefined)
  const shown = state ?? last.current
  if (!presence.mounted || !shown) return null
  return <Viewer key={shown.key} viewing={shown} leaving={presence.closing}/>
}

function Viewer({ viewing: { images, index: first, origin }, leaving }: { viewing: Viewing; leaving: boolean }) {
  const [index, setIndex] = useState(first)
  const [loaded, setLoaded] = useState(false)
  const [slow, setSlow] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  const [fits, setFits] = useState(true)
  const image = useRef<HTMLImageElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const grown = useRef(false)
  const url = images[index]
  const many = images.length > 1

  // Focus moves in and comes back to the thumbnail's button when it closes.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    close.current?.focus({ preventScroll: true })
    return () => { if (previous?.isConnected) previous.focus({ preventScroll: true }) }
  }, [])

  useEffect(() => {
    setLoaded(false); setZoomed(false); setSlow(false)
    const timer = setTimeout(() => setSlow(true), 160)
    return () => clearTimeout(timer)
  }, [url])

  const go = (step: number): void => { if (many) setIndex(current => (current + step + images.length) % images.length) }

  // Esc, arrows: taken before anything underneath (the comment page, the drawer, global shortcuts) sees them.
  useEffect(() => {
    if (leaving) return
    const onKey = (event: KeyboardEvent): void => {
      const handled = event.key === 'Escape' || (many && (event.key === 'ArrowLeft' || event.key === 'ArrowRight'))
      if (!handled) return
      event.preventDefault(); event.stopPropagation()
      if (event.key === 'Escape') closeImages()
      else go(event.key === 'ArrowLeft' ? -1 : 1)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [leaving, many, images.length])

  // The first picture grows out of the thumbnail that was clicked; later ones fade in place.
  useLayoutEffect(() => {
    const el = image.current
    if (!loaded || !el) return
    setFits(el.naturalWidth <= el.clientWidth + 1 && el.naturalHeight <= el.clientHeight + 1)
    if (grown.current || matchMedia('(prefers-reduced-motion: reduce)').matches) { grown.current = true; return }
    grown.current = true
    const end = el.getBoundingClientRect()
    if (!origin || !end.width || !end.height) return
    const scale = Math.max(0.05, Math.min(origin.width / end.width, origin.height / end.height))
    const dx = origin.left + origin.width / 2 - (end.left + end.width / 2), dy = origin.top + origin.height / 2 - (end.top + end.height / 2)
    el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0.4 }, { transform: 'none', opacity: 1 }],
      { duration: ZOOM_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
  }, [loaded])

  return <div className="image-viewer" data-leaving={leaving || undefined} role="dialog" aria-modal="true" aria-label={many ? `图片 ${index + 1} / ${images.length}` : '图片'}>
    <div className="image-viewer-backdrop" onClick={closeImages}/>
    <div className={`image-viewer-stage${zoomed ? ' is-zoomed' : ''}`} onClick={event => { if (event.target === event.currentTarget) closeImages() }}>
      <img key={url} ref={image} src={url} alt="" draggable={false} data-loaded={loaded || undefined}
        className={fits ? undefined : zoomed ? 'can-shrink' : 'can-zoom'}
        title={fits ? undefined : zoomed ? '点击缩小' : '点击查看原始大小'}
        onLoad={() => setLoaded(true)} onError={() => setLoaded(true)}
        onClick={() => { if (!fits) setZoomed(current => !current) }}/>
      {!loaded && slow && <span className="image-viewer-loading" role="status"><LoaderCircle className="spin" size={22}/>加载中…</span>}
    </div>
    <header className="image-viewer-bar">
      {many && <span className="image-viewer-count">{index + 1} / {images.length}</span>}
      <a href={url} target="_blank" rel="noreferrer" title="在浏览器打开原图"><ExternalLink size={15} aria-hidden/>原图</a>
      <button type="button" ref={close} className="icon-btn" aria-label="关闭" title="关闭（Esc）" onClick={closeImages}><X size={18}/></button>
    </header>
    {many && <>
      <button type="button" className="image-viewer-nav is-prev" aria-label="上一张" title="上一张（←）" onClick={() => go(-1)}><ChevronLeft size={26}/></button>
      <button type="button" className="image-viewer-nav is-next" aria-label="下一张" title="下一张（→）" onClick={() => go(1)}><ChevronRight size={26}/></button>
    </>}
  </div>
}
