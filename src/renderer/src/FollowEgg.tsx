import { ExternalLink, Heart } from '@icons'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import pig from './assets/sumire-pig.webp'

const LIFETIME_MS = 30_000
const EXIT_MS = 180
const LINKS = [
  { label: '主页', href: 'https://space.bilibili.com/1150976664/', text: 'space.bilibili.com/1150976664' },
  { label: '直播间', href: 'https://live.bilibili.com/1727076670', text: 'live.bilibili.com/1727076670' },
]

/**
 * A small card that pops out of the account chip once. It never takes the focus or blocks the page behind it, and it
 * leaves by itself; the countdown rests while the pointer or the keyboard focus is on it.
 */
export default function FollowEgg({ onClose }: { onClose: () => void }) {
  const [place, setPlace] = useState<{ top: number; right: number; tail: number }>()
  const [leaving, setLeaving] = useState(false)
  const [resting, setResting] = useState(false)
  const leavingRef = useRef(false)
  const remaining = useRef(LIFETIME_MS)
  const close = useCallback(() => {
    if (leavingRef.current) return
    leavingRef.current = true
    setLeaving(true)
    setTimeout(onClose, EXIT_MS)
  }, [onClose])

  useLayoutEffect(() => {
    const chip = document.querySelector<HTMLElement>('.account-chip')
    const measure = (): void => {
      const box = chip?.getBoundingClientRect()
      if (!box?.width) { setPlace({ top: 64, right: 12, tail: 40 }); return }
      const right = Math.max(12, innerWidth - box.right)
      // The tail points at the middle of the chip.
      setPlace({ top: box.bottom + 12, right, tail: Math.max(22, innerWidth - right - (box.left + box.width / 2)) })
    }
    measure()
    const observer = chip ? new ResizeObserver(measure) : undefined
    if (chip) observer?.observe(chip)
    addEventListener('resize', measure)
    return () => { observer?.disconnect(); removeEventListener('resize', measure) }
  }, [])

  useEffect(() => {
    if (resting) return
    const started = performance.now(), timer = setTimeout(close, remaining.current)
    return () => { clearTimeout(timer); remaining.current = Math.max(0, remaining.current - (performance.now() - started)) }
  }, [resting, close])

  if (!place) return null
  return (
    <section className="follow-egg" role="dialog" aria-label="枝堇Sumire" data-leaving={leaving || undefined} data-resting={resting || undefined}
      style={{ top: place.top, right: place.right, '--tail': `${place.tail}px` } as CSSProperties}
      onPointerEnter={() => setResting(true)} onPointerLeave={() => setResting(false)}
      onFocus={() => setResting(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setResting(false) }}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close() } }}>
      {/* Walks out of the card over its top-left corner. */}
      <img className="follow-egg-pig" src={pig} alt="" width={132} height={105} draggable={false}/>
      <div className="follow-egg-head">
        <p className="follow-egg-ask">你看见</p>
        <h2><strong>枝堇Sumire</strong>了吗？</h2>
      </div>
      <p className="follow-egg-note">她没丢，我只是觉得大家有权看看她有多可爱。</p>
      <ul className="follow-egg-links">
        {LINKS.map(link => <li key={link.href}>
          <a href={link.href} target="_blank" rel="noreferrer"><span>{link.label}</span><b>{link.text}</b><ExternalLink size={12} aria-hidden/></a>
        </li>)}
      </ul>
      <div className="follow-egg-actions">
        <button type="button" className="primary" onClick={close}><Heart size={14} aria-hidden/>我已关注</button>
        <button type="button" className="follow-egg-later" aria-label="下次一定" onClick={close}><span>下次一定</span><span aria-hidden>不骗人哦？</span></button>
      </div>
    </section>
  )
}
