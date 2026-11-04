// Optional local corpus. Never copies the supplied book into the repository or sends anything.
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { DEFAULT_RISK_DICTIONARY, loadRiskLexicons, maskRiskWords, normalizeDictionary, planText } from '../src/shared/textPlan'
const path = process.argv[2]
if (!path) throw new Error('用法：bun run test:text "G:/测试文本.txt"')
const bytes = await readFile(path)
const text = bytes.toString('utf8').replace(/^\uFEFF/, '')
const report: { limit: number; chunks: number; replacements: number; skippedSentences: number; milliseconds: number }[] = []
const start = performance.now()
const dictionary = normalizeDictionary(DEFAULT_RISK_DICTIONARY)
await loadRiskLexicons(dictionary)
for (const limit of [1, 2, 4, 6, 10, 20, 30, 50, 100]) {
  const at = performance.now(), plan = planText(text, limit, dictionary)
  if (plan.chunks.some(chunk => [...chunk].length > limit || maskRiskWords(chunk, dictionary).count > 0)) throw new Error(`长度 ${limit} 出现超长或未遮罩的风险片段`)
  report.push({ limit, chunks: plan.chunks.length, replacements: plan.replacements, skippedSentences: plan.skippedCount, milliseconds: Math.round(performance.now() - at) })
}
await mkdir('test-results/text', { recursive: true })
const result = { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, milliseconds: Math.round(performance.now() - start), report }
await writeFile('test-results/text/corpus.json', JSON.stringify(result, null, 2))
console.log(`PASS: ${bytes.length} bytes; 9 length limits enforce bounds and recheck outgoing risk spans, with explicit sentence skipping; ${result.milliseconds}ms. Report: test-results/text/corpus.json`)
