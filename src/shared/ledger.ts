import type { RevenueSource } from './types'

/** `submitting` is written just before the payment POST, so a crash mid-request still leaves a record. */
export type LedgerState = 'submitting' | 'accepted' | 'pending' | 'failed' | 'unknown'
/** The user's own finding after checking Bilibili, for results the app could not confirm. */
export type LedgerVerdict = 'charged' | 'not-charged'
export type LedgerOrigin = 'manual' | 'reservation'
/** What an entry means for spending: counted, still to check, or nothing was charged. */
export type LedgerStatus = 'paid' | 'unknown' | 'none'

export interface LedgerEntry {
  id: string
  at: number
  uid: number
  roomId: number
  anchorUid: number
  anchorName: string
  source: RevenueSource
  item: string
  quantity: number
  /** Battery gold actually charged (0 for bag gifts). */
  totalGold: number
  /** Original value of consumed bag gifts in gold; shown separately, never counted as spending. */
  bagValueGold?: number
  text?: string
  orderId?: string
  state: LedgerState
  message?: string
  balanceBefore?: number
  balanceAfter?: number
  origin: LedgerOrigin
  verdict?: LedgerVerdict
  note?: string
  settledAt?: number
}

export interface LedgerPreferences {
  enabled: boolean
  /** Only a warning on the confirmation page; 0 turns it off. Never blocks a payment. */
  monthlyReminderGold: number
}

export interface LedgerSnapshot {
  /** The signed-in account, or 0 when signed out (no records). */
  uid: number
  revision?: number
  preferences: LedgerPreferences
  /** Newest first. */
  entries: LedgerEntry[]
}
export interface LedgerUpdate {
  uid: number
  revision: number
  preferences: LedgerPreferences
  entries: LedgerEntry[]
  clear?: boolean
}

export function applyLedgerUpdate(snapshot: LedgerSnapshot, update: LedgerUpdate): LedgerSnapshot {
  if (snapshot.uid !== update.uid || (snapshot.revision ?? 0) >= update.revision) return snapshot
  const entries = new Map((update.clear ? [] : snapshot.entries).map(entry => [entry.id, entry]))
  for (const entry of update.entries) entries.set(entry.id, entry)
  return { uid: update.uid, revision: update.revision, preferences: update.preferences, entries: [...entries.values()].sort((a, b) => b.at - a.at) }
}

export interface LedgerFilter {
  uid?: number
  /** Local `YYYY-MM`. */
  month?: string
  anchorUid?: number
  source?: RevenueSource
  status?: LedgerStatus
}

export interface LedgerTotals {
  paidGold: number
  paidCount: number
  unknownGold: number
  unknownCount: number
  bagValueGold: number
}

export interface LedgerAnchorTotal { anchorUid: number; anchorName: string; paidGold: number; count: number }

export const DEFAULT_LEDGER_PREFERENCES: LedgerPreferences = { enabled: true, monthlyReminderGold: 0 }
/** ¥1,000,000. */
export const MAX_LEDGER_REMINDER_GOLD = 1_000_000_000
export const MAX_LEDGER_NOTE = 200

export function normalizeLedgerPreferences(value: unknown): LedgerPreferences {
  // Only the absence of a preferences row means a fresh installation.
  if (value === undefined) return { ...DEFAULT_LEDGER_PREFERENCES }
  const v = value && typeof value === 'object' ? value as Partial<LedgerPreferences> : {}
  return {
    enabled: v.enabled === true,
    monthlyReminderGold: validReminder(v.monthlyReminderGold) ? v.monthlyReminderGold : DEFAULT_LEDGER_PREFERENCES.monthlyReminderGold,
  }
}

export function validLedgerPreferencesPatch(value: unknown): value is Partial<LedgerPreferences> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as Partial<LedgerPreferences>
  return Object.keys(v).every((key) => key === 'enabled' ? typeof v.enabled === 'boolean'
    : key === 'monthlyReminderGold' && validReminder(v.monthlyReminderGold))
}

function validReminder(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_LEDGER_REMINDER_GOLD
}

export function ledgerStatus(entry: Pick<LedgerEntry, 'state' | 'verdict'>): LedgerStatus {
  if (entry.verdict === 'charged') return 'paid'
  if (entry.verdict === 'not-charged') return 'none'
  if (entry.state === 'accepted' || entry.state === 'pending') return 'paid'
  return entry.state === 'failed' ? 'none' : 'unknown'
}

const pad = (n: number): string => String(n).padStart(2, '0')
export function monthKey(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}
export function dayKey(ts: number): string {
  const d = new Date(ts)
  return `${monthKey(ts)}-${pad(d.getDate())}`
}

/** Keeps only well-formed filter fields from untrusted input. */
export function normalizeLedgerFilter(value: unknown): LedgerFilter {
  const v = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const filter: LedgerFilter = {}
  if (Number.isSafeInteger(v.uid)) filter.uid = v.uid as number
  if (typeof v.month === 'string' && /^\d{4}-\d{2}$/.test(v.month)) filter.month = v.month
  if (Number.isSafeInteger(v.anchorUid)) filter.anchorUid = v.anchorUid as number
  if (v.source === 'gold' || v.source === 'bag' || v.source === 'superchat') filter.source = v.source
  if (v.status === 'paid' || v.status === 'unknown' || v.status === 'none') filter.status = v.status
  return filter
}

export function filterLedger(entries: readonly LedgerEntry[], filter: LedgerFilter = {}): LedgerEntry[] {
  return entries.filter((e) => (filter.uid === undefined || e.uid === filter.uid) &&
    (filter.month === undefined || monthKey(e.at) === filter.month) &&
    (filter.anchorUid === undefined || e.anchorUid === filter.anchorUid) &&
    (filter.source === undefined || e.source === filter.source) &&
    (filter.status === undefined || ledgerStatus(e) === filter.status))
}

export function ledgerTotals(entries: readonly LedgerEntry[]): LedgerTotals {
  const totals: LedgerTotals = { paidGold: 0, paidCount: 0, unknownGold: 0, unknownCount: 0, bagValueGold: 0 }
  for (const entry of entries) {
    const status = ledgerStatus(entry)
    if (status === 'paid') {
      totals.paidGold += entry.totalGold
      totals.paidCount++
      totals.bagValueGold += entry.bagValueGold ?? 0
    } else if (status === 'unknown') {
      totals.unknownGold += entry.totalGold
      totals.unknownCount++
    }
  }
  return totals
}

export function paidGoldByDay(entries: readonly LedgerEntry[]): Map<string, number> {
  const days = new Map<string, number>()
  for (const entry of entries) {
    if (ledgerStatus(entry) !== 'paid') continue
    const day = dayKey(entry.at)
    days.set(day, (days.get(day) ?? 0) + entry.totalGold)
  }
  return days
}

/** Paid gold of one account in the local month containing `now`. */
export function monthSpentGold(entries: readonly LedgerEntry[], uid: number, now: number): number {
  return ledgerTotals(filterLedger(entries, { uid, month: monthKey(now) })).paidGold
}

export function anchorTotals(entries: readonly LedgerEntry[]): LedgerAnchorTotal[] {
  const byAnchor = new Map<number, LedgerAnchorTotal>()
  for (const entry of entries) {
    if (ledgerStatus(entry) !== 'paid') continue
    const row = byAnchor.get(entry.anchorUid) ?? { anchorUid: entry.anchorUid, anchorName: entry.anchorName, paidGold: 0, count: 0 }
    row.paidGold += entry.totalGold
    row.count++
    // Entries are newest first; keep the first (newest) name seen.
    byAnchor.set(entry.anchorUid, row)
  }
  return [...byAnchor.values()].sort((a, b) => b.paidGold - a.paidGold || b.count - a.count)
}

export const LEDGER_SOURCE_LABEL: Record<RevenueSource, string> = { gold: '礼物', bag: '背包礼物', superchat: 'SC' }
export const LEDGER_STATE_LABEL: Record<LedgerState, string> = {
  submitting: '提交中', accepted: '已发送', pending: '待派发', failed: '失败', unknown: '待核实',
}
export const LEDGER_VERDICT_LABEL: Record<LedgerVerdict, string> = { charged: '已核实扣费', 'not-charged': '已核实未扣费' }

/** Spreadsheet apps run cells starting with these as formulas; SC text and notes are user-written. */
function cell(value: string | number | undefined): string {
  let text = value === undefined ? '' : String(value)
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}
const yuanText = (gold: number | undefined): string | undefined => gold === undefined ? undefined : String(gold / 1000)

/** UTF-8 CSV with a BOM so Excel opens Chinese text correctly. */
export function ledgerCsv(entries: readonly LedgerEntry[]): string {
  const header = ['时间', '账号 UID', '直播间', '主播', '主播 UID', '类型', '内容', '数量', '金额（元）', '背包礼物价值（元）',
    '状态', '核实', '订单号', '来源', 'SC 内容', '付款前余额（元）', '付款后余额（元）', 'B 站消息', '备注']
  const rows = entries.map((e) => [
    new Date(e.at).toLocaleString('zh-CN', { hour12: false }), e.uid, e.roomId, e.anchorName, e.anchorUid,
    LEDGER_SOURCE_LABEL[e.source], e.item, e.quantity, yuanText(e.totalGold), yuanText(e.bagValueGold),
    LEDGER_STATE_LABEL[e.state], e.verdict ? LEDGER_VERDICT_LABEL[e.verdict] : undefined, e.orderId,
    e.origin === 'reservation' ? '预约 SC' : '手动', e.text, yuanText(e.balanceBefore), yuanText(e.balanceAfter), e.message, e.note,
  ].map(cell).join(','))
  return `﻿${[header.map(cell).join(','), ...rows].join('\r\n')}\r\n`
}
