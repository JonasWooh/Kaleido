import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, Download } from '@icons'
import type { AppSettings, UpdateInfo, UpdateSource } from '@shared/types'
import { firstAnnouncement, reminderDelay, remindTomorrow, startUpdateChecks } from './automaticUpdates'
import { REPOSITORY } from './repository'
import { toast } from './toasts'
import { createUpdateDownloads } from './updateDownload'
import { useWindowFullscreen } from './windowFullscreen'

export const downloads = createUpdateDownloads(() => window.api.appWindow, (text, tone, action) =>
  toast(text, tone, { duration: 12_000, ...(action ? { action } : {}) }))
const watchDownload = (listener: () => void) => downloads.subscribe(listener, false)

interface UpdateState {
  update?: UpdateInfo
  enabled: boolean
  check(mode: true | 'cached'): Promise<void>
}
const Updates = createContext<UpdateState | null>(null)
export const useUpdates = () => useContext(Updates)!

/** About and the main window share one answer. A source change retires pending reads from the old source.
 * Opening About is a local read, even with automatic checks off. */
export function UpdateProvider({ settings, children }: { settings?: AppSettings; children: ReactNode }) {
  const source = settings?.updateSource ?? 'auto'
  const enabled = !!REPOSITORY && settings?.checkUpdates === true
  const [answer, setAnswer] = useState<{ source: UpdateSource; info: UpdateInfo }>()
  const generation = useRef(0)
  const accept = useCallback((info: UpdateInfo) => {
    setAnswer(previous => previous?.source === source && previous.info.checkedAt > info.checkedAt ? previous : { source, info })
  }, [source])
  const check = useCallback(async (mode: true | 'cached') => {
    if (!REPOSITORY) return
    const request = ++generation.current
    const info = await window.api.appWindow.checkUpdate(REPOSITORY, mode)
    if (request !== generation.current) return
    accept(info)
    if (mode === true && info.latest) firstAnnouncement(info.latest)
  }, [accept])
  useEffect(() => {
    const repository = REPOSITORY
    if (!enabled || !repository) return
    void check('cached').catch(() => {})
    return startUpdateChecks(() => window.api.appWindow.checkUpdate(repository), info => {
      accept(info)
      const { latest } = info
      if (!latest || !info.url || info.attemptedAt !== undefined || latest === info.staged || latest === info.failed) return
      if (!firstAnnouncement(latest) || reminderDelay('available-' + latest) || downloads.state().version || downloads.state().result?.staged === latest) return
      if (!document.hasFocus() && !document.fullscreenElement && !document.querySelector('.tour, .app.is-wall, .about-update')) {
        void window.api.appWindow.notifyUpdate(latest).catch(() => {})
      }
    })
  }, [enabled, check, accept])
  const update = answer?.source === source ? answer.info : undefined
  return <Updates.Provider value={{ update, enabled, check }}>{children}</Updates.Provider>
}

function useOffer() {
  const { enabled, update } = useUpdates()
  const download = useSyncExternalStore(watchDownload, downloads.state)
  if (!update) return
  const { current, latest, code, url } = update
  const staged = download.result?.staged ?? update.staged
  if (download.version) return { kind: 'downloading', version: download.version, current, label: '正在下载' }
  if (staged && (!enabled || !code || latest === staged)) return { kind: 'ready', version: staged, current, label: '已下载，待重启' }
  if (!enabled || !latest || !url) return
  if (latest === update.failed) return { kind: 'failed', version: latest, current, label: '启动失败，已回退' }
  return { kind: 'available', version: latest, current, label: code ? '可更新' : '需重新安装' }
}

export function UpdateMark() {
  const offer = useOffer()
  return offer && <span className="update-mark" title={offer.version + ' ' + offer.label} aria-label={offer.version + ' ' + offer.label}/>
}

export function UpdateNotice({ onOpen }: { onOpen: () => void }) {
  const offer = useOffer()
  return offer && <Reminder key={offer.kind + '-' + offer.version} offer={offer} onOpen={onOpen}/>
}

function Reminder({ offer, onOpen }: { offer: NonNullable<ReturnType<typeof useOffer>>; onOpen: () => void }) {
  const { kind, version, current, label } = offer
  const key = kind + '-' + version
  const [delay, setDelay] = useState(() => reminderDelay(key))
  const fullscreen = useWindowFullscreen()
  useEffect(() => {
    if (!delay) return
    const timer = setTimeout(() => setDelay(0), delay)
    return () => clearTimeout(timer)
  }, [delay])
  if (delay || fullscreen) return null
  const Icon = kind === 'ready' ? CircleCheck : kind === 'failed' ? CircleAlert : Download
  return <aside className="update-notice" aria-label="版本更新">
    <Icon size={16} aria-hidden/>
    <span role="status"><strong>Kaleido {version} {label}</strong><span>当前版本 {current}</span></span>
    <button type="button" className="primary" onClick={onOpen}>{kind === 'downloading' ? '查看进度' : '查看更新'}</button>
    {kind !== 'downloading' && <button type="button" onClick={() => setDelay(remindTomorrow(key))}>明天提醒</button>}
  </aside>
}
