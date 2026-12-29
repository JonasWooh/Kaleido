import { CHAT_FONT_SIZE, GIFT_TICKER_SECONDS, SENT_HISTORY_LIMIT, type DisplayPreferences, type InteractionNotice } from './community'
import type { ChatEvent } from '@shared/types'
import { DEFAULT_GIFT_INLINE_GOLD } from './giftDisplay'

export const DEFAULT_DISPLAY: DisplayPreferences = { selfBubbleColor: null, blockedKeywords: [], blockedUsers: [], entryHints: false, mergeRepeated: false, mergeWindowSeconds: 5, mergeMinCount: 3, mergeMaxGap: 0,
  giftDisplayMode: 'threshold', giftInlineMinGold: DEFAULT_GIFT_INLINE_GOLD, giftTicker: true, giftHiddenRooms: [], giftTickerFree: false, giftTickerSeconds: GIFT_TICKER_SECONDS.fallback, lotteryIcon: true, lotteryPopup: false, highlightKeywords: [], highlightUsers: [],
  chatFontSize: CHAT_FONT_SIZE.fallback, chatCompact: false, showMessageTime: true, sentHistoryLimit: SENT_HISTORY_LIMIT.fallback, scHistorySort: 'price', restorePlayers: false, highlightMentions: true, highlightAlerts: false }
const GIFT_HIDDEN_ROOMS_LIMIT = 500
export const giftsHidden = (preferences: Pick<DisplayPreferences, 'giftHiddenRooms'>, roomId: number): boolean => preferences.giftHiddenRooms.includes(roomId)
/** One room's own switch; the other rooms keep theirs. */
export function withGiftsHidden<T extends Pick<DisplayPreferences, 'giftHiddenRooms'>>(preferences: T, roomId: number, hidden: boolean): T {
  const others = preferences.giftHiddenRooms.filter(id => id !== roomId)
  return { ...preferences, giftHiddenRooms: (hidden ? [...others, roomId] : others).slice(-GIFT_HIDDEN_ROOMS_LIMIT) }
}
export const validBubbleColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
export function bubbleTextColor(background: string): string {
  const channels = [1, 3, 5].map(i => Number.parseInt(background.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
  return luminance > 0.2 ? '#17181c' : '#ffffff'
}
const integer = (value: unknown, min: number, max: number, fallback: number): number => Number.isInteger(value) && Number(value)>=min && Number(value)<=max ? Number(value) : fallback
export function normalizeDisplay(value: Partial<DisplayPreferences>): DisplayPreferences {
  return {
    selfBubbleColor: validBubbleColor(value.selfBubbleColor) ? value.selfBubbleColor.toLowerCase() : null,
    blockedKeywords: normalizedKeywords(value.blockedKeywords),
    blockedUsers: normalizedUsers(value.blockedUsers),
    highlightKeywords: normalizedKeywords(value.highlightKeywords),
    highlightUsers: normalizedUsers(value.highlightUsers),
    giftDisplayMode: value.giftDisplayMode === 'compact' ? 'compact' : 'threshold',
    giftInlineMinGold: integer(value.giftInlineMinGold, 0, Number.MAX_SAFE_INTEGER, DEFAULT_GIFT_INLINE_GOLD),
    giftTicker: value.giftTicker !== false,
    // The latest choices are kept when the list is full: a room hidden long ago and never opened again goes first.
    giftHiddenRooms: [...new Set((Array.isArray(value.giftHiddenRooms) ? value.giftHiddenRooms : []).filter(id => Number.isSafeInteger(id) && id > 0))].slice(-GIFT_HIDDEN_ROOMS_LIMIT),
    giftTickerFree: value.giftTickerFree === true,
    giftTickerSeconds: integer(value.giftTickerSeconds, GIFT_TICKER_SECONDS.min, GIFT_TICKER_SECONDS.max, GIFT_TICKER_SECONDS.fallback),
    lotteryIcon: value.lotteryIcon !== false,
    lotteryPopup: value.lotteryPopup === true,
    chatFontSize: integer(value.chatFontSize, CHAT_FONT_SIZE.min, CHAT_FONT_SIZE.max, CHAT_FONT_SIZE.fallback),
    chatCompact: value.chatCompact === true,
    showMessageTime: value.showMessageTime !== false,
    sentHistoryLimit: integer(value.sentHistoryLimit, SENT_HISTORY_LIMIT.min, SENT_HISTORY_LIMIT.max, SENT_HISTORY_LIMIT.fallback),
    scHistorySort: value.scHistorySort === 'time' ? 'time' : 'price',
    restorePlayers: value.restorePlayers === true,
    highlightMentions: value.highlightMentions !== false,
    highlightAlerts: value.highlightAlerts === true,
    entryHints: typeof value.entryHints === 'boolean' ? value.entryHints : false,
    mergeRepeated: value.mergeRepeated === true,
    mergeWindowSeconds: integer(value.mergeWindowSeconds, 1, 30, 5),
    mergeMinCount: integer(value.mergeMinCount, 2, 20, 3),
    mergeMaxGap: integer(value.mergeMaxGap, 0, 20, 0),
  }
}
const normalizedKeywords = (value: unknown): string[] => [...new Set((Array.isArray(value) ? value : [])
  .filter((s): s is string => typeof s === 'string').map(s => s.trim()).filter(Boolean))].slice(0, 100).map(s => s.slice(0, 100))
const normalizedUsers = (value: unknown): { uid: number; name: string }[] => [...new Map((Array.isArray(value) ? value : [])
  .filter(u => u && Number.isSafeInteger(u.uid) && u.uid > 0).map(u => [u.uid, { uid: u.uid as number, name: String(u.name ?? '').slice(0, 80) }])).values()].slice(0, 200)

/** Several rules can match a single line. Keep the tests shared by the row, its notice and the inbox. */
export const Highlight = { mention: 1, user: 2, keyword: 4 } as const

/** Message tints; a row hidden by a block rule never reaches this. */
export function highlightMatcher(preferences: DisplayPreferences, selfName = '', selfUid = 0) {
  // "提到我": the account's own name counts as one more word, at the cost of one more substring test per new row.
  // A one-character name would match half the chat, so it needs at least two.
  const mention = preferences.highlightMentions && selfName.trim().length >= 2 ? selfName.trim() : undefined
  const marked = mention && !preferences.highlightKeywords.some(word => word.toLowerCase() === mention.toLowerCase()) ? [...preferences.highlightKeywords, mention] : preferences.highlightKeywords
  const words = preferences.highlightKeywords.map(word => word.toLowerCase()), users = new Set(preferences.highlightUsers.map(user => user.uid))
  const name = mention?.toLowerCase()
  function reasons(event: ChatEvent, firstOnly = false): number {
    if (event.kind !== 'danmaku' && event.kind !== 'superchat') return 0
    const sender = event.uid && users.has(event.uid) ? Highlight.user : 0
    const direct = preferences.highlightMentions && selfUid > 0 && event.kind === 'danmaku' && event.replyTo?.uid === selfUid ? Highlight.mention : 0
    if ((firstOnly && (sender || direct)) || (!name && !words.length)) return sender | direct
    const text = event.text.toLowerCase()
    const me = name && text.includes(name) ? Highlight.mention : 0
    if (firstOnly && me) return me
    return sender | direct | me | (words.some(word => text.includes(word)) ? Highlight.keyword : 0)
  }
  return { words: marked, reasons, event: (event: ChatEvent): boolean => reasons(event, true) !== 0 }
}

/** Splits text into plain and matching parts, so the words can be marked without any HTML. */
export function highlightParts(text: string, words: readonly string[]): { text: string; hit: boolean }[] {
  const needles = words.filter(Boolean).map(word => word.toLowerCase()).sort((a, b) => b.length - a.length)
  if (!needles.length || !text) return [{ text, hit: false }]
  const lower = text.toLowerCase(), parts: { text: string; hit: boolean }[] = []
  // toLowerCase may change lengths for a few rare characters; indexes then would not line up, so leave such text unmarked.
  if (lower.length !== text.length) return [{ text, hit: false }]
  let from = 0
  while (from < text.length) {
    let at = -1, length = 0
    for (const needle of needles) {
      const found = lower.indexOf(needle, from)
      if (found >= 0 && (at < 0 || found < at)) { at = found; length = needle.length }
    }
    if (at < 0) break
    if (at > from) parts.push({ text: text.slice(from, at), hit: false })
    parts.push({ text: text.slice(at, at + length), hit: true })
    from = at + length
  }
  if (from < text.length) parts.push({ text: text.slice(from), hit: false })
  return parts
}
export function displayFilter(preferences: DisplayPreferences) {
  const blocked = new Set(preferences.blockedUsers.map(u => u.uid)), words = preferences.blockedKeywords.map(s => s.toLowerCase())
  const textMatches = words.length ? new WeakMap<ChatEvent, boolean>() : undefined
  const includes = (value: string): boolean => {
    if (!words.length) return false
    const lower = value.toLowerCase()
    return words.some(word => lower.includes(word))
  }
  return {
    event(event: ChatEvent): boolean {
      if ('uid' in event && event.uid && blocked.has(event.uid)) return false
      if (!textMatches || (event.kind !== 'danmaku' && event.kind !== 'superchat')) return true
      const known = textMatches.get(event)
      if (known !== undefined) return known
      const allowed = !includes(event.text)
      textMatches.set(event, allowed)
      return allowed
    },
    interaction(notice: InteractionNotice): boolean { return !blocked.has(notice.uid) && !includes(notice.name) },
  }
}
