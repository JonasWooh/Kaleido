import { useEffect, useMemo, useState } from 'react'
import { BUILTIN_RISK_WORDS, normalizeDictionary, type RiskDictionary } from '@shared/textPlan'
import { RISK_SOURCES, RISK_UNIQUE_COUNT } from '@shared/risk-data/metadata'
import { errorMessage } from './toasts'
import { draftLines, fromDraft, loadDraft, receiveSaved, toDraft, toggleDisabled, type RiskDictionaryDraft } from './riskDictionaryDraft'

export function RiskDictionaryEditor({ value, onSaved }: { value: RiskDictionary; onSaved: (value: RiskDictionary) => void }) {
  const [state, setState] = useState(() => loadDraft(value))
  // A dictionary saved elsewhere replaces an untouched draft; unsaved edits stay and the note below offers to load it.
  useEffect(() => setState(current => receiveSaved(current, value)), [value])
  const { draft, stale } = state
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const edit = (patch: Partial<RiskDictionaryDraft>) => { setState(current => ({ ...current, draft: { ...current.draft, ...patch }, dirty: true })); setError('') }
  const stopped = useMemo(() => new Set(draftLines(draft.disabled)), [draft.disabled])
  return <details className="risk-dictionary">
    <summary>本地风险词典 · 核心 {BUILTIN_RISK_WORDS.length} 条 · 已启用 {value.sources?.length ?? 0} 个外部词库 · 自定义 {value.words.length} 条</summary>
    <p className="hint">仅用于本地过滤独轮车和条件回复，修改后运行中的任务会暂停。</p>
    <label><input type="checkbox" checked={draft.enabled} onChange={e => edit({ enabled: e.target.checked })}/>启用自动替换为 ***</label>
    <p className="hint">默认仅过滤常见辱骂和广告词。内置外部词库共 {RISK_UNIQUE_COUNT.toLocaleString()} 条，含普通词，启用后容易误判。</p>
    {RISK_SOURCES.map(source => <label key={source.id} style={{ display: 'block' }}><input type="checkbox" checked={(draft.sources ?? []).includes(source.id)} onChange={e => edit({ sources: e.target.checked ? [...(draft.sources ?? []), source.id] : (draft.sources ?? []).filter(s => s !== source.id) })}/>{source.repo} · {source.count.toLocaleString()} 条 · {source.license}</label>)}
    <label><input type="checkbox" checked={draft.strict === true} onChange={e => edit({ strict: e.target.checked })}/>严格子串匹配（开启后可能误伤英文单词内部片段）</label>
    <label className="revenue-field">自定义风险词（每行一条）<textarea aria-label="自定义风险词" value={draft.words} onChange={e => edit({ words: e.target.value })}/></label>
    <label className="revenue-field">允许词语（每行一条，命中时不替换）<textarea aria-label="允许词语" value={draft.allow} onChange={e => edit({ allow: e.target.value })}/></label>
    <p className="hint">允许词会跳过过滤，请谨慎添加；不自动导入外部词库白名单。</p>
    <label className="revenue-field">断句保护词（每行一条，拆分不断词，仍受风险过滤）<textarea aria-label="断句保护词" value={draft.protected ?? ''} placeholder="小说人名、地名等；内置保护尼伯龙根" onChange={e => edit({ protected: e.target.value })}/></label>
    <label className="revenue-field">停用的核心／外部词条（每行一条）<textarea aria-label="停用风险词" value={draft.disabled} onChange={e => edit({ disabled: e.target.value })}/></label>
    <p className="hint">核心词组（{BUILTIN_RISK_WORDS.length} 条），勾选启用；自定义词优先，也可在预览中停用。</p>
    {BUILTIN_RISK_WORDS.map(word => <label key={word} style={{ display: 'inline-block', marginRight: 12 }}><input type="checkbox" checked={!stopped.has(word)} onChange={e => edit({ disabled: toggleDisabled(draft.disabled, word, !e.target.checked) })}/>{word}</label>)}
    <div className="modal-actions">
      <label>导入 TXT / JSON<input type="file" accept=".txt,.json" disabled={busy} onChange={async e => {
        const input = e.currentTarget
        try {
          const file = input.files?.[0]; if (!file) return
          if (file.size > 10_000_000) throw new Error('导入文件不能超过 10 MB')
          const text = await file.text()
          const next = file.name.endsWith('.json') ? normalizeDictionary(JSON.parse(text)) : normalizeDictionary(fromDraft({ ...draft, words: draft.words + '\n' + text }))
          // Imported, not saved yet: a dictionary saved elsewhere meanwhile does not replace it.
          setState(current => ({ ...current, draft: toDraft(next), dirty: true }))
          setError('')
        } catch (err) { setError(errorMessage(err)) }
        finally { input.value = '' }
      }}/></label>
      <button type="button" onClick={() => {
        const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }), url = URL.createObjectURL(blob)
        const a = document.createElement('a'); a.href = url; a.download = 'kaleido-risk-dictionary.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
      }}>导出已保存词典</button>
      <button type="button" disabled={busy} onClick={async () => {
        setBusy(true)
        const saving = draft
        try {
          const next = await window.api.riskDictionary.update(normalizeDictionary(fromDraft(saving)))
          // Typed into while saving: those edits stay, unsaved.
          setState(current => current.draft === saving ? loadDraft(next) : { ...current, base: next, stale: false })
          onSaved(next); setError('已保存')
        }
        catch (err) { setError(errorMessage(err)) }
        finally { setBusy(false) }
      }}>保存词典</button>
    </div>
    {stale && <p className="hint" role="status">词典已在别处更新<button type="button" style={{ marginLeft: 8 }} disabled={busy} onClick={() => { setState(current => loadDraft(current.base)); setError('') }}>放弃修改并载入</button></p>}
    {error && <p role="status">{error}</p>}
  </details>
}
