import { type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronRight } from '@icons'
import type { EnhancementMode, EnhancementStrength } from '@shared/player'
import { POPOVER_EXIT_MS, useLingering } from './usePresence'

type Way = Exclude<EnhancementMode, 'off'>
const WAYS: { way: Way; name: string; about: string; strengths: { strength: EnhancementStrength; name: string; about: string }[] }[] = [
  { way: 'clarity', name: '轻量增强', about: '放大加锐化，显卡负担小', strengths: [
    { strength: 'low', name: '弱', about: '轻微锐化' }, { strength: 'medium', name: '中', about: '明显一些' }, { strength: 'high', name: '强', about: '最锐，噪点也更显眼' }] },
  { way: 'anime', name: '动漫超分', about: '先修复噪点和糊边，需要时再放大', strengths: [
    { strength: 'low', name: '弱', about: '柔和修复，模型最小' }, { strength: 'medium', name: '中', about: '修复' }, { strength: 'high', name: '强', about: '高质量修复，显卡占用最高' }] },
]
const nameOf = (mode: EnhancementMode, strength: EnhancementStrength | undefined): string => {
  const way = WAYS.find(item => item.way === mode)
  return way ? `${way.name} · ${way.strengths.find(item => item.strength === (strength ?? 'medium'))?.name ?? '中'}` : '超分：关'
}

/**
 * 超分 on the player's bar: a menu in two levels. The first names the ways of enhancing (and "off"); pointing at one,
 * or opening it with the keyboard, shows that way's own three strengths beside it. The strength of one way says
 * nothing about the other, which is why they are not one shared control.
 *
 * Both levels are native popovers: in the top layer, so the bar and a fullscreen picture cannot clip them, and closed
 * by a click elsewhere or Esc (Esc closes the inner level first).
 */
export function EnhancementMenu({ mode, strength, disabled, onChoose }: {
  mode: EnhancementMode; strength?: EnhancementStrength; disabled?: boolean
  onChoose: (mode: EnhancementMode, strength?: EnhancementStrength) => void
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false), [way, setWay] = useState<Way>()
  /** Set when the inner level was opened from the keyboard or a click: its first move is to take the focus. */
  const focusInner = useRef(false)
  /**
   * Counts the times a way was opened on purpose (a click, →), so the inner level is shown and takes the focus even
   * when that way is already the one shown. A real press on the way's item light-dismisses the inner level first (the
   * item's nearest open popover is the outer one): with `way` unchanged nothing showed it again, and each click
   * closed or opened the strengths in turn, leaving `focusInner` set for a later hover to jump the focus.
   */
  const [opened, setOpened] = useState(0)
  const openWay = (next: Way, instant: boolean): void => {
    inner.current?.toggleAttribute('data-instant', instant)
    focusInner.current = true; setWay(next); setOpened(n => n + 1)
  }
  const { value: shown } = useLingering(WAYS.find(item => item.way === way), POPOVER_EXIT_MS)
  useLayoutEffect(() => {
    const box = menu.current, anchor = trigger.current
    if (!open || !box || !anchor) return
    // The window the bar is in, which is not always the one this script runs in.
    const view = anchor.ownerDocument.defaultView ?? window
    const place = (): void => {
      const rect = anchor.getBoundingClientRect(), width = box.offsetWidth, height = box.offsetHeight
      const left = Math.max(8, Math.min(view.innerWidth - width - 8, rect.left))
      const above = rect.top - 6 - height >= 8
      box.style.left = `${left}px`
      box.style.top = `${above ? rect.top - 6 - height : Math.max(8, Math.min(view.innerHeight - height - 8, rect.bottom + 6))}px`
      box.style.transformOrigin = `${Math.max(0, Math.min(width, rect.left + rect.width / 2 - left))}px ${above ? 'bottom' : 'top'}`
      box.dataset.positioned = ''
    }
    place()
    const selected = box.querySelector<HTMLButtonElement>('[aria-checked="true"], [data-current]') ?? box.querySelector<HTMLButtonElement>('button')
    selected?.focus({ preventScroll: true })
    view.addEventListener('resize', place)
    return () => view.removeEventListener('resize', place)
  }, [open])
  useLayoutEffect(() => {
    const box = inner.current, parent = menu.current
    if (!box || !parent) return
    if (!way || !open) { if (box.matches(':popover-open')) box.hidePopover(); return }
    const item = parent.querySelector<HTMLButtonElement>(`[data-enhance-way="${way}"]`)
    if (!item) return
    if (!box.matches(':popover-open')) box.showPopover()
    const view = item.ownerDocument.defaultView ?? window
    const place = (): void => {
      // The first level can still be scaling in. Use its final layout so the submenu stays beside the selected row.
      const x = parent.offsetLeft + parent.clientLeft + item.offsetLeft
      const y = parent.offsetTop + parent.clientTop + item.offsetTop
      const width = box.offsetWidth, height = box.offsetHeight
      const right = x + item.offsetWidth + 4, onRight = right + width <= view.innerWidth - 8
      const top = Math.max(8, Math.min(view.innerHeight - height - 8, y + item.offsetHeight + 5 - height))
      box.style.left = `${onRight ? right : Math.max(8, x - 4 - width)}px`
      box.style.top = `${top}px`
      box.style.transformOrigin = `${onRight ? 'left' : 'right'} ${Math.max(0, Math.min(height, y + item.offsetHeight / 2 - top))}px`
      box.dataset.positioned = ''
    }
    place()
    if (focusInner.current) { focusInner.current = false; (box.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? box.querySelector<HTMLButtonElement>('button'))?.focus({ preventScroll: true }) }
    view.addEventListener('resize', place)
    return () => view.removeEventListener('resize', place)
  }, [way, open, opened])
  const close = (): void => { if (menu.current?.matches(':popover-open')) menu.current.hidePopover() }
  const choose = (next: EnhancementMode, level?: EnhancementStrength): void => { close(); onChoose(next, level) }
  const move = (event: KeyboardEvent<HTMLDivElement>, level: 'outer' | 'inner'): void => {
    const box = event.currentTarget, buttons = [...box.querySelectorAll<HTMLButtonElement>(':scope > button')]
    const at = buttons.indexOf(box.ownerDocument.activeElement as HTMLButtonElement)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); event.stopPropagation()
      buttons[at < 0 ? 0 : (at + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus()
    } else if (level === 'outer' && event.key === 'ArrowRight' && buttons[at]?.dataset.enhanceWay) {
      event.preventDefault(); openWay(buttons[at].dataset.enhanceWay as Way, true)
    } else if (level === 'inner' && event.key === 'ArrowLeft') {
      event.preventDefault(); event.stopPropagation()
      const back = way; setWay(undefined)
      menu.current?.querySelector<HTMLButtonElement>(`[data-enhance-way="${back}"]`)?.focus()
    }
  }
  return <>
    <button type="button" ref={trigger} className="enhancement-trigger" popoverTarget={id} aria-label="画面增强" aria-haspopup="menu" aria-expanded={open}
      data-value={mode === 'off' ? 'off' : `${mode}:${strength ?? 'medium'}`} disabled={disabled}
      onClick={event => menu.current?.toggleAttribute('data-instant', event.detail === 0)}>
      <span>{nameOf(mode, strength)}</span><ChevronDown size={12} aria-hidden/>
    </button>
    <div id={id} ref={menu} popover="auto" role="menu" aria-label="画面增强" className="enhancement-menu" inert={!open} onKeyDown={event => move(event, 'outer')}
      onToggle={event => {
        // The inner level is a popover inside this one: its toggles pass through here too.
        if (event.target !== event.currentTarget) return
        const now = event.newState === 'open'
        if (!now) { delete event.currentTarget.dataset.positioned; setWay(undefined); focusInner.current = false }
        setOpen(now)
      }}>
      <button type="button" role="menuitemradio" aria-checked={mode === 'off'} data-enhance="off" onPointerEnter={() => setWay(undefined)} onFocus={() => setWay(undefined)} onClick={() => choose('off')}>
        <span>关</span>{mode === 'off' && <Check size={14} aria-hidden/>}
      </button>
      {WAYS.map(item => <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={way === item.way} key={item.way} data-enhance-way={item.way} data-current={mode === item.way ? '' : undefined}
        onPointerEnter={() => { inner.current?.removeAttribute('data-instant'); setWay(item.way) }} onClick={event => openWay(item.way, event.detail === 0)}>
        <span>{item.name}<small>{mode === item.way ? `当前：${item.strengths.find(level => level.strength === (strength ?? 'medium'))?.name}` : item.about}</small></span><ChevronRight size={14} aria-hidden/>
      </button>)}
      <div ref={inner} popover="auto" role="menu" aria-label={shown ? `${shown.name}的强度` : '强度'} className="enhancement-menu enhancement-submenu" inert={!way || !open} onKeyDown={event => move(event, 'inner')}
        onToggle={event => { event.stopPropagation(); if (event.newState === 'closed') { delete event.currentTarget.dataset.positioned; setWay(current => current && !inner.current?.matches(':popover-open') ? undefined : current) } }}>
        {shown?.strengths.map(level => <button type="button" role="menuitemradio" aria-checked={mode === shown.way && (strength ?? 'medium') === level.strength} key={level.strength}
          data-enhance={`${shown.way}:${level.strength}`} onClick={() => choose(shown.way, level.strength)}>
          <span>{level.name}<small>{level.about}</small></span>{mode === shown.way && (strength ?? 'medium') === level.strength && <Check size={14} aria-hidden/>}
        </button>)}
      </div>
    </div>
  </>
}
