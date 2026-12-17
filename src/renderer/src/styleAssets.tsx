import type { StyleAssets } from '@shared/types'
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react'
import { loadStyleAssets } from './styleAssetsLoader'

interface AssetsValue {
  assets: StyleAssets
}

const EMPTY: StyleAssets = { wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }
const AssetsContext = createContext<AssetsValue>({ assets: EMPTY })

/**
 * Loads the official decoration assets while a room is open; components render text fallbacks until (or unless) they
 * arrive. An answer with a part missing is asked for again (styleAssetsLoader.ts).
 */
export function AssetsProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [assets, setAssets] = useState<StyleAssets>(EMPTY)
  useEffect(() => {
    if (!enabled) return
    return loadStyleAssets({
      get: retry => window.api.assets.get(retry),
      show: setAssets,
      onOnline: (listener) => {
        window.addEventListener('online', listener)
        return () => window.removeEventListener('online', listener)
      },
    })
  }, [enabled])
  const value = useMemo(() => ({ assets }), [assets])
  return <AssetsContext.Provider value={value}>{children}</AssetsContext.Provider>
}

export const useAssets = (): AssetsValue => useContext(AssetsContext)
