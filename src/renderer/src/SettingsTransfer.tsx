import { useEffect, useMemo, useRef, useState } from 'react'
import type { AppSettings } from '@shared/types'
import { PREFERENCE_GROUPS, mergePreferences, selectGroups, type ImportMode, type PreferenceFile, type PreferenceGroup } from '@shared/preferences'
import { PALETTES } from '@shared/palette'
import { applyPreferenceImport, collectPreferenceReport, mergeBlockedBy } from './preferencesTransfer'
import { errorMessage, toast } from './toasts'

function summary(file: PreferenceFile, group: PreferenceGroup): string {
  const data = file.groups
  if (group === 'general' && data.general) return `记录${data.general.saveDanmaku ? '开启' : '关闭'} · 缓存 ${data.general.liveMessageLimit.toLocaleString()} 条 · 提醒${data.general.liveReminders.enabled ? '开启' : '关闭'}`
  if (group === 'display' && data.display) return `${({ system: '跟随系统', light: '浅色', dark: '深色' })[data.display.theme]} · 配色 ${PALETTES.find(item => item.id === data.display!.palette)?.label ?? '保留当前'} · 字号 ${data.display.preferences.chatFontSize ?? '保留当前'}`
  if (group === 'filters' && data.filters) return `${data.filters.blockedKeywords.length + data.filters.highlightKeywords.length} 个关键词 · ${data.filters.blockedUsers.length + data.filters.highlightUsers.length} 个用户规则`
  if (group === 'favorites') return `${data.favorites?.length ?? 0} 个直播间`
  if (group === 'layouts') return `${data.layouts?.length ?? 0} 个方案`
  if (group === 'player' && data.player) return `同时播放${data.player.playbackLimit === null ? '不限' : `${data.player.playbackLimit} 路`} · ${data.player.rooms.length} 个房间偏好`
  return '文件未包含'
}
export function SettingsTransfer({ onBusy, onApplied }: { onBusy: (busy: boolean) => void; onApplied: (settings: AppSettings) => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>()
  const [exportGroups, setExportGroups] = useState<PreferenceGroup[]>(PREFERENCE_GROUPS.map(group => group.id))
  const [file, setFile] = useState<PreferenceFile>(), [current, setCurrent] = useState<PreferenceFile>()
  const [selected, setSelected] = useState<PreferenceGroup[]>([]), [mode, setMode] = useState<ImportMode>('merge')
  const [skipped, setSkipped] = useState<PreferenceGroup[]>([])
  const [omittedRooms, setOmittedRooms] = useState(0)
  const previewElement = useRef<HTMLDivElement>(null)
  const running = useRef(false)
  useEffect(() => { if (file) previewElement.current?.scrollIntoView({ block: 'start' }) }, [file])
  const run = async (action: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true); onBusy(true); setError(undefined)
    try { await action() } catch (err) { setError(errorMessage(err)) }
    finally { running.current = false; setBusy(false); onBusy(false) }
  }
  const preview = useMemo(() => {
    if (!file || !current || !selected.length) return {}
    const blocked = mergeBlockedBy(skipped, selected, mode)
    if (blocked) return { error: blocked }
    try { return { file: mergePreferences(current, file, selected, mode) } }
    catch (err) { return { error: errorMessage(err) } }
  }, [file, current, skipped, selected, mode])
  const labels = (groups: readonly PreferenceGroup[]): string => PREFERENCE_GROUPS.filter(group => groups.includes(group.id)).map(group => `“${group.label}”`).join('、')
  const read = async (backup: boolean) => {
    const next = backup ? await window.api.preferences.readBackup() : await window.api.preferences.importFile()
    if (!next) return
    const local = collectPreferenceReport(localStorage, await window.api.settings.get())
    setCurrent(local.file); setSkipped(local.skipped); setOmittedRooms(local.omittedRooms)
    setFile(next); setSelected(PREFERENCE_GROUPS.filter(group => Object.hasOwn(next.groups, group.id)).map(group => group.id))
  }
  const toggle = (values: PreferenceGroup[], group: PreferenceGroup, checked: boolean): PreferenceGroup[] => checked ? [...values, group] : values.filter(value => value !== group)
  return <>
    <section className="settings-group settings-transfer">
      <h4>导出设置</h4>
      <p className="hint">把已保存的偏好带到另一台电脑，或留作本地备份。未保存的修改不会包含在文件中。</p>
      <fieldset disabled={busy} className="transfer-groups"><legend>选择要导出的分组</legend>{PREFERENCE_GROUPS.map(group => <label key={group.id}>
        <input type="checkbox" aria-label={`导出${group.label}`} checked={exportGroups.includes(group.id)} onChange={e => setExportGroups(toggle(exportGroups, group.id, e.target.checked))}/>
        <span><strong>{group.label}</strong><small>{group.detail}</small></span>
      </label>)}</fieldset>
      <button type="button" disabled={busy || !exportGroups.length} onClick={() => void run(async () => {
        const local = collectPreferenceReport(localStorage, await window.api.settings.get())
        const left = exportGroups.filter(group => local.skipped.includes(group))
        if (left.length === exportGroups.length) throw new Error(`本机的${labels(left)}数据异常，无法导出`)
        const path = await window.api.preferences.exportFile(selectGroups(local.file, exportGroups))
        if (!path) return
        const notes = [left.length ? `${labels(left)}数据异常，未包含` : '', exportGroups.includes('player') && local.omittedRooms ? `${local.omittedRooms} 个房间的播放偏好超过上限，未包含` : ''].filter(Boolean)
        toast(notes.length ? `设置已导出。${notes.join('；')}。` : '设置已导出', 'info')
      })}>导出到文件…</button>
    </section>
    <section className="settings-group settings-transfer">
      <h4>导入设置</h4>
      <p className="hint">先选择文件并预览，再应用选中的分组。导入前自动保留一份本地备份，可用下方按钮重新读取。</p>
      <div className="transfer-actions"><button type="button" disabled={busy} onClick={() => void run(() => read(false))}>选择设置文件…</button>
        <button type="button" disabled={busy} onClick={() => void run(() => read(true))}>读取导入前备份</button></div>
      {file && current && <div ref={previewElement} className="transfer-preview">
        <p>文件版本 {file.version} · 导出于 <time dateTime={file.exportedAt}>{new Date(file.exportedAt).toLocaleString()}</time>{file.appVersion && ` · 客户端 ${file.appVersion}`}</p>
        <fieldset disabled={busy} className="transfer-groups"><legend>选择要导入的分组</legend>{PREFERENCE_GROUPS.filter(group => Object.hasOwn(file.groups, group.id)).map(group => <label key={group.id}>
          <input type="checkbox" aria-label={`导入${group.label}`} checked={selected.includes(group.id)} onChange={e => setSelected(toggle(selected, group.id, e.target.checked))}/>
          <span><strong>{group.label}</strong><small>当前：{skipped.includes(group.id) ? '本机数据异常，未读取' : summary(current, group.id)}</small><small>文件：{summary(file, group.id)}</small>
            {preview.file && selected.includes(group.id) && <small>应用后：{summary(preview.file, group.id)}</small>}</span>
        </label>)}</fieldset>
        <fieldset className="transfer-mode" disabled={busy}><legend>列表的导入方式</legend>
          <label><input type="radio" name="transfer-mode" checked={mode === 'merge'} onChange={() => setMode('merge')}/>合并，保留现有列表</label>
          <label><input type="radio" name="transfer-mode" checked={mode === 'replace'} onChange={() => setMode('replace')}/>替换选中的列表</label>
        </fieldset>
        <p className="hint">合并适用于规则、收藏、布局和房间播放偏好；重复项采用文件中的内容。主题、开关、数值等单项偏好采用文件中的值。未选中的分组保留原样。</p>
        {skipped.length > 0 && <p className="hint">本机的{labels(skipped)}数据异常，导入前备份不包含这部分。这些分组只能用“替换”导入，其他分组不受影响。</p>}
        {omittedRooms > 0 && selected.includes('player') && <p className="hint transfer-omitted-rooms">当前有 {omittedRooms} 个房间的播放偏好超过搬运上限，不包含在导入前备份中。合并会保留它们；替换会移除它们。</p>}
        {preview.error && <p className="error" role="alert">合并结果无效：{preview.error}。请减少选中的分组，或选择替换。</p>}
        <p className="hint">导入成功后关闭设置页，其他分类未保存的修改将不保留。布局不会自动打开房间；播放模式和上限立即生效，音量、清晰度、延迟及画面高度在下次打开画面时生效。</p>
        <button type="button" className="primary" disabled={busy || !preview.file} onClick={() => void run(async () => {
          const settings = await applyPreferenceImport(localStorage, window.api.settings, file, selected, mode, value => window.api.preferences.backup(value))
          window.dispatchEvent(new StorageEvent('storage', { key: null }))
          onApplied(settings)
          toast('设置已导入，可搬运的原设置已备份', 'info')
        })}>{busy ? '处理中…' : '应用导入并关闭设置'}</button>
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
    <p className="hint">文件只包含上述偏好，不包含登录凭证、聊天与消费记录、发送草稿、正在运行的任务、打开的房间或系统窗口位置。</p>
  </>
}
