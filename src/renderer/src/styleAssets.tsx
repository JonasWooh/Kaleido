import type { StyleAssets } from '@shared/types'
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react'

interface AssetsValue {
  assets: StyleAssets
}

const EMPTY: StyleAssets = { wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }
const AssetsContext = createContext<AssetsValue>({ assets: EMPTY })

/** Loads the official decoration assets once; components render text fallbacks until (or unless) they arrive. */
export function AssetsProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [assets, setAssets] = useState<StyleAssets>(EMPTY)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    window.api.assets.get().then((value) => { if (!cancelled) setAssets(value) })
      .catch((err) => console.warn('style assets unavailable', err))
    return () => { cancelled = true }
  }, [enabled])
  const value = useMemo(() => ({ assets }), [assets])
  return <AssetsContext.Provider value={value}>{children}</AssetsContext.Provider>
}

export const useAssets = (): AssetsValue => useContext(AssetsContext)
