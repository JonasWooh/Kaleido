import type { StorageInfo } from '@shared/types'
import { FileArchive, FolderOpen, LoaderCircle, Trash2 } from '@icons'
import { useEffect, useState } from 'react'
import { errorMessage, toast } from './toasts'

const size = (bytes: number): string => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${(bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0)} MB`

/**
 * 设置 → 记录与缓存 → 磁盘占用: what the app keeps on disk, a way to empty the part that can be fetched again, and where
 * the records live. Counted when this page opens (a few thousand small files), never in the background.
 */
export function StorageUsage() {
  const [storage, setStorage] = useState<StorageInfo>()
  const [busy, setBusy] = useState(false)
  const [compacting, setCompacting] = useState(false)
  const [error, setError] = useState<string>()
  useEffect(() => {
    let alive = true
    window.api.appWindow.storage().then(value => { if (alive) setStorage(value) }).catch(err => { if (alive) setError(errorMessage(err)) })
    return () => { alive = false }
  }, [])
  const act = async (task: () => Promise<StorageInfo | null>): Promise<void> => {
    setBusy(true)
    try { const next = await task(); if (next) setStorage(next) } catch (err) { toast(errorMessage(err)) } finally { setBusy(false) }
  }
  return <section className="settings-group settings-disk">
    <h4>磁盘占用</h4>
    {error && <p className="error" role="alert">{error}</p>}
    {storage ? <dl className="about-facts">
      <div><dt>缓存</dt><dd>{size(storage.cacheBytes)}<small>图片和脚本的缓存，清理后会按需重新下载</small></dd></div>
      <div><dt>弹幕记录</dt><dd>{size(storage.recordsBytes)}</dd></div>
      <div><dt>其他</dt><dd>{size(storage.otherBytes)}<small>设置、账本和登录信息</small></dd></div>
      <div><dt>记录位置</dt><dd className="about-path" title={storage.recordsFolder}>{storage.recordsFolder}{storage.recordsCustom ? '' : '（默认）'}</dd></div>
    </dl> : !error && <p className="hint">正在统计…</p>}
    {storage?.recordsPending && <p className="about-pending" role="status">下次启动时，弹幕记录会移动到「{storage.recordsPending}」。
      <button type="button" disabled={busy} onClick={() => void window.api.appWindow.relaunch().catch(err => toast(`重启失败：${errorMessage(err)}`))}>立即重启</button></p>}
    {storage?.recordsProblem && <p className="error" role="alert">{storage.recordsProblem}</p>}
    <div className="about-actions">
      <button type="button" disabled={!storage || busy} onClick={() => void act(async () => { const next = await window.api.appWindow.clearCache(); toast('缓存已清理', 'ok', { duration: 1800 }); return next })}><Trash2 size={14} aria-hidden/>清理缓存</button>
      <button type="button" disabled={!storage || busy || !storage.recordsBytes} title="腾出已删除记录占用的空间" onClick={() => void act(async () => {
        setCompacting(true)
        try {
          const before = storage!.recordsBytes, next = await window.api.appWindow.compactRecords(), freed = before - next.recordsBytes
          toast(freed > 1024 ** 2 ? `已压缩，腾出 ${size(freed)}` : '已压缩，没有可腾出的空间', 'ok', { duration: 2400 }); return next
        } finally { setCompacting(false) }
      })}>{compacting ? <LoaderCircle size={14} className="spin" aria-hidden/> : <FileArchive size={14} aria-hidden/>}{compacting ? '压缩中…' : '压缩记录文件'}</button>
      <button type="button" disabled={!storage || busy} title="把记录放到别的文件夹，重启后生效" onClick={() => void act(() => window.api.appWindow.chooseRecordsFolder())}><FolderOpen size={14} aria-hidden/>更改记录位置…</button>
      {storage && (storage.recordsCustom || storage.recordsPending) && <button type="button" disabled={busy} onClick={() => void act(() => window.api.appWindow.resetRecordsFolder())}>恢复默认位置</button>}
    </div>
    <p className="hint">网络缓存上限 128 MB。设置、账本和登录信息始终在数据目录。</p>
  </section>
}
