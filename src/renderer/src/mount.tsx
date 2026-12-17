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
        const backup = '部分设置可能未完整导入，可在「设置 → 设置搬运」中读取导入前备份。'
        throw Object.assign(new Error(retriable
          ? `上次设置导入中断且未能恢复。请检查磁盘空间和权限后重试，或放弃恢复直接进入。${backup}`
          : `上次设置导入的恢复记录已损坏，无法恢复。${backup}`), {
          name: 'PreferenceRecoveryError', retriable,
          discard: () => { try { localStorage.removeItem(STORAGE_KEYS.transferJournal) } catch { /* Reloading shows this page again. */ } },
        })
      }
    }
    // Where pictures live this run is settled before anything can play (playerMode.ts); it costs the app's load nothing.
    // The pictures' host is fetched as soon as that is known, while the app is still loading, not after it.
    const host = declarePlayerHost().then(() => inDomPlayers() ? Promise.all([import('./DomPlayers'),
      // Test builds only (`__PLAYER_PROBE__`): an ordinary start does not fetch it.
      typeof __PLAYER_PROBE__ !== 'undefined' && __PLAYER_PROBE__ === true ? import('./playerProbe') : undefined]) : undefined)
    const [{ default: App }, players] = await Promise.all([import('./App'), host])
    watchIdleMotion()
    if (players) {
      // Beside the app, not inside it: keys and clicks in the picture window must not bubble into the app's handlers.
      const [{ DomPlayers }, probe] = players
      probe?.installPlayerProbe()
      page = <><Ready><App /></Ready><DomPlayers /></>
    } else page = <Ready><App /></Ready>
  }
  createRoot(document.getElementById('root')!).render(<StrictMode>{page}</StrictMode>)
}
