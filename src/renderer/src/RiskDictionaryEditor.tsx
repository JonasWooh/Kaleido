import { useEffect, useState } from 'react'
import { BUILTIN_RISK_WORDS, normalizeDictionary, type RiskDictionary } from '@shared/textPlan'
import { RISK_SOURCES, RISK_UNIQUE_COUNT } from '@shared/risk-data/metadata'
import { errorMessage } from './toasts'

const lines = (text: string): string[] => text.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
export function RiskDictionaryEditor({ value, onSaved }: { value: RiskDictionary; onSaved: (value: RiskDictionary) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const edit = (value: RiskDictionary) => { setDraft(value); setError('') }
  return <details className="risk-dictionary">
    <summary>本地风险词典 · 核心 {BUILTIN_RISK_WORDS.length} 条 · 外部词库 {value.sources?.length ?? 0} 个启用 · {value.words.length} 条自定义词</summary>
    <p className="hint">自己维护的辅助词典，不代表 B 站规则。仅处理独轮车及条件回复，原文草稿保留。修改后正在运行的任务会暂停。</p>
    <label><input type="checkbox" checked={draft.enabled} onChange={e => edit({ ...draft, enabled: e.target.checked })}/>启用自动替换为 ***</label>
    <p className="hint">默认只过滤明确辱骂和招揽／垃圾广告词组，保留地名、普通名词和正常英文。可选外部词库共 {RISK_UNIQUE_COUNT.toLocaleString()} 条，包含单字、地名及普通词，启用后可能大量误伤；仅在你需要时勾选，不会联网下载。</p>
    {RISK_SOURCES.map(source => <label key={source.id} style={{ display: 'block' }}><input type="checkbox" checked={(draft.sources ?? []).includes(source.id)} onChange={e => edit({ ...draft, sources: e.target.checked ? [...(draft.sources ?? []), source.id] : (draft.sources ?? []).filter(s => s !== source.id) })}/>{source.repo} · {source.count.toLocaleString()} 条 · {source.license}</label>)}
    <label><input type="checkbox" checked={draft.strict === true} onChange={e => edit({ ...draft, strict: e.target.checked })}/>严格子串过滤（默认关闭；主动开启会匹配英文单词内部片段）</label>
    <label className="revenue-field">自定义风险词（每行一条）<textarea aria-label="自定义风险词" value={draft.words.join('\n')} onChange={e => edit({ ...draft, words: e.target.value.split('\n') })}/></label>
    <label className="revenue-field">允许词语（每行一条，保护完整词语中的命中）<textarea aria-label="允许词语" value={draft.allow.join('\n')} onChange={e => edit({ ...draft, allow: e.target.value.split('\n') })}/></label>
    <p className="hint">允许词会豁免其中的命中，请谨慎添加。外部词库的白名单不会自动导入。</p>
    <label className="revenue-field">断句保护词（每行一条，不会豁免风险检查）<textarea aria-label="断句保护词" value={(draft.protected ?? []).join('\n')} placeholder="小说人名、地名等；内置保护尼伯龙根" onChange={e => edit({ ...draft, protected: e.target.value.split('\n') })}/></label>
    <label className="revenue-field">停用的核心／外部词条（每行一条）<textarea aria-label="停用风险词" value={draft.disabled.join('\n')} onChange={e => edit({ ...draft, disabled: e.target.value.split('\n') })}/></label>
    <p className="hint">核心词组（{BUILTIN_RISK_WORDS.length} 条），勾选启用。你明确添加的自定义词优先；也可在预览中停用命中的词条。</p>
    {BUILTIN_RISK_WORDS.map(word => <label key={word} style={{ display: 'inline-block', marginRight: 12 }}><input type="checkbox" checked={!draft.disabled.includes(word)} onChange={e => edit({ ...draft, disabled: e.target.checked ? draft.disabled.filter(w => w !== word) : [...draft.disabled, word] })}/>{word}</label>)}
    <div className="modal-actions">
      <label>导入 TXT / JSON<input type="file" accept=".txt,.json" disabled={busy} onChange={async e => {
        const input = e.currentTarget
        try {
          const file = input.files?.[0]; if (!file) return
          if (file.size > 10_000_000) throw new Error('导入文件不能超过 10 MB')
          const text = await file.text()
          setDraft(file.name.endsWith('.json') ? normalizeDictionary(JSON.parse(text)) : normalizeDictionary({ ...draft, words: [...new Set([...lines(draft.words.join('\n')), ...lines(text)])] }))
          setError('')
        } catch (err) { setError(errorMessage(err)) }
        finally { input.value = '' }
      }}/></label>
      <button type="button" onClick={() => {
        const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }), url = URL.createObjectURL(blob)
        const a = document.createElement('a'); a.href = url; a.download = 'laplace-chat-nexus-risk-dictionary.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
      }}>导出已保存词典</button>
      <button type="button" disabled={busy} onClick={async () => {
        setBusy(true)
        try { const next = await window.api.riskDictionary.update(normalizeDictionary({ ...draft, words: lines(draft.words.join('\n')), allow: lines(draft.allow.join('\n')), disabled: lines(draft.disabled.join('\n')), ...(draft.protected ? { protected: lines(draft.protected.join('\n')) } : {}) })); setDraft(next); onSaved(next); setError('已保存') }
        catch (err) { setError(errorMessage(err)) }
        finally { setBusy(false) }
      }}>保存词典</button>
    </div>
    {error && <p role="status">{error}</p>}
  </details>
}
