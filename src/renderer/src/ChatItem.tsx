import type { BubbleImage, ChatEvent, DanmakuBubble, InlineEmot, SuperChatEvent } from '@shared/types'
import { Gift, Info, Timer } from '@icons'
import { isOwnGift } from '@shared/giftDisplay'
import { type CSSProperties, memo, type ReactNode, useEffect, useState } from 'react'
import { useAssets } from './styleAssets'
import { superChatEndsAt, superChatRemaining } from './superChats'
import { FansMedal, GUARD_NAMES, GuardIcon, RankBadge, WealthBadge } from './Badges'
import { highlightParts } from './displayPreferences'
import { GiftImage, ThumbnailImage } from './ThumbnailImage'
import type { GiftTotals, MessageRow } from './foldRepeated'
import { Yen } from './Yen'

const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const giftAmount = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 })
const fullTimeFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
const formatTime = (ts: number): string => timeFormat.format(ts)

/** The figure of a price in yuan, without its sign. */
export const cnyFigure = (value: number): string => Number.isInteger(value) ? value.toLocaleString('zh-CN') : value.toFixed(1)
export const formatCny = (value: number): string => `¥${cnyFigure(value)}`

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

function useBubbleArt(bubble: DanmakuBubble | undefined) {
  const { assets } = useAssets()
  const art = bubble?.id ? assets.bubbles[bubble.id] : undefined
  // Warm both variants once. CSS selects the artwork, without rerendering every message on a theme change.
  const darkReady = useImageReady(art?.dark.url)
  const lightReady = useImageReady(art?.light.url)
  return art && (darkReady || lightReady) ? { art, darkReady, lightReady } : undefined
}

// A chunk ends on a message (dividers precede it). Use the same artwork readiness and combo total as its row.
export function useChunkTail({ event, gift }: MessageRow): string {
  const bubble = event.kind === 'danmaku' ? event.bubble : undefined
  const artwork = useBubbleArt(bubble)
  if (bubble?.color || artwork) return 'bubble'
  if (event.kind === 'guard' || event.kind === 'superchat') return event.kind
  if (event.kind === 'gift' && event.coinType === 'gold' && giftTier((gift?.totalCoin ?? event.totalCoin) / 1000) === 'tier-high') return 'high-gift'
  return 'plain'
}

function useBubble(bubble: DanmakuBubble | undefined): { className: string; style?: CSSProperties } {
  const artwork = useBubbleArt(bubble)
  if (artwork) {
    const { art, darkReady, lightReady } = artwork
    const fallback = bubble?.color ?? 'transparent'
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

/**
 * An emoticon picture that, when it cannot be loaded (its address gone, the image host unreachable), shows `fallback`
 * instead of the browser's broken-image box, which hid the `[token]` it stood for. Only rows with emoticons carry it.
 */
function Emote({ fallback, ...image }: { fallback: ReactNode; className: string; src: string; alt: string; title: string; style?: CSSProperties }) {
  const [failed, setFailed] = useState(false)
  return failed ? <>{fallback}</> : <img {...image} draggable={false} onError={() => setFailed(true)} />
}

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
          ? <Emote key={i} className="inline-emot" src={emot.url} alt={part} title={part} fallback={part}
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
export interface RepeatMessage { eventId: string; text: string; emoteId?: string }

/**
 * Where a row's copy and +1 buttons go while the pointer or the keyboard is on it (MessageActions.tsx renders them for
 * one row at a time). Empty otherwise, with no width. Filled or not, it floats just left of the time and takes no room in
 * the line (messages.css), which is what keeps the row's text wrapping the same either way. A row whose name is not a
 * button (an anonymous sender) has nothing else to tab to, so its place takes the focus itself.
 */
const ActionsPlace = ({ focusable }: { focusable: boolean }) => focusable
  ? <span className="message-actions" tabIndex={0} role="group" aria-label="弹幕操作"/>
  : <span className="message-actions"/>

function DanmakuItem({ event, fresh, stagger, selfUid, mergedCount=1, mergedEndTs, highlighted, highlightWords }: {
  event: Extract<ChatEvent, { kind: 'danmaku' }>; fresh: boolean; selfUid: number
  /** Its place among rows that arrive together and come in one after another (the recent danmaku on joining). */
  stagger?: number
  mergedCount?: number; mergedEndTs?: number
  highlighted?: boolean; highlightWords?: readonly string[]
}) {
  const bubble = useBubble(event.bubble)
  const self = selfUid !== 0 && event.uid === selfUid
  const sticker = Boolean(event.emoteUrl)
  return (
    <li
      className={`ev ev-danmaku ${sticker ? 'is-sticker' : ''} ${event.guardLevel ? `guard-${event.guardLevel}` : ''} ${self ? 'self' : ''} ${bubble.className} ${fresh ? 'ev-new' : ''} ${fresh && stagger !== undefined ? 'ev-cascade' : ''} ${highlighted ? 'ev-highlight' : ''}`}
      data-replyable-sticker={sticker && event.canReply && Boolean(selfUid) && !self || undefined}
      style={fresh && stagger !== undefined ? { ...bubble.style, '--n': stagger } as CSSProperties : bubble.style}
      data-event-id={event.id}
    >
      <span className="ev-line">
        <RankBadge rank={event.onlineRank} />
        <WealthBadge level={event.wealthLevel} />
        <FansMedal medal={event.medal} />
        {event.isAdmin && <span className="tag tag-admin">房管</span>}
        <UserName uid={event.uid} name={event.uname} color={event.nameColor}/>
        <span className="sep">：</span>
        {event.replyTo && <bdi className="reply-recipient" title={`UID ${event.replyTo.uid}`}>@{event.replyTo.name} </bdi>}
        {event.emoteUrl
          ? <Emote className="emote" src={event.emoteUrl} alt={event.text} title={event.text} fallback={<span className="text">{event.text}</span>} />
          : <RichText text={event.text} emots={event.emots} words={highlighted ? highlightWords : undefined} />}
        {mergedCount>1 && <span className="repeat-count" title={`已合并 ${mergedCount} 条相同${sticker ? '表情' : '弹幕'}（${formatTime(event.ts)}–${formatTime(mergedEndTs ?? event.ts)}）`}>×{mergedCount}</span>}
        <span className="message-end">
          <ActionsPlace focusable={event.uid <= 0}/>
          <Time ts={event.ts} />
        </span>
      </span>
    </li>
  )
}

/** A combo row shows the running totals; its count bumps when a new send joins it. */
function GiftItem({ event, fresh, bump, totals, endTs, selfUid, lastId }: {
  lastId?: string
  event: Extract<ChatEvent, { kind: 'gift' }>; fresh: boolean; bump: boolean; totals?: GiftTotals; endTs?: number; selfUid: number
}) {
  const paid = event.coinType === 'gold'
  const num = totals?.num ?? event.num
  const cny = (totals?.totalCoin ?? event.totalCoin) / 1000
  const combo = (totals?.sends ?? 1) > 1
  const image = totals ? totals.image : event.giftImage
  const still = totals ? totals.imageIsStill : event.giftImageStill
  return (
    <li data-event-id={event.id} data-combo-end={combo ? lastId : undefined} data-combo-num={combo ? num : undefined} data-gift-sender={isOwnGift(event, selfUid) ? 'self' : 'other'} className={`ev ev-gift ${paid ? `paid ${giftTier(cny)}` : 'free'} ${fresh ? 'ev-new' : ''} ${combo ? 'is-combo' : ''}`}>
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
      {paid && <span className="price-pill"><Yen/>{giftAmount.format(cny)}</span>}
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
 * time and a draining bar, history cards say whether the SC ended or was deleted. A deleted card in the message list
 * stays where it was, faded and marked, as on the SC board.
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
          <span className="sc-price"><Yen/>{cnyFigure(event.price)}</span>
        </div>
        <div className="sc-when">
          <time className="sc-sent-time" dateTime={new Date(event.ts).toISOString()} title="发送时间">{formatTime(event.ts)}</time>
          {mode === 'pinned' && <span className="sc-remaining" title="剩余展示时间"><Timer size={12} aria-hidden />{formatRemaining(remaining)}</span>}
          {mode === 'history' ? <span className="sc-status">{deleted ? '已删除' : '已结束'}</span>
            : mode === 'inline' && deleted && <span className="sc-status">已删除</span>}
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
      {/* A guard notice can come without its price: no tag then, rather than ¥NaN. */}
      {event.price > 0 && <span className="price-pill"><Yen/>{cnyFigure(event.price / 1000)}</span>}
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
export const ChatItem = memo(function ChatItem({ event, fresh = false, stagger, bump = false, gift, lastId, selfUid, mergedCount, mergedEndTs, highlighted, highlightWords, deleted = false }: {
  event: ChatEvent; fresh?: boolean; stagger?: number; bump?: boolean; gift?: GiftTotals; lastId?: string; selfUid: number; mergedCount?: number; mergedEndTs?: number
  highlighted?: boolean; highlightWords?: readonly string[]
  /** An SC the streamer or admins removed. */
  deleted?: boolean
}) {
  switch (event.kind) {
    case 'danmaku': return <DanmakuItem event={event} fresh={fresh} stagger={stagger} selfUid={selfUid} mergedCount={mergedCount} mergedEndTs={mergedEndTs} highlighted={highlighted} highlightWords={highlightWords} />
    case 'gift': return <GiftItem event={event} fresh={fresh} bump={bump} totals={gift} lastId={lastId} endTs={mergedEndTs} selfUid={selfUid} />
    case 'superchat': return <SuperChatCard event={event} fresh={fresh} highlighted={highlighted} deleted={deleted} />
    case 'guard': return <GuardItem event={event} fresh={fresh} />
    case 'system': return <SystemItem event={event} fresh={fresh} />
    case 'superchat-delete': return null
  }
})
