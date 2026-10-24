import type { Medal } from '@shared/types'
import { type CSSProperties, useState } from 'react'
import { useAssets } from './styleAssets'

export const GUARD_NAMES: Record<number, string> = { 1: '总督', 2: '提督', 3: '舰长' }

/** An <img> that disappears instead of showing a broken icon, letting the caller's fallback take over. */
function SafeImage({ src, className, alt, title }: { src: string; className: string; alt: string; title?: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return <img className={className} src={src} alt={alt} title={title} draggable={false} onError={() => setFailed(true)} />
}

/** 荣耀等级: the official per-level badge when available, otherwise a tinted pill in the same tier color. */
export function WealthBadge({ level }: { level?: number }) {
  const { assets } = useAssets()
  const [failed, setFailed] = useState(false)
  if (!level) return null
  const url = assets.wealthMedals[level]
  if (url && !failed) {
    return <img className="badge-wealth" src={url} alt={`荣耀等级 ${level}`} title={`荣耀等级 ${level}`} draggable={false} onError={() => setFailed(true)} />
  }
  // Tiers roughly follow the official artwork: every 10 levels shift hue.
  return <span className={`badge-wealth-text tier-${Math.min(8, Math.ceil(level / 10))}`} title={`荣耀等级 ${level}`}>{level}</span>
}

export function RankBadge({ rank }: { rank?: 1 | 2 | 3 }) {
  const { assets } = useAssets()
  if (!rank) return null
  const url = assets.rankIcons[rank]
  return (
    <span className={`badge-rank rank-${rank}`} title={`在线榜第 ${rank} 名`}>
      {url ? <SafeImage className="badge-rank-img" src={url} alt="" /> : null}
      <span className="badge-rank-text">榜{rank}</span>
    </span>
  )
}

/** 粉丝牌 using Bilibili's own color set (v2 gradient, border, level chip) and guard icon. */
export function FansMedal({ medal }: { medal?: Medal }) {
  const { assets } = useAssets()
  if (!medal) return null
  const colors = medal.colors
  const style = colors
    ? ({ '--medal-start': colors.start, '--medal-end': colors.end, '--medal-border': colors.border,
        '--medal-level': colors.level, '--medal-text': colors.text } as CSSProperties)
    : undefined
  const guardIcon = medal.guardLevel ? medal.guardIcon ?? assets.guardIcons[medal.guardLevel] : undefined
  return (
    <span
      className={`fans-medal ${medal.lighted === false ? 'unlit' : ''} ${guardIcon ? 'has-guard' : ''}`}
      style={style}
      title={`${medal.name} ${medal.level} 级${medal.guardLevel ? ` · ${GUARD_NAMES[medal.guardLevel]}` : ''}${medal.lighted === false ? ' · 未点亮' : ''}`}
    >
      {guardIcon && <SafeImage className="fans-medal-guard" src={guardIcon} alt="" />}
      <span className="fans-medal-name">{medal.name}</span>
      <span className="fans-medal-level">{medal.level}</span>
    </span>
  )
}

export function GuardIcon({ level, size = 20 }: { level: number; size?: number }) {
  const { assets } = useAssets()
  const url = assets.guardIcons[level]
  if (!url) return <span className={`guard-glyph guard-${level}`}>{GUARD_NAMES[level]?.[0] ?? '舰'}</span>
  return <img className="guard-icon" src={url} alt={GUARD_NAMES[level] ?? ''} width={size} height={size} draggable={false} />
}
