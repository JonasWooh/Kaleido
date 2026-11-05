import { naturalChunks } from './textPlan'
import { customDanmakuLength, DANMAKU_SEND_INTERVAL_MS } from './danmaku'
import type { LiveEmoticon } from './types'

export const MAX_AUTO_SEND_TEXT = 50_000
export const MIN_AUTO_SEND_SECONDS = DANMAKU_SEND_INTERVAL_MS / 1000
export const MAX_AUTO_SEND_SECONDS = 3600
/** This many filtered sentences in a row looks like the account or room being restricted, not a word in the text. */
export const MAX_BLOCKED_STREAK = 5

export interface AutoSendRule { when: 'anchor' | 'title' | 'live'; action: 'pause' | 'stop'; reply?: string }

export interface AutoSendRequest {
  roomId: number
  mode: 'repeat' | 'split' | 'emoticon'
  emoticonId?: string
  text: string
  intervalMode: 'fixed' | 'random'
  minSeconds: number
  maxSeconds: number
  /** Text/emoticon repeat modes: zero means run until manually stopped. */
  repeatCount: number
  /** Absent: use the detected account limit. Present: the user's explicit limit for this task. */
  customMaxLength?: number
  rules?: AutoSendRule[]
  /** Long-text mode only: a sentence B 站 filtered does not pause the task. Repeating one blocked sentence would be pointless. */
  skipBlocked?: boolean
}

export interface AutoSendState {
  roomId: number
  revision: number
  phase: 'running' | 'paused' | 'stopped' | 'completed'
  mode: AutoSendRequest['mode']
  emoticon?: LiveEmoticon
  sentCount: number
  totalCount: number | null
  chunkCount: number
  maxLength: number
  nextIndex: number
  nextText: string
  nextAt?: number
  sending: boolean
  error?: string
  retryCurrent?: boolean
  reaction?: string
  replySending?: boolean
  reason?: string
  preview?: string[]
  replacements?: number
  skippedCount?: number
  skipped?: { text: string; reason: string }[]
  /** Sentences B 站 filtered while `skipBlocked` was on; the list keeps the first few only. */
  blockedCount?: number
  blocked?: string[]
}

export type AutoSendAction = 'pause' | 'resume' | 'stop'

export function normalizeAutoSendRequest(value: AutoSendRequest): AutoSendRequest {
  if (!value || !Number.isSafeInteger(value.roomId) || value.roomId <= 0) throw new Error('无效的直播间号')
  if (!['repeat', 'split', 'emoticon'].includes(value.mode)) throw new Error('请选择发送方式')
  if (value.mode === 'emoticon' && (typeof value.emoticonId !== 'string' || !value.emoticonId || value.emoticonId.length > 256)) throw new Error('请选择表情')
  if (typeof value.text !== 'string' || (value.mode !== 'emoticon' && !value.text.trim())) throw new Error('请输入发送内容')
  if (value.text.length > MAX_AUTO_SEND_TEXT) throw new Error(`内容最多 ${MAX_AUTO_SEND_TEXT} 个字符`)
  if (value.intervalMode !== 'fixed' && value.intervalMode !== 'random') throw new Error('无效的间隔模式')
  const validSeconds = (n: number): boolean => typeof n === 'number' && Number.isFinite(n) && n >= MIN_AUTO_SEND_SECONDS && n <= MAX_AUTO_SEND_SECONDS
  if (!validSeconds(value.minSeconds) || (value.intervalMode === 'random' && !validSeconds(value.maxSeconds))) {
    throw new Error(`发送间隔须在 ${MIN_AUTO_SEND_SECONDS}–${MAX_AUTO_SEND_SECONDS} 秒之间`)
  }
  if (value.intervalMode === 'random' && value.maxSeconds < value.minSeconds) throw new Error('最长间隔不能小于最短间隔')
  if (!Number.isSafeInteger(value.repeatCount) || value.repeatCount < 0 || value.repeatCount > 10000) throw new Error('重复次数须为 0–10000 的整数，0 表示持续发送')
  const rules = value.rules ?? []
  if (!Array.isArray(rules) || rules.length > 3 || rules.some(r => !r || typeof r !== 'object') || new Set(rules.map(r => r.when)).size !== rules.length || rules.some(r => !['anchor', 'title', 'live'].includes(r.when) || !['pause', 'stop'].includes(r.action) || (r.reply !== undefined && (typeof r.reply !== 'string' || [...r.reply].length > 100)))) throw new Error('无效的条件动作')
  return { rules: rules.map(r => ({ when: r.when, action: r.action, reply: r.reply?.trim() })), roomId: value.roomId, mode: value.mode, text: value.text.trim(), intervalMode: value.intervalMode,
    minSeconds: value.minSeconds, maxSeconds: value.intervalMode === 'fixed' ? value.minSeconds : value.maxSeconds,
    repeatCount: value.mode === 'split' ? 1 : value.repeatCount,
    ...(value.mode === 'split' && value.skipBlocked === true ? { skipBlocked: true } : {}),
    ...(value.mode === 'emoticon' ? { emoticonId: value.emoticonId } : value.customMaxLength === undefined ? {} : { customMaxLength: customDanmakuLength(value.customMaxLength) }) }
}

/** Sentence/word aware partitioning with intact Unicode graphemes. */
export const splitDanmakuText = naturalChunks

export function autoSendMaxLength(request: AutoSendRequest, detectedLength: number): number {
  return request.customMaxLength === undefined ? detectedLength : customDanmakuLength(request.customMaxLength)
}

export function autoSendChunks(request: AutoSendRequest, detectedLength: number): string[] {
  const maxLength = autoSendMaxLength(request, detectedLength)
  if (request.mode === 'split') return splitDanmakuText(request.text, maxLength)
  if ([...request.text].length > maxLength) throw new Error(`重复内容超过 ${maxLength} 字，请改用长文本拆分`)
  return [request.text]
}

export function autoSendDelay(request: AutoSendRequest, random = Math.random): number {
  const min = Math.ceil(request.minSeconds * 1000), max = Math.floor(request.maxSeconds * 1000)
  return request.intervalMode === 'fixed' ? min : min + Math.floor(Math.max(0, Math.min(1, random())) * Math.max(0, max - min))
}
