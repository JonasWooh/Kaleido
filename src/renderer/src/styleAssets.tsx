import type { StyleAssets } from '@shared/types'
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react'
import type { Theme } from './theme'

interface AssetsValue {
  assets: StyleAssets
  theme: Theme
}

const EMPTY: StyleAssets = { wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }
const AssetsContext = createContext<AssetsValue>({ assets: EMPTY, theme: 'dark' })

/** Loads the official decoration assets once; components render text fallbacks until (or unless) they arrive. */
export function AssetsProvider({ theme, enabled, children }: { theme: Theme; enabled: boolean; children: ReactNode }) {
  const [assets, setAssets] = useState<StyleAssets>(EMPTY)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    window.api.assets.get().then((value) => { if (!cancelled) setAssets(value) })
      .catch((err) => console.warn('style assets unavailable', err))
    return () => { cancelled = true }
  }, [enabled])
  return <AssetsContext.Provider value={{ assets, theme }}>{children}</AssetsContext.Provider>
}

export const useAssets = (): AssetsValue => useContext(AssetsContext)
