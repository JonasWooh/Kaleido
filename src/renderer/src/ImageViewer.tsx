import { ChevronLeft, ChevronRight, ExternalLink, LoaderCircle, X } from '@icons'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { isTabKey, trapTab } from './focusTrap'
import { usePlayerPresentation } from './playerPresentation'
import { usePresence } from './usePresence'

/** Matches `image-viewer-out` in viewer.css; the picture shrinks back into its thumbnail meanwhile. */
const EXIT_MS = 240
const OPEN_MS = 300
/** Room left for the top bar, and around the picture when it fits the window. */
const BAR = 56
const MARGIN = 24
/** Room for the page arrows at the sides when there are several pictures. */
const SIDE = 76
/** A small picture is enlarged to fit, but not beyond this many times its own size (it would only blur). */
const MAX_UPSCALE = 2.5
/** Zoom limits, relative to the fitted size and to the picture's own pixels. */
const MIN_OF_FIT = 0.5
const MAX_OF_NATURAL = 6
const MAX_OF_FIT = 10

interface Viewing { images: string[]; index: number; thumbs: (Element | null)[]; key: number }
let viewing: Viewing | undefined
let opens = 0
const listeners = new Set<() => void>()
const emit = (): void => { for (const listener of listeners) listener() }
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

/**
 * Opens the pictures full size, starting at `index`. `thumbs` are the thumbnails on the page, one per picture: the
 * picture grows out of its thumbnail and shrinks back into it when closed.
 */
export function showImages(images: string[], index: number, thumbs: (Element | null)[] = []): void {
  if (!images.length) return
  viewing = { images, index: Math.max(0, Math.min(images.length - 1, index)), thumbs, key: ++opens }
  emit()
}
function closeImages(): void { viewing = undefined; emit() }

/**
 * Pictures from dynamics and comments, over everything. A picture opens as large as the window allows; with the
 * pointer on it the wheel zooms around the pointer and dragging moves it; a click beside it closes, shrinking it back
 * into its thumbnail. ← / → page, + / − / 0 zoom, Esc closes. Mounted once in App.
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

interface View { nw: number; nh: number; fit: number; zoom: number; x: number; y: number }
const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches

function Viewer({ viewing: { images, index: first, thumbs }, leaving }: { viewing: Viewing; leaving: boolean }) {
  const [index, setIndex] = useState(first)
  const [ready, setReady] = useState(false)
  const [slow, setSlow] = useState(false)
  const [failed, setFailed] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const zoomLabel = useRef<HTMLButtonElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const view = useRef<View>({ nw: 0, nh: 0, fit: 1, zoom: 1, x: 0, y: 0 })
  const opened = useRef(false)
  const dragged = useRef(false)
  const url = images[index]
  const many = images.length > 1

  // ---- geometry: the picture element is laid out at its fitted size; zoom is a scale on top of that ----
  const stageSize = (): { w: number; h: number } => ({ w: stage.current?.clientWidth || innerWidth, h: stage.current?.clientHeight || innerHeight })
  /** Where a fitted picture sits: centred in the space under the bar. */
  const homeY = (BAR - MARGIN) / 2
  const fitFor = (nw: number, nh: number): number => {
    const { w, h } = stageSize(), side = many ? SIDE : MARGIN
    return Math.min((w - side * 2) / nw, (h - BAR - MARGIN) / nh, MAX_UPSCALE)
  }
  const limits = (v: View): [number, number] => [v.fit * MIN_OF_FIT, Math.max(v.fit * MAX_OF_FIT, MAX_OF_NATURAL)]
  /** A picture larger than the window can be moved until its edge meets the window's; a smaller one stays centred. */
  const clamp = (v: View): void => {
    const { w, h } = stageSize(), pw = v.nw * v.zoom, ph = v.nh * v.zoom
    v.x = pw <= w ? 0 : Math.max((w - pw) / 2, Math.min((pw - w) / 2, v.x))
    v.y = ph <= h - BAR ? homeY : Math.max((h - ph) / 2, Math.min((ph - h) / 2 + BAR, v.y))
  }
  const transform = (v: View, zoom = v.zoom, x = v.x, y = v.y): string => `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${zoom / v.fit})`
  /** Writes straight to the element: wheel and drag never re-render. */
  const apply = (ms = 0): void => {
    const el = image.current, v = view.current
    if (!el) return
    el.style.transition = ms && !reducedMotion() ? `transform ${ms}ms cubic-bezier(0.2, 0.8, 0.2, 1)` : 'none'
    el.style.transform = transform(v)
    el.classList.toggle('can-pan', v.nw * v.zoom > stageSize().w + 1 || v.nh * v.zoom > stageSize().h - BAR + 1)
    if (zoomLabel.current) zoomLabel.current.textContent = `${Math.round(v.zoom * 100)}%`
  }
  /** Keeps the point under (px, py) in place while zooming. */
  const zoomAt = (next: number, px: number, py: number, ms = 0): void => {
    const v = view.current, [min, max] = limits(v), zoom = Math.max(min, Math.min(max, next))
    const { w, h } = stageSize(), cx = px - w / 2, cy = py - h / 2
    v.x = cx - (cx - v.x) * zoom / v.zoom
    v.y = cy - (cy - v.y) * zoom / v.zoom
    v.zoom = zoom
    clamp(v); apply(ms)
  }
  const fit = (ms = 220): void => { const v = view.current; v.zoom = v.fit; v.x = 0; v.y = homeY; apply(ms) }

  /** The thumbnail of picture `at`, as a transform and a clip that make the fitted picture look exactly like it. */
  const thumbPose = (at: number): { transform: string; clip: string } | undefined => {
    const el = thumbs[at], v = view.current
    if (!el?.isConnected || !v.nw) return undefined
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight) return undefined
    // Scrolled out of its list: growing from (or shrinking into) a hidden spot would look like vanishing; fade instead.
    const list = el.closest('.dynamic-detail-scroll, .community-body')?.getBoundingClientRect()
    if (list && (r.bottom <= list.top || r.top >= list.bottom)) return undefined
    const { w, h } = stageSize(), cover = Math.max(r.width / v.nw, r.height / v.nh), scale = cover / v.fit
    const lw = v.nw * v.fit, lh = v.nh * v.fit
    const insetX = Math.max(0, (lw - r.width / scale) / 2), insetY = Math.max(0, (lh - r.height / scale) / 2)
    return { transform: transform(v, cover, r.left + r.width / 2 - w / 2, r.top + r.height / 2 - h / 2), clip: `inset(${insetY}px ${insetX}px round ${6 / scale}px)` }
  }

  // Focus moves in and comes back to the thumbnail's button when it closes.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    close.current?.focus({ preventScroll: true })
    return () => { if (previous?.isConnected) previous.focus({ preventScroll: true }) }
  }, [])

  useEffect(() => {
    setReady(false); setFailed(false); setSlow(false)
    const timer = setTimeout(() => setSlow(true), 160)
    return () => clearTimeout(timer)
  }, [url])

  // Loaded: lay out at the fitted size. The first picture grows out of its thumbnail; a paged-to one fades in.
  function onLoad(): void {
    const el = image.current
    if (!el || !el.naturalWidth) { setFailed(true); return }
    const v = view.current
    v.nw = el.naturalWidth; v.nh = el.naturalHeight; v.fit = fitFor(v.nw, v.nh); v.zoom = v.fit; v.x = 0; v.y = homeY
    el.style.width = `${v.nw * v.fit}px`; el.style.height = `${v.nh * v.fit}px`
    const pose = !opened.current && !reducedMotion() ? thumbPose(index) : undefined
    opened.current = true
    if (pose) {
      el.style.transition = 'none'; el.style.transform = pose.transform; el.style.clipPath = pose.clip
      el.getBoundingClientRect()
      el.style.transition = `transform ${OPEN_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1), clip-path ${OPEN_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`
      el.style.clipPath = 'inset(0px 0px round 0px)'
      el.style.transform = transform(v)
      if (zoomLabel.current) zoomLabel.current.textContent = `${Math.round(v.zoom * 100)}%`
      el.classList.toggle('can-pan', false)
    } else apply()
    setReady(true)
  }

  // Closing: the picture shrinks back into its thumbnail while the rest fades.
  useLayoutEffect(() => {
    const el = image.current
    if (!leaving || !el || !ready) return
    const pose = reducedMotion() ? undefined : thumbPose(index)
    if (!pose) return
    el.style.transition = `transform ${EXIT_MS}ms cubic-bezier(0.4, 0, 0.2, 1), clip-path ${EXIT_MS}ms cubic-bezier(0.4, 0, 0.2, 1)`
    el.style.transform = pose.transform
    el.style.clipPath = pose.clip
    el.dataset.returning = ''
  }, [leaving])

  // The window changed size: a fitted picture refits, a zoomed one stays put within the new bounds.
  useEffect(() => {
    const onResize = (): void => {
      const v = view.current
      if (!v.nw || !image.current) return
      const atFit = Math.abs(v.zoom - v.fit) < 1e-3
      const nextFit = fitFor(v.nw, v.nh)
      v.zoom = atFit ? nextFit : v.zoom
      v.fit = nextFit
      image.current.style.width = `${v.nw * v.fit}px`; image.current.style.height = `${v.nh * v.fit}px`
      if (atFit) { v.x = 0; v.y = homeY }
      clamp(v); apply()
    }
    addEventListener('resize', onResize)
    return () => removeEventListener('resize', onResize)
  }, [many])

  // Wheel: zooms only with the pointer on the picture; elsewhere it does nothing (the page underneath never scrolls).
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      const pic = image.current, v = view.current
      if (!pic || !v.nw || leaving) return
      const r = pic.getBoundingClientRect()
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) return
      const delta = event.deltaMode === 1 ? event.deltaY * 32 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY
      const box = el.getBoundingClientRect()
      // A mouse wheel moves in big notches: they glide; a touchpad's small steps follow at once.
      zoomAt(v.zoom * Math.exp(-delta * 0.0018), event.clientX - box.left, event.clientY - box.top, Math.abs(delta) >= 50 ? 140 : 0)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [leaving])

  // Dragging moves a picture larger than the window.
  function onPointerDown(event: React.PointerEvent<HTMLImageElement>): void {
    if (event.button !== 0 || !ready) return
    event.preventDefault()
    const el = event.currentTarget, v = view.current, start = { x: event.clientX, y: event.clientY, vx: v.x, vy: v.y }
    dragged.current = false
    try { el.setPointerCapture(event.pointerId) } catch { /* The pointer may already be gone. */ }
    const move = (e: PointerEvent): void => {
      const dx = e.clientX - start.x, dy = e.clientY - start.y
      if (!dragged.current && Math.hypot(dx, dy) < 3) return
      dragged.current = true
      el.classList.add('is-panning')
      v.x = start.vx + dx; v.y = start.vy + dy
      clamp(v); apply()
    }
    const up = (): void => {
      el.classList.remove('is-panning')
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  // Double-click: fitted ↔ enlarged around the pointer.
  function onDoubleClick(event: React.MouseEvent<HTMLImageElement>): void {
    const v = view.current, box = stage.current?.getBoundingClientRect()
    if (!box || !v.nw) return
    if (v.zoom > v.fit * 1.05) fit()
    else zoomAt(Math.max(v.fit * 2.5, Math.min(1, v.fit * 4)), event.clientX - box.left, event.clientY - box.top, 260)
  }

  // Hidden until the next picture is laid out at its fitted size, so it never flashes at its own size first.
  const go = (step: number): void => { if (many) { setReady(false); setIndex(current => (current + step + images.length) % images.length) } }

  // Keys: taken before anything underneath (the comment page, the drawer, global shortcuts) sees them.
  useEffect(() => {
    if (leaving) return
    const onKey = (event: KeyboardEvent): void => {
      // Tab stays on the viewer's controls, also when focus was left on the page underneath (a click on the picture).
      // Not passed on: the drawer underneath would otherwise pull it back into its own loop.
      if (isTabKey(event)) { trapTab(event, root.current); event.stopPropagation(); return }
      const { w, h } = stageSize(), v = view.current
      let handled = true
      if (event.key === 'Escape') closeImages()
      else if (many && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) go(event.key === 'ArrowLeft' ? -1 : 1)
      else if (event.key === '+' || event.key === '=') zoomAt(v.zoom * 1.25, w / 2, h / 2 + homeY, 160)
      else if (event.key === '-' || event.key === '_') zoomAt(v.zoom / 1.25, w / 2, h / 2 + homeY, 160)
      else if (event.key === '0') fit()
      else handled = false
      if (handled) { event.preventDefault(); event.stopPropagation() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [leaving, many, images.length])

  return <div ref={root} className="image-viewer" data-leaving={leaving || undefined} role="dialog" aria-modal="true" aria-label={many ? `图片 ${index + 1} / ${images.length}` : '图片'}>
    <div className="image-viewer-backdrop"/>
    {/* A click anywhere but the picture closes; the end of a drag is not a click. */}
    <div ref={stage} className="image-viewer-stage" onClick={event => {
      if (dragged.current) { dragged.current = false; return }
      if (event.target !== image.current) closeImages()
    }}>
      {!failed && <img key={url} ref={image} src={url} alt="" draggable={false} data-ready={ready || undefined}
        onLoad={onLoad} onError={() => setFailed(true)} onPointerDown={onPointerDown} onDoubleClick={onDoubleClick}/>}
      {!ready && !failed && slow && <span className="image-viewer-loading" role="status"><LoaderCircle className="spin" size={24}/>加载中…</span>}
      {failed && <span className="image-viewer-loading" role="alert">图片加载失败，可点右上角「原图」在浏览器中查看</span>}
    </div>
    <header className="image-viewer-bar">
      {many && <span className="image-viewer-count">{index + 1} / {images.length}</span>}
      <button type="button" ref={zoomLabel} className="image-viewer-zoom" title="恢复适应窗口（0）" onClick={() => fit()} hidden={!ready}>100%</button>
      <a href={url} target="_blank" rel="noreferrer" title="在浏览器打开原图"><ExternalLink size={16} aria-hidden/>原图</a>
      <button type="button" ref={close} className="icon-btn" aria-label="关闭" title="关闭（Esc）" onClick={closeImages}><X size={18}/></button>
    </header>
    {ready && <p className="image-viewer-hint" aria-hidden>滚轮缩放 · 拖动查看 · 双击放大 · 点空白处关闭</p>}
    {many && <>
      <button type="button" className="image-viewer-nav is-prev" aria-label="上一张" title="上一张（←）" onClick={() => go(-1)}><ChevronLeft size={24}/></button>
      <button type="button" className="image-viewer-nav is-next" aria-label="下一张" title="下一张（→）" onClick={() => go(1)}><ChevronRight size={24}/></button>
    </>}
  </div>
}
