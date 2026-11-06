import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { DEFAULT_PALETTE, validPalette, type Palette } from '../../shared/palette'
import { STORAGE_KEYS } from '../../shared/storageKeys'

export type ThemePreference = 'system' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

const STORAGE_KEY = STORAGE_KEYS.theme
const ORDER: ThemePreference[] = ['system', 'dark', 'light']

function readPreference(): ThemePreference {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system'
  } catch {
    return 'system'
  }
}

export function readPalette(): Palette {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.palette)
    return validPalette(saved) ? saved : DEFAULT_PALETTE
  } catch {
    return DEFAULT_PALETTE
  }
}

const systemTheme = (): Theme => (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')

/** Resolves the user's preference (default: follow the OS) and mirrors it onto `<html data-theme>`. */
export function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>(readPreference)
  const [system, setSystem] = useState<Theme>(systemTheme)
  const [palette, setPalette] = useState<Palette>(readPalette)

  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: light)')
    const update = (): void => setSystem(query.matches ? 'light' : 'dark')
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  const theme: Theme = preference === 'system' ? system : preference

  useLayoutEffect(() => {
    const root = document.documentElement
    const previous = root.dataset.theme
    // Palettes only color the light theme, so changing one in dark mode has nothing to fade.
    const changed = previous !== theme || (theme === 'light' && (root.dataset.palette ?? DEFAULT_PALETTE) !== palette)
    let active = true
    let transition: ViewTransition | undefined
    let release = 0
    const commit = (): void => {
      if (!active) return
      // Only the root snapshots fade. The underlying message tree changes palette once.
      root.classList.add('theme-changing')
      root.dataset.theme = theme
      root.dataset.palette = palette
      void getComputedStyle(document.body).color
    }
    const restore = (): void => {
      if (active) release = requestAnimationFrame(() => root.classList.remove('theme-changing'))
    }
    if (previous && changed && !window.matchMedia('(prefers-reduced-motion: reduce)').matches && typeof document.startViewTransition === 'function') {
      try {
        transition = document.startViewTransition(commit)
        // Chromium may skip a capture (for example while hidden). The DOM update still runs.
        void transition.ready.catch(() => {})
        void transition.finished.then(restore, restore)
      } catch {
        commit()
        restore()
      }
    } else {
      commit()
      restore()
    }
    return () => {
      active = false
      transition?.skipTransition()
      cancelAnimationFrame(release)
      root.classList.remove('theme-changing')
    }
  }, [theme, palette])

  const choosePalette = useCallback((next: Palette) => {
    setPalette(next)
    try {
      localStorage.setItem(STORAGE_KEYS.palette, next)
    } catch {
      // Palette persistence is a convenience only.
    }
  }, [])
  const choose = useCallback((next: ThemePreference) => {
    setPreference(next)
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Theme persistence is a convenience only.
    }
  }, [])
  const cycle = useCallback(() => choose(ORDER[(ORDER.indexOf(readPreference()) + 1) % ORDER.length]), [choose])

  return { theme, preference, cycle, choose, palette, choosePalette }
}
