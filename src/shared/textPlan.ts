import { RiskMatcher } from './riskMatcher'
/** Small, explicit abuse / solicitation phrases. This is not the platform's moderation list. */
export const BUILTIN_RISK_WORDS = [
  '傻逼', '傻比', '傻屌', '傻吊', '煞笔', '沙比', '傻b',
  '操你妈', '草你妈', '艹你妈', '去你妈的', '妈了个逼', '你妈死了', '死全家', '全家死光', '滚你妈的', 'nmsl', 'cnm', 'fuck you',
  '加微信领红包', '加群领红包', '刷单返利', '裸聊招嫖', '色情直播',
  '博彩下注', '买粉买赞', '代刷人气', '刷礼物返现', '代充电池',
]
export type RiskSource = 'houbb' | 'konsheng'
export type RiskTermSource = 'core' | 'custom' | RiskSource
export const RISK_SOURCE_LABELS: Record<RiskTermSource, string> = { core: '核心词表', custom: '自定义词', houbb: 'houbb 外部词库', konsheng: 'konsheng 外部词库' }
export interface RiskMatch { original: string; word: string; sources: RiskTermSource[] }
export interface MaskResult { text: string; count: number; matches?: RiskMatch[] }
export interface RiskDictionary { enabled: boolean; words: string[]; disabled: string[]; allow: string[]; sources?: RiskSource[]; strict?: boolean; protected?: string[] }
export interface TextPlan { chunks: string[]; replacements: number; skippedCount: number; skipped: { text: string; reason: string }[]; matches?: RiskMatch[] }
export interface TextPlanner { plan(text: string, limit: number, dictionary: RiskDictionary): Promise<TextPlan>; mask(text: string, dictionary: RiskDictionary): Promise<MaskResult> }
export const DEFAULT_RISK_DICTIONARY: RiskDictionary = { enabled: true, words: [], disabled: [], allow: [], sources: [], strict: false }
const immutableDictionaries = new WeakSet<RiskDictionary>()
/** Made by `normalizeDictionary` in this thread: frozen throughout, so the same object always holds the same words. */
export const isNormalizedDictionary = (value: RiskDictionary): boolean => immutableDictionaries.has(value)
export function normalizeDictionary(value: RiskDictionary): RiskDictionary {
  if (!value || typeof value.enabled !== 'boolean') throw new Error('无效的词典')
  const list = (items: string[]): string[] => {
    if (!Array.isArray(items) || items.length > 100_000) throw new Error('每组词汇最多 100000 条')
    if (items.some(word => typeof word !== 'string' || !word.trim() || [...word].length > 80 || !/[\p{L}\p{N}]/u.test(word))) throw new Error('词条须为 1–80 字，且包含文字或数字')
    return [...new Set(items.map(word => word.trim()))]
  }
  // Missing options in older files adopt the narrow defaults. Explicit choices remain intact.
  const result: RiskDictionary = { enabled: value.enabled, words: list(value.words), disabled: list(value.disabled), allow: list(value.allow), sources: [], strict: false }
  if (value.sources !== undefined) {
    if (!Array.isArray(value.sources) || value.sources.length > 2 || value.sources.some(s => !['houbb', 'konsheng'].includes(s))) throw new Error('无效的词库来源')
    result.sources = [...new Set(value.sources)]
  }
  if (value.strict !== undefined) { if (typeof value.strict !== 'boolean') throw new Error('无效的过滤模式'); result.strict = value.strict }
  if (value.protected !== undefined) result.protected = list(value.protected)
  if ([...result.words, ...result.disabled, ...result.allow, ...(result.protected ?? [])].reduce((n, word) => n + word.length, 0) > 3_000_000) throw new Error('自定义词典总长度不能超过 300 万字符')
  for (const list of [result.words, result.disabled, result.allow, result.sources, result.protected]) if (list) Object.freeze(list)
  Object.freeze(result); immutableDictionaries.add(result)
  return result
}
const fold = (s: string): string => s.normalize('NFKC').toLowerCase()
/** Stop this exact term across selected sources, including an explicitly added custom copy. */
export function disableRiskWord(dictionary: RiskDictionary, word: string): RiskDictionary {
  const term = fold(word)
  return normalizeDictionary({ ...dictionary, words: dictionary.words.filter(item => fold(item) !== term),
    disabled: [...new Set([...dictionary.disabled.map(fold), term])] })
}
const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const words = new Intl.Segmenter('zh', { granularity: 'word' })
const sentences = new Intl.Segmenter('zh', { granularity: 'sentence' })

let lexicons: Record<RiskSource, string[]> | undefined
let loading: Promise<void> | undefined
export async function loadRiskLexicons(dictionary: RiskDictionary): Promise<void> {
  if (!dictionary.enabled || !dictionary.sources?.length || lexicons) return
  await (loading ??= import('./risk-data/lexicons').then(data => { lexicons = data.default }).catch(error => { loading = undefined; throw error }))
}
interface RiskIndex {
  key: string
  matcher: RiskMatcher
  origins: Map<string, RiskTermSource[]>
}
let cache: { key: string; dictionary: RiskDictionary; index: RiskIndex; allow: RiskMatcher; disabled: Set<string> } | undefined
let builds = 0
export const riskMatcherStats = () => ({ builds, loaded: !!lexicons })
function compiled(dictionary: RiskDictionary) {
  if (cache?.dictionary === dictionary && isNormalizedDictionary(dictionary)) return cache
  const key = JSON.stringify([dictionary.sources ?? [], dictionary.disabled, dictionary.words, dictionary.allow])
  if (cache?.key === key) { cache.dictionary = dictionary; return cache }
  if (dictionary.sources?.length && !lexicons) throw new Error('风险词库尚未就绪，未规划或发送')
  const indexKey = JSON.stringify([dictionary.sources ?? [], dictionary.words])
  let index = cache?.index
  if (index?.key !== indexKey) {
    const origins = new Map<string, RiskTermSource[]>()
    const add = (word: string, source: RiskTermSource) => {
      const sources = origins.get(word) ?? []
      if (!sources.includes(source)) sources.push(source)
      origins.set(word, sources)
    }
    for (const term of BUILTIN_RISK_WORDS) add(fold(term), 'core')
    // The bundled lexicons are already normalized by the importer.
    for (const source of dictionary.sources ?? []) for (const term of lexicons![source]) add(term, source)
    for (const term of dictionary.words) add(fold(term), 'custom')
    index = { key: indexKey, matcher: new RiskMatcher(origins.keys()), origins }
    builds++
  }
  cache = { key, dictionary, index, allow: new RiskMatcher(dictionary.allow.map(fold)), disabled: new Set(dictionary.disabled.map(fold)) }
  return cache
}
/** Bounded preview explanations; the complete text is still scanned and masked. */
export function collectRiskMatches(target: RiskMatch[], incoming: readonly RiskMatch[]): void {
  for (const match of incoming) {
    if (target.length === 12) break
    if (!target.some(item => item.original === match.original && item.word === match.word)) target.push(match)
  }
}
export function maskRiskWords(text: string, dictionary: RiskDictionary): MaskResult {
  if (!dictionary.enabled) return { text, count: 0 }
  const units = [...graphemes.segment(text)]
  let normalized = ''
  const starts: number[] = [], ends: number[] = []
  for (const unit of units) {
    const part = fold(unit.segment)
    for (let i = 0; i < part.length; i++) { starts.push(unit.index); ends.push(unit.index + unit.segment.length) }
    normalized += part
  }
  const { index, allow, disabled } = compiled(dictionary)
  // A Latin identifier, accented word or apostrophe/hyphen compound must stay intact.
  const insideWord = new Set<number>()
  if (dictionary.strict !== true) for (const token of normalized.matchAll(/[\p{Script=Latin}\p{M}\p{N}_]+(?:['’-][\p{Script=Latin}\p{M}\p{N}_]+)*/gu)) {
    for (let at = token.index + 1; at < token.index + token[0].length; at++) insideWord.add(at)
  }
  const boundary = (a: number, b: number) => dictionary.strict === true ||
    !/^[\p{Script=Latin}\p{M}\p{N}\s_'’-]+$/u.test(normalized.slice(a, b)) || (!insideWord.has(a) && !insideWord.has(b))
  const allowed = allow.spans(normalized, boundary).sort((a, b) => a[0] - b[0])
  // Prefix maxima + binary search keeps a large allowlist from multiplying scan cost.
  for (let i = 1; i < allowed.length; i++) allowed[i][1] = Math.max(allowed[i][1], allowed[i - 1][1])
  const ranges = index.matcher.spans(normalized, (a, b) => {
    if (!boundary(a, b)) return false
    if (disabled.size) {
      const word = normalized.slice(a, b)
      if (disabled.has(word) && !index.origins.get(word)!.includes('custom')) return false
    }
    let lo = 0, hi = allowed.length
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (allowed[mid][0] <= a) lo = mid + 1; else hi = mid }
    return !lo || allowed[lo - 1][1] < b
  })
  const matches: RiskMatch[] = []
  for (const [a, b] of ranges) {
    const word = normalized.slice(a, b)
    const sources: RiskTermSource[] = disabled.has(word) ? ['custom'] : index.origins.get(word)!
    collectRiskMatches(matches, [{ original: text.slice(starts[a], ends[b - 1]), word, sources }])
    if (matches.length === 12) break
  }
  const originalRanges = ranges.map(([a, b]): [number, number] => [starts[a], ends[b - 1]]).sort((a, b) => a[0] - b[0] || b[1] - a[1])
  const merged: [number, number][] = []
  for (const range of originalRanges) {
    const last = merged.at(-1)
    if (last && range[0] < last[1]) last[1] = Math.max(last[1], range[1])
    else merged.push([...range])
  }
  let result = '', offset = 0
  for (const [start, end] of merged) { result += text.slice(offset, start) + '***'; offset = end }
  return { text: result + text.slice(offset), count: merged.length, matches }
}

/** Global partitioning avoids a greedy full first chunk leaving one character of the next word. */
export function naturalChunks(text: string, limit: number, protectedWords: readonly string[] = []): string[] {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new Error('无效的弹幕字数上限')
  const output: string[] = []
  for (const line of text.split(/\r\n?|\n/)) {
    const paragraph = line.trim()
    if (!paragraph) continue
    const units = [...graphemes.segment(paragraph)]
    const offsets = units.map(unit => unit.index).concat(paragraph.length)
    const weights = [0]
    for (const unit of units) {
      const size = [...unit.segment].length
      if (size > limit) throw new Error('单个表情或字符超出字数上限，请调高上限')
      weights.push(weights.at(-1)! + size)
    }
    const boundaries = new Map<number, number>()
    for (const word of words.segment(paragraph)) boundaries.set(word.index + word.segment.length, 16)
    for (const sentence of sentences.segment(paragraph)) boundaries.set(sentence.index + sentence.segment.length, 0)
    const protectedOffsets = new Set<number>()
    for (const phrase of protectedWords) {
      if (!phrase || [...phrase].length > limit) continue
      for (let at = paragraph.indexOf(phrase); at >= 0; at = paragraph.indexOf(phrase, at + 1)) {
        for (let i = at + 1; i < at + phrase.length; i++) protectedOffsets.add(i)
      }
    }
    const costs = Array(units.length + 1).fill(Infinity) as number[], next = Array(units.length).fill(0) as number[]
    costs[units.length] = 0
    for (let start = units.length - 1; start >= 0; start--) {
      for (let end = start + 1; end <= units.length && weights[end] - weights[start] <= limit; end++) {
        const left = units[end - 1].segment, right = units[end]?.segment || ''
        let boundary = end === units.length ? 0 : boundaries.get(offsets[end]) ?? 10000
        if (/[。！？!?][”’」』）)]*$/u.test(left)) boundary = 0
        else if (/[，、；：,;:]$/u.test(left)) boundary = 4
        else if (/\s/u.test(left) || /\s/u.test(right)) boundary = 6
        if (/^[，。！？；：、,.!?;:）)」』”’]/u.test(right) || /[（(「『“‘]$/u.test(left)) boundary += 500
        if (protectedOffsets.has(offsets[end])) boundary += 100000
        const cost = costs[end] + boundary + 3 + 4 * (1 - (weights[end] - weights[start]) / limit) ** 2
        if (cost < costs[start]) { costs[start] = cost; next[start] = end }
      }
    }
    for (let start = 0; start < units.length;) {
      const end = next[start], chunk = paragraph.slice(offsets[start], offsets[end]).trim()
      if (chunk) output.push(chunk)
      start = end
    }
  }
  return output
}

const FUNCTION_WORDS = ['不能', '不会', '不应', '不要', '没有', '能够', '可以', '应该', '已经', '正在', '但是', '所以', '因为', '如果', '然后', '并且', '而且', '不过', '也许', '可能', '必须', '需要', '将要', '就要', '为了', '于是', '虽然', '仍然']
export const DEFAULT_PROTECTED_WORDS = ['尼伯龙根']

/** No arbitrary character fallback: a sentence is committed only if its entire partition is safe. */
function safeSentenceChunks(text: string, limit: number, protection: RiskMatcher): string[] | null {
  const units = [...graphemes.segment(text)]
  const offsets = units.map(u => u.index).concat(text.length), weights = [0]
  for (const unit of units) { const n = [...unit.segment].length; if (n > limit) return null; weights.push(weights.at(-1)! + n) }
  if (weights.at(-1)! <= limit) return text.trim() ? [text.trim()] : []
  const boundaries = new Map<number, number>([[0, 0], [text.length, 0]])
  const blocked = new Int32Array(text.length + 2)
  const protect = (a: number, b: number) => { if (b - a > 1) { blocked[a + 1]++; blocked[b]-- } }
  for (const word of words.segment(text)) {
    const end = word.index + word.segment.length
    boundaries.set(word.index, 20); boundaries.set(end, 20)
    if (word.isWordLike) protect(word.index, end)
  }
  // Keep Latin words/numbers intact even on runtimes with a minimal ICU dictionary.
  for (const token of text.matchAll(/[\p{Script=Latin}\p{N}_]+(?:['’-][\p{Script=Latin}\p{N}_]+)*/gu)) protect(token.index, token.index + token[0].length)
  for (const token of text.matchAll(/\*\*\*/g)) { protect(token.index, token.index + 3); boundaries.set(token.index, 20); boundaries.set(token.index + 3, 20) }
  for (const [a, b] of protection.spans(text)) protect(a, b)
  for (const token of FUNCTION_WORDS) for (let a = text.indexOf(token); a >= 0; a = text.indexOf(token, a + 1)) {
    // These are candidate boundaries only; never remove auxiliaries or negations from the message.
    boundaries.set(a, 8); boundaries.set(a + token.length, 60)
  }
  let active = 0
  for (let i = 0; i < blocked.length; i++) { active += blocked[i]; blocked[i] = active }
  const costs = new Float64Array(units.length + 1).fill(Infinity), next = new Int32Array(units.length)
  costs[units.length] = 0
  for (let start = units.length - 1; start >= 0; start--) {
    if (start > 0 && /^[，。！？；：、,.!?;:）)」』”’]/u.test(units[start].segment)) continue
    for (let end = start + 1; end <= units.length && weights[end] - weights[start] <= limit; end++) {
      if (blocked[offsets[end]]) continue
      const left = units[end - 1].segment, right = units[end]?.segment ?? ''
      let penalty = end === units.length ? 0 : boundaries.get(offsets[end]) ?? Infinity
      if (/[。！？!?；;]$/u.test(left)) penalty = 0
      else if (/[，、：,:]$/u.test(left)) penalty = 4
      else if (/\s/u.test(left) || /\s/u.test(right)) penalty = 6
      if (/^[，。！？；：、,.!?;:）)」』”’]/u.test(right) || /[（(「『“‘]$/u.test(left)) penalty += 500
      const cost = costs[end] + penalty + 3 + 4 * (1 - (weights[end] - weights[start]) / limit) ** 2
      if (cost < costs[start]) { costs[start] = cost; next[start] = end }
    }
  }
  if (!Number.isFinite(costs[0])) return null
  const chunks: string[] = []
  for (let at = 0; at < units.length;) { const end = next[at]; const chunk = text.slice(offsets[at], offsets[end]).trim(); if (chunk) chunks.push(chunk); at = end }
  return chunks
}

export function planText(text: string, limit: number, dictionary: RiskDictionary): TextPlan {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new Error('无效的弹幕字数上限')
  const result: TextPlan = { chunks: [], replacements: 0, skippedCount: 0, skipped: [], matches: [] }
  const protection = [...DEFAULT_PROTECTED_WORDS, ...(dictionary.protected ?? []), ...dictionary.allow]
  // Protection affects segmentation only. A protected name is still masked when it contains a risk word.
  const maskedProtection = [...new Set(protection.flatMap(word => [word, maskRiskWords(word, dictionary).text]))]
  const protectionMatcher = new RiskMatcher([...maskedProtection, ...FUNCTION_WORDS])
  for (const line of text.split(/\r\n?|\n/)) for (const sentence of sentences.segment(line)) {
    const original = sentence.segment.trim()
    if (!original) continue
    let masked = maskRiskWords(original, dictionary)
    result.replacements += masked.count
    collectRiskMatches(result.matches!, masked.matches ?? [])
    let planned: string[] | null = null
    // Allowlisted context may be lost at an outgoing boundary. Recheck and repartition after expansion.
    for (let attempt = 0; attempt < 4; attempt++) {
      const chunks = safeSentenceChunks(masked.text, limit, protectionMatcher)
      if (!chunks) break
      const checked = chunks.map(chunk => maskRiskWords(chunk, dictionary))
      if (checked.every(c => c.count === 0)) { planned = chunks; break }
      result.replacements += checked.reduce((n, c) => n + c.count, 0)
      for (const part of checked) collectRiskMatches(result.matches!, part.matches ?? [])
      masked = { text: checked.map(c => c.text).join(''), count: 0 }
    }
    if (planned) result.chunks.push(...planned)
    else {
      result.skippedCount++
      if (result.skipped.length < 12) result.skipped.push({ text: [...original].slice(0, 160).join(''), reason: '字数上限内无法完整拆分，已跳过' })
    }
  }
  return result
}
