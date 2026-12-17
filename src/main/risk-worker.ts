import { parentPort } from 'node:worker_threads'
import { loadRiskLexicons, maskRiskWords, normalizeDictionary, planText, riskMatcherStats, type RiskDictionary } from '../shared/textPlan'

/** The last dictionary received, normalized; the client sends `sameDictionary` instead of it while it is unchanged. */
let kept: RiskDictionary | undefined

// Client dispatches one request at a time. Vocabulary import and compilation are confined to this worker.
parentPort!.on('message', async ({ id, method, text, limit, dictionary, sameDictionary, mode }) => {
  try {
    if (method === 'stats') { parentPort!.postMessage({ id, ok: true, data: riskMatcherStats() }); return }
    if (typeof text !== 'string' || text.length > 50_000) throw new Error('内容最多 50000 字符')
    if (!sameDictionary) kept = undefined
    // The same object each time, so the compiled matcher is found by identity, without serializing the word lists.
    const config = kept ??= sameDictionary ? undefined : normalizeDictionary(dictionary)
    if (!config) throw new Error('风险检查出错，请重试')
    await loadRiskLexicons(config)
    let data
    if (method === 'mask') data = maskRiskWords(text, config)
    else {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new Error('无效的字数上限')
      if (mode === 'repeat') {
        const masked = maskRiskWords(text, config)
        if ([...masked.text].length > limit) throw new Error(`替换后的重复内容超过 ${limit} 字，请改用长文本拆分`)
        data = { chunks: text.trim() ? [masked.text] : [], replacements: masked.count, skippedCount: 0, skipped: [], matches: masked.matches ?? [] }
      } else data = planText(text, limit, config)
    }
    parentPort!.postMessage({ id, ok: true, data })
  } catch (error) { parentPort!.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) }) }
})
