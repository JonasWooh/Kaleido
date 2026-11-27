import { StrictMode, useLayoutEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { watchIdleMotion } from './idleMotion'
import { declarePlayerHost, inDomPlayers } from './playerMode'
import { STORAGE_KEYS } from '../../shared/storageKeys'

/** Kept here too because `preferencesTransfer` only loads when an import needs recovering. */
const JOURNAL_CORRUPT = 'PreferenceJournalCorrupt'

function Ready({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    if (performance.getEntriesByName('startup-ready').length) return
    performance.mark('startup-ready')
    window.api.startup('ready')
  }, [])
  return children
}

export async function mount(): Promise<void> {
  let page: ReactNode
  if (location.hash === '#player') {
    const { PlayerHostApp } = await import('./PlayerHostApp')
    page = <PlayerHostApp />
  } else if (location.hash === '#overlay') {
    const { OverlayApp } = await import('./OverlayApp')
    page = <OverlayApp />
  } else if (location.hash === '#popout') {
    const { PopoutApp } = await import('./PopoutApp')
    page = <PopoutApp />
  } else {
    let pendingImport = false
    try { pendingImport = !!localStorage.getItem(STORAGE_KEYS.transferJournal) } catch { /* Optional preference storage may be unavailable. */ }
    if (pendingImport) {
      try { const { recoverPreferenceImport } = await import('./preferencesTransfer'); await recoverPreferenceImport(localStorage, window.api.settings) }
      catch (cause) {
        // The app stays unmounted until the user decides, so old state cannot be written over what is being restored.
        const retriable = !(cause instanceof Error && cause.name === JOURNAL_CORRUPT)
        const backup = '部分设置可能停留在导入中途，可到“设置 → 设置搬运”读取导入前备份。'
        throw Object.assign(new Error(retriable
          ? `上次设置导入未完成，暂时无法恢复原设置。请检查磁盘空间和权限后重试；也可以放弃恢复直接进入，${backup}`
          : `上次设置导入的恢复记录已损坏，无法恢复。进入应用后，${backup}`), {
          name: 'PreferenceRecoveryError', retriable,
          discard: () => { try { localStorage.removeItem(STORAGE_KEYS.transferJournal) } catch { /* Reloading shows this page again. */ } },
        })
      }
    }
    // Where pictures live this run is settled before anything can play (playerMode.ts); it costs the app's load nothing.
    const [{ default: App }] = await Promise.all([import('./App'), declarePlayerHost()])
    watchIdleMotion()
    if (inDomPlayers()) {
      // Beside the app, not inside it: keys and clicks in the picture window must not bubble into the app's handlers.
      const [{ DomPlayers }, { installPlayerProbe }] = await Promise.all([import('./DomPlayers'), import('./playerProbe')])
      installPlayerProbe()
      page = <><Ready><App /></Ready><DomPlayers /></>
    } else page = <Ready><App /></Ready>
  }
  createRoot(document.getElementById('root')!).render(<StrictMode>{page}</StrictMode>)
}
