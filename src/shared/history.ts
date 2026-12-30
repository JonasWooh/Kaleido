import type { ChatEvent } from './types'

export type HistoryKind = 'danmaku' | 'superchat' | 'gift' | 'guard'
export const HISTORY_KINDS: readonly HistoryKind[] = ['danmaku', 'superchat', 'gift', 'guard']

export interface HistorySearchQuery {
  text: string
  roomId?: number
  uid?: number
  kinds?: HistoryKind[]
  from?: number
  to?: number
  /** Exclusive upper bound. */
  before?: number
  /** Page towards newer matches above this sequence, still below before. */
  after?: number
}
export interface HistorySearchHit { seq: number; roomId: number; roomName: string; event: ChatEvent }
export interface HistorySearchResult {
  hits: HistorySearchHit[]
  before?: number
  after?: number
  hasMore: boolean
  /** With more to look through: the time reached in the requested direction. */
  reached?: number
  /** Older records are still being indexed, so results may be incomplete for now. */
  indexing: boolean
}
/** hitId is empty when the record itself is gone (cleared, or past the keep-for limit). efore: the cursor for paging further back. */
export interface HistoryContext { events: ChatEvent[]; hitId: string; before: number }

export type ExportFormat = 'csv' | 'jsonl' | 'txt'
export interface HistoryExportOptions { roomId: number; format: ExportFormat; kinds: HistoryKind[]; from?: number; to?: number; includeUid: boolean }

export interface HistoryExportProgress {
  /** Rows read from the snapshot, including those skipped by the filters. */
  scanned: number
  /** Rows written to the temporary file. */
  count: number
  /** Unknown while upgrading a library whose totals are still being built. */
  total?: number
}

export type HistoryExportState = { id: number; options: HistoryExportOptions } & (
  | { phase: 'choosing' | 'writing' | 'cancelling'; progress?: HistoryExportProgress }
  | { phase: 'saved'; count: number; path: string }
  | { phase: 'cancelled' }
)

export interface HistoryStatsPayer { name: string; uid: number; gold: number }
export interface HistorySession {
  startedAt: number
  endedAt: number
  danmaku: number
  superChats: number
  gifts: number
  guards: number
  senders: number
  giftGold: number
  superChatGold: number
  guardGold: number
  /** Messages per bucket, at most MAX_SESSION_POINTS. */
  curve: number[]
  bucketMinutes: number
  payers: HistoryStatsPayer[]
  words: { word: string; count: number }[]
  /** 高能时刻: stretches where danmaku came much faster than in the rest of the session, in time order. */
  moments: HistoryMoment[]
}
/** `at`: the start of its first minute. `seq`: the first saved danmaku of that minute, to show it in the column. */
export interface HistoryMoment { at: number; seq: number; minutes: number; peak: number }
export const MAX_MOMENTS = 6
/** A session shorter than this has no "usual" pace to stand out from. */
const MOMENT_MIN_MINUTES = 10
/** Fewer danmaku a minute than this is never a moment, however quiet the rest was. */
const MOMENT_MIN_PEAK = 20
const MOMENT_RATIO = 2.5
/** No per-minute table for a span longer than this (one record with a wrong clock can stretch a session for years). */
const MOMENT_MAX_MINUTES = 3 * 24 * 60

/**
 * Runs of minutes with at least 2.5 times the session's median danmaku a minute (quiet minutes count as zero), and at
 * least 20. The busiest `MAX_MOMENTS` runs, in time order. `counts[i]` is minute `i` of the session.
 */
export function findMoments(counts: readonly number[]): { start: number; length: number; peak: number }[] {
  if (counts.length < MOMENT_MIN_MINUTES || counts.length > MOMENT_MAX_MINUTES) return []
  const threshold = Math.max(MOMENT_MIN_PEAK, [...counts].sort((a, b) => a - b)[counts.length >> 1] * MOMENT_RATIO)
  const runs: { start: number; length: number; peak: number }[] = []
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] < threshold) continue
    const last = runs.at(-1)
    if (last && last.start + last.length === i) { last.length++; last.peak = Math.max(last.peak, counts[i]) }
    else runs.push({ start: i, length: 1, peak: counts[i] })
  }
  return runs.sort((a, b) => b.peak - a.peak || a.start - b.start).slice(0, MAX_MOMENTS).sort((a, b) => a.start - b.start)
}

export const MAX_SESSIONS = 30
export const MAX_SESSION_POINTS = 120
/** Silence this long starts a new session even when no live-start message was saved. */
export const SESSION_GAP_MS = 30 * 60_000
/**
 * A room that never goes quiet for that long (a 24/7 room) would otherwise be one session for weeks: its curve says
 * nothing and the sets of senders and minutes kept for it only grow. A session is cut a day after its first record.
 */
export const MAX_SESSION_MS = 24 * 60 * 60_000
const MAX_TRACKED_WORDS = 20_000
const TOP_PAYERS = 10
const TOP_WORDS = 20

const CJK = /[぀-ヿ㐀-鿿豈-﫿가-힯]/
/** CJK characters become single tokens, so a phrase query finds words of any length, even one character. */
export function indexText(text: string): string {
  let out = ''
  for (const char of text.normalize('NFKC').toLowerCase()) {
    if (CJK.test(char)) out += ` ${char} `
    else if (/[\p{L}\p{N}]/u.test(char)) out += char
    else out += ' '
  }
  return out.replace(/\s+/g, ' ').trim()
}

/** Every space-separated term must match. Each is a quoted phrase, so user input cannot form query syntax. */
export function ftsQuery(input: string): string {
  const terms = input.trim().split(/\s+/).map(indexText).filter(Boolean).slice(0, 8)
  if (!terms.length) throw new Error('请输入要搜索的文字')
  return terms.map(term => `"${term}"${/[a-z0-9]$/.test(term) ? '*' : ''}`).join(' ')
}

export const indexedFields = (event: ChatEvent): { text: string; name: string } | undefined =>
  event.kind === 'danmaku' || event.kind === 'superchat' ? { text: indexText(event.text), name: indexText(event.uname) } : undefined

export const historyKind = (event: ChatEvent): HistoryKind | undefined =>
  (HISTORY_KINDS as readonly string[]).includes(event.kind) ? event.kind as HistoryKind : undefined

function exportFields(event: ChatEvent) {
  switch (event.kind) {
    case 'danmaku': return { text: event.text, cny: 0 }
    case 'superchat': return { text: event.text, cny: event.price }
    case 'gift': return { text: `${event.giftName} ×${event.num}`, cny: (event.paidGold ?? (event.coinType === 'gold' ? event.totalCoin : 0)) / 1000 }
    case 'guard': return { text: `大航海 ×${event.num}${event.unit}`, cny: event.price / 1000 }
    default: return undefined
  }
}
const localTime = (ts: number): string => {
  const d = new Date(ts), two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}
/** Leading characters spreadsheets treat as formulas get a quote, as in the ledger export. */
const csvCell = (value: string): string => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}
export function exportHeader(options: Pick<HistoryExportOptions, 'format' | 'includeUid'>): string {
  // The BOM lets Excel read the file as UTF-8.
  return options.format === 'csv' ? `﻿${['时间', '类型', ...(options.includeUid ? ['UID'] : []), '昵称', '内容', '金额（元）'].join(',')}\r\n` : ''
}
const KIND_LABEL: Record<HistoryKind, string> = { danmaku: '弹幕', superchat: 'SC', gift: '礼物', guard: '大航海' }
export function exportLine(event: ChatEvent, options: Pick<HistoryExportOptions, 'format' | 'includeUid'>): string | undefined {
  const kind = historyKind(event), fields = exportFields(event)
  if (!kind || !fields || !('uname' in event)) return undefined
  const uid = options.includeUid ? event.uid : undefined
  if (options.format === 'jsonl') return `${JSON.stringify({ time: new Date(event.ts).toISOString(), kind, ...(uid === undefined ? {} : { uid }), name: event.uname, text: fields.text, ...(fields.cny ? { cny: fields.cny } : {}) })}\n`
  if (options.format === 'txt') return `[${localTime(event.ts)}] ${KIND_LABEL[kind]} ${event.uname}${uid ? `(${uid})` : ''}：${fields.text}${fields.cny ? ` ¥${fields.cny}` : ''}\n`
  return `${[localTime(event.ts), KIND_LABEL[kind], ...(options.includeUid ? [String(event.uid)] : []), csvCell(event.uname), csvCell(fields.text), fields.cny ? String(fields.cny) : ''].join(',')}\r\n`
}

export function validExportOptions(value: unknown): value is HistoryExportOptions {
  const v = value as HistoryExportOptions
  return !!v && Number.isSafeInteger(v.roomId) && v.roomId > 0 && ['csv', 'jsonl', 'txt'].includes(v.format) && typeof v.includeUid === 'boolean' &&
    Array.isArray(v.kinds) && v.kinds.length > 0 && v.kinds.every(kind => HISTORY_KINDS.includes(kind)) &&
    (v.from === undefined || (Number.isFinite(v.from) && Number.isFinite(new Date(v.from).getTime()))) &&
    (v.to === undefined || (Number.isFinite(v.to) && Number.isFinite(new Date(v.to).getTime()))) &&
    (v.from === undefined || v.to === undefined || v.from <= v.to)
}

// Numeric UIDs and anonymous names occupy separate key spaces.
type SenderKey = number | string
const senderKey = (uid: number, name: string): SenderKey => uid > 0 ? uid : String(name)

interface Building {
  /** The time of its first record in arrival order (`startedAt` may be earlier: records can come out of order). */
  openedAt: number
  startedAt: number; endedAt: number; danmaku: number; superChats: number; gifts: number; guards: number
  giftGold: number; superChatGold: number; guardGold: number
  senders: Set<SenderKey>; minutes: Map<number, number>; minuteSeq: Map<number, number>; payers: Map<SenderKey, HistoryStatsPayer>; words: Map<string, number>
}
const STOP_WORDS = new Set(['这个', '那个', '什么', '就是', '不是', '可以', '一个', '我们', '你们', '他们', '没有', '还是', '真的', '怎么', '这么', '那么', '但是', '因为', '所以', '如果'])

/** Splits by arrival order, retaining the active session's aggregates and the most recent summaries. */
export class SessionBuilder {
  readonly sessions: HistorySession[] = []
  private current?: Building
  private segmenter = new Intl.Segmenter('zh', { granularity: 'word' })

  /** `seq`: where the record is saved; without it the session's moments cannot be shown and are left out. */
  add(event: ChatEvent, seq = 0): void {
    if (event.kind === 'system') { if (event.text === '直播开始了') this.close(); return }
    if (event.kind === 'superchat-delete' || !Number.isFinite(event.ts)) return
    if (this.current && (event.ts - this.current.endedAt >= SESSION_GAP_MS || event.ts - this.current.openedAt >= MAX_SESSION_MS)) this.close()
    const s = this.current ??= { openedAt: event.ts, startedAt: event.ts, endedAt: event.ts, danmaku: 0, superChats: 0, gifts: 0, guards: 0, giftGold: 0, superChatGold: 0, guardGold: 0,
      senders: new Set(), minutes: new Map(), minuteSeq: new Map(), payers: new Map(), words: new Map() }
    s.startedAt = Math.min(s.startedAt, event.ts)
    s.endedAt = Math.max(s.endedAt, event.ts)
    const minute = Math.floor(event.ts / 60_000)
    s.senders.add(senderKey(event.uid, event.uname))
    if (event.kind === 'danmaku') {
      s.danmaku++
      s.minutes.set(minute, (s.minutes.get(minute) ?? 0) + 1)
      if (seq > 0 && !s.minuteSeq.has(minute)) s.minuteSeq.set(minute, seq)
      if (!event.emoteUrl) this.words(s, event.text)
    } else if (event.kind === 'superchat') {
      s.superChats++
      const gold = Math.round(event.price * 1000)
      s.superChatGold += gold; this.pay(s, event.uid, event.uname, gold)
    } else if (event.kind === 'gift') {
      s.gifts++
      const gold = event.paidGold ?? (event.coinType === 'gold' ? event.totalCoin : 0)
      s.giftGold += gold; this.pay(s, event.uid, event.uname, gold)
    } else {
      s.guards++
      s.guardGold += event.price; this.pay(s, event.uid, event.uname, event.price)
    }
  }
  /** An independent accumulator for a newer WAL snapshot. Closed summaries are immutable. */
  fork(): SessionBuilder {
    const next = new SessionBuilder()
    next.sessions.push(...this.sessions)
    next.current = structuredClone(this.current)
    return next
  }

  snapshot(): HistorySession[] { return this.fork().finish() }

  finish(): HistorySession[] { this.close(); return this.sessions.slice(-MAX_SESSIONS).reverse() }

  private pay(s: Building, uid: number, name: string, gold: number): void {
    if (!(gold > 0)) return
    const key = senderKey(uid, name)
    const payer = s.payers.get(key)
    if (payer) { payer.gold += gold; return }
    s.payers.set(key, { name: name || '匿名观众', uid: Math.max(0, uid), gold })
  }
  private words(s: Building, text: string): void {
    for (const part of this.segmenter.segment(text.slice(0, 200))) {
      const word = part.segment.toLowerCase()
      if (!part.isWordLike || [...word].length < 2 || /^\d+$/.test(word) || STOP_WORDS.has(word)) continue
      const known = s.words.get(word)
      if (known !== undefined) s.words.set(word, known + 1)
      else if (s.words.size < MAX_TRACKED_WORDS) s.words.set(word, 1)
    }
  }
  private close(): void {
    const s = this.current
    this.current = undefined
    // Sessions with nothing in them only come from markers; they are not worth listing.
    if (!s || s.danmaku + s.superChats + s.gifts + s.guards === 0) return
    const firstMinute = Math.floor(s.startedAt / 60_000)
    const minutes = Math.floor(s.endedAt / 60_000) - firstMinute + 1
    const bucketMinutes = Math.max(1, Math.ceil(minutes / MAX_SESSION_POINTS))
    const curve = new Array<number>(Math.ceil(minutes / bucketMinutes)).fill(0)
    for (const [minute, count] of s.minutes) {
      const at = Math.floor((minute - firstMinute) / bucketMinutes)
      curve[at] += count
    }
    const perMinute = minutes <= MOMENT_MAX_MINUTES ? new Array<number>(minutes).fill(0) : []
    if (perMinute.length) for (const [minute, count] of s.minutes) perMinute[minute - firstMinute] = count
    const moments = findMoments(perMinute).flatMap(run => {
      const seq = s.minuteSeq.get(firstMinute + run.start)
      return seq ? [{ at: (firstMinute + run.start) * 60_000, seq, minutes: run.length, peak: run.peak }] : []
    })
    const payers: HistoryStatsPayer[] = []
    for (const payer of s.payers.values()) {
      if (payers.length === TOP_PAYERS && payer.gold <= payers[TOP_PAYERS - 1].gold) continue
      payers.push(payer)
      payers.sort((a, b) => b.gold - a.gold)
      if (payers.length > TOP_PAYERS) payers.pop()
    }
    this.sessions.push({ startedAt: s.startedAt, endedAt: s.endedAt, danmaku: s.danmaku, superChats: s.superChats, gifts: s.gifts, guards: s.guards, senders: s.senders.size,
      giftGold: s.giftGold, superChatGold: s.superChatGold, guardGold: s.guardGold, curve, bucketMinutes,
      payers, moments,
      words: [...s.words].sort((a, b) => b[1] - a[1]).slice(0, TOP_WORDS).map(([word, count]) => ({ word, count })) })
    if (this.sessions.length > MAX_SESSIONS) this.sessions.shift()
  }
}
