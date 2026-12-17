import { afterAll, expect, test } from 'bun:test'
import { DEFAULT_RISK_DICTIONARY, disableRiskWord, loadRiskLexicons, maskRiskWords, naturalChunks, normalizeDictionary, planText, riskMatcherStats } from '../src/shared/textPlan'
const defaults = { ...DEFAULT_RISK_DICTIONARY, sources: [] as [], strict: false }
import { RiskDictionaryStore } from '../src/main/risk-dictionary'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Each store gets its own folder; removed after the file so a run leaves nothing in %TEMP%.
const made: string[] = []
const folder = async (): Promise<string> => { const dir = await mkdtemp(join(tmpdir(), 'kaleido-dictionary-')); made.push(dir); return dir }
afterAll(() => Promise.all(made.map(dir => rm(dir, { recursive: true, force: true }))))

test('natural boundaries preserve short sentences, long words, punctuation, Unicode and content under every limit', () => {
  expect(naturalChunks('你好。今天天气十分晴朗。', 10)).toEqual(['你好。', '今天天气十分晴朗。'])
  expect(naturalChunks('今天参加中华人民共和国的庆典。', 12, ['中华人民共和国']).join('|')).toContain('中华人民共和国')
  const text = '路明非说：“我们一起回去吧！”这是第二句话，应该保持通顺。\nHello wonderful world! e\u0301很好。'
  for (let max = 2; max <= 100; max++) {
    const chunks = naturalChunks(text, max)
    expect(chunks.every(chunk => [...chunk].length <= max)).toBe(true)
    expect(chunks.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''))
    expect(chunks.some(chunk => chunk.includes('e\u0301'))).toBe(true)
  }
})

test('dictionary masks original spans after Unicode folding, merges overlaps, honors words and scoped allow phrases', () => {
  const dictionary = normalizeDictionary({ ...defaults, words: ['坏词', '坏词组', 'ass'], allow: ['坏词典'], disabled: ['傻逼'] })
  const masked = maskRiskWords('坏词组和坏词典；class ＡＳＳ 傻逼', dictionary)
  expect(masked).toMatchObject({ text: '***和坏词典；class *** 傻逼', count: 2 })
  expect(masked.matches).toContainEqual({ original: 'ＡＳＳ', word: 'ass', sources: ['custom'] })
  expect(maskRiskWords('坏词', { ...dictionary, enabled: false }).text).toBe('坏词')
  expect(() => normalizeDictionary({ ...dictionary, words: ['***'] })).toThrow('词条')
  for (let max = 1; max <= 30; max++) {
    const plan = planText('这是坏词组，但是完整的坏词典不应误伤。', max, dictionary)
    expect(plan.chunks.every(chunk => [...chunk].length <= max && maskRiskWords(chunk, dictionary).count === 0)).toBe(true)
    expect(plan.replacements).toBeGreaterThan(0)
  }
})

test('saved dictionary survives reopening; rejected edits and editing a returned copy cannot overwrite it', async () => {
  const file = join(await folder(), 'dictionary.json')
  const first = new RiskDictionaryStore(file)
  await first.load()
  const value = { ...defaults, words: ['测试词'], allow: ['允许词'], disabled: ['傻逼'] }
  await first.update(value)
  await expect(first.update({ ...value, words: ['***'] })).rejects.toThrow('词条')
  const second = new RiskDictionaryStore(file)
  await second.load()
  expect(second.get()).toEqual(value)
  // Handed out as it is, not copied: frozen, so a caller cannot change what the next one reads.
  expect(second.get()).toBe(second.get())
  expect(() => second.get().words.push('不应修改缓存')).toThrow()
  expect(second.get()).toEqual(value)
})

test('strict substrings, separate name protection and atomic sentence skipping keep outgoing messages safe', () => {
  const strict = { ...defaults, strict: true, words: ['ass', '坏词', '龙根'] }
  expect(maskRiskWords('class ＡＳＳ', strict).text).toBe('cl*** ***')
  const maskedName = planText('尼伯龙根。', 6, strict)
  expect(maskedName.chunks).toEqual(['尼伯***。'])
  for (const limit of [1, 2, 3, 4]) {
    const plan = planText('好。尼伯龙根。再见。', limit, strict)
    expect(plan.skippedCount).toBeGreaterThan(0)
    expect(plan.chunks.join('')).not.toContain('尼伯')
    expect(plan.chunks.join('')).not.toContain('龙根')
    expect(plan.chunks.every(c => [...c].length <= limit && maskRiskWords(c, strict).count === 0)).toBe(true)
  }
  const opaque = planText('好。abcdefghijk。再见。', 5, { ...strict, enabled: false })
  expect(opaque.chunks.join('')).toBe('好。再见。')
  expect(opaque.skippedCount).toBe(1)
  expect(planText('坏词。', 2, strict).chunks).toEqual([])
  const protectedOnly = { ...strict, protected: ['普通专名'], words: ['专名'] }
  expect(planText('普通专名。', 6, protectedOnly).chunks).toEqual(['普通***。'])
  const phrase = '今天可以出发了，但是不能迟到。'
  const split = planText(phrase, 6, { ...strict, enabled: false })
  expect(split.skippedCount).toBe(0)
  expect(split.chunks.join('')).toBe(phrase)
  expect(split.chunks.some(c => c.includes('不能'))).toBe(true)
  expect(split.chunks.some(c => c.includes('可以'))).toBe(true)
})

test('both pinned source dictionaries load once and cached matching covers external vocabulary', async () => {
  for (const sources of [['houbb'], ['konsheng']] as const) {
    const config = { ...DEFAULT_RISK_DICTIONARY, sources: [...sources] }
    await loadRiskLexicons(config)
    expect(maskRiskWords('赌博', config).count).toBeGreaterThan(0)
    const before = riskMatcherStats().builds
    for (let i = 0; i < 20; i++) maskRiskWords('今天阳光很好。', config)
    expect(riskMatcherStats().builds).toBe(before)
  }
  const plan = planText('尼伯龙根。今天阳光很好。', 4, DEFAULT_RISK_DICTIONARY)
  expect(plan.skippedCount).toBeGreaterThan(0)
  expect(plan.chunks.join('')).not.toContain('龙根')
})

test('disabled terms and allowlist edits reuse the word index and retain custom overrides', async () => {
  const config = normalizeDictionary({ ...DEFAULT_RISK_DICTIONARY, sources: ['houbb', 'konsheng'], words: ['赌博'] })
  await loadRiskLexicons(config)
  expect(maskRiskWords('赌博', config).matches?.[0].sources).toContain('houbb')
  const builds = riskMatcherStats().builds
  const disabled = normalizeDictionary({ ...config, disabled: ['赌博'] })
  expect(maskRiskWords('赌博', disabled).matches?.[0].sources).toEqual(['custom'])
  const allowed = normalizeDictionary({ ...disabled, allow: ['赌博'] })
  expect(maskRiskWords('赌博', allowed).text).toBe('赌博')
  expect(riskMatcherStats().builds).toBe(builds)
})

test('narrow defaults preserve neutral words and Latin words while replacing explicit phrases', () => {
  const normal = '美国 法国 日本 加拿大 俄罗斯 北京 西藏 自由 政府 民主 银行 投资 色情研究 赌博研究 脑瘫 智障 尼伯龙根 assistant assessment password analysis statistics Essex Japan Canada abc'
  expect(maskRiskWords(normal, DEFAULT_RISK_DICTIONARY)).toMatchObject({ text: normal, count: 0 })
  const plan = planText(normal, 30, DEFAULT_RISK_DICTIONARY)
  expect(plan.chunks.join(' ').replace(/\s/g, '')).toBe(normal.replace(/\s/g, ''))
  expect(plan.replacements).toBe(0)
  const masked = maskRiskWords('美国：傻逼；加微信领红包；刷单返利；fuck you！', DEFAULT_RISK_DICTIONARY)
  expect(masked.text).toBe('美国：***；***；***；***！')
  expect(masked.count).toBe(4)
  expect(masked.matches).toContainEqual({ original: '傻逼', word: '傻逼', sources: ['core'] })
})

test('default word boundaries cover Unicode, identifiers and compounds; explicit strict mode remains opt-in', () => {
  const config = { ...DEFAULT_RISK_DICTIONARY, words: ['ass', 'is', 'p', 'sex', 'anal', 'ma', 'cs'] }
  const normal = "class assistant password analysis mathematics statistics Essex éass assé ass_1 ass's ass-word"
  expect(maskRiskWords(normal, config).text).toBe(normal)
  expect(maskRiskWords('ASS, is! p sex anal ma cs', config).text).toBe('***, ***! *** *** *** *** ***')
  expect(maskRiskWords('class', { ...config, strict: true }).text).toBe('cl***')
  const allowed = { ...config, allow: ['坏词典'], words: ['坏词'] }
  expect(maskRiskWords('坏词典与坏词', allowed).text).toBe('坏词典与***')
})

test('old missing options adopt narrow defaults; explicit choices and custom rules survive reopening', async () => {
  const file = join(await folder(), 'dictionary.json')
  const legacy = { enabled: true, words: ['自定义'], disabled: ['傻逼'], allow: ['允许词'], protected: ['小说专名'] }
  const raw = JSON.stringify(legacy)
  await writeFile(file, raw)
  const first = new RiskDictionaryStore(file); await first.load()
  expect(first.get()).toEqual({ ...legacy, sources: [], strict: false })
  expect(await readFile(file, 'utf8')).toBe(raw)
  const explicit = { ...legacy, sources: ['konsheng'] as const, strict: true }
  await first.update({ ...explicit, sources: [...explicit.sources] })
  const second = new RiskDictionaryStore(file); await second.load()
  expect(second.get()).toEqual(explicit)
  await loadRiskLexicons(second.get())
  const external = maskRiskWords('美国', second.get())
  expect(external.text).toBe('***')
  expect(external.matches).toContainEqual({ original: '美国', word: '美国', sources: ['konsheng'] })
})

test('preview explains bounded matches and disabling a term removes it from every selected source', async () => {
  const dictionary = { ...DEFAULT_RISK_DICTIONARY, sources: ['konsheng'] as const, words: ['傻逼', '自定义'] }
  const config = { ...dictionary, sources: [...dictionary.sources] }
  await loadRiskLexicons(config)
  const before = maskRiskWords('傻逼 自定义', config)
  expect(before.matches).toContainEqual({ original: '傻逼', word: '傻逼', sources: ['core', 'konsheng', 'custom'] })
  const disabled = disableRiskWord(config, '傻逼')
  // The external single-character "逼" remains a separate rule; disable only the selected term.
  expect(disabled.words).toEqual(['自定义'])
  expect(disabled.disabled).toContain('傻逼')
  expect(maskRiskWords('傻逼', { ...disabled, sources: [] }).text).toBe('傻逼')
  expect(maskRiskWords('自定义', disabled).matches?.find(match => match.word === '自定义')?.sources).toEqual(['custom'])
  const text = Array.from({ length: 20 }, (_, i) => `风险${i}`).join('；')
  const words = Array.from({ length: 20 }, (_, i) => `风险${i}`)
  const plan = planText(text, 20, { ...DEFAULT_RISK_DICTIONARY, words })
  expect(plan.matches).toHaveLength(12)
  expect(plan.chunks.join('')).not.toContain('风险')
})

test('restore queue bounds work and preserves result order across failures', async () => {
  const {settledMap}=await import('../src/shared/concurrency')
  let running=0,peak=0
  const result=await settledMap([0,1,2,3,4,5],3,async n=>{running++;peak=Math.max(peak,running);await Bun.sleep(2);running--;if(n===2)throw Error('fixture');return n})
  expect(peak).toBe(3);expect(result.map(r=>r.status)).toEqual(['fulfilled','fulfilled','rejected','fulfilled','fulfilled','fulfilled'])
})
