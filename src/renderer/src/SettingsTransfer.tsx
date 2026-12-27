import { useEffect, useMemo, useRef, useState } from 'react'
import type { AppSettings } from '@shared/types'
import { PREFERENCE_GROUPS, mergePreferences, selectGroups, type ImportMode, type PreferenceFile, type PreferenceGroup } from '@shared/preferences'
import { PALETTES } from '@shared/palette'
import { applyPreferenceImport, collectPreferenceReport, mergeBlockedBy } from './preferencesTransfer'
import { errorMessage, toast } from './toasts'
import { useWallView } from './WallViewProvider'

function summary(file: PreferenceFile, group: PreferenceGroup): string {
  const data = file.groups
  if (group === 'general' && data.general) return `记录${data.general.saveDanmaku ? '开启' : '关闭'} · 缓存 ${data.general.liveMessageLimit.toLocaleString()} 条 · 提醒${data.general.liveReminders.enabled ? '开启' : '关闭'}`
  if (group === 'display' && data.display) return `${({ system: '跟随系统', light: '浅色', dark: '深色' })[data.display.theme]} · 配色 ${PALETTES.find(item => item.id === data.display!.palette)?.label ?? '保留当前'} · 字号 ${data.display.preferences.chatFontSize ?? '保留当前'}`
  if (group === 'filters' && data.filters) {
    const { blockLotteryDanmaku, blockedKeywords, blockedUsers, highlightKeywords, highlightUsers } = data.filters
    const lottery = blockLotteryDanmaku === undefined ? '' : ` · 抽奖弹幕屏蔽${blockLotteryDanmaku ? '开启' : '关闭'}`
    return `${blockedKeywords.length + highlightKeywords.length} 个关键词 · ${blockedUsers.length + highlightUsers.length} 个用户规则${lottery}`
  }
  if (group === 'favorites') return `${data.favorites?.length ?? 0} 个直播间`
  if (group === 'layouts') return `${data.layouts?.length ?? 0} 个方案`
  if (group === 'player' && data.player) return `同时播放${data.player.playbackLimit === null ? '不限' : `${data.player.playbackLimit} 路`} · ${data.player.rooms.length} 个房间偏好`
  return '文件未包含'
}
export function SettingsTransfer({ onBusy, onApplied }: { onBusy: (busy: boolean) => void; onApplied: (settings: AppSettings) => void }) {
  const { view } = useWallView()
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>()
  const [exportGroups, setExportGroups] = useState<PreferenceGroup[]>(PREFERENCE_GROUPS.map(group => group.id))
  const [file, setFile] = useState<PreferenceFile>(), [current, setCurrent] = useState<PreferenceFile>()
  const [selected, setSelected] = useState<PreferenceGroup[]>([]), [mode, setMode] = useState<ImportMode>('merge')
  // Ctrl+, opens settings over the wall. Importing a playback mode takes effect immediately.
  const blockedByWall = view === 'wall' && selected.includes('player') && file?.groups.player?.playbackMode === 'single'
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
      <p className="hint">导出已保存的设置，用于换电脑或备份。</p>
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
        toast(notes.length ? `设置已导出；${notes.join('；')}` : '设置已导出', 'info')
      })}>导出到文件…</button>
    </section>
    <section className="settings-group settings-transfer">
      <h4>导入设置</h4>
      <p className="hint">选择文件后先预览，再应用。导入前会自动备份当前设置。</p>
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
        <p className="hint">合并保留现有规则、收藏和布局，重复项和单项设置以文件为准。</p>
        {skipped.length > 0 && <p className="hint">本机{labels(skipped)}数据异常，不在备份中，只能用「替换」导入。</p>}
        {omittedRooms > 0 && selected.includes('player') && <p className="hint transfer-omitted-rooms"> {omittedRooms} 个直播间的播放偏好超出上限，不在备份中（合并保留，替换移除）。</p>}
        {preview.error && <p className="error" role="alert">无法合并：{preview.error}。请取消异常分组或改用「替换」。</p>}
        <p className="hint">导入后关闭设置并丢弃未保存修改；音量和清晰度下次打开画面时生效。</p>
        {blockedByWall && <p className="error" role="alert">监控室需要多画面，请取消勾选「播放偏好」</p>}
        <button type="button" className="primary" disabled={busy || !preview.file || blockedByWall} onClick={() => void run(async () => {
          const settings = await applyPreferenceImport(localStorage, window.api.settings, file, selected, mode, value => window.api.preferences.backup(value))
          window.dispatchEvent(new StorageEvent('storage', { key: null }))
          onApplied(settings)
          toast('设置已导入，原设置已备份', 'info')
        })}>{busy ? '处理中…' : '导入并关闭设置'}</button>
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
    <p className="hint">文件不包含登录信息、聊天和消费记录。</p>
  </>
}
