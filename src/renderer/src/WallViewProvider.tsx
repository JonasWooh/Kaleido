import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import type { WallView } from './wallMorph'

// App and the picture window's portal are siblings. Focusing a room covers the wall, but does not leave it.
function useViewState() {
  const [view, setView] = useState<WallView>('columns')
  const viewNow = useRef(view)
  // Clicks already queued in another document must see a switch even before React commits it.
  const showView = useCallback((next: WallView) => { viewNow.current = next; setView(next) }, [])
  return { view, viewNow, showView }
}
const View = createContext<ReturnType<typeof useViewState> | null>(null)

export function WallViewProvider({ children }: { children: ReactNode }) {
  const state = useViewState()
  return <View.Provider value={state}>{children}</View.Provider>
}

export function useWallView() {
  const state = useContext(View)
  if (!state) throw new Error('Missing WallViewProvider')
  return state
}
