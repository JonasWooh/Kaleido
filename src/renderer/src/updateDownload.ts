import type { BiliApi, UpdateInfo, UpdateProgress } from '@shared/types'
import { errorMessage } from './errorText'

type Api = Pick<BiliApi['appWindow'], 'downloadUpdate' | 'onUpdateProgress' | 'relaunch'>
export interface DownloadState {
  /** The version being downloaded, while it is. */
  version?: string
  progress?: UpdateProgress
  /** Why the last download failed, until the next attempt or check. */
  failure?: string
  /** What the last finished download left (a staged version, or none). */
  result?: Pick<UpdateInfo, 'staged' | 'failed'>
}
type Notify = (text: string, tone: 'ok' | 'error', action?: { label: string; run: () => void }) => void

const CANCELLED = '已取消下载'

/**
 * The download started in 设置 → 关于, kept outside the page that started it: closing the settings does not lose its
 * progress or its end. With 关于 closed (nobody listening), the end is a notice: downloaded, with 立即重启, or why it failed.
 */
export function createUpdateDownloads(api: () => Api, notify: Notify) {
  let state: DownloadState = {}
  const listeners = new Set<(state: DownloadState) => void>()
  const set = (next: DownloadState): void => { state = next; for (const listener of listeners) listener(state) }
  const relaunch = (): void => { void api().relaunch().catch(error => notify(`重启失败：${errorMessage(error)}`, 'error')) }
  return {
    state: (): DownloadState => state,
    subscribe(listener: (state: DownloadState) => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    /** A new check or attempt: what the last one said is no longer news. */
    clear(): void { if (!state.version && (state.failure || state.result)) set({}) },
    async start(repository: string, tag: string, total: number): Promise<void> {
      if (state.version) return
      const version = tag.replace(/^v/, '')
      set({ version, progress: { received: 0, total } })
      const off = api().onUpdateProgress(progress => { if (state.version === version) set({ ...state, progress }) })
      try {
        const result = await api().downloadUpdate(repository, tag)
        set({ result })
        if (!listeners.size && result.staged) notify(`${result.staged} 已下载，重启后生效`, 'ok', { label: '立即重启', run: relaunch })
      } catch (error) {
        const message = errorMessage(error)
        set(message === CANCELLED ? {} : { failure: message })
        if (message !== CANCELLED && !listeners.size) notify(message, 'error')
      } finally { off() }
    },
  }
}
export type UpdateDownloads = ReturnType<typeof createUpdateDownloads>
