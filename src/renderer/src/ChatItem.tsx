import type { BubbleImage, ChatEvent, DanmakuBubble, InlineEmot, SuperChatEvent } from '@shared/types'
import { Check, Copy, Gift, Info, Timer } from '@icons'
import { isOwnGift } from '@shared/giftDisplay'
import { type CSSProperties, memo, useEffect, useState } from 'react'
import { useAssets } from './styleAssets'
import { useTransient } from './useTransient'
import { superChatEndsAt, superChatRemaining } from './superChats'
import { FansMedal, GUARD_NAMES, GuardIcon, RankBadge, WealthBadge } from './Badges'
import { highlightParts } from './displayPreferences'
import { GiftImage, ThumbnailImage } from './ThumbnailImage'
import type { GiftTotals } from './foldRepeated'

const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const giftAmount = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 })
const fullTimeFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
const formatTime = (ts: number): string => timeFormat.format(ts)

export const formatCny = (value: number): string =>
  `¥${Number.isInteger(value) ? value.toLocaleString('zh-CN') : value.toFixed(1)}`

/** Bilibili's SC price tiers, used only when a payload lacks its own colors. */
const scTier = (cny: number): number => [2000, 1000, 500, 100, 50].find((tier) => cny >= tier) ?? 30

/** Paid gift value bands drive emphasis; free gifts stay quiet. */
const giftTier = (cny: number): string => (cny >= 100 ? 'tier-high' : cny >= 10 ? 'tier-mid' : 'tier-low')

/**
 * Same technique as the web chat: the bubble artwork is a 9-slice image stretched over the whole item, using the
 * dark-theme variant on dark backgrounds. Without artwork the message falls back to the plain bubble color.
 */
// border-image fails silently (the message would just lose its background), so artwork is only used once loaded.
const imageStatus = new Map<string, 'ok' | 'error' | Promise<void>>()

function useImageReady(url: string | undefined): boolean {
  const [, rerender] = useState(0)
  const status = url ? imageStatus.get(url) : undefined
  useEffect(() => {
    if (!url) return
    let current = imageStatus.get(url)
    if (current === 'ok' || current === 'error') return
    if (!current) {
      current = new Promise<void>((resolve) => {
        const img = new Image()
        img.onload = () => { imageStatus.set(url, 'ok'); resolve() }
        img.onerror = () => { imageStatus.set(url, 'error'); resolve() }
        img.src = url
      })
      imageStatus.set(url, current)
    }
    let alive = true
    void current.then(() => { if (alive) rerender((n) => n + 1) })
    return () => { alive = false }
  }, [url])
  return status === 'ok'
}

function useBubble(bubble: DanmakuBubble | undefined): { className: string; style?: CSSProperties } {
  const { assets } = useAssets()
  const art = bubble?.id ? assets.bubbles[bubble.id] : undefined
  // Warm both variants once. CSS selects the artwork, without rerendering every message on a theme change.
  const darkReady = useImageReady(art?.dark.url)
  const lightReady = useImageReady(art?.light.url)
  const fallback = bubble?.color ?? 'transparent'
  if (art && (darkReady || lightReady)) {
    const variant = (image: BubbleImage, ready: boolean, mode: string): Record<string, string> => ({
      [`--bubble-${mode}-image`]: ready ? `url("${image.url}")` : 'none',
      [`--bubble-${mode}-slice`]: `${image.height / 2} ${image.width / 2} ${image.height / 2 - 1} ${image.width / 2 - 1} fill`,
      [`--bubble-${mode}-width`]: `${image.height / 5}px ${image.width / 5}px`,
      [`--bubble-${mode}-background`]: ready ? 'transparent' : `color-mix(in srgb, ${fallback} 22%, transparent)`,
    })
    return {
      className: 'has-bubble',
      style: {
        ...variant(art.dark, darkReady, 'dark'),
        ...variant(art.light, lightReady, 'light'),
      } as CSSProperties,
    }
  }
  if (bubble?.color) return { className: 'has-color-bubble', style: { '--bubble': bubble.color } as CSSProperties }
  // Guard status alone does not imply a bubble; only use decoration data carried by the message.
  return { className: '' }
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const Marked = ({ text, words }: { text: string; words?: readonly string[] }) => words?.length
  ? <>{highlightParts(text, words).map((part, i) => part.hit ? <mark key={i} className="text-mark">{part.text}</mark> : part.text)}</>
  : <>{text}</>

/** Text with `[token]` emoticons replaced by their images, as on the web. */
function RichText({ text, emots, words }: { text: string; emots?: Record<string, InlineEmot>; words?: readonly string[] }) {
  if (!emots) return <span className="text"><Marked text={text} words={words}/></span>
  const tokens = Object.keys(emots).sort((a, b) => b.length - a.length)
  const parts = text.split(new RegExp(`(${tokens.map(escapeRegExp).join('|')})`))
  return (
    <span className="text">
      {parts.map((part, i) => {
        const emot = emots[part]
        return emot
          ? <img key={i} className="inline-emot" src={emot.url} alt={part} title={part} draggable={false}
              style={{ aspectRatio: `${emot.width} / ${emot.height}` }} />
          : <Marked key={i} text={part} words={words}/>
      })}
    </span>
  )
}

const Time = ({ ts }: { ts: number }) => <time className="ev-time" title={fullTimeFormat.format(ts)} dateTime={new Date(ts).toISOString()}>{formatTime(ts)}</time>

const Avatar = ({ src, size = 22 }: { src?: string; size?: number }) =>
  src ? <ThumbnailImage className="ev-avatar" src={src} pixels={size * 2} alt="" width={size} height={size} loading="lazy" draggable={false} /> : null

function UserName({ uid, name, color }: { uid: number; name: string; color?: string }) {
  const displayName = name.trim() || (uid > 0 ? `用户 ${uid}` : '匿名用户')
  return uid > 0 ? <button type="button" className="uname user-link" data-user-uid={uid} style={color?{color}:undefined} title={`查看 ${displayName} 的资料`}>{displayName}</button>
    : <span className="uname" style={color?{color}:undefined}>{displayName}</span>
}

/** What +1 resends: plain text, or a standalone sticker by its unique id. */
export interface RepeatMessage { text: string; emoteId?: string }

function DanmakuItem({ event, fresh, selfUid, onRepeat, mergedCount=1, mergedEndTs, highlighted, highlightWords }: {
  event: Extract<ChatEvent, { kind: 'danmaku' }>; fresh: boolean; selfUid: number
  onRepeat?: (message: RepeatMessage) => void; mergedCount?: number; mergedEndTs?: number
  highlighted?: boolean; highlightWords?: readonly string[]
}) {
  const bubble = useBubble(event.bubble)
  // The check mark and its text clear themselves; a failure stays until the next attempt.
  const [copyState, setCopyState] = useTransient<'已复制' | '复制失败'>(1500)
  const self = selfUid !== 0 && event.uid === selfUid
  // A sticker's text is only its description; repeating it must resend the sticker itself.
  const sticker = Boolean(event.emoteUrl)
  return (
    <li
      className={`ev ev-danmaku ${event.guardLevel ? `guard-${event.guardLevel}` : ''} ${self ? 'self' : ''} ${bubble.className} ${fresh ? 'ev-new' : ''} ${highlighted ? 'ev-highlight' : ''}`}
      style={bubble.style}
      data-event-id={event.id}
    >
      <span className="ev-line">
        <RankBadge rank={event.onlineRank} />
        <WealthBadge level={event.wealthLevel} />
        <FansMedal medal={event.medal} />
        {event.isAdmin && <span className="tag tag-admin">房管</span>}
        <UserName uid={event.uid} name={event.uname} color={event.nameColor}/>
        <span className="sep">：</span>
        {event.emoteUrl
          ? <img className="emote" src={event.emoteUrl} alt={event.text} title={event.text} draggable={false} />
          : <RichText text={event.text} emots={event.emots} words={highlighted ? highlightWords : undefined} />}
        {mergedCount>1 && <span className="repeat-count" title={`合并 ${mergedCount} 条相同${sticker ? '表情' : '弹幕'}（${formatTime(event.ts)}–${formatTime(mergedEndTs ?? event.ts)}），显示的是第一条的发送者`}>×{mergedCount}</span>}
        <span className="message-end">
          <span className="message-actions">
            <button type="button" aria-label="复制弹幕" title="复制弹幕内容" className={copyState === '已复制' ? 'is-done' : undefined} onClick={() => {
              void window.api.clipboard.copy(event.text).then(() => setCopyState('已复制')).catch(() => setCopyState('复制失败', true))
            }}>{copyState === '已复制' ? <Check size={13} /> : <Copy size={13} />}<span className="copy-result" role="status">{copyState ?? ''}</span></button>
            {onRepeat && <button type="button" aria-label="加一发送相同弹幕"
              title={!selfUid ? '登录后可 +1 发送' : sticker && !event.emoteId ? '无法识别这个表情，不能 +1' : sticker ? '发送一次相同表情' : '发送一次相同弹幕'}
              disabled={!selfUid || (sticker ? !event.emoteId : !event.text.trim())}
              onClick={() => onRepeat(sticker ? { text: event.text, emoteId: event.emoteId } : { text: event.text })}>+1</button>}
          </span>
          <Time ts={event.ts} />
        </span>
      </span>
    </li>
  )
}

/** A combo row shows the running totals; its count bumps when a new send joins it. */
function GiftItem({ event, fresh, bump, totals, endTs, selfUid }: {
  event: Extract<ChatEvent, { kind: 'gift' }>; fresh: boolean; bump: boolean; totals?: GiftTotals; endTs?: number; selfUid: number
}) {
  const paid = event.coinType === 'gold'
  const num = totals?.num ?? event.num
  const cny = (totals?.totalCoin ?? event.totalCoin) / 1000
  const combo = (totals?.sends ?? 1) > 1
  const image = totals ? totals.image : event.giftImage
  const still = totals ? totals.imageIsStill : event.giftImageStill
  return (
    <li data-event-id={event.id} data-gift-sender={isOwnGift(event, selfUid) ? 'self' : 'other'} className={`ev ev-gift ${paid ? `paid ${giftTier(cny)}` : 'free'} ${fresh ? 'ev-new' : ''} ${combo ? 'is-combo' : ''}`}>
      <Avatar src={event.face} />
      <span className="ev-line">
        <FansMedal medal={event.medal} />
        <UserName uid={event.uid} name={event.uname}/>
        <span className="gift-action">{event.action}</span>
        <span className="gift-name">{event.giftName}</span>
        {/* Keyed by the total, so a bump replays on every new send. */}
        <span key={num} className={`gift-count ${bump ? 'bump' : ''}`} title={combo ? `连击 ${totals!.sends} 次` : undefined}>×{num}</span>
      </span>
      {image
        ? <GiftImage className="gift-thumb" src={image} still={still} pixels={cny >= 100 ? 80 : 60} alt="" loading="lazy" draggable={false} />
        : <Gift className="gift-thumb-icon" size={18} aria-hidden />}
      {paid && <span className="price-pill">¥{giftAmount.format(cny)}</span>}
      <Time ts={endTs ?? event.ts} />
    </li>
  )
}

const formatRemaining = (ms: number): string => {
  const total = Math.ceil(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

type SuperChatMode = 'inline' | 'pinned' | 'history'

/**
 * SC card in the official colors. The send time is always shown (like the web); pinned cards add the remaining
 * time and a draining bar, history cards say whether the SC ended or was deleted.
 */
export const SuperChatCard = memo(function SuperChatCard({ event, mode = 'inline', now = Date.now(), deleted = false, fresh = false, highlighted = false }: {
  highlighted?: boolean
  event: SuperChatEvent
  mode?: SuperChatMode
  now?: number
  deleted?: boolean
  /** Inline cards animate only when they just arrived; pinned and history cards animate when shown. */
  fresh?: boolean
}) {
  const style = event.colors
    ? ({ '--sc-header': event.colors.header, '--sc-body': event.colors.body, '--sc-price': event.colors.price,
        '--sc-text': event.colors.text } as CSSProperties)
    : undefined
  const remaining = mode === 'pinned' ? Math.max(0, superChatEndsAt(event) - now) : 0
  return (
    <li data-event-id={event.id} className={`ev-sc sc-mode-${mode} ${mode === 'inline' ? 'ev' : ''} ${event.colors ? 'has-colors' : `tier-${scTier(event.price)}`} ${deleted ? 'is-deleted' : ''} ${fresh ? 'ev-new' : ''} ${highlighted ? 'ev-highlight' : ''}`}
      style={style}>
      <div className="sc-head">
        <Avatar src={event.face} size={32} />
        <div className="sc-who">
          <span className="ev-line">
            <FansMedal medal={event.medal} />
            <UserName uid={event.uid} name={event.uname}/>
          </span>
          <span className="sc-price">{formatCny(event.price)}</span>
        </div>
        <div className="sc-when">
          <time className="sc-sent-time" dateTime={new Date(event.ts).toISOString()} title="发送时间">{formatTime(event.ts)}</time>
          {mode === 'pinned' && <span className="sc-remaining" title="剩余展示时间"><Timer size={11} aria-hidden />{formatRemaining(remaining)}</span>}
          {mode === 'history' && <span className="sc-status">{deleted ? '已删除' : '已结束'}</span>}
        </div>
      </div>
      {mode === 'pinned' && <div className="sc-progress" aria-hidden><span style={{ transform: `scaleX(${superChatRemaining(event, now)})` }} /></div>}
      <div className="sc-body">{event.text}</div>
    </li>
  )
})

function GuardItem({ event, fresh }: { event: Extract<ChatEvent, { kind: 'guard' }>; fresh: boolean }) {
  return (
    <li data-event-id={event.id} className={`ev ev-guard guard-${event.guardLevel} ${fresh ? 'ev-new' : ''}`}>
      <GuardIcon level={event.guardLevel} size={34} />
      <div className="guard-copy">
        <UserName uid={event.uid} name={event.uname}/>
        <span className="guard-text">
          开通了 <b>{GUARD_NAMES[event.guardLevel] ?? '大航海'}</b> ×{event.num}{event.unit}
        </span>
      </div>
      <span className="price-pill">{formatCny(event.price / 1000)}</span>
      <Time ts={event.ts} />
    </li>
  )
}

function SystemItem({ event, fresh }: { event: Extract<ChatEvent, { kind: 'system' }>; fresh: boolean }) {
  return (
    <li data-event-id={event.id} className={`ev ev-system ${fresh ? 'ev-new' : ''}`}>
      <span className="system-pill"><Info size={12} aria-hidden />{event.text}</span>
    </li>
  )
}

/** Memoized: events are immutable once received, and columns re-render on every batch. */
export const ChatItem = memo(function ChatItem({ event, fresh = false, bump = false, gift, selfUid, onRepeat, mergedCount, mergedEndTs, highlighted, highlightWords }: {
  event: ChatEvent; fresh?: boolean; bump?: boolean; gift?: GiftTotals; selfUid: number; onRepeat?: (message: RepeatMessage) => void; mergedCount?: number; mergedEndTs?: number
  highlighted?: boolean; highlightWords?: readonly string[]
}) {
  switch (event.kind) {
    case 'danmaku': return <DanmakuItem event={event} fresh={fresh} selfUid={selfUid} onRepeat={onRepeat} mergedCount={mergedCount} mergedEndTs={mergedEndTs} highlighted={highlighted} highlightWords={highlightWords} />
    case 'gift': return <GiftItem event={event} fresh={fresh} bump={bump} totals={gift} endTs={mergedEndTs} selfUid={selfUid} />
    case 'superchat': return <SuperChatCard event={event} fresh={fresh} highlighted={highlighted} />
    case 'guard': return <GuardItem event={event} fresh={fresh} />
    case 'system': return <SystemItem event={event} fresh={fresh} />
    case 'superchat-delete': return null
  }
})
