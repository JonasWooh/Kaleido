import { DANMAKU_SEND_INTERVAL_MS } from './danmaku'

export const MAX_AUTO_SEND_TEXT = 50_000
export const MIN_AUTO_SEND_SECONDS = DANMAKU_SEND_INTERVAL_MS / 1000
export const MAX_AUTO_SEND_SECONDS = 3600

export interface AutoSendRequest {
  roomId: number
  mode: 'repeat' | 'split'
  text: string
  intervalMode: 'fixed' | 'random'
  minSeconds: number
  maxSeconds: number
  /** Repeat mode only: zero means run until manually stopped. */
  repeatCount: number
}

export interface AutoSendState {
  roomId: number
  revision: number
  phase: 'running' | 'paused' | 'stopped' | 'completed'
  mode: AutoSendRequest['mode']
  sentCount: number
  totalCount: number | null
  chunkCount: number
  nextIndex: number
  nextText: string
  nextAt?: number
  sending: boolean
  error?: string
  retryCurrent?: boolean
}

export type AutoSendAction = 'pause' | 'resume' | 'stop'

export function normalizeAutoSendRequest(value: AutoSendRequest): AutoSendRequest {
  if (!value || !Number.isSafeInteger(value.roomId) || value.roomId <= 0) throw new Error('无效的直播间号')
  if (value.mode !== 'repeat' && value.mode !== 'split') throw new Error('请选择重复发送或长文本拆分')
  if (typeof value.text !== 'string' || !value.text.trim()) throw new Error('请输入发送内容')
  if (value.text.length > MAX_AUTO_SEND_TEXT) throw new Error(`内容最多 ${MAX_AUTO_SEND_TEXT} 个字符`)
  if (value.intervalMode !== 'fixed' && value.intervalMode !== 'random') throw new Error('无效的间隔模式')
  const validSeconds = (n: number): boolean => typeof n === 'number' && Number.isFinite(n) && n >= MIN_AUTO_SEND_SECONDS && n <= MAX_AUTO_SEND_SECONDS
  if (!validSeconds(value.minSeconds) || (value.intervalMode === 'random' && !validSeconds(value.maxSeconds))) {
    throw new Error(`发送间隔须在 ${MIN_AUTO_SEND_SECONDS}–${MAX_AUTO_SEND_SECONDS} 秒之间`)
  }
  if (value.intervalMode === 'random' && value.maxSeconds < value.minSeconds) throw new Error('最长间隔不能小于最短间隔')
  if (!Number.isSafeInteger(value.repeatCount) || value.repeatCount < 0 || value.repeatCount > 10000) throw new Error('重复次数须为 0–10000 的整数，0 表示持续发送')
  return { roomId: value.roomId, mode: value.mode, text: value.text.trim(), intervalMode: value.intervalMode,
    minSeconds: value.minSeconds, maxSeconds: value.intervalMode === 'fixed' ? value.minSeconds : value.maxSeconds,
    repeatCount: value.mode === 'split' ? 1 : value.repeatCount }
}

/** Keep Unicode graphemes intact; prefer paragraph, punctuation and word boundaries over hard cuts. */
export function splitDanmakuText(text: string, maxLength: number): string[] {
  if (!Number.isSafeInteger(maxLength) || maxLength < 1 || maxLength > 10000) throw new Error('无效的弹幕字数上限')
  const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })
  const chunks: string[] = []
  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    const units = Array.from(segmenter.segment(paragraph.trim()), item => item.segment)
    let start = 0
    while (start < units.length) {
      let end = start, size = 0, boundary = 0
      while (end < units.length) {
        const weight = [...units[end]].length
        if (size + weight > maxLength) break
        size += weight
        end++
        if (size >= maxLength / 2 && /[\s，。！？；、,.!?;：:]$/u.test(units[end - 1])) boundary = end
      }
      if (end === start) throw new Error('有一个完整表情或组合字符超过字数上限，请调整原文')
      if (end < units.length && boundary > start) end = boundary
      const part = units.slice(start, end).join('').trim()
      if (part) chunks.push(part)
      start = end
    }
  }
  return chunks
}

export function autoSendChunks(request: AutoSendRequest, maxLength: number): string[] {
  if (request.mode === 'split') return splitDanmakuText(request.text, maxLength)
  if ([...request.text].length > maxLength) throw new Error(`重复内容超过 ${maxLength} 字，请改用长文本拆分`)
  return [request.text]
}

export function autoSendDelay(request: AutoSendRequest, random = Math.random): number {
  const min = Math.ceil(request.minSeconds * 1000), max = Math.floor(request.maxSeconds * 1000)
  return request.intervalMode === 'fixed' ? min : min + Math.floor(Math.max(0, Math.min(1, random())) * Math.max(0, max - min))
}
